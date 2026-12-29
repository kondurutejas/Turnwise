// Privacy decisions with scripted models. No network and no AI cost.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Line } from '../src/line.js';
import { hasSpeech, covers, label, json, wav, Models, LimitReached } from '../src/ai.js';
import { guard } from '../src/guard.js';
import { Echo } from '../src/echo.js';

const loud = n => new Int16Array(16000).fill(1).map((_, i) => 4000 * Math.sin(i / 5) + n).buffer;
const quiet = new Int16Array(16000).fill(3).buffer;

function setup(script, options = {}) {
  const log = [], asked = [];
  let n = 0;
  const models = {
    open: () => options.open ?? true,
    listen: () => {
      const s = script[n++], ready = new Promise(r => setTimeout(r, s.wait ?? 0));
      const read = text => async () => { await ready; if (s.fail) throw s.fail; return { english: true, sure: s.sure, complete: !s.partial, text, readings: text ? [text] : [] }; };
      return { quick: s.quick === undefined ? null : read(s.quick), full: read(s.text) };
    },
    classify: async (readings, earlier) => { asked.push({ readings, earlier }); const f = options.classify; return f ? f(readings, earlier) : script.find(s => s.text === readings[0] || (s.label === 'PRIVATE' && s.text && readings[0].includes(s.text)))?.label ?? options.joined ?? 'UNCERTAIN'; },
  };
  const line = new Line(models, {
    live: options.live ?? (() => true), state: s => log.push(['state', s]), audio: pcm => log.push(['audio', new Int16Array(pcm)[0]]), cut: () => log.push(['cut']),
    score: s => log.push(['score', s]), notice: s => log.push(['notice', s]),
  });
  return { line, log, asked, played: () => log.filter(l => l[0] === 'audio').map(l => l[1]) };
}
const run = async (s, blocks) => { blocks.forEach(b => s.line.push(b)); await s.line.tail; clearTimeout(s.line.timer); };

