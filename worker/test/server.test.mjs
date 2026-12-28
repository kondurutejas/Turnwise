// Runs against a local `wrangler dev` with an empty database. Start it with: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto as crypto } from 'node:crypto';

const BASE = process.env.BASE, KEY = process.env.SETUP_KEY;
const hex = b => Buffer.from(b).toString('hex');
async function secret(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  return { salt: hex(salt), verifier: hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 100000 }, key, 256)) };
}
async function post(path, body = {}, token = '', headers = {}) {
  const r = await fetch(BASE + path, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, ...headers } });
  return { status: r.status, ...(await r.json()) };
}
const PASS = 'local-test-only-1234';
const socket = (path, headers, protocols) => new Promise((resolve, reject) => {
  const ws = new WebSocket(BASE.replace('http', 'ws') + path, { headers, protocols });
  ws.binaryType = 'arraybuffer'; ws.inbox = [];
  ws.onmessage = e => ws.inbox.push(typeof e.data === 'string' && e.data !== 'pong' ? JSON.parse(e.data) : e.data);
  ws.onopen = () => resolve(ws); ws.onerror = () => reject(new Error('refused'));
});
const wait = async (check, ms = 5000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = check(); if (v) return v; await new Promise(r => setTimeout(r, 25)); } throw new Error('Timed out waiting'); };
const phone = token => socket('/v1/live', { Authorization: 'Bearer ' + token });
const listen = (token, who, origin = BASE) => socket('/api/listen', { Origin: origin }, ['turnwise', 'token.' + token, 'employee.' + who]);
let admin, sales, support, rahul;

