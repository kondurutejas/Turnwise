'use strict';
// Plays cleared speech blocks back to back. Nothing is recorded or kept.
class Player {
  constructor() {
    this.context = new AudioContext();
    this.output = this.context.createDynamicsCompressor();
    this.output.threshold.value = -14;
    this.output.connect(this.context.destination);
    this.sources = new Set();
    this.next = 0;
  }
  static trim(samples) {
    const loud = at => { let e = 0; for (let i = at; i < at + 320; i++) e += samples[i] * samples[i]; return e / 320 > 110 * 110; };
    let from = 0, to = samples.length - samples.length % 320;
    while (from < to && !loud(from)) from += 320;
    while (to > from && !loud(to - 320)) to -= 320;
    // Keep 60 ms on each side, so soft first and last sounds survive.
    return from < to ? samples.subarray(Math.max(0, from - 960), Math.min(samples.length, to + 960)) : samples;
  }
  resume() { return this.context.resume(); }
  get playing() { return this.next > this.context.currentTime + 0.02; }
  play(pcm) {
    let samples = new Int16Array(pcm);
    const now = this.context.currentTime;
    // Running late: skip the silence around the words, never the words, and never change the speed.
    if (this.next - now > 0.1) samples = Player.trim(samples);
    const size = samples.length;
    const buffer = this.context.createBuffer(1, size, 16000), data = buffer.getChannelData(0);
    let peak = 1;
    for (const s of samples) peak = Math.max(peak, Math.abs(s));
    const gain = Math.min(4, 22000 / peak) / 32768;
    // Tiny fades stop clicks at the joins.
    for (let i = 0; i < size; i++) data[i] = samples[i] * gain * Math.min(1, i / 48, (size - 1 - i) / 48);
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.connect(this.output);
    const at = Math.max(now + 0.06, this.next);
    source.start(at);
    this.next = at + buffer.duration;
    this.sources.add(source);
    source.onended = () => this.sources.delete(source);
    return at - now;
  }
  cut() {
    for (const source of this.sources) try { source.stop(); } catch { /* Already finished. */ }
    this.sources.clear();
    this.next = 0;
  }
  close() { this.cut(); this.context.close().catch(() => {}); }
}
window.TurnwisePlayer = Player;
