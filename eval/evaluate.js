"use strict";
/*
 * evaluate.js - the round trip: exercises from exercises/exercises.json are rendered to audio
 * (eval/render.js), transcribed (js/transcribe.js), and the draft is scored against the notes
 * that were rendered.
 *
 *   hits:  per drum, a transcribed hit matches a rendered one of the same drum within 30 ms
 *          (one to one). Precision = matched / transcribed, recall = matched / rendered.
 *   grid:  per drum, the same on the 16th-note grid: the right drum on exactly the right 16th,
 *          counted from the first bar line. A wrong tempo or a shifted bar fails here even when
 *          the hits are heard at the right moments.
 *   exact: the clips whose draft has every kick, snare and hi-hat on the right 16th and nothing
 *          else (dynamics aside).
 *   tempo: the transcribed tempo against the rendered one.
 *   dynamics: of the snare hits on the right 16th, the share marked at the rendered level
 *          (accent, normal or ghost); and the snare's recall at each level.
 */
const fs = require("node:fs");
const path = require("node:path");
const T = require("../js/transcribe.js");
const R = require("./render.js");

/* The exercises the transcriber can write: only kick, snare and hi-hat, 4/4, on a 16th-note grid, no grace notes or buzzes. */
const IDS = ["singles", "doubles", "five-stroke", "paradiddle", "triple-paradiddle", "accent-16ths", "rock-8ths", "rock-16ths", "ghost-groove"];
const TEMPOS = [60, 70, 80, 90, 105, 120, 140, 160];
const TOLERANCE = 0.03;
const DRUMS = ["bd", "sn", "hh"];

function exercises() {
  const data = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "exercises", "exercises.json"), "utf8"));
  const byId = {};
  data.sections.forEach((s) => s.exercises.forEach((ex) => { byId[ex.id] = ex; }));
  return IDS.map((id) => {
    if (!byId[id]) throw new Error("no exercise " + id);
    return { id: id, text: byId[id].notation.join("\n") };
  });
}

function matchTimes(ref, est, tol) {
  const a = ref.slice().sort((x, y) => x - y);
  const b = est.slice().sort((x, y) => x - y);
  let i = 0, j = 0, tp = 0;
  while (i < a.length && j < b.length) {
    if (Math.abs(a[i] - b[j]) <= tol) { tp++; i++; j++; }
    else if (a[i] < b[j]) i++;
    else j++;
  }
  return tp;
}

function blank() { return { tp: 0, ref: 0, est: 0 }; }
function add(c, tp, ref, est) { c.tp += tp; c.ref += ref; c.est += est; }

/*
 * evaluate({ tempos, ids, noise, jitterMs, seed }) -> {
 *   clips: [{ id, bpm, estBpm, exact }], hits: { bd, sn, hh }, grid: { bd, sn, hh } (each { tp, ref, est }),
 *   tempoErrors: [relative error], dynamics: { right, total }, snareByLevel: { accent, normal, ghost } (recall)
 * }
 * Each clip gets its own seed (seed, seed + 1, ...), so the timing spread and noise differ.
 */
function evaluate(opts) {
  const o = Object.assign({ tempos: TEMPOS, noise: 0.004, jitterMs: 4, seed: 1 }, opts || {});
  const list = exercises().filter((ex) => !o.ids || o.ids.indexOf(ex.id) !== -1);
  const out = { clips: [], hits: {}, grid: {}, tempoErrors: [], dynamics: { right: 0, total: 0 }, snareByLevel: {} };
  ["accent", "normal", "ghost"].forEach((l) => { out.snareByLevel[l] = { tp: 0, ref: 0, est: 0 }; });
  DRUMS.forEach((d) => { out.hits[d] = blank(); out.grid[d] = blank(); });
  let seed = o.seed;
  list.forEach((ex) => {
    o.tempos.forEach((bpm) => {
      const clip = R.render(ex.text, { bpm: bpm, seed: seed++, noise: o.noise, jitterMs: o.jitterMs });
      const res = T.transcribe(clip.audio, clip.sampleRate);
      const est = res ? res.hits : [];
      let exact = !!res;
      DRUMS.forEach((d) => {
        const ref = clip.hits.filter((h) => h.voice === d);
        const got = est.filter((h) => h.drum === d);
        add(out.hits[d], matchTimes(ref.map((h) => h.time), got.map((h) => h.time), TOLERANCE), ref.length, got.length);
        const refSlots = new Set(ref.map((h) => h.slot));
        const tp = got.filter((h) => refSlots.has(h.slot)).length;
        add(out.grid[d], tp, ref.length, got.length);
        if (tp !== ref.length || got.length !== ref.length) exact = false;
      });
      clip.hits.forEach((h) => {
        if (h.voice !== "sn") return;
        const c = out.snareByLevel[h.level];
        c.ref++;
        if (est.some((e) => e.drum === "sn" && Math.abs(e.time - h.time) <= TOLERANCE)) c.tp++;
      });
      const refSn = {};
      clip.hits.forEach((h) => { if (h.voice === "sn") refSn[h.slot] = h.level; });
      est.forEach((h) => {
        if (h.drum !== "sn" || refSn[h.slot] === undefined) return;
        out.dynamics.total++;
        if (refSn[h.slot] === h.level) out.dynamics.right++;
      });
      out.tempoErrors.push(res ? Math.abs(res.bpm - bpm) / bpm : 1);
      out.clips.push({ id: ex.id, bpm: bpm, estBpm: res ? res.bpm : null, exact: exact, notation: res ? res.notation : "" });
    });
  });
  return out;
}

function pct(c, key) {
  const den = key === "precision" ? c.est : c.ref;
  return den ? Math.round(1000 * c.tp / den) / 10 : 100;
}

/* a harder setting: four times the noise, and each stroke up to about 20 ms off the grid */
const STRESS = { noise: 0.016, jitterMs: 10 };

module.exports = { evaluate, pct, IDS, TEMPOS, TOLERANCE, DRUMS, STRESS };