test('work passes in capture order even when transcripts arrive out of order', async () => {
  const s = setup([{ text: 'a', label: 'WORK', wait: 60 }, { text: 'b', label: 'WORK', wait: 5 }, { text: 'c', label: 'WORK' }]);
  await run(s, [loud(1), loud(2), loud(3)]);
  assert.deepEqual(s.played(), [1, 2, 3]);
});
test('private speech is withheld, cuts queued audio and clears context', async () => {
  const s = setup([{ text: 'invoice sent', label: 'WORK' }, { text: 'private thing', label: 'PRIVATE' }, { text: 'ok', label: 'UNCERTAIN' }, { text: 'order two', label: 'WORK' }], { joined: 'WORK' });
  await run(s, [loud(1), loud(2), loud(3), loud(4)]);
  assert.ok(!s.played().includes(2));
  assert.ok(s.log.some(l => l[0] === 'cut'));
  const after = s.asked.findLast(a => a.readings[0] === 'ok'); // The first may be an early guess; the last one decides.
  assert.deepEqual(after.earlier, { work: [], personal: ['private thing'] });
});
test('an unclear opening is released only once the whole phrase is clearly work', async () => {
  const yes = setup([{ text: 'hello', label: 'UNCERTAIN' }, { text: 'your refund', label: 'WORK' }], { joined: 'WORK' });
  await run(yes, [loud(1), loud(2)]);
  assert.deepEqual(yes.played(), [1, 2]);
  const no = setup([{ text: 'hello', label: 'UNCERTAIN' }, { text: 'your refund', label: 'WORK' }], { joined: 'UNCERTAIN' });
  await run(no, [loud(1), loud(2)]);
  assert.deepEqual(no.played(), [2]);
  const priv = setup([{ text: 'hello', label: 'UNCERTAIN' }, { text: 'your refund', label: 'WORK' }], { joined: 'PRIVATE' });
  await run(priv, [loud(1), loud(2)]);
  assert.deepEqual(priv.played(), []);
});
test('unclear speech alone never plays', async () => {
  const s = setup([{ text: 'x', label: 'UNCERTAIN' }, { text: '', label: 'WORK' }]);
  await run(s, [loud(1), loud(2)]);
  assert.deepEqual(s.played(), []);
});
test('speech that was only partly transcribed never plays', async () => {
  const s = setup([{ text: 'send the invoice', label: 'WORK', partial: true }, { text: 'hm', label: 'UNCERTAIN', partial: true }, { text: 'order two', label: 'WORK' }], { joined: 'WORK' });
  await run(s, [loud(1), loud(2), loud(3)]);
  assert.deepEqual(s.played(), [3]);
  assert.equal(covers('Post the exam schedule', 3.4), true);
  assert.equal(covers('Post exam', 3.4), false);
  assert.equal(covers('రిఫండ్ అభ్యర్థన పంపండి', 1.6), true);
  assert.equal(covers('invoice', 0.6), true);
});
test('a doubtful quick reading gets a second opinion, a surely private one is final', async () => {
  const s = setup([{ quick: 'garbled', text: 'refund request', label: 'WORK' }, { quick: 'family news', text: 'refund request', sure: true }], {
    classify: async ([text]) => ({ 'refund request': 'WORK', 'family news': 'PRIVATE' })[text] ?? 'UNCERTAIN' });
  await run(s, [loud(1), loud(2)]);
  assert.deepEqual(s.played(), [1]);
});
test('model errors withhold audio and later speech recovers', async () => {
  const s = setup([{ text: 'a', fail: new Error('down') }, { text: 'b', label: 'WORK' }]);
  await run(s, [loud(1), loud(2)]);
  assert.deepEqual(s.played(), [2]);
});
test('daily limit withholds audio and tells the employee', async () => {
  const s = setup([], { open: false });
  await run(s, [loud(1)]);
  assert.deepEqual(s.played(), []);
  assert.ok(s.log.some(l => l[0] === 'notice'));
  const t = setup([{ text: 'a', fail: new LimitReached() }]);
  await run(t, [loud(1)]);
  assert.ok(t.log.some(l => l[0] === 'notice'));
});
test('silence is never sent to a model', async () => {
  const s = setup([]);
  await run(s, [quiet]);
  assert.equal(s.asked.length, 0);
  assert.equal(hasSpeech(quiet), false);
  assert.equal(hasSpeech(loud(0)), true);
});
test('nothing plays after the session closes', async () => {
  const s = setup([{ text: 'a', label: 'WORK', wait: 30 }]);
  s.line.push(loud(1)); s.line.close(); await s.line.tail;
  assert.deepEqual(s.played(), []);
});
test('only cleared speech is scored', async () => {
  const s = setup([{ text: 'please send the invoice', label: 'WORK' }, { text: 'secret family news', label: 'PRIVATE' }]);
  await run(s, [loud(1), loud(2)]);
  s.line.close();
  assert.deepEqual(s.log.filter(l => l[0] === 'score'), [['score', 'please send the invoice']]);
});
test('speech still being checked when the session ends earns points but never plays', async () => {
  const s = setup([{ text: 'please send the invoice', label: 'WORK', wait: 30 }, { text: 'secret family news', label: 'PRIVATE', wait: 30 }]);
  s.line.push(loud(1)); s.line.push(loud(2));
  s.line.close(); s.line.push(loud(3));
  await s.line.tail;
  assert.deepEqual(s.log, [['score', 'please send the invoice']]);
});
test('speech that is ready too late to play still earns points', async t => {
  const s = setup([{ text: 'please send the invoice', label: 'WORK', wait: 5 }]);
  const real = Date.now, start = real();
  t.after(() => { Date.now = real; });
  s.line.push(loud(1));
  Date.now = () => start + 11000;
  await s.line.tail; s.line.close();
  assert.deepEqual(s.played(), []);
  assert.deepEqual(s.log.filter(l => l[0] === 'score'), [['score', 'please send the invoice']]);
});
test('speech read only once because a reading failed earns points but never plays', async () => {
  const run = async (model, input) => {
    if (/whisper/.test(model)) { if (!input.language) throw new Error('busy'); return { text: 'please send the invoice now' }; }
    return { choices: [{ finish_reason: 'stop', message: { content: 'WORK' } }] };
  };
  const log = [];
  const line = new Line(new Models({ run }, { used: () => 0, spend() {} }, 9000), { live: () => false, state() {}, cut() {}, notice() {}, audio: () => log.push('audio'), score: s => log.push(s) });
  line.push(loud(1)); line.close(); await line.tail;
  assert.deepEqual(log, ['please send the invoice now']);
});
test('speech from before anyone listened is checked together, scored, and never played', async () => {
  let live = false;
  const s = setup([{ text: 'please send the invoice', label: 'WORK' }, { text: 'refund approved', label: 'WORK' }], { live: () => live });
  s.line.push(loud(1)); s.line.push(loud(2)); s.line.push(loud(3));
  assert.equal(s.line.waiting, 0);
  live = true;
  s.line.push(loud(4));
  await s.line.tail; s.line.close();
  assert.deepEqual(s.played(), [4]);
  assert.deepEqual(s.log.filter(l => l[0] === 'score'), [['score', 'please send the invoice. refund approved']]);
});
test('live speech moves to the cheaper reader once much of the allowance is used', async () => {
  let used = 0; const asked = [];
  const run = async model => { asked.push(model.split('/').pop()); return { text: 'hello there my friend', results: { channels: [{ alternatives: [{ transcript: 'hello there my friend', confidence: 0.99 }] }] } }; };
  const models = new Models({ run }, { used: () => used, spend() {} }, 9000);
  await models.listen(loud(1), true, true).full();
  assert.ok(asked.includes('nova-3'));
  asked.length = 0; used = 7300;
  assert.equal(models.listen(loud(1), true, true).quick, null);
  assert.ok(!asked.includes('nova-3'));
});
test('text read on the phone is screened, scored and never played', async () => {
  const s = setup([{ text: 'please send the invoice', label: 'WORK' }, { text: 'secret family news', label: 'PRIVATE' }]);
  s.line.read(['please send the invoice'], 2);
  s.line.read(['secret family news'], 2);
  s.line.read(['please send the invoice'], 20); // Far too few words for 20 seconds: most went unread.
  s.line.close(); await s.line.tail;
  assert.deepEqual(s.played(), []);
  assert.deepEqual(s.log.filter(l => l[0] === 'score'), [['score', 'please send the invoice']]);
});
test('word guard blocks family speech in every script', () => {
  for (const text of ['My wife needs a blood test', 'మా వైఫ్ నా భార్య కి టెస్ట్', 'Refund it. Our daughter wants a puppy', 'రేపు నా భార్యకు రక్త పరీక్ష ఉంది', 'मेरी बेटी'])
    assert.equal(guard(text), 'PRIVATE', text);
  for (const text of ['Please refund the duplicate payment', 'కస్టమర్ రిఫండ్ చేయండి', 'Update the admissions register']) assert.equal(guard(text), null, text);
});
test('unreadable replies never clear audio', () => {
  assert.equal(label('I think so'), 'UNCERTAIN');
  assert.equal(label(null), 'UNCERTAIN');
  assert.deepEqual(json('no json'), {});
  assert.deepEqual(json('```json\n{"events":[]}\n```'), { events: [] });
  assert.equal(wav(loud(1)).length, 32044);
});
test('the neuron cap stops calls and can never exceed the free allowance', async () => {
  let used = 0;
  const store = { used: () => used, spend: n => { used += n; } };
  const models = new Models({ run: async () => ({ usage: { neurons: 6 }, choices: [{ finish_reason: 'stop', message: { content: 'WORK' } }] }) }, store, 10);
  assert.equal(await models.classify(['invoice']), 'WORK');
  assert.equal(await models.classify(['invoice']), 'WORK');
  await assert.rejects(models.classify(['invoice']), LimitReached);
  assert.equal(new Models({}, store, 999999).cap, 10000);
});
test('deductions need a real quote from a book', async () => {
  const store = { used: () => 0, spend() {}, one: () => ({}) };
  const replies = [{ events: [{ rule: 'impatience', quote: 'I told you twice' }] }, { source: '1', principle: 'This sentence is not in the book at all.', improvement: '' }];
  const models = new Models({}, store, 100);
  models.chat = async () => JSON.stringify(replies.shift());
  models.embed = async () => [new Float32Array(4)];
  models.search = () => [{ name: 'Guide.pdf', location: 'PDF page 2', passage: 'Never count repetitions aloud. Try a new example.' }];
  assert.deepEqual(await models.score('Sales', 'I told you twice already'), []);
  replies.push({ events: [{ rule: 'impatience', quote: 'I told you twice' }] }, { source: '1', principle: 'Never count repetitions aloud.', improvement: 'Try a new example.' });
  const [event] = await models.score('Sales', 'I told you twice already');
  assert.equal(event.points, -3);
  assert.equal(event.citation.location, 'PDF page 2');
  replies.push({ events: [{ rule: 'empathy', quote: 'words never said' }, { rule: 'made-up', quote: 'I told you twice' }] });
  assert.deepEqual(await models.score('Sales', 'I told you twice already'), []);
});

