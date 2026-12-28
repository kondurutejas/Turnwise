// All persistent data. No audio and no transcripts are ever written here.
export const DEPARTMENTS = ['Sales', 'Support', 'Engineering'];
export const GROUPS = ['Positive', 'Issues', 'Technical savviness'];

const SCHEMA = `
CREATE TABLE IF NOT EXISTS employees (username TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL,
  department TEXT NOT NULL, salt TEXT NOT NULL, verifier TEXT NOT NULL, disabled INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS operators (login TEXT PRIMARY KEY, department TEXT, salt TEXT NOT NULL, verifier TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS tokens (hash TEXT PRIMARY KEY, kind TEXT NOT NULL, who TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS attempts (key TEXT NOT NULL, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (id INTEGER PRIMARY KEY, username TEXT NOT NULL, day TEXT NOT NULL,
  started INTEGER NOT NULL, ended INTEGER);
CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY, review TEXT NOT NULL, username TEXT NOT NULL,
  department TEXT NOT NULL, day TEXT NOT NULL, time TEXT NOT NULL, rule TEXT NOT NULL, grp TEXT NOT NULL,
  points INTEGER NOT NULL, citation TEXT, status TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS events_day ON events(day, username);
CREATE INDEX IF NOT EXISTS sessions_day ON sessions(day, username);
CREATE TABLE IF NOT EXISTS usage (day TEXT PRIMARY KEY, neurons REAL NOT NULL);
CREATE TABLE IF NOT EXISTS audit (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, who TEXT NOT NULL, action TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS books (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, pages INTEGER NOT NULL, ready INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS parts (id INTEGER PRIMARY KEY, book INTEGER NOT NULL, location TEXT NOT NULL,
  passage TEXT NOT NULL, vector BLOB NOT NULL);
CREATE INDEX IF NOT EXISTS parts_book ON parts(book);
`;

export class Store {
  constructor(sql, zone) {
    this.sql = sql;
    this.zone = zone;
    sql.exec(SCHEMA);
  }

  all(query, ...args) { return this.sql.exec(query, ...args).toArray(); }
  one(query, ...args) { return this.all(query, ...args)[0]; }

  /** Local calendar day and clock, so reports follow office time and not UTC. */
  now(at = Date.now()) {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
      timeZone: this.zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit',
    }).formatToParts(new Date(at)).map(p => [p.type, p.value]));
    return { day: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
  }

  week(day) {
    const end = Date.parse(day + 'T12:00:00Z');
    return [6, 5, 4, 3, 2, 1, 0].map(i => new Date(end - i * 86400000).toISOString().slice(0, 10));
  }

  log(who, action) {
    this.sql.exec('INSERT INTO audit(at,who,action) VALUES(?,?,?)', Date.now(), who, action);
    this.sql.exec('DELETE FROM audit WHERE id <= (SELECT max(id) FROM audit) - 500');
  }

  /** Neurons reset at 00:00 UTC, so this counter uses the UTC day. */
  used() {
    return this.one('SELECT neurons FROM usage WHERE day=?', new Date().toISOString().slice(0, 10))?.neurons ?? 0;
  }

  spend(neurons) {
    this.sql.exec('INSERT INTO usage VALUES(?,?) ON CONFLICT(day) DO UPDATE SET neurons=neurons+excluded.neurons',
      new Date().toISOString().slice(0, 10), neurons);
  }

  minutes(username, day) {
    const total = this.one('SELECT coalesce(sum(coalesce(ended,?)-started),0) AS ms FROM sessions WHERE username=? AND day=?',
      Date.now(), username, day).ms;
    return Math.round(total / 60000);
  }

  saveEvents(employee, events) {
    const { day, time } = this.now();
    const review = crypto.randomUUID();
    for (const e of events) {
      this.sql.exec('INSERT INTO events(review,username,department,day,time,rule,grp,points,citation) VALUES(?,?,?,?,?,?,?,?,?)',
        review, employee.username, employee.department, day, time, e.rule, e.group, e.points,
        e.citation ? JSON.stringify(e.citation) : null);
    }
  }

  /** What one employee sees about themself. */
  summary(employee, rules) {
    const { day } = this.now();
    const days = this.week(day);
    const events = this.events(employee.username, day, rules);
    const trend = days.map(d => ({ day: d, net: this.one(
      "SELECT coalesce(sum(points),0) AS n FROM events WHERE username=? AND day=? AND status<>'removed'", employee.username, d).n }));
    const scores = Object.fromEntries(GROUPS.map(g => [g,
      events.filter(e => e.group === g && e.status !== 'removed').reduce((n, e) => n + e.points, 0)]));
    return { username: employee.username, name: employee.name, role: employee.role, department: employee.department,
      day, minutes: this.minutes(employee.username, day), scores, events, trend };
  }

  events(username, day, rules, department = null) {
    return this.all(`SELECT id,time,rule,grp AS "group",points,citation,status FROM events
      WHERE username=? AND day=? AND (? IS NULL OR department=?) ORDER BY id DESC LIMIT 300`,
      username, day, department, department).map(e => ({ ...e,
        title: rules[e.rule]?.title ?? e.rule,
        practice: rules[e.rule]?.practice ?? '', example: rules[e.rule]?.example ?? '',
        citation: e.citation ? JSON.parse(e.citation) : null }));
  }

  report(day, department) {
    const days = this.week(day);
    const people = this.all(`SELECT username,name,role,department,disabled FROM employees
      WHERE ? IS NULL OR department=? ORDER BY name COLLATE NOCASE`, department, department)
      .map(p => ({ ...p, counts: Array(7).fill(0), points: [0, 0, 0], questioned: 0, minutes: this.minutes(p.username, day), top: { good: [], improve: [] } }));
    const index = new Map(people.map(p => [p.username, p]));
    for (const r of this.all(`SELECT username,day,count(DISTINCT review) AS n FROM events
      WHERE day>=? AND day<=? AND (? IS NULL OR department=?) GROUP BY username,day`, days[0], day, department, department)) {
      const person = index.get(r.username);
      if (person) person.counts[days.indexOf(r.day)] = r.n;
    }
    for (const r of this.all(`SELECT username,grp,rule,sum(CASE WHEN status='removed' THEN 0 ELSE points END) AS points,
      sum(status='questioned') AS questioned FROM events WHERE day=? AND (? IS NULL OR department=?)
      GROUP BY username,grp,rule ORDER BY abs(points) DESC`, day, department, department)) {
      const person = index.get(r.username);
      if (!person) continue;
      person.points[GROUPS.indexOf(r.grp)] += r.points;
      person.questioned += r.questioned;
      if (r.points > 0) person.top.good.push(r.rule);
      if (r.points < 0) person.top.improve.push(r.rule);
    }
    return { days, people, today: this.now().day };
  }
}
