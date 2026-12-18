"use client";
// A soft paper "fwip", synthesised on the fly so no audio files are needed.
let ctx: AudioContext | null = null;
let noise: AudioBuffer | null = null;

function ensure() {
  if (typeof window === "undefined") return null;
  if (!ctx) {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    const len = ctx.sampleRate * 0.6;
    noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = noise.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      // brown-ish noise sounds more like paper than white noise
      last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
      d[i] = last * 3.5 + (Math.random() * 2 - 1) * 0.08;
    }
  }
  if (ctx.state === "suspended") ctx.resume();
  return ctx;
}

export function playFlip(volume = 0.5, duration = 0.32) {
  const c = ensure();
  if (!c || !noise) return;
  const t = c.currentTime;
  const src = c.createBufferSource();
  src.buffer = noise;
  src.playbackRate.value = 0.9 + Math.random() * 0.25;

  const bp = c.createBiquadFilter();
  bp.type = "bandpass";
  bp.Q.value = 0.9;
  bp.frequency.setValueAtTime(900, t);
  bp.frequency.exponentialRampToValueAtTime(3200, t + duration * 0.55);
  bp.frequency.exponentialRampToValueAtTime(1400, t + duration);

  const hp = c.createBiquadFilter();
  hp.type = "highpass";
  hp.frequency.value = 350;

  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(volume, t + duration * 0.35);
  g.gain.exponentialRampToValueAtTime(volume * 0.35, t + duration * 0.7);
  g.gain.exponentialRampToValueAtTime(0.0001, t + duration);

  src.connect(bp).connect(hp).connect(g).connect(c.destination);
  src.start(t, Math.random() * 0.2);
  src.stop(t + duration + 0.05);
}

/** The soft pat of a page settling onto the stack. */
export function playSettle(volume = 0.35) {
  const c = ensure();
  if (!c || !noise) return;
  const t = c.currentTime;
  const src = c.createBufferSource();
  src.buffer = noise;
  const lp = c.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.setValueAtTime(700, t);
  lp.frequency.exponentialRampToValueAtTime(180, t + 0.12);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(volume, t + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
  src.connect(lp).connect(g).connect(c.destination);
  src.start(t, Math.random() * 0.3);
  src.stop(t + 0.16);
}
