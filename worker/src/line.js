// One employee's live audio: transcribe in parallel, decide in order, release only cleared work speech.
import { hasSpeech, covers, readable, LimitReached, BYTES_PER_SECOND } from './ai.js';
import { Echo } from './echo.js';
import { guard } from './guard.js';

const CONTEXT_MS = 90000;   // People pause and carry on.
const CONTEXT_PIECES = 5;
const PRIVATE_MS = 30000;   // How long a private topic colours what follows.
const HOLD_MS = 20000;
const SHORT = 6;            // Words. Longer pieces carry their own meaning.
const STALE_MS = 10000;
const MAX_WAITING = 5;      // While someone listens. Late audio is worse than skipped audio.
const MAX_UNHEARD = 25;     // For scoring only.
// With nobody listening, speech is checked in bigger pieces. That costs far less of the free allowance.
const GATHER_BYTES = 15 * BYTES_PER_SECOND;
const GATHER_MS = 8000;     // A pause this long ends the piece early.

export class Line {
  /** out: { live(), state(text), audio(pcm), cut(), score(speech), notice(text) } */
  constructor(models, out) {
    this.models = models;
    this.out = out;
    this.tail = Promise.resolve();
    this.waiting = 0;
    this.turn = 0;       // Goes up whenever private speech wipes the context.
    this.earlier = [];   // Recent cleared work speech. Memory only.
    this.personal = [];  // Private words since the last work speech, so their continuation is recognised. Memory only.
    this.held = [];      // Unclear blocks waiting for a later block to give them context.
    this.english = 0;    // English blocks in a row.
    this.speech = [];    // Cleared text waiting to be scored. Memory only.
    this.echo = new Echo();
    this.gathered = [];  // Unheard speech waiting to be checked together. Memory only.
    this.size = 0;
    this.closed = false;
  }

  push(pcm) {
    if (this.closed) return;
    if (!hasSpeech(pcm)) {
      if (!this.waiting) this.out.state('Waiting for speech');
      return;
    }
    if (!this.models.open()) return this.limit();
    const live = this.out.live();
    // The phone can hear the listener's own speaker. Playing that again would repeat it forever.
    if (live && this.echo.is(pcm)) return this.out.state('Echo removed · use headphones to listen');
    if (!live) return this.gather(pcm);
    this.flush();
    this.screen(pcm, true);
  }

  /** Speech the phone already turned into text while nobody was listening. Checked like any other, never played. */
  read(readings, sound) {
    if (this.closed) return;
    if (!this.models.open()) return this.limit();
    readings = [...new Set(readings.map(text => text.trim()).filter(readable))];
    const result = { english: false, text: readings.at(-1) ?? '', readings, complete: readings.some(text => covers(text, sound)) };
    this.screen(null, false, true, { quick: null, full: async () => result });
  }

  gather(pcm) {
    clearTimeout(this.gathering);
    this.gathered.push(pcm);
    this.size += pcm.byteLength;
    if (this.size >= GATHER_BYTES) this.flush();
    else this.gathering = setTimeout(() => this.flush(true), GATHER_MS);
  }

  flush(paused = false) {
    clearTimeout(this.gathering);
    if (!this.gathered.length) return;
    const whole = new Uint8Array(this.size);
    let at = 0;
    for (const pcm of this.gathered) { whole.set(new Uint8Array(pcm), at); at += pcm.byteLength; }
    this.gathered = [];
    this.size = 0;
    if (!this.models.open()) return this.limit();
    this.screen(whole.buffer, false, paused);
  }

  screen(pcm, live, paused = false, given = null) {
    if (this.waiting >= (live ? MAX_WAITING : MAX_UNHEARD)) return this.out.state('Screening is behind · some audio skipped');
    this.waiting++;
    const received = Date.now();
    const heard = given ?? this.models.listen(pcm, live, this.english >= 2);
    // Judge straight away instead of waiting in line. The order of release does not change.
    const early = live ? this.early(heard) : null;
    this.tail = this.tail.then(() => this.decide(pcm, heard, received, live, early, paused))
      .catch(error => this.failed(error)).finally(() => { this.waiting--; });
  }

  limit() {
    this.forget();
    this.out.state('Daily free AI limit reached · audio is off');
    this.out.notice("Today's free AI allowance is used up. Audio and scoring restart at 5:30 AM.");
  }

  failed(error) {
    if (error instanceof LimitReached) return this.limit();
    this.out.state('Screening unavailable · audio withheld');
  }

  forget() {
    this.turn++;
    this.earlier = [];
    this.personal = [];
    this.held = [];
  }

  recent() {
    return this.earlier.filter(e => Date.now() - e.at < CONTEXT_MS);
  }

  /** What this piece may be continuing: work, or something private. */
  context() {
    return {
      work: this.recent().map(e => e.text).slice(-CONTEXT_PIECES),
      personal: this.personal.filter(e => Date.now() - e.at < PRIVATE_MS).map(e => e.text).slice(-CONTEXT_PIECES),
    };
  }

  /** Judge as soon as the words are known, using what was cleared so far. */
  async early(heard) {
    const context = this.context(), turn = this.turn;
    const quick = await (heard.quick ?? heard.full)().catch(() => null);
    if (!quick?.readings.length) return null;
    const label = await this.models.classify(quick.readings, context).catch(() => null);
    return label && { ...quick, label, turn, context: JSON.stringify(context) };
  }

