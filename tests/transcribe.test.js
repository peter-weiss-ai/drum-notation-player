"use strict";
/*
 * transcribe.test.js - the transcriber (js/transcribe.js) and the round-trip evaluation in eval/:
 * exercises rendered to audio with the project's own samples, transcribed, and scored. The floors
 * sit a little under the measured results, so a change that makes the drafts worse fails here.
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const N = require("../js/notation.js");
const W = require("../js/worksheet.js");
const T = require("../js/transcribe.js");
const R = require("../eval/render.js");
const E = require("../eval/evaluate.js");

function pct(c, key) { return E.pct(c, key); }

test("a grid of hits becomes notation the page reads: the shortest beat that holds them, with accents and ghost notes", () => {
  const grid = new Array(32);
  const put = (slot, voices, level) => { grid[slot] = { voices: voices, level: level || null }; };
  /* bar 1: 8th-note hi-hats, kick on 1 and 3, snare on 2 and 4 */
  [0, 2, 4, 6, 8, 10, 12, 14].forEach((s) => put(s, ["hh"]));
  [0, 8].forEach((s) => grid[s].voices.push("bd"));
  [4, 12].forEach((s) => { grid[s].voices.push("sn"); grid[s].level = "normal"; });
  /* bar 2: an accent, a ghost note on the a of 1, a quarter-note rest and a kick alone */
  put(16, ["sn"], "accent");
  put(19, ["sn"], "ghost");
  put(28, ["bd"]);
  const text = T.toNotation(grid, 2);
  assert.equal(text, "hh+bd hh / hh+sn~ hh / hh+bd hh / hh+sn~ hh | sn> - - sn_ / - / - / bd",
    "with an accent in the exercise, a normal snare stroke is marked ~ so it doesn't play as a ghost note");
  const parsed = N.parse(text);
  assert.equal(parsed.barCount, 2);
  assert.equal(parsed.notes.filter((n) => !n.rest).length, 11);
  /* up to 16 notes share a line; a bar of 16ths gets a line of its own */
  const busy = new Array(48);
  for (let s = 0; s < 32; s++) busy[s] = { voices: ["hh"], level: null };
  busy[32] = { voices: ["bd"], level: null };
  assert.equal(T.toNotation(busy, 3).split("\n").length, 3);
  /* with no accents, a normal stroke needs no mark */
  assert.equal(T.toNotation([{ voices: ["sn"], level: "normal" }], 1), "sn / - / - / -");
});

test("the grid fit corrects a tempo guess 3% off, so 16 bars of hits land on the right 16ths", () => {
  const rand = R.rng(7);
  const step = 60 / 97 / 4;
  const hits = [];
  for (let slot = 0; slot < 256; slot += 2) hits.push({ time: 1.3 + slot * step + (rand() - 0.5) * 0.012, slot: slot });
  const g = T.fitGrid(hits, 97 * 1.03);
  assert.ok(Math.abs(g.bpm - 97) < 0.1, "fitted " + g.bpm);
  hits.forEach((h) => assert.ok(Math.round((h.time - g.start) / g.step) === h.slot, "slot " + h.slot));
  /* without the fit, the guess alone puts the last hits several 16ths out */
  const off = hits[hits.length - 1].slot - Math.round((hits[hits.length - 1].time - 1.3) / (60 / (97 * 1.03) / 4));
  assert.ok(Math.abs(off) >= 5, "drift " + off);
});

test("silence, noise or a single hit gives no draft", () => {
  assert.equal(T.transcribe(new Float32Array(22050 * 3), 22050), null);
  const rand = R.rng(3);
  const noise = new Float32Array(22050 * 5);
  for (let i = 0; i < noise.length; i++) noise[i] = (rand() * 2 - 1) * 0.01;
  assert.equal(T.transcribe(noise, 22050), null);
  const one = R.render("time: 1/4\nsn", { passes: 1 });
  assert.equal(T.transcribe(one.audio, one.sampleRate), null);
});