// Speech-like sound: noise shaped by changing resonances. Every seed is a different "sentence".
function voice(seed, seconds = 2) {
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5, out = new Int16Array(16000 * seconds);
  let a = 0, b = 0, w = 0.2;
  for (let i = 0; i < out.length; i++) {
    if (i % 1600 === 0) w = 0.12 + (rnd() + 0.5) * 0.5;
    const y = rnd() * 3000 + 1.9 * Math.cos(w) * a - 0.92 * b;
    b = a; a = y; out[i] = Math.max(-32000, Math.min(32000, y));
  }
  return out;
}
/** Quieter, 90 ms late, with two reflections and room noise. */
function overSpeaker(s) {
  const out = new Int16Array(s.length), noise = voice(99, s.length / 16000);
  for (let i = 0; i < s.length; i++) out[i] = 0.2 * (s[i - 1440] ?? 0) + 0.08 * (s[i - 2300] ?? 0) + 0.05 * (s[i - 4100] ?? 0) + noise[i] * 0.02;
  return out;
}

test('an echo is recognised, other speech is not, and it is forgotten after 30 seconds', () => {
  const echo = new Echo(), first = voice(5);
  echo.played(first.buffer, 1000);
  assert.ok(echo.is(overSpeaker(first).buffer, 5000));
  for (const seed of [6, 7, 8, 9]) assert.ok(!echo.is(voice(seed).buffer, 5000));
  assert.ok(!echo.is(overSpeaker(first).buffer, 40000));
});
test('speech played by the dashboard and heard again by the phone plays once', async () => {
  const s = setup([{ text: 'order one', quick: 'order one', label: 'WORK' }, { text: 'order two', quick: 'order two', label: 'WORK' }]);
  const first = voice(5);
  await run(s, [first.buffer]);
  await run(s, [overSpeaker(first).buffer]);
  await run(s, [voice(6).buffer]);
  assert.equal(s.played().length, 2);
  assert.ok(s.log.some(l => /Echo removed/.test(l[1])));
});
test('an early judgement does not survive private speech just before it', async () => {
  // "by tomorrow" is only work after work. Here a private sentence comes in between.
  const s = setup([{ text: 'invoice sent', quick: 'invoice sent' }, { text: 'my secret', quick: 'my secret', wait: 40 }, { text: 'by tomorrow', quick: 'by tomorrow' }],
    { classify: ([t], earlier) => t === 'invoice sent' ? 'WORK' : t === 'my secret' ? 'PRIVATE' : earlier?.work.length ? 'WORK' : 'UNCERTAIN' });
  await run(s, [voice(5).buffer]);
  await run(s, [voice(6).buffer, voice(7).buffer]);
  assert.equal(s.played().length, 1);
});

