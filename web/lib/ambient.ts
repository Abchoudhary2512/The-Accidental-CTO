"use client";
/**
 * A small generative ambient soundtrack, made entirely with the Web Audio API
 * (no audio files, nothing to license). Slow warm pad chords, a quiet low drone,
 * and sparse music-box notes from a pentatonic scale, all through a soft reverb.
 * It never repeats exactly, and stays well under the reading voice in your head.
 */

type Ctx = {
  ac: AudioContext;
  master: GainNode;
  bus: GainNode; // dry
  verb: ConvolverNode;
  verbGain: GainNode;
  delay: DelayNode;
};

let c: Ctx | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
let playing = false;
let volume = 0.55;
let nextChordAt = 0;
let nextNoteAt = 0;
let chordIdx = 0;
let drone: { osc: OscillatorNode; gain: GainNode }[] = [];

const midi = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

// D major, gently: Dmaj9 → Bm7(add11) → Gmaj7 → A(add9)sus
const CHORDS = [
  [50, 57, 62, 64, 66, 69],
  [47, 54, 59, 62, 64, 66],
  [43, 50, 59, 62, 66, 69],
  [45, 52, 59, 61, 64, 66],
];
// D major pentatonic over two octaves for the melody
const MELODY = [74, 76, 78, 81, 83, 86, 88, 90, 93];
const CHORD_LEN = 9; // seconds

function impulse(ac: AudioContext, seconds = 4.5, decay = 3.2) {
  const len = Math.floor(ac.sampleRate * seconds);
  const buf = ac.createBuffer(2, len, ac.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
  }
  return buf;
}

function ensure(): Ctx | null {
  if (typeof window === "undefined") return null;
  if (c) return c;
  const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  const ac = new AC();
  const master = ac.createGain();
  master.gain.value = 0;
  const comp = ac.createDynamicsCompressor();
  comp.threshold.value = -20;
  comp.ratio.value = 3;
  const warm = ac.createBiquadFilter();
  warm.type = "lowpass";
  warm.frequency.value = 5200;
  master.connect(warm).connect(comp).connect(ac.destination);

  const bus = ac.createGain();
  bus.gain.value = 0.55;
  bus.connect(master);

  const verb = ac.createConvolver();
  verb.buffer = impulse(ac);
  const verbGain = ac.createGain();
  verbGain.gain.value = 0.75;
  verb.connect(verbGain).connect(master);

  const delay = ac.createDelay(2);
  delay.delayTime.value = 0.48;
  const fb = ac.createGain();
  fb.gain.value = 0.32;
  const dl = ac.createBiquadFilter();
  dl.type = "lowpass";
  dl.frequency.value = 2400;
  delay.connect(dl).connect(fb).connect(delay);
  dl.connect(verb);
  dl.connect(bus);

  c = { ac, master, bus, verb, verbGain, delay };
  return c;
}

function send(node: AudioNode, ctx: Ctx, dry = 1, wet = 1) {
  const d = ctx.ac.createGain();
  d.gain.value = dry;
  const w = ctx.ac.createGain();
  w.gain.value = wet;
  node.connect(d).connect(ctx.bus);
  node.connect(w).connect(ctx.verb);
}

function pad(ctx: Ctx, notes: number[], at: number, len: number) {
  const { ac } = ctx;
  const lp = ac.createBiquadFilter();
  lp.type = "lowpass";
  lp.Q.value = 0.4;
  lp.frequency.setValueAtTime(500, at);
  lp.frequency.linearRampToValueAtTime(1300, at + len * 0.5);
  lp.frequency.linearRampToValueAtTime(600, at + len + 3);
  const g = ac.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.linearRampToValueAtTime(0.06, at + 3.2);
  g.gain.setValueAtTime(0.06, at + len - 0.5);
  g.gain.linearRampToValueAtTime(0.0001, at + len + 4);
  lp.connect(g);
  send(g, ctx, 0.7, 0.9);
  for (const n of notes) {
    for (const [type, det, lvl] of [
      ["sine", -4, 0.5],
      ["triangle", 5, 0.28],
    ] as const) {
      const o = ac.createOscillator();
      o.type = type;
      o.frequency.value = midi(n);
      o.detune.value = det + (Math.random() * 4 - 2);
      const og = ac.createGain();
      og.gain.value = lvl / Math.sqrt(notes.length);
      o.connect(og).connect(lp);
      o.start(at);
      o.stop(at + len + 4.5);
    }
  }
}

