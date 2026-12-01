"use strict";
/*
 * make_demo.js - the data behind docs/demo.png: a groove rendered to audio from the project's own
 * samples (eval/render.js), then transcribed back by the page's transcriber (js/transcribe.js).
 * Seeded, so the result is the same on every machine; tests/demo.test.js checks docs/demo.json
 * against a fresh run. To write docs/demo.json again:
 *
 *   node docs/print_demo.js > docs/demo.json
 *   jsc tests/jsc-shim.js -- docs/print_demo.js | sed "/^# /d" > docs/demo.json   (macOS without Node)
 */
const R = require("../eval/render.js");
const T = require("../js/transcribe.js");

const DEMO = {
  title: "Backbeat with ghost notes",
  source: "hh+bd - hh sn_ / hh+sn> - hh - / hh+bd sn_ hh+bd - / hh+sn> - hh sn_",
  bpm: 84,
  seed: 1,
  typed: "R> L R R / L> R L L / R:t1 L:t1 R:ft L:ft / hh+sn hh+bd"
};

function demoData() {
  const clip = R.render(DEMO.source, { bpm: DEMO.bpm, seed: DEMO.seed, passes: 2 });
  const res = T.transcribe(clip.audio, clip.sampleRate, {});
  const seconds = clip.audio.length / clip.sampleRate;
  const where = "0:00.0 to 0:" + (seconds < 10 ? "0" : "") + seconds.toFixed(1);
  /* the loudness of 160 slices of the clip, 0 to 1, for the waveform in the picture */
  const n = 160, step = Math.floor(clip.audio.length / n), env = [];
  let top = 0;
  for (let i = 0; i < n; i++) {
    let peak = 0;
    for (let j = i * step; j < (i + 1) * step; j++) peak = Math.max(peak, Math.abs(clip.audio[j]));
    env.push(peak);
    top = Math.max(top, peak);
  }
  return {
    title: DEMO.title,
    source: DEMO.source,
    renderedBpm: DEMO.bpm,
    seconds: Math.round(seconds * 10) / 10,
    detectedBpm: Math.round(res.bpm),
    bars: res.bars,
    counts: res.counts,
    draft: T.draftText(res, where),
    typed: DEMO.typed,
    envelope: env.map((v) => Math.round(v / top * 100) / 100)
  };
}

module.exports = { demoData, DEMO };