test('a piece after a pause is read together with the work words before it', async () => {
  const s = setup([{ text: 'the server is down', quick: 'the server is down' }, { text: 'since morning', quick: 'since morning' }],
    { classify: ([t]) => t === 'since morning' ? 'PRIVATE' : 'WORK' });
  await run(s, [voice(5).buffer]);
  await run(s, [voice(6).buffer]);
  assert.equal(s.played().length, 2);
});
test('private speech broken by pauses stays private, even after work', async () => {
  const texts = ['invoice sent', 'my daughter', 'got low marks', 'in her exam', 'send the order'];
  const s = setup(texts.map(text => ({ text, quick: text })), { classify: ([t], c) =>
    /daughter/.test(t) ? 'PRIVATE' : /invoice|order/.test(t) ? 'WORK' : c?.personal?.length ? 'PRIVATE' : 'WORK' });
  for (let i = 0; i < 5; i++) await run(s, [voice(5 + i).buffer]);
  assert.equal(s.played().length, 2);
});

test('without the fast reader, an early judgement does not survive private speech either', async () => {
  const s = setup([{ text: 'family thing', label: 'PRIVATE', wait: 60 }, { text: 'and then' }], {
    classify: (readings, earlier) => readings[0] === 'family thing' ? 'PRIVATE' : earlier?.personal.length || !earlier ? 'PRIVATE' : 'WORK',
  });
  await run(s, [loud(1), loud(2)]);
  assert.ok(s.asked.some(a => a.readings[0] === 'and then' && !a.earlier.personal.length), 'judged early, before the private words were known');
  assert.deepEqual(s.played(), []);
});
test('without the fast reader, judging starts while an earlier phrase is still being read', async () => {
  const s = setup([{ text: 'a', label: 'WORK', wait: 80 }, { text: 'b', label: 'WORK' }]);
  await run(s, [loud(1), loud(2)]);
  assert.equal(s.asked[0].readings[0], 'b');
  assert.deepEqual(s.played(), [1, 2]);
});
test('speech cost is counted once, using the real cost when it is reported', async () => {
  let used = 0;
  const store = { used: () => used, spend: n => { used += n; } };
  await new Models({ run: async () => ({ text: 'hello there', meta: { neurons: 2 } }) }, store, 9000).whisper('', 3, {});
  assert.ok(Math.abs(used - 2) < 1e-9);
  used = 0;
  await new Models({ run: async () => ({ text: 'hello there' }) }, store, 9000).whisper('', 60, {});
  assert.ok(Math.abs(used - 46.63) < 1e-9);
});
test('a stalled live reading is asked again, up to three times, and the first reply wins', async () => {
  let calls = 0;
  const models = new Models({ run: () => ++calls < 3 ? new Promise(() => {}) : Promise.resolve({ text: 'third' }) }, { used: () => 0, spend() {} }, 9000);
  assert.equal((await models.whisper('', 1, {}, true)).text, 'third');
  assert.equal(calls, 3);
});

test('a doubtful private reading needs the Telugu reading, which must be work alone and together', async () => {
  const talk = (te, labels) => setup([{ quick: 'misheard', text: te }], { classify: readings => labels[readings.join('+')] ?? 'PRIVATE' });
  const both = s => { const m = s.line.models, listen = m.listen; m.listen = () => { const h = listen(), full = h.full; h.full = async () => { const f = await full(); return { ...f, readings: ['misheard', ...f.readings] }; }; return h; }; return s; };
  const ok = both(talk('website', { website: 'WORK', 'misheard+website': 'WORK' }));
  await run(ok, [loud(1)]);
  assert.deepEqual(ok.played(), [1]);
  for (const labels of [{ website: 'WORK' }, { 'misheard+website': 'WORK' }, { website: 'WORK', 'misheard+website': 'UNCERTAIN' }]) {
    const no = both(talk('website', labels));
    await run(no, [loud(1)]);
    assert.deepEqual(no.played(), []);
    assert.equal(no.line.personal.length, 1);
  }
  const family = setup([{ quick: 'my wife called', text: 'website' }], { classify: r => r[0] === 'website' ? 'WORK' : 'PRIVATE' });
  await run(family, [loud(1)]);
  assert.deepEqual(family.played(), []);
});