function bell(ctx: Ctx, note: number, at: number, vel = 1) {
  const { ac } = ctx;
  const f = midi(note);
  const g = ac.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(0.05 * vel, at + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, at + 3.2);
  const pan = ac.createStereoPanner ? ac.createStereoPanner() : null;
  if (pan) pan.pan.value = Math.random() * 1.2 - 0.6;
  const out: AudioNode = pan ? g.connect(pan) : g;
  send(out, ctx, 0.5, 1);
  out.connect(ctx.delay);
  for (const [mult, lvl] of [
    [1, 1],
    [2, 0.22],
    [3.01, 0.06],
  ]) {
    const o = ac.createOscillator();
    o.type = "sine";
    o.frequency.value = f * mult;
    const og = ac.createGain();
    og.gain.value = lvl;
    o.connect(og).connect(g);
    o.start(at);
    o.stop(at + 3.4);
  }
}

function startDrone(ctx: Ctx) {
  const { ac } = ctx;
  drone = [38, 45].map((n, i) => {
    const osc = ac.createOscillator();
    osc.type = "sine";
    osc.frequency.value = midi(n);
    const lfo = ac.createOscillator();
    lfo.frequency.value = 0.05 + i * 0.03;
    const lfoG = ac.createGain();
    lfoG.gain.value = 0.012;
    const gain = ac.createGain();
    gain.gain.value = 0.0001;
    gain.gain.linearRampToValueAtTime(0.03, ac.currentTime + 6);
    lfo.connect(lfoG).connect(gain.gain);
    osc.connect(gain);
    send(gain, ctx, 0.8, 0.4);
    osc.start();
    lfo.start();
    return { osc, gain };
  });
}

function schedule() {
  if (!c || !playing) return;
  const now = c.ac.currentTime;
  const ahead = now + 1.5;
  while (nextChordAt < ahead) {
    pad(c, CHORDS[chordIdx % CHORDS.length], nextChordAt, CHORD_LEN);
    chordIdx++;
    nextChordAt += CHORD_LEN;
  }
  while (nextNoteAt < ahead) {
    if (Math.random() < 0.72) {
      const chord = CHORDS[(chordIdx + CHORDS.length - 1) % CHORDS.length];
      // favour notes that sit inside the current chord
      let pool = MELODY.filter((m) => chord.some((n) => (m - n) % 12 === 0));
      if (pool.length < 3 || Math.random() < 0.3) pool = MELODY;
      const n = pool[Math.floor(Math.random() * pool.length)];
      bell(c, n, nextNoteAt, 0.55 + Math.random() * 0.45);
      if (Math.random() < 0.18) bell(c, n + (Math.random() < 0.5 ? -5 : 7), nextNoteAt + 0.32, 0.4);
    }
    nextNoteAt += 1.1 + Math.random() * 2.6;
  }
}

export function startAmbient() {
  const ctx = ensure();
  if (!ctx || playing) return;
  playing = true;
  ctx.ac.resume();
  const now = ctx.ac.currentTime;
  ctx.master.gain.cancelScheduledValues(now);
  ctx.master.gain.setValueAtTime(ctx.master.gain.value, now);
  ctx.master.gain.linearRampToValueAtTime(volume, now + 3);
  nextChordAt = Math.max(nextChordAt, now + 0.1);
  nextNoteAt = Math.max(nextNoteAt, now + 2.5);
  if (!drone.length) startDrone(ctx);
  schedule();
  timer = setInterval(schedule, 400);
}

export function stopAmbient() {
  if (!c || !playing) return;
  playing = false;
  if (timer) clearInterval(timer);
  timer = null;
  const now = c.ac.currentTime;
  c.master.gain.cancelScheduledValues(now);
  c.master.gain.setValueAtTime(c.master.gain.value, now);
  c.master.gain.linearRampToValueAtTime(0, now + 1.6);
  const ac = c.ac;
  const d = drone;
  drone = [];
  setTimeout(() => {
    d.forEach(({ osc }) => {
      try {
        osc.stop();
      } catch {}
    });
    if (!playing) ac.suspend();
    nextChordAt = 0;
    nextNoteAt = 0;
  }, 1800);
}

export function setAmbientVolume(v: number) {
  volume = Math.max(0, Math.min(1, v));
  if (c && playing) {
    const now = c.ac.currentTime;
    c.master.gain.cancelScheduledValues(now);
    c.master.gain.setTargetAtTime(volume, now, 0.25);
  }
}

export const ambientPlaying = () => playing;
