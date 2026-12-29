// The real Turnwise server, using this Mac's own AI instead of Cloudflare's. For demos only; never deployed.
import worker from '../src/index.js';
import { Hub } from '../src/hub.js';

const ask = async (url, body) => {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const reply = await r.json();
  if (!r.ok || reply.error) throw new Error('Local AI: ' + (reply.error ?? r.status));
  return reply;
};
const OLLAMA = 'http://127.0.0.1:11500/api/';
const AI = { async run(model, input) {
  if (/whisper/.test(model)) {
    const r = await ask('http://127.0.0.1:8795', input);
    return { text: r.text, segments: r.segments, transcription_info: { language: r.language } };
  }
  if (/nova/.test(model)) {
    const bytes = new Uint8Array(await new Response(input.audio.body).arrayBuffer());
    let text = '';
    for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
    const r = await ask('http://127.0.0.1:8795', { audio: btoa(text) });
    return { results: { channels: [{ alternatives: [{ transcript: r.text, confidence: r.language === 'en' ? 0.99 : 0.5 }] }] } };
  }
  if (/bge/.test(model)) return { data: (await ask(OLLAMA + 'embed', { model: 'qwen3-embedding:0.6b', input: input.text })).embeddings };
  const r = await ask(OLLAMA + 'chat', { model: 'qwen3:8b', think: false, stream: false, keep_alive: '2h', messages: input.messages, options: { temperature: 0, num_predict: input.max_tokens, num_ctx: 4096 } });
  return { choices: [{ finish_reason: r.done_reason, message: { content: r.message.content } }] };
} };

class DemoHub extends Hub {
  constructor(ctx, env) {
    super(ctx, { ...env, AI });
    this.store.used = () => 0;
    this.store.spend = () => {};
    // One Mac does everything here, so ask once, wait longer, and read Telugu only when it is needed.
    const { models } = this, call = models.call, listen = models.listen;
    models.hedge = ask => ask();
    models.call = (model, input, limit, cost) => call.call(models, model, input, 20000, cost);
    models.listen = (pcm, live) => listen.call(models, pcm, live, true);
  }
}
export { DemoHub as Hub };
export default worker;