test("a draft goes to the editor with its tempo, and a practice sheet made from it starts at about 70% of that tempo", () => {
  const clip = R.render("hh+bd hh hh hh / hh+sn hh hh hh / hh+bd hh hh hh+bd / hh+sn hh hh hh", { bpm: 92, seed: 11 });
  const res = T.transcribe(clip.audio, clip.sampleRate);
  assert.ok(res && Math.abs(res.bpm - 92) < 1, "tempo " + (res && res.bpm));
  const text = T.draftText(res, "0:05.0 to 0:15.4");
  assert.match(text, /^## Transcribed draft, 0:05\.0 to 0:15\.4 \(92 bpm\)\n# A draft from the recording\. Check it by ear\.\n/);
  assert.equal(N.parse(text).barCount, 2, "the editor plays it: the heading and the reminder are comments");
  const set = W.splitExercises(text, 72);
  assert.equal(set.exercises.length, 1);
  assert.equal(set.exercises[0].tempo, 92, "the heading's tempo, not the page's");
  const sheet = W.worksheetData(set, N);
  assert.deepEqual(sheet.errors, []);
  assert.equal(sheet.items[0].target, 92);
  assert.equal(sheet.items[0].start, 64);
  assert.ok(sheet.items[0].start / 92 > 0.65 && sheet.items[0].start / 92 <= 0.7);
});

/* The round trip: run once here, and printed by eval/run.js. */
const main = E.evaluate();
const stress = E.evaluate(E.STRESS);
const summary = (r) => E.DRUMS.map((d) => d + " " + pct(r.hits[d], "precision") + "/" + pct(r.hits[d], "recall")).join(", ");

test("round trip on " + main.clips.length + " synthetic clips: hits found per drum (precision/recall " + summary(main) + ")", () => {
  const floors = { bd: [97, 99], sn: [99, 93], hh: [99, 99] };
  E.DRUMS.forEach((d) => {
    assert.ok(pct(main.hits[d], "precision") >= floors[d][0], d + " precision " + pct(main.hits[d], "precision"));
    assert.ok(pct(main.hits[d], "recall") >= floors[d][1], d + " recall " + pct(main.hits[d], "recall"));
    assert.ok(pct(main.grid[d], "precision") >= floors[d][0], d + " grid precision " + pct(main.grid[d], "precision"));
    assert.ok(pct(main.grid[d], "recall") >= floors[d][1], d + " grid recall " + pct(main.grid[d], "recall"));
  });
  assert.ok(pct(main.snareByLevel.accent, "recall") >= 99 && pct(main.snareByLevel.normal, "recall") >= 99);
  assert.ok(pct(main.snareByLevel.ghost, "recall") >= 86, "ghost notes " + pct(main.snareByLevel.ghost, "recall"));
  assert.ok(main.dynamics.right >= 0.98 * main.dynamics.total, "dynamics " + main.dynamics.right + "/" + main.dynamics.total);
});

const within = (r) => r.tempoErrors.filter((e) => e <= 0.02).length;
const exact = (r) => r.clips.filter((c) => c.exact).length;

test("round trip: the tempo is within 2% (" + within(main) + " of " + main.clips.length + ") and " + exact(main) + " drafts are exactly right; every draft is valid notation", () => {
  assert.ok(within(main) >= main.clips.length - 2, "tempo within 2%: " + within(main));
  assert.ok(exact(main) >= 50, "exact drafts: " + exact(main));
  main.clips.forEach((c) => {
    assert.ok(c.notation, c.id + " at " + c.bpm + " gave no draft");
    N.parse(c.notation);
  });
});

test("round trip with 4x the noise and a 10 ms timing spread (precision/recall " + summary(stress) + ", " + exact(stress) + " exact)", () => {
  const floors = { bd: [96, 98], sn: [98, 92], hh: [98, 98] };
  E.DRUMS.forEach((d) => {
    assert.ok(pct(stress.hits[d], "precision") >= floors[d][0], d + " precision " + pct(stress.hits[d], "precision"));
    assert.ok(pct(stress.hits[d], "recall") >= floors[d][1], d + " recall " + pct(stress.hits[d], "recall"));
  });
  assert.ok(within(stress) >= stress.clips.length - 3, "tempo within 2%: " + within(stress));
  assert.ok(exact(stress) >= 46, "exact drafts: " + exact(stress));
});
