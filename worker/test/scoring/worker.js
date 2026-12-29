// The real server with a stand-in AI, so points can be tested without using the free allowance.
// Unheard clips arrive joined together. The first samples of each 2.5 s clip say what was "spoken": [phrase, 1 = the first Whisper reading fails].
import worker from '../../src/index.js';
import { Hub } from '../../src/hub.js';

const PHRASES = ['I can see why that delay is frustrating', 'let me check the order status now', 'my family is going to the beach'];
let scoringFailures = 0;
const samples = async audio => {
  const bytes = typeof audio === 'string' ? Uint8Array.from(atob(audio), c => c.charCodeAt(0)) : new Uint8Array(await new Response(audio.body).arrayBuffer());
  const all = new Int16Array(bytes.slice(44).buffer), clips = [];
  for (let at = 0; at < all.length; at += 40000) clips.push(all[at]);
  return [clips.map(i => PHRASES[i]).join('. '), all[1]];
};
const AI = { async run(model, input) {
  await new Promise(r => setTimeout(r, 150));
  if (/whisper/.test(model)) {
    const [text, broken] = await samples(input.audio);
    if (broken === 1 && !input.language) throw new Error('busy');
    return { text, transcription_info: { language: 'en' }, segments: [] };
  }
  if (/nova/.test(model)) {
    const [text] = await samples(input.audio);
    return { results: { channels: [{ alternatives: [{ transcript: text, confidence: 0.99 }] }] } };
  }
  const [{ content: task }, { content: text }] = input.messages;
  const say = content => ({ usage: { neurons: 2 }, choices: [{ finish_reason: 'stop', message: { content } }] });
  if (task.startsWith('You protect')) return say(/family/.test(JSON.parse(text).transcripts.join()) ? 'PRIVATE' : 'WORK');
  // The one Support employee: the first scoring attempt fails.
  if (/^\{"job":"Support"/.test(text) && scoringFailures++ === 0) throw new Error('busy');
  return say(JSON.stringify({ events: text.includes(PHRASES[0]) ? [{ rule: 'empathy', quote: PHRASES[0] }] : [] }));
} };

class TestHub extends Hub {
  constructor(ctx, env) { super(ctx, { ...env, AI }); }
}
export { TestHub as Hub };
export default worker;