test('setup works once, and only with the key', async () => {
  const s = await secret(PASS);
  const data = { operators: [['admin', null], ['manager.sales', 'Sales'], ['manager.support', 'Support']].map(([login, department]) => ({ login, department, ...s })),
    employees: [['rahul', 'Sales'], ['priya', 'Support']].map(([username, role]) => ({ username, name: username, role, department: role, disabled: 0, ...s })),
    events: [{ review: 'r1', username: 'rahul', department: 'Sales', day: '2026-12-26', time: '16:31', rule: 'ownership', group: 'Positive', points: 6 }] };
  assert.equal((await post('/api/import', data, 'wrong')).status, 403);
  assert.equal((await post('/api/import', data, KEY)).status, 200);
  assert.equal((await post('/api/import', data, KEY)).status, 403);
});
test('sign-in, roles and wrong passwords', async () => {
  admin = (await post('/api/login', { login: 'admin', password: PASS })).token;
  sales = (await post('/api/login', { login: 'manager.sales', password: PASS })).token;
  support = (await post('/api/login', { login: 'manager.support', password: PASS })).token;
  const r = await post('/v1/login', { username: 'Rahul', password: PASS });
  rahul = r.token;
  assert.equal(r.username, 'rahul');
  assert.equal(r.verifier, undefined);
  assert.equal((await post('/v1/login', { username: 'rahul', password: 'nope-nope-nope' })).status, 401);
  assert.equal((await post('/v1/today', {}, admin)).status, 401);
  assert.equal((await post('/api/report', {}, rahul)).status, 401);
  assert.equal((await post('/api/report')).status, 401);
  assert.equal((await post('/api/login', { login: 'admin', password: PASS }, '', { Origin: 'https://evil.example' })).status, 403);
});
test('managers see and control only their department', async () => {
  const report = await post('/api/report', { day: '2026-12-26' }, sales);
  assert.deepEqual(report.people.map(p => p.username), ['rahul']);
  assert.equal(report.people[0].points[0], 6);
  assert.deepEqual((await post('/api/report', {}, support)).people.map(p => p.username), ['priya']);
  assert.equal((await post('/api/person', { username: 'rahul' }, support)).status, 404);
  for (const path of ['settings', 'create', 'edit', 'disable', 'password', 'book-start']) assert.equal((await post('/api/' + path, {}, sales)).status, 403);
  await assert.rejects(listen(support, 'rahul'));
});
test('live socket: presence, employee is told, refusals, end', async () => {
  await assert.rejects(phone('0'.repeat(64)));
  await assert.rejects(phone(admin));
  await assert.rejects(listen(admin, 'rahul'), 'offline employee');
  const p = await phone(rahul);
  await wait(() => p.inbox.find(m => m.type === 'ready'));
  assert.deepEqual((await post('/api/presence', {}, admin)).online, ['rahul']);
  assert.deepEqual((await post('/api/presence', {}, support)).online, []);
  await assert.rejects(listen(admin, 'rahul', 'https://evil.example'));
  const l = await listen(admin, 'rahul');
  await wait(() => p.inbox.find(m => m.type === 'listening' && m.on));
  p.send('ping'); await wait(() => p.inbox.includes('pong'));
  l.close(); await wait(() => p.inbox.find(m => m.type === 'listening' && !m.on));
  const again = await phone(rahul);
  const closed = new Promise(r => { p.onclose = r; });
  await closed;
  again.close();
  await new Promise(r => setTimeout(r, 300));
  assert.deepEqual((await post('/api/presence', {}, admin)).online, []);
});
test('editing or disabling an employee signs them out', async () => {
  const p = await phone(rahul);
  const closed = new Promise(r => { p.onclose = r; });
  assert.equal((await post('/api/disable', { username: 'rahul' }, admin)).status, 200);
  assert.deepEqual((await post('/api/presence', {}, admin)).online, [], 'stops at once');
  await closed;
  assert.equal((await post('/v1/today', {}, rahul)).status, 401);
  assert.equal((await post('/v1/login', { username: 'rahul', password: PASS })).status, 401);
  await post('/api/enable', { username: 'rahul' }, admin);
  rahul = (await post('/v1/login', { username: 'rahul', password: PASS })).token;
  assert.ok(rahul);
  assert.equal((await post('/api/create', { username: 'x', name: 'X', role: 'Sales', department: 'Sales', password: 'short' }, admin)).status, 400);
  assert.equal((await post('/api/create', { username: 'asha', name: 'Asha', role: 'Sales', department: 'Sales', password: PASS }, admin)).status, 200);
  assert.equal((await post('/api/create', { username: 'asha', name: 'Asha', role: 'Sales', department: 'Sales', password: PASS }, admin)).status, 409);
});
test('scores can be questioned by their owner and removed by a manager', async () => {
  const event = (await post('/api/person', { username: 'rahul', day: '2026-12-26' }, sales)).events[0];
  const priya = (await post('/v1/login', { username: 'priya', password: PASS })).token;
  await post('/v1/question', { id: event.id }, priya);
  const status = async () => (await post('/api/person', { username: 'rahul', day: '2026-12-26' }, sales)).events[0].status;
  assert.equal(await status(), '');
  await post('/v1/question', { id: event.id }, rahul);
  assert.equal(await status(), 'questioned');
  assert.equal((await post('/api/decide', { id: event.id, status: 'removed' }, support)).status, 404);
  assert.equal((await post('/api/decide', { id: event.id, status: 'removed' }, sales)).status, 200);
  assert.equal((await post('/api/report', { day: '2026-12-26' }, sales)).people[0].points[0], 0);
});
test('changing a password signs that account out', async () => {
  assert.equal((await post('/api/password', { login: 'manager.support', password: 'another-test-pass-1' }, admin)).status, 200);
  assert.equal((await post('/api/report', {}, support)).status, 401);
});
test('repeated wrong passwords are blocked', async () => {
  const tries = await Promise.all(Array.from({ length: 14 }, () => post('/v1/login', { username: 'asha', password: 'wrong-wrong-wrong' })));
  assert.ok(tries.some(t => t.status === 429));
  assert.equal((await post('/v1/login', { username: 'asha', password: PASS })).status, 429);
});
test('dashboard pages carry a strict security policy', async () => {
  const r = await fetch(BASE + '/');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-security-policy'), /script-src 'self'/);
});
