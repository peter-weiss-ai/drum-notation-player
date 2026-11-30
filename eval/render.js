"use strict";
/*
 * render.js - renders an exercise to audio for the transcription evaluation, in plain JS so the
 * tests can run it with Node or the JavaScriptCore shell.
 *
 * Snare and hi-hat strokes mix the repository's own CC0 recordings (eval/samples.json, made by
 * eval/make_samples.py), picked by velocity as the page's kit picks them; the kick follows the
 * kit's synthesized recipe. Note times and velocities come from the page's own parser and
 * velocity rules. Everything random comes from a seeded generator, so a render is repeatable.
 *
 * render(text, { bpm, seed, passes, jitterMs, noise }) -> { audio, sampleRate, hits }
 *   hits: [{ voice: "bd" | "sn" | "hh", time, slot, level: "accent" | "normal" | "ghost" }]
 *   slot counts 16th notes from the first bar line.
 */
const fs = require("node:fs");
const path = require("node:path");
const N = require("../js/notation.js");
const P = require("../js/player.js");
const K = require("../js/kit.js");
const T = require("../js/transcribe.js");

const store = JSON.parse(fs.readFileSync(path.join(__dirname, "samples.json"), "utf8"));
const RATE = store.rate;
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const samples = {};

function decodePcm(b64) {
  const bytes = [];
  let bits = 0, acc = 0;
  for (let i = 0; i < b64.length; i++) {
    const v = B64.indexOf(b64.charAt(i));
    if (v < 0) continue;              // "=" padding
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) { bits -= 8; bytes.push((acc >> bits) & 255); }
  }
  const out = new Float32Array(bytes.length >> 1);
  for (let i = 0; i < out.length; i++) {
    let s = bytes[2 * i] | (bytes[2 * i + 1] << 8);
    if (s >= 32768) s -= 65536;
    out[i] = s / 32767;
  }
  return out;
}
Object.keys(store.samples).forEach((name) => { samples[name] = decodePcm(store.samples[name]); });

/* mulberry32: a small seeded generator, so every render is the same on every machine */
function rng(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function gauss(rand) {
  return Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
}

function mix(out, at, buf, gain) {
  const start = Math.round(at * RATE);
  for (let i = 0; i < buf.length && start + i < out.length; i++) if (start + i >= 0) out[start + i] += buf[i] * gain;
}

/* the kit's kick: a sine and a triangle swept down in pitch, plus a short filtered click */
function kick(out, at, vel, rand) {
  const hard = Math.min(vel, 1);
  const vary = (s) => 1 + (rand() * 2 - 1) * s;
  function tone(shape, f0, f1, bend, dur, v0) {
    const n = Math.floor(dur * RATE);
    const buf = new Float32Array(n);
    let phase = 0;
    for (let i = 0; i < n; i++) {
      const t = i / RATE;
      const f = t < bend ? f0 * Math.pow(f1 / f0, t / bend) : f1;
      phase += f / RATE;
      const x = phase % 1;
      const w = shape === "sine" ? Math.sin(2 * Math.PI * x) : 1 - 4 * Math.abs(x - 0.5);
      buf[i] = w * v0 * Math.pow(0.0005 / v0, t / dur);
    }
    mix(out, at, buf, 1);
  }
  function click(dur, v0, coeffs) {
    const n = Math.floor(dur * RATE);
    const buf = new Float32Array(n);
    for (let i = 0; i < n; i++) buf[i] = rand() * 2 - 1;
    const f = T.biquad(buf, coeffs);
    for (let i = 0; i < n; i++) f[i] *= v0 * Math.pow(0.0005 / v0, i / RATE / dur);
    mix(out, at, f, 1);
  }
  tone("sine", 145 * vary(0.03), 44, 0.028, 0.33, 0.95 * vel);
  tone("triangle", 90 * vary(0.04), 55, 0.025, 0.1, 0.32 * vel);
  click(0.01, 0.55 * vel, T.filterCoefficients("lowpass", 2600 + 1500 * hard, 0.707, RATE));
  click(0.007, 0.3 * vel, T.filterCoefficients("bandpass", 3000, 0.7, RATE));
}

function levelOf(note, voice, velocity) {
  if (note.accent) return "accent";
  return voice === "sn" && velocity < 0.3 ? "ghost" : "normal";
}

/*
 * One clip: a 0.5 s lead-in, the exercise played `passes` times, and 0.6 s of tail.
 * jitterMs: standard deviation of each stroke's timing error (a player is never exactly on the grid).
 * noise: RMS of white noise added throughout (the loudest stroke peaks near 1).
 */
function render(text, opts) {
  const o = Object.assign({ bpm: 90, seed: 1, passes: 2, jitterMs: 4, noise: 0.004 }, opts || {});
  const parsed = N.parse(text);
  const rand = rng(o.seed);
  const spb = 60 / o.bpm;
  const lead = 0.5;
  const passTicks = parsed.totalTicks;
  const length = lead + o.passes * passTicks / 24 * spb + 0.6;
  const audio = new Float32Array(Math.ceil(length * RATE));
  const hits = [];
  for (let pass = 0; pass < o.passes; pass++) {
    parsed.notes.forEach((note) => {
      if (note.rest) return;
      const tick = pass * passTicks + note.t;
      const time = lead + tick / 24 * spb + gauss(rand) * o.jitterMs / 1000;
      note.voices.forEach((voice) => {
        const base = P.velocityFor(note, voice, parsed.hasAccents);
        const vel = base * (1 + (rand() * 2 - 1) * 0.06);
        if (voice === "bd") kick(audio, time, vel, rand);
        else if (voice === "sn" || voice === "hh") {
          const name = K.sampleFor(voice, vel, rand).replace(/_rr\d$/, "_rr1");
          mix(audio, time, samples[name], K.SAMPLED[voice].level * Math.pow(vel, 1.15));
        } else throw new Error("the evaluation renders only bd, sn and hh, not " + voice);
        hits.push({ voice: voice, time: time, slot: tick / 6, level: levelOf(note, voice, base) });
      });
    });
  }
  for (let i = 0; i < audio.length; i++) audio[i] += gauss(rand) * o.noise;
  hits.sort((a, b) => a.time - b.time);
  return { audio: audio, sampleRate: RATE, hits: hits, bars: o.passes * parsed.barCount };
}

module.exports = { render, rng, RATE };
