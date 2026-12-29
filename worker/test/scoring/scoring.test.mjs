// Points must count for the whole session, whether or not anyone is listening. Real server, stand-in AI.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto as crypto } from 'node:crypto';

const BASE = process.env.BASE, KEY = process.env.SETUP_KEY, PASS = 'local-test-only-1234';
const hex = b => Buffer.from(b).toString('hex'), sleep = ms => new Promise(r => setTimeout(r, ms));
const post = async (path, body, token = '') => (await fetch(BASE + path, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token } })).json();
const open = [];
const socket = (path, headers, protocols) => new Promise((resolve, reject) => {
  const ws = new WebSocket(BASE.replace('http', 'ws') + path, { headers, protocols });
  open.push(ws);
  ws.onopen = () => resolve(ws); ws.onerror = () => reject(new Error('refused'));
});
const clip = (phrase, broken = 0) => { const a = Int16Array.from({ length: 40000 }, (_, i) => 4000 * Math.sin(i / 5)); a[0] = phrase; a[1] = broken; return a.buffer; };
const PEOPLE = [['listened', 'Sales'], ['alone', 'Sales'], ['pauses', 'Sales'], ['switched', 'Sales'], ['broken', 'Sales'], ['ended', 'Sales'], ['private', 'Sales'], ['texted', 'Sales'], ['junk', 'Sales'], ['retry', 'Support']];
let admin;

before(async () => {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(PASS), 'PBKDF2', false, ['deriveBits']);
  const s = { salt: hex(salt), verifier: hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 100000 }, key, 256)) };
  await post('/api/import', { operators: [{ login: 'admin', department: null, ...s }], events: [],
    employees: PEOPLE.map(([username, role]) => ({ username, name: username, role, department: role, disabled: 0, ...s })) }, KEY);
  admin = (await post('/api/login', { login: 'admin', password: PASS })).token;
});
after(() => open.forEach(ws => ws.close()));
const phone = async who => socket('/v1/live', { Authorization: 'Bearer ' + (await post('/v1/login', { username: who, password: PASS })).token });
const listen = who => socket('/api/listen', { Origin: BASE }, ['turnwise', 'token.' + admin, 'employee.' + who]);
const total = async who => (await post('/api/person', { username: who }, admin)).events.reduce((n, e) => n + e.points, 0);
const reaches = async (who, points, ms = 16000) => { const end = Date.now() + ms; let now; do { now = await total(who); if (now === points) return; await sleep(200); } while (Date.now() < end); assert.equal(now, points); };

test('points count for the whole session', { concurrency: true }, async t => { await Promise.all([
  t.test('while someone listens', async () => { const p = await phone('listened'), l = await listen('listened'); p.send(clip(0)); await reaches('listened', 5); l.close(); p.close(); }),
  t.test('when nobody ever listens', async () => { const p = await phone('alone'); p.send(clip(0)); await reaches('alone', 5); p.close(); }),
  t.test('after long silences with nobody listening', async () => { const p = await phone('pauses'); await sleep(13000); p.send(clip(1)); p.send(clip(0)); await reaches('pauses', 5); p.close(); }),
  t.test('after the listener leaves', async () => { const p = await phone('switched'), l = await listen('switched'); p.send(clip(1)); await sleep(1500); l.close(); await sleep(500); p.send(clip(0)); await reaches('switched', 5); p.close(); }),
  t.test('when one of the two speech readings fails', async () => { const p = await phone('broken'); p.send(clip(0, 1)); await reaches('broken', 5); p.close(); }),
  t.test('when the employee ends the session straight after speaking', async () => { const p = await phone('ended'); p.send(clip(0)); await sleep(100); p.close(); await reaches('ended', 5); }),
  t.test('when the first scoring attempt fails', async () => { const p = await phone('retry'); p.send(clip(0)); await reaches('retry', 5, 25000); p.close(); }),
  t.test('when the phone sends text instead of sound', async () => { const p = await phone('texted'); p.send(JSON.stringify({ type: 'text', readings: ['I can see why that delay is frustrating'], sound: 2.5 })); await reaches('texted', 5); p.close(); }),
  t.test('but not for broken or private text', async () => { const p = await phone('junk'); for (const m of ['{', 'null', '[]', JSON.stringify({ type: 'text', readings: [5], sound: 2 }), JSON.stringify({ type: 'text', readings: ['x'.repeat(3000)], sound: 2 }), JSON.stringify({ type: 'text', readings: ['I can see why that delay is frustrating, my family said'], sound: 2.5 })]) p.send(m); await sleep(5000); assert.equal(await total('junk'), 0); assert.equal(p.readyState, 1); p.close(); }),
  t.test('but never for private speech', async () => { const p = await phone('private'); p.send(clip(2)); await sleep(14000); assert.equal(await total('private'), 0); p.close(); }),
]); });
