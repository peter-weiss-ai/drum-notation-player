"use strict";
/*
 * run.js - prints the evaluation table (eval/evaluate.js). From the repository root:
 *
 *   node eval/run.js
 *   jsc tests/jsc-shim.js -- eval/run.js       (macOS without Node)
 */
const E = require("./evaluate.js");

function table(title, r) {
  const n = r.clips.length;
  const within = r.tempoErrors.filter((e) => e <= 0.02).length;
  const sorted = r.tempoErrors.slice().sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  console.log("\n" + title + " (" + n + " clips)");
  console.log("            hits P / R (within " + E.TOLERANCE * 1000 + " ms)    exact 16th P / R");
  E.DRUMS.forEach((d) => {
    console.log("  " + d + "        " + E.pct(r.hits[d], "precision") + " / " + E.pct(r.hits[d], "recall") +
      "                  " + E.pct(r.grid[d], "precision") + " / " + E.pct(r.grid[d], "recall") +
      "    (" + r.hits[d].ref + " rendered)");
  });
  console.log("  tempo within 2%: " + within + " of " + n + ", median error " + (median * 100).toFixed(2) + "%");
  console.log("  drafts exactly right (all three drums, every 16th): " + r.clips.filter((c) => c.exact).length + " of " + n);
  console.log("  snare dynamics right: " + r.dynamics.right + " of " + r.dynamics.total + "; snare recall by level: " +
    ["accent", "normal", "ghost"].map((l) => l + " " + E.pct(r.snareByLevel[l], "recall") + "% of " + r.snareByLevel[l].ref).join(", "));
  r.clips.forEach((c) => {
    if (!c.exact) console.log("    not exact: " + c.id + " at " + c.bpm + " bpm (transcribed at " + c.estBpm + ")");
  });
}

table("9 exercises at " + E.TEMPOS.join(", ") + " bpm", E.evaluate());
table("The same with 4x the noise and a 10 ms timing spread", E.evaluate(E.STRESS));