  /** The quick reading may settle it. Anything it cannot settle gets a second opinion. */
  async judge(heard, context, early) {
    let quick = await early;
    // Private speech since then means the early judgement leaned on the wrong context.
    const stale = !quick || quick.turn !== this.turn || (quick.label !== 'WORK' && quick.context !== JSON.stringify(context));
    if (stale && heard.quick) {
      quick = await heard.quick().catch(error => { if (error instanceof LimitReached) throw error; });
      if (quick?.readings.length) quick = { ...quick, label: await this.models.classify(quick.readings, context) };
    }
    if (!heard.quick) {
      if (!stale) return quick; // Already the full reading.
      quick = null; // Never reuse a judgement made before private speech.
    }
    if (quick?.label === 'WORK' && quick.complete) return quick;
    // The fast reader turns Telugu into sound-alike Hindi or English, which can look personal. Private is final only
    // when the words are sure. Otherwise the Telugu reading must be work both alone and next to the first one.
    if (quick?.label === 'PRIVATE') {
      if (quick.sure || quick.readings.some(guard)) return quick;
      const full = await heard.full().catch(() => null);
      const others = full?.readings.filter(text => !quick.readings.includes(text)) ?? [];
      if (!others.length || !full.complete) return quick;
      const labels = await Promise.all([this.models.classify(others, context), this.models.classify(full.readings, context)]);
      return labels.every(label => label === 'WORK') ? { ...full, label: 'WORK' } : quick;
    }
    // Sure English, but not sure it is work: only later words can settle it, not a Telugu reading.
    if (quick?.label === 'UNCERTAIN' && quick.complete && quick.sure) return quick;
    const full = await heard.full();
    return { ...full, label: full.readings.length ? await this.models.classify(full.readings, context) : 'SILENT' };
  }

  /**
   * "The server is down" (pause) "since morning": alone, the second piece can look personal.
   * Read as one sentence with the work words before it, it is clear. Truly personal words stay private either way.
   */
  async misread(result, { work, personal }) {
    if (!work.length || personal.length || !result.complete || result.text.split(/\s+/).length > SHORT) return false;
    const last = work.at(-1);
    return await this.models.classify(result.readings.map(text => `${last} ${text}`)) === 'WORK';
  }

  async decide(pcm, heard, received, live, early, paused) {
    const fresh = this.recent();
    const context = this.context();
    const result = await this.judge(heard, context, early);
    let { label } = result;
    if (label === 'SILENT') return this.out.state('Waiting for speech');
    this.english = result.english ? this.english + 1 : 0;
    const now = Date.now();
    // Too late to play, or spoken before anyone listened: it never plays, but still earns points.
    const late = live && now - received > STALE_MS;
    const sound = late || !live ? null : pcm;
    this.earlier = fresh;
    this.held = this.held.filter(h => now - h.at < HOLD_MS);
    if (label === 'PRIVATE' && await this.misread(result, context)) label = 'WORK';
    // Right after private talk, work must be recognisable with and without what came before.
    else if (label === 'WORK' && context.personal.length) label = await this.models.classify(result.readings);
    if (label === 'WORK' && !result.complete) label = 'UNREAD';
    if (label === 'WORK' && this.held.length) {
      // Release earlier unclear words only when the whole phrase is clearly work.
      const joined = [...this.held.map(h => h.text), result.text].join(' ');
      const whole = await this.models.classify([joined], context);
      if (whole === 'PRIVATE') label = 'PRIVATE';
      if (whole !== 'WORK') this.held = [];
    }
    if (label === 'PRIVATE') {
      const personal = [...this.personal, { text: result.text, at: now }].slice(-CONTEXT_PIECES);
      this.forget();
      this.personal = personal;
      this.out.cut();
      return this.out.state('Private audio');
    }
    if (label === 'UNREAD') return this.out.state('Unclear audio withheld');
    if (label === 'UNCERTAIN') {
      if (context.personal.length) { this.personal.push({ text: result.text, at: now }); this.turn++; }
      if (!result.complete) return this.out.state('Unclear audio withheld');
      this.held.push({ pcm: sound, text: result.text, at: received });
      if (this.held.length > 3) this.held.shift();
      return this.out.state('Screening live audio');
    }
    for (const block of [...this.held, { pcm: sound, text: result.text }]) {
      if (block.pcm) this.out.audio(block.pcm);
      if (block.pcm && live) this.echo.played(block.pcm);
      this.speech.push(block.text);
      this.earlier.push({ text: block.text, at: now });
    }
    this.held = [];
    this.personal = [];
    this.out.state(late ? 'Screening is behind · some audio skipped' : 'Listening live');
    if (live && !late) this.out.timing?.({ speech: pcm.byteLength / BYTES_PER_SECOND, screening: (Date.now() - received) / 1000 });
    clearTimeout(this.timer);
    if (paused || this.speech.join(' ').length > 320) this.review();
    else this.timer = setTimeout(() => this.review(), 10000);
  }

  review() {
    clearTimeout(this.timer);
    const speech = this.speech.join('. ').slice(0, 1500);
    this.speech = [];
    if (speech.length > 8) this.out.score(speech);
  }

  /** Nothing plays from now on, but speech still being checked keeps its points. */
  close() {
    if (this.closed) return;
    this.closed = true;
    const none = () => {};
    this.out = { live: () => false, state: none, audio: none, cut: none, notice: none, score: this.out.score };
    this.flush();
    const finish = () => { this.forget(); this.review(); };
    if (this.waiting) this.tail = this.tail.then(finish);
    else finish();
  }
}
