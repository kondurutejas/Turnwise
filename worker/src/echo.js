// Recognises speech the dashboard has just played, when the phone hears it from a nearby speaker.
// Without this, the same words go round again and again.
// It matches the sound wave itself, so a person repeating a sentence is never mistaken for an echo.
const SIZE = 32768;         // Holds a 4-second block, twice, at 4 kHz.
const HALF = SIZE / 2;
const KEEP_MS = 30000;
const MATCH = 22;           // Simulated rooms: echoes scored 31 to 108, other speech 7 to 20.

const COS = new Float64Array(HALF), SIN = new Float64Array(HALF);
for (let i = 0; i < HALF; i++) { COS[i] = Math.cos(2 * Math.PI * i / SIZE); SIN[i] = Math.sin(2 * Math.PI * i / SIZE); }

function fft(re, im) {
  for (let i = 1, j = 0; i < SIZE; i++) {
    let bit = HALF;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let size = 2; size <= SIZE; size *= 2) {
    const half = size / 2, step = SIZE / size;
    for (let from = 0; from < SIZE; from += size) {
      for (let k = 0; k < half; k++) {
        const c = COS[k * step], s = SIN[k * step], a = from + k, b = a + half;
        const x = re[b] * c + im[b] * s, y = im[b] * c - re[b] * s;
        re[b] = re[a] - x; im[b] = im[a] - y; re[a] += x; im[a] += y;
      }
    }
  }
}

/** The block's spectrum with loudness removed, so speaker tone and volume do not matter. */
function spectrum(pcm) {
  const samples = new Int16Array(pcm), re = new Float64Array(SIZE), im = new Float64Array(SIZE);
  const count = Math.min(HALF, samples.length >> 2);
  for (let i = 0; i < count; i++) re[i] = samples[4 * i] + samples[4 * i + 1] + samples[4 * i + 2] + samples[4 * i + 3];
  fft(re, im);
  for (let i = 0; i < SIZE; i++) {
    const hz = Math.min(i, SIZE - i) * 4000 / SIZE, size = Math.hypot(re[i], im[i]);
    const weight = hz > 250 && hz < 1800 && size > 1 ? 1 / size : 0;
    re[i] *= weight; im[i] *= weight;
  }
  return { re, im };
}

/** How far the best alignment of two blocks stands above chance. */
function match(a, b) {
  const re = new Float64Array(SIZE), im = new Float64Array(SIZE);
  for (let i = 0; i < SIZE; i++) {
    re[i] = a.re[i] * b.re[i] + a.im[i] * b.im[i];
    im[i] = a.im[i] * b.re[i] - a.re[i] * b.im[i];
  }
  fft(re, im);
  let peak = 0, total = 0;
  for (let i = 0; i < SIZE; i++) { const v = re[i] * re[i]; total += v; if (v > peak) peak = v; }
  return total ? Math.sqrt(peak * SIZE / total) : 0;
}

export class Echo {
  constructor() { this.sent = []; }

  /** Remember what listeners were just sent. Memory only, for 30 seconds. */
  played(pcm, now = Date.now()) {
    this.sent = this.sent.filter(s => now - s.at < KEEP_MS);
    this.sent.push({ at: now, ...spectrum(pcm) });
  }

  score(pcm, now = Date.now()) {
    this.sent = this.sent.filter(s => now - s.at < KEEP_MS);
    if (!this.sent.length) return 0;
    const heard = spectrum(pcm);
    return Math.max(...this.sent.map(s => match(heard, s)));
  }

  is(pcm, now) { return this.score(pcm, now) >= MATCH; }
}
