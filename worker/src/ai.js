// Every model call goes through here, so the free daily limit cannot be bypassed.
import { guard } from './guard.js';
import { PRIVACY, SCORING, CITATION } from './prompts.js';
import RULES from './rules.json' with { type: 'json' };

const SPEECH = '@cf/openai/whisper-large-v3-turbo';
const FAST_SPEECH = '@cf/deepgram/nova-3';
const CHAT = '@cf/google/gemma-4-26b-a4b-it';
const EMBED = '@cf/baai/bge-m3';
// Speech is counted from the audio length up front, then corrected if the reply reports its real cost.
const WHISPER_PER_MINUTE = 46.63;
const FAST_PER_MINUTE = 472.73;
const FAST_SHARE = 0.8;     // After this much of the day's allowance, live speech uses the slower, cheaper reader.
// The cheaper reader takes anywhere from 1 to 8 seconds. While someone listens, ask again early and use the first reply.
const LIVE_PATIENCE = 1100, LIVE_COPIES = 3;
const SURE = 0.98;          // Clear English scored 0.983 and up. Mixed speech reached 0.970.

export const RATE = 16000;
export const BYTES_PER_SECOND = RATE * 2;

export class LimitReached extends Error {}

export function wav(pcm) {
  const out = new Uint8Array(44 + pcm.byteLength);
  const view = new DataView(out.buffer);
  const tag = (at, s) => out.set(new TextEncoder().encode(s), at);
  tag(0, 'RIFF'); view.setUint32(4, 36 + pcm.byteLength, true); tag(8, 'WAVEfmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, RATE, true); view.setUint32(28, BYTES_PER_SECOND, true);
  view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  tag(36, 'data'); view.setUint32(40, pcm.byteLength, true);
  out.set(new Uint8Array(pcm), 44);
  return out;
}

function base64(bytes) {
  let text = '';
  for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(text);
}

/** Seconds of sound above room noise. */
export function voiced(pcm) {
  const samples = new Int16Array(pcm);
  let loud = 0;
  for (let at = 0; at + 320 <= samples.length; at += 320) {
    let energy = 0;
    for (let i = at; i < at + 320; i++) energy += samples[i] * samples[i];
    if (energy / 320 > 90 * 90) loud++;
  }
  return loud / 50;
}

/** Silence costs nothing: blocks need at least 100 ms of sound. */
export const hasSpeech = pcm => voiced(pcm) >= 0.1;

/**
 * Whisper sometimes returns only part of what was said. Slow speech is still about 8 letters a second,
 * so a much shorter transcript means words went unread, and unread words must never play.
 */
export function covers(text, seconds) {
  const letters = text.match(/[\p{L}\p{N}]/gu)?.length ?? 0;
  return letters >= 2 && (seconds < 1 || letters / seconds >= 4.5);
}

const latin = text => /[a-z]/i.test(text);
const indic = text => /[\u0900-\u0D7F]/.test(text);
export const readable = text => /[\p{L}]/u.test(text) && !/(.{2,40})\1{3,}/u.test(text);
export const label = reply => String(reply ?? '').toUpperCase().match(/WORK|PRIVATE|UNCERTAIN/)?.[0] ?? 'UNCERTAIN';

export function json(reply) {
  const text = String(reply ?? '');
  const from = text.indexOf('{'), to = text.lastIndexOf('}');
  if (from < 0 || to < from) return {};
  try { return JSON.parse(text.slice(from, to + 1)); } catch { return {}; }
}

export class Models {
  constructor(binding, store, cap) {
    this.binding = binding;
    this.store = store;
    this.cap = Math.min(Number(cap) || 9000, 10000);
    this.closedDay = '';
  }

  open() {
    return this.closedDay !== new Date().toISOString().slice(0, 10) && this.store.used() < this.cap;
  }

  async call(model, input, limit, cost = 0) {
    if (!this.open()) throw new LimitReached();
    // Count speech up front, and text once the reply reports its real cost. Never both for one call.
    if (cost) this.store.spend(cost);
    const run = this.binding.run(model, input).then(reply => {
      const neurons = reply?.usage?.neurons ?? reply?.meta?.neurons;
      if (neurons) this.store.spend(neurons - cost);
      return reply;
    }, error => {
      if (/4006|3036|daily free|neurons/i.test(String(error?.message))) {
        this.closedDay = new Date().toISOString().slice(0, 10);
        throw new LimitReached();
      }
      throw error;
    });
    let timer;
    const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Model timeout')), limit); });
    try { return await Promise.race([run, timeout]); } finally { clearTimeout(timer); run.catch(() => {}); }
  }

  async chat(system, data, tokens, limit) {
    const reply = await this.call(CHAT, {
      temperature: 0, max_tokens: tokens, chat_template_kwargs: { enable_thinking: false },
      messages: [{ role: 'system', content: system }, { role: 'user', content: JSON.stringify(data) }],
    }, limit);
    const choice = reply?.choices?.[0];
    if (choice && choice.finish_reason !== 'stop') throw new Error('Incomplete reply');
    return choice?.message?.content ?? reply?.response;
  }

  /** Ask again each time a reply stalls, and use whichever comes first. */
  async hedge(ask, patience, copies = 2) {
    const asked = [ask()];
    const first = () => Promise.any(asked).catch(error => {
      throw error.errors?.find(e => e instanceof LimitReached) ?? (asked.length > 1 ? new Error('Model unavailable') : error.errors[0]);
    });
    while (asked.length < copies) {
      let timer;
      const slow = new Promise(resolve => { timer = setTimeout(resolve, patience, 'slow'); });
      try {
        const winner = await Promise.race([first(), slow]);
        if (winner !== 'slow') return winner;
      } finally { clearTimeout(timer); }
      asked.push(ask());
    }
    return first();
  }

  async whisper(audio, seconds, options, live) {
    const reply = await this.hedge(() => this.call(SPEECH, {
      audio, task: 'transcribe', condition_on_previous_text: false, vad_filter: true, ...options,
    }, 9000, WHISPER_PER_MINUTE * Math.max(seconds, 1) / 60), live ? LIVE_PATIENCE : 1900, live ? LIVE_COPIES : 2);
    const text = (reply?.text ?? '').trim();
    const segments = reply?.segments ?? [];
    const noise = segments.length > 0 && segments.every(s => (s.no_speech_prob ?? 0) > 0.85);
    return { text: noise || !readable(text) ? '' : text, language: reply?.transcription_info?.language ?? '' };
  }

  async fast(sound, seconds) {
    const reply = await this.hedge(() => this.call(FAST_SPEECH, {
      audio: { body: new Response(sound).body, contentType: 'audio/wav' }, detect_language: true, punctuate: true,
    }, 5000, FAST_PER_MINUTE * seconds / 60), 1800);
    const best = reply?.results?.channels?.[0]?.alternatives?.[0], text = (best?.transcript ?? '').trim();
    const english = latin(text) && !indic(text);
    return { text: readable(text) ? text : '', english, sure: english && best.confidence >= SURE };
  }

  /**
   * Prepare readings of one block. `quick` answers in under a second but reads pure Telugu poorly.
   * `full` adds Whisper, whose forced Telugu mode gets Telugu and mixed speech in the right script.
   * With nobody listening, speed does not matter, so only the ten times cheaper Whisper runs.
   */
  listen(pcm, live, mostlyEnglish) {
    const seconds = pcm.byteLength / BYTES_PER_SECOND, sound = voiced(pcm), file = wav(pcm);
    const audio = base64(file);
    const once = make => { let made; return () => { if (!made) { made = make(); made.catch(() => {}); } return made; }; };
    const auto = once(() => this.whisper(audio, seconds, {}, live));
    const telugu = once(() => this.whisper(audio, seconds, { language: 'te', initial_prompt: 'తెలుగు సంభాషణ. English words in English.' }, live));
    const result = (english, main, readings) => {
      readings = [...new Set(readings.filter(Boolean))];
      return { english, text: main || readings[0] || '', readings, complete: readings.some(text => covers(text, sound)) };
    };
    const fast = live && this.store.used() < this.cap * FAST_SHARE;
    const quick = fast && once(async () => {
      const { text, english, sure } = await this.fast(file, seconds);
      return { ...result(english, text, [text]), sure };
    });
    const full = once(async () => {
      const first = fast ? await quick().catch(() => null) : null;
      if (first?.text) {
        const te = await telugu();
        return result(first.english, first.english ? first.text : te.text, [first.text, te.text]);
      }
      let heard;
      try { heard = await auto(); } catch (error) {
        if (live || error instanceof LimitReached) throw error;
        // Nobody is listening, so one reading is enough for points. It never plays.
        const te = await telugu();
        return result(false, te.text, [te.text]);
      }
      const english = heard.language === 'en';
      if (english && mostlyEnglish && covers(heard.text, sound)) return result(true, heard.text, [heard.text]);
      const te = await telugu();
      return result(english, english ? heard.text : te.text, [heard.text, te.text]);
    });
    // Start early, so the slower second opinion is usually ready when it is needed.
    if (fast) quick(); else auto();
    // With nobody listening it can wait, and is often not needed at all.
    if (live && !mostlyEnglish) telugu();
    return { quick: quick || null, full };
  }

  /** WORK, PRIVATE or UNCERTAIN. Errors and doubt never clear audio. */
  async classify(readings, { work = [], personal = [] } = {}) {
    if (!readings.length) return 'UNCERTAIN';
    if (readings.some(guard)) return 'PRIVATE';
    return label(await this.hedge(() => this.chat(PRIVACY, { earlier_work: work, earlier_private: personal, transcripts: readings }, 12, 7000), 1300));
  }

  async embed(texts) {
    const reply = await this.call(EMBED, { text: texts, truncate_inputs: false }, 20000);
    if (reply?.data?.length !== texts.length) throw new Error('Embedding failed');
    return reply.data.map(row => {
      const vector = Float32Array.from(row);
      const size = Math.hypot(...vector) || 1;
      return vector.map(v => v / size);
    });
  }

  async score(role, speech) {
    const criteria = Object.fromEntries(Object.entries(RULES).filter(([, r]) => !r.role || r.role === role)
      .map(([k, r]) => [k, r.criterion]));
    const found = json(await this.chat(SCORING, { job: role, criteria, speech }, 220, 15000)).events;
    const plain = s => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
    const events = [];
    for (const item of Array.isArray(found) ? found.slice(0, 4) : []) {
      const rule = RULES[item?.rule], quote = plain(item?.quote);
      if (!rule || !(item.rule in criteria) || quote.length < 4 || !plain(speech).includes(quote)) continue;
      if (events.some(e => e.rule === item.rule || (rule.group === 'Issues' && e.group === 'Issues'))) continue;
      const event = { rule: item.rule, group: rule.group, points: rule.points };
      if (rule.points < 0) {
        event.citation = await this.cite(rule, String(item.quote)).catch(() => null);
        if (!event.citation) continue; // No supporting page in the library means no deduction.
      }
      events.push(event);
    }
    return events;
  }

  search(query, count) {
    const best = [];
    for (const row of this.store.sql.exec('SELECT parts.id,vector FROM parts JOIN books ON books.id=parts.book WHERE ready=1')) {
      const vector = new Float32Array(row.vector);
      let score = 0;
      for (let i = 0; i < vector.length; i++) score += vector[i] * query[i];
      if (score < 0.35 || (best.length === count && score <= best[count - 1].score)) continue;
      best.push({ id: row.id, score });
      best.sort((a, b) => b.score - a.score);
      best.length = Math.min(best.length, count);
    }
    return best.map(hit => this.store.one(`SELECT name,location,passage FROM parts JOIN books ON books.id=parts.book
      WHERE parts.id=?`, hit.id));
  }

  async cite(rule, quote) {
    if (!this.store.one('SELECT 1 FROM books WHERE ready=1')) return null;
    const [query] = await this.embed([`${rule.title}. ${rule.practice} ${quote}`]);
    const hits = this.search(query, 4);
    if (!hits.length) return null;
    const passages = Object.fromEntries(hits.map((h, i) => [String(i + 1), h.passage]));
    const reply = json(await this.chat(CITATION, { employee_words: quote, proposed_issue: rule.criterion, passages }, 300, 15000));
    const hit = hits[Number(reply.source) - 1];
    const tidy = s => String(s ?? '').split(/\s+/).join(' ').trim();
    const principle = tidy(reply.principle), improvement = tidy(reply.improvement);
    // The quote must really be on that page.
    if (!hit || principle.length < 10 || principle.length > 400 || !hit.passage.includes(principle)) return null;
    return { book: hit.name, location: hit.location, principle,
      improvement: improvement.length <= 320 && hit.passage.includes(improvement) ? improvement : '' };
  }
}
