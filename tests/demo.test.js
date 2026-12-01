"use strict";
/* The data behind docs/demo.png (docs/make_demo.js) matches a fresh render and transcription. */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const N = require("../js/notation.js");
const D = require("../docs/make_demo.js");

/* each sounding note as "tick voice dynamic", so two spellings of the same rhythm compare equal */
function hits(text) {
  const out = [];
  N.parse(text).notes.forEach((n) => {
    if (n.rest) return;
    n.voices.forEach((v) => out.push(n.t + " " + v + (n.accent ? ">" : n.ghost ? "_" : "")));
  });
  return out.sort();
}

test("the demo picture's draft is what the transcriber writes today, and it plays the groove it was rendered from", () => {
  const stored = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "docs", "demo.json"), "utf8"));
  const fresh = D.demoData();
  assert.equal(fresh.draft, stored.draft);
  assert.equal(fresh.detectedBpm, stored.detectedBpm);
  assert.deepEqual(fresh.counts, stored.counts);
  assert.equal(fresh.envelope.length, stored.envelope.length);
  fresh.envelope.forEach((v, i) => assert.ok(Math.abs(v - stored.envelope[i]) <= 0.02, "waveform slice " + i));
  const lines = fresh.draft.split("\n").filter((l) => l && l.charAt(0) !== "#");
  assert.equal(lines.length, 2, "one line per pass of the groove");
  lines.forEach((line) => assert.deepEqual(hits(line), hits(D.DEMO.source)));
  hits(D.DEMO.typed);  // the typed example in the picture is valid notation
});
