import { DurableObject } from 'cloudflare:workers';
import { Problem, randomToken, digest, newVerifier, matches } from './auth.js';
import { Store, DEPARTMENTS } from './store.js';
import { Models, LimitReached, BYTES_PER_SECOND } from './ai.js';
import { Line } from './line.js';
import RULES from './rules.json' with { type: 'json' };

const TTL = 8 * 3600 * 1000;
const PING_TIMEOUT = 45000;
const MAX_BLOCK = 5 * BYTES_PER_SECOND;
const MAX_PARTS = 6000;

const respond = (body, status = 200) => Response.json(body, { status, headers: {
  'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });

/** Speech read on the phone: { type: 'text', readings: [one or two texts], sound: seconds of voice }. */
function phoneText(message) {
  if (message.length > 4000) return null;
  let data;
  try { data = JSON.parse(message); } catch { return null; }
  const ok = data?.type === 'text' && Array.isArray(data.readings) && data.readings.length > 0 && data.readings.length <= 2
    && data.readings.every(text => typeof text === 'string' && text.length <= 1200) && data.sound > 0 && data.sound <= 30;
  return ok ? data : null;
}

export class Hub extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.store = new Store(ctx.storage.sql, env.TIMEZONE);
    this.models = new Models(env.AI, this.store, env.DAILY_NEURONS);
    this.lines = new Map();
    // Pings are answered without waking this object, so a quiet session costs nothing.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  async fetch(request) {
    try {
      return await this.route(request);
    } catch (error) {
      if (error instanceof Problem) return respond({ error: error.message }, error.status);
      console.error('Request failed', error?.name);
      return respond({ error: 'Something went wrong. Please try again.' }, 500);
    }
  }

  async route(request) {
    const url = new URL(request.url);
    const [, area, action, extra] = url.pathname.split('/');
    if (extra !== undefined) throw new Problem('Unknown address.', 404);
    const origin = request.headers.get('Origin');
    if (area === 'v1' ? origin : origin !== null && origin !== url.origin) throw new Problem('Not allowed.', 403);

    if (request.headers.get('Upgrade') === 'websocket') {
      if (area === 'v1' && action === 'live') return this.openPhone(request);
      if (area === 'api' && action === 'listen') return this.openListener(request, origin);
      throw new Problem('Unknown address.', 404);
    }
    if (request.method !== 'POST') throw new Problem('Use POST.', 405);
    if (!/^application\/json\b/.test(request.headers.get('Content-Type') ?? '')) throw new Problem('Unsupported format.', 415);
    const size = Number(request.headers.get('Content-Length') ?? 0);
    if (size > (action === 'import' || action === 'book-parts' ? 400000 : 8192)) throw new Problem('Request too large.', 413);
    let data;
    try { data = await request.json(); } catch { throw new Problem('Invalid request.'); }
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Problem('Invalid request.');
    const token = (request.headers.get('Authorization') ?? '').replace(/^Bearer /, '');
    const address = request.headers.get('CF-Connecting-IP') ?? 'local';
    return respond(area === 'v1' ? await this.employee(action, data, token, address)
      : await this.dashboard(action, data, token, address));
  }

  // --- Sign-in ---------------------------------------------------------------

  async signIn(kind, id, password, address, record) {
    if (typeof password !== 'string' || !password || password.length > 128) throw new Problem('Check your ID and passphrase.', 401);
    const now = Date.now(), keys = [`${kind}:${id}`, `ip:${address}`];
    this.ctx.storage.sql.exec('DELETE FROM attempts WHERE at < ?', now - 300000);
    const recent = this.store.one('SELECT max(n) AS n FROM (SELECT count(*) AS n FROM attempts WHERE key IN (?,?) GROUP BY key)', ...keys);
    if ((recent?.n ?? 0) >= 8) throw new Problem('Too many attempts. Wait 5 minutes.', 429);
    // Record first, so parallel guesses cannot slip past the limit.
    for (const key of keys) this.ctx.storage.sql.exec('INSERT INTO attempts VALUES(?,?)', key, now);
    if (!await matches(password, record)) throw new Problem('Check your ID and passphrase.', 401);
    for (const key of keys) this.ctx.storage.sql.exec('DELETE FROM attempts WHERE key=? AND at=?', key, now);
    const token = randomToken();
    this.ctx.storage.sql.exec('DELETE FROM tokens WHERE expires < ?', now);
    this.ctx.storage.sql.exec('INSERT INTO tokens VALUES(?,?,?,?)', await digest(token), kind, id, now + TTL);
    return token;
  }

  async who(kind, token) {
    const row = /^[0-9a-f]{64}$/.test(token) && this.store.one('SELECT hash,who FROM tokens WHERE hash=? AND kind=? AND expires>?',
      await digest(token), kind, Date.now());
    const person = row && (kind === 'employee'
      ? this.store.one('SELECT * FROM employees WHERE username=? AND disabled=0', row.who)
      : this.store.one('SELECT * FROM operators WHERE login=?', row.who));
    if (!person) throw new Problem('Sign in again.', 401);
    return { ...person, hash: row.hash };
  }

  revoke(kind, who) {
    this.ctx.storage.sql.exec('DELETE FROM tokens WHERE kind=? AND who=?', kind, who);
    for (const ws of this.ctx.getWebSockets(`${kind}:${who}`)) this.endPhone(ws, 4001, 'Signed out');
  }

  // --- Employee app ----------------------------------------------------------

  async employee(action, data, token, address) {
    if (action === 'login') {
      const id = String(data.username ?? '').trim().toLowerCase().slice(0, 40);
      const record = this.store.one('SELECT * FROM employees WHERE username=? AND disabled=0', id);
      const key = await this.signIn('employee', id, data.password, address, record);
      return { token: key, ...this.store.summary(record, RULES) };
    }
    const me = await this.who('employee', token);
    if (action === 'today') return this.store.summary(me, RULES);
    if (action === 'question') {
      this.ctx.storage.sql.exec("UPDATE events SET status='questioned' WHERE id=? AND username=? AND status=''", Number(data.id), me.username);
      return this.store.summary(me, RULES);
    }
    if (action === 'logout') {
      this.ctx.storage.sql.exec('DELETE FROM tokens WHERE hash=?', me.hash);
      for (const ws of this.phones(me.username)) this.endPhone(ws, 1000, 'Signed out');
      return {};
    }
    throw new Problem('Unknown address.', 404);
  }

  phones(username) { return this.ctx.getWebSockets('phone:' + username); }
  listeners(username) { return this.ctx.getWebSockets('listen:' + username); }

  async openPhone(request) {
    const me = await this.who('employee', (request.headers.get('Authorization') ?? '').replace(/^Bearer /, ''));
    for (const old of this.phones(me.username)) this.endPhone(old, 4002, 'Opened on another connection');
    const { day } = this.store.now(), now = Date.now();
    const session = this.store.one('INSERT INTO sessions(username,day,started,ended) VALUES(?,?,?,?) RETURNING id', me.username, day, now, now).id;
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server, ['phone:' + me.username, 'employee:' + me.username]);
    server.serializeAttachment({ kind: 'phone', username: me.username, session, opened: now });
    this.tell(server, { type: 'ready', text: true, ...this.store.summary(me, RULES) });
    if (this.listeners(me.username).length) this.tell(server, { type: 'listening', on: true });
    this.announce(me.username, 'Waiting for speech');
    return new Response(null, { status: 101, webSocket: client });
  }

  tell(ws, message) {
    try { ws.send(message instanceof ArrayBuffer ? message : JSON.stringify(message)); } catch { /* Closed meanwhile. */ }
  }

  announce(username, state) {
    for (const ws of this.listeners(username)) this.tell(ws, { type: 'state', state });
  }

  line(ws, info) {
    let line = this.lines.get(info.session);
    if (line) return line;
    let shown = '', noticed = false;
    line = new Line(this.models, {
      live: () => this.listeners(info.username).length > 0,
      state: state => { if (state !== shown) this.announce(info.username, shown = state); },
      audio: pcm => { for (const l of this.listeners(info.username)) this.tell(l, pcm); },
      cut: () => { for (const l of this.listeners(info.username)) this.tell(l, { type: 'cut' }); },
      timing: t => { for (const l of this.listeners(info.username)) this.tell(l, { type: 'timing', ...t }); },
      notice: text => { if (!noticed) this.tell(ws, { type: 'notice', text }); noticed = true; },
      score: speech => this.ctx.waitUntil(this.score(ws, info.username, speech)),
    });
    this.lines.set(info.session, line);
    return line;
  }

  async score(ws, username, speech) {
    try {
      const employee = this.store.one('SELECT * FROM employees WHERE username=?', username);
      const ask = () => this.models.score(employee.role, speech);
      // One failed reply must not cost anyone their points.
      const events = employee ? await ask().catch(async error => {
        if (error instanceof LimitReached) throw error;
        await new Promise(resolve => setTimeout(resolve, 3000));
        return ask();
      }) : [];
      if (!events.length) return;
      this.store.saveEvents(employee, events);
      this.tell(ws, { type: 'today', ...this.store.summary(employee, RULES) });
    } catch (error) {
      console.error('Scoring skipped', error?.name);
    }
  }

  /** Stop a socket now. A phone is marked finished first, so audio still in transit is ignored. */
  endPhone(ws, code = 1000, reason = '', at = Date.now()) {
    const info = ws.deserializeAttachment();
    if (info?.kind === 'phone' && !info.done) {
      ws.serializeAttachment({ ...info, done: true });
      this.ctx.storage.sql.exec('UPDATE sessions SET ended=max(started,?) WHERE id=?', at, info.session);
      this.lines.get(info.session)?.close();
      this.lines.delete(info.session);
      this.announce(info.username, 'Session ended');
    }
    try { ws.close(code, reason); } catch { /* Already closed. */ }
  }

  webSocketMessage(ws, message) {
    const info = ws.deserializeAttachment();
    if (info?.kind !== 'phone' || info.done) return;
    const heard = typeof message === 'string' && phoneText(message);
    if (typeof message === 'string' ? !heard : message.byteLength < 3200 || message.byteLength > MAX_BLOCK || message.byteLength % 2) return;
    const now = Date.now();
    if (now - info.opened > TTL) return this.endPhone(ws, 4001, 'Sign in again');
    if (now - (info.saved ?? 0) > 60000) {
      this.ctx.storage.sql.exec('UPDATE sessions SET ended=? WHERE id=?', now, info.session);
      ws.serializeAttachment({ ...info, saved: now });
    }
    if (heard) this.line(ws, info).read(heard.readings, heard.sound);
    else this.line(ws, info).push(message);
  }

  webSocketClose(ws) { this.closed(ws); }
  webSocketError(ws) { this.closed(ws); }
  closed(ws) {
    const info = ws.deserializeAttachment();
    if (info?.kind === 'phone') return this.endPhone(ws);
    try { ws.close(1000); } catch { /* Already closed. */ }
    if (info?.kind === 'listen' && !this.listeners(info.username).some(l => l !== ws && l.readyState === 1)) {
      for (const phone of this.phones(info.username)) this.tell(phone, { type: 'listening', on: false });
    }
  }

  /** Close phones that vanished without saying goodbye, such as when a battery dies. */
  livePhones() {
    return this.ctx.getWebSockets().filter(ws => {
      const info = ws.deserializeAttachment();
      if (info?.kind !== 'phone' || info.done || ws.readyState !== 1) return false;
      const seen = Math.max(info.opened, this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0);
      if (Date.now() - seen < PING_TIMEOUT) return true;
      this.endPhone(ws, 4000, 'Connection lost', seen);
      return false;
    }).map(ws => ws.deserializeAttachment().username);
  }

  // --- Dashboard -------------------------------------------------------------

  member(operator, username) {
    const person = this.store.one('SELECT username,name,role,department FROM employees WHERE username=? AND (? IS NULL OR department=?)',
      String(username ?? ''), operator.department, operator.department);
    if (!person) throw new Problem('Employee not found.', 404);
    return person;
  }

  async openListener(request, origin) {
    // Browsers cannot add headers to a socket, so the token travels as a subprotocol and stays out of the URL.
    if (!origin) throw new Problem('Not allowed.', 403);
    const offered = (request.headers.get('Sec-WebSocket-Protocol') ?? '').split(',').map(s => s.trim());
    const pick = prefix => offered.find(p => p.startsWith(prefix))?.slice(prefix.length) ?? '';
    const operator = await this.who('operator', pick('token.'));
    const person = this.member(operator, pick('employee.'));
    if (!this.livePhones().includes(person.username)) throw new Problem('Employee is offline.', 409);
    // The same person listening in two windows would hear everything twice.
    for (const old of this.listeners(person.username)) {
      if (this.ctx.getTags(old).includes('operator:' + operator.login)) old.close(4003, 'Listening in another window');
    }
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server, ['listen:' + person.username, 'operator:' + operator.login]);
    server.serializeAttachment({ kind: 'listen', username: person.username });
    this.tell(server, { type: 'state', state: 'Waiting for speech' });
    for (const phone of this.phones(person.username)) this.tell(phone, { type: 'listening', on: true });
    this.store.log(operator.login, `Listened to ${person.username}`);
    return new Response(null, { status: 101, webSocket: client, headers: { 'Sec-WebSocket-Protocol': 'turnwise' } });
  }

  async dashboard(action, data, token, address) {
    if (action === 'import') return this.importAll(data, token);
    if (action === 'login') {
      const id = String(data.login ?? '').trim().toLowerCase().slice(0, 40);
      const record = this.store.one('SELECT * FROM operators WHERE login=?', id);
      const key = await this.signIn('operator', id, data.password, address, record);
      this.store.log(id, 'Signed in');
      return { token: key, access: record.department ? 'manager' : 'admin', department: record.department };
    }
    const me = await this.who('operator', token);
    if (action === 'logout') {
      this.ctx.storage.sql.exec('DELETE FROM tokens WHERE hash=?', me.hash);
      return {};
    }
    if (action === 'presence') {
      const online = new Set(this.livePhones());
      return { online: this.store.all('SELECT username FROM employees WHERE ? IS NULL OR department=?', me.department, me.department)
        .map(p => p.username).filter(u => online.has(u)) };
    }
    if (action === 'report') {
      const day = data.day || this.store.now().day;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(day))) throw new Problem('Check the date.');
      const report = this.store.report(day, me.department);
      const name = k => RULES[k]?.title ?? k;
      for (const p of report.people) p.top = { good: p.top.good.map(name), improve: p.top.improve.map(name) };
      return report;
    }
    if (action === 'person') {
      const person = this.member(me, data.username);
      const day = /^\d{4}-\d{2}-\d{2}$/.test(data.day ?? '') ? data.day : this.store.now().day;
      return { ...person, day, minutes: this.store.minutes(person.username, day), events: this.store.events(person.username, day, RULES, me.department) };
    }
    if (action === 'decide') {
      const event = this.store.one('SELECT id,username,rule FROM events WHERE id=? AND (? IS NULL OR department=?)', Number(data.id), me.department, me.department);
      if (!event || !['removed', 'kept'].includes(data.status)) throw new Problem('Score not found.', 404);
      this.ctx.storage.sql.exec('UPDATE events SET status=? WHERE id=?', data.status, event.id);
      this.store.log(me.login, `${data.status === 'removed' ? 'Removed' : 'Kept'} "${RULES[event.rule]?.title ?? event.rule}" for ${event.username}`);
      return {};
    }
    if (me.department) throw new Problem('Only an administrator can do this.', 403);
    return this.admin(action, data, me);
  }

  async admin(action, data, me) {
    const sql = this.ctx.storage.sql;
    const username = String(data.username ?? '').trim().toLowerCase();
    const strong = p => typeof p === 'string' && p.length >= 12 && p.length <= 128;
    if (action === 'create' || action === 'edit') {
      const name = String(data.name ?? '').trim();
      if (!/^[a-z0-9._-]{2,40}$/.test(username) || !name || name.length > 80
        || !DEPARTMENTS.includes(data.role) || !DEPARTMENTS.includes(data.department)) throw new Problem('Check the ID, name, department and role.');
      if ((action === 'create' || data.password) && !strong(data.password)) throw new Problem('Use a passphrase of 12–128 characters.');
      const secret = data.password ? await newVerifier(data.password) : null;
      const exists = this.store.one('SELECT 1 FROM employees WHERE username=?', username);
      if (action === 'create') {
        if (exists) throw new Problem('That employee ID already exists.', 409);
        sql.exec('INSERT INTO employees(username,name,role,department,salt,verifier) VALUES(?,?,?,?,?,?)',
          username, name, data.role, data.department, secret.salt, secret.verifier);
      } else {
        if (!exists) throw new Problem('Employee not found.', 404);
        sql.exec('UPDATE employees SET name=?,role=?,department=? WHERE username=?', name, data.role, data.department, username);
        if (secret) sql.exec('UPDATE employees SET salt=?,verifier=? WHERE username=?', secret.salt, secret.verifier, username);
        this.revoke('employee', username);
      }
      this.store.log(me.login, `${action === 'create' ? 'Added' : 'Edited'} ${username}`);
      return {};
    }
    if (action === 'disable' || action === 'enable') {
      this.member(me, username);
      sql.exec('UPDATE employees SET disabled=? WHERE username=?', action === 'disable' ? 1 : 0, username);
      this.revoke('employee', username);
      this.store.log(me.login, `${action === 'disable' ? 'Turned off' : 'Turned on'} access for ${username}`);
      return {};
    }
    if (action === 'password') {
      const login = String(data.login ?? '');
      if (!this.store.one('SELECT 1 FROM operators WHERE login=?', login)) throw new Problem('Account not found.', 404);
      if (!strong(data.password)) throw new Problem('Use a passphrase of 12–128 characters.');
      const secret = await newVerifier(data.password);
      sql.exec('UPDATE operators SET salt=?,verifier=? WHERE login=?', secret.salt, secret.verifier, login);
      this.store.log(me.login, `Changed the password for ${login}`);
      this.revoke('operator', login);
      return {};
    }
    if (action === 'settings') {
      return {
        books: this.store.all('SELECT id,name,pages,ready,(SELECT count(*) FROM parts WHERE book=books.id) AS passages FROM books ORDER BY id DESC'),
        operators: this.store.all('SELECT login FROM operators ORDER BY login').map(o => o.login),
        activity: this.store.all('SELECT at,who,action FROM audit ORDER BY id DESC LIMIT 60'),
        used: Math.round(this.store.used()), cap: this.models.cap, stopped: !this.models.open(),
      };
    }
    if (action === 'book-start') {
      const name = String(data.name ?? '').trim();
      if (!name || name.length > 200) throw new Problem('Check the file name.');
      const old = this.store.one('SELECT id,ready FROM books WHERE name=?', name);
      if (old?.ready) throw new Problem('A book with this name is already in the library.', 409);
      if (old) this.dropBook(old.id);
      return this.store.one('INSERT INTO books(name,pages) VALUES(?,?) RETURNING id', name, Math.max(1, Math.trunc(Number(data.pages)) || 1));
    }
    if (action === 'book-parts') {
      const book = Number(data.book), parts = data.parts;
      if (!this.store.one('SELECT 1 FROM books WHERE id=? AND ready=0', book)) throw new Problem('Upload the book again.', 404);
      if (!Array.isArray(parts) || !parts.length || parts.length > 24
        || parts.some(p => typeof p?.location !== 'string' || p.location.length > 60 || typeof p?.passage !== 'string' || !p.passage || p.passage.length > 1600)) throw new Problem('Could not read this book.');
      if (this.store.one('SELECT count(*) AS n FROM parts').n + parts.length > MAX_PARTS) throw new Problem('The library is full. Remove a book first.');
      if (!this.models.open()) throw new Problem("Today's free AI allowance is used up. Try again after 5:30 AM.", 429);
      const vectors = await this.models.embed(parts.map(p => p.passage));
      parts.forEach((p, i) => sql.exec('INSERT INTO parts(book,location,passage,vector) VALUES(?,?,?,?)', book, p.location, p.passage, vectors[i].buffer));
      return {};
    }
    if (action === 'book-finish') {
      const book = this.store.one('SELECT id,name FROM books WHERE id=? AND EXISTS(SELECT 1 FROM parts WHERE book=books.id)', Number(data.book));
      if (!book) throw new Problem('Upload the book again.', 404);
      sql.exec('UPDATE books SET ready=1 WHERE id=?', book.id);
      this.store.log(me.login, `Added book ${book.name}`);
      return {};
    }
    if (action === 'book-remove') {
      const book = this.store.one('SELECT id,name FROM books WHERE id=?', Number(data.book));
      if (!book) throw new Problem('Book not found.', 404);
      this.dropBook(book.id);
      this.store.log(me.login, `Removed book ${book.name}`);
      return {};
    }
    throw new Problem('Unknown address.', 404);
  }

  dropBook(id) {
    this.ctx.storage.sql.exec('DELETE FROM parts WHERE book=?', id);
    this.ctx.storage.sql.exec('DELETE FROM books WHERE id=?', id);
  }

  /** One-time move from the Mac. Works only with the deploy secret and only while no accounts exist. */
  async importAll(data, token) {
    const key = this.env.SETUP_KEY;
    if (!key || await digest(token) !== await digest(key) || this.store.one('SELECT 1 FROM operators')) throw new Problem('Not allowed.', 403);
    this.ctx.storage.transactionSync(() => {
      const sql = this.ctx.storage.sql;
      for (const o of data.operators) sql.exec('INSERT INTO operators VALUES(?,?,?,?)', o.login, o.department, o.salt, o.verifier);
      for (const e of data.employees) sql.exec('INSERT INTO employees VALUES(?,?,?,?,?,?,?)', e.username, e.name, e.role, e.department, e.salt, e.verifier, e.disabled);
      for (const e of data.events) sql.exec('INSERT INTO events(review,username,department,day,time,rule,grp,points,citation) VALUES(?,?,?,?,?,?,?,?,?)',
        e.review, e.username, e.department, e.day, e.time, e.rule, e.group, e.points, e.citation ? JSON.stringify(e.citation) : null);
      this.store.log('setup', 'Moved accounts from the Mac');
    });
    const books = [];
    for (const { name, pages, parts } of data.books ?? []) {
      const vectors = [];
      for (let i = 0; i < parts.length; i += 16) vectors.push(...await this.models.embed(parts.slice(i, i + 16).map(p => p.passage)));
      const { id } = this.store.one('INSERT INTO books(name,pages,ready) VALUES(?,?,1) RETURNING id', name, pages);
      parts.forEach((p, i) => this.ctx.storage.sql.exec('INSERT INTO parts(book,location,passage,vector) VALUES(?,?,?,?)', id, p.location, p.passage, vectors[i].buffer));
      books.push(name);
    }
    return { employees: data.employees.length, operators: data.operators.length, events: data.events.length, books };
  }
}
