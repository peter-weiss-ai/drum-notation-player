"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const N = require("../js/notation.js");
const P = require("../js/player.js");

const data = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "exercises", "exercises.json"), "utf8"));
const exercises = [];
data.sections.forEach((s) => s.exercises.forEach((e) => exercises.push(e)));

function ticks(text) {
  return N.parse(text).notes.map((n) => [n.t, n.d]);
}

test("the exercise file is well formed", () => {
  assert.ok(data.sections.length > 0);
  const ids = new Set();
  exercises.forEach((e) => {
    assert.match(e.id, /^[a-z0-9][a-z0-9-]*$/, "ids are used in element ids and links");
    assert.ok(!ids.has(e.id), "duplicate id " + e.id);
    ids.add(e.id);
    assert.equal(typeof e.title, "string");
    assert.ok(Array.isArray(e.notation) && e.notation.length > 0, e.id + " has no notation");
    assert.ok(e.tempo >= P.MIN_BPM && e.tempo <= P.MAX_BPM, e.id + " tempo out of range");
  });
});

/* music lines: not blank, not a comment, not a setting such as "swing: on" */
const isMusic = (l) => l.trim() !== "" && !/^\s*#/.test(l) && !/^\s*[a-z]{3,}:/.test(l);
const lineCount = exercises.reduce((n, e) => n + e.notation.filter(isMusic).length, 0);

test("every exercise line sums to whole bars on the 1/24-beat grid (" + exercises.length + " exercises, " + lineCount + " lines)", () => {
  let lines = 0;
  exercises.forEach((e) => {
    const p = N.parse(e.notation.join("\n"));
    assert.equal(p.ticksPerBar, p.beatsPerBar * N.TICKS_PER_BEAT);
    let expect = 0;
    p.notes.forEach((n) => {
      assert.ok(Number.isInteger(n.t) && Number.isInteger(n.d), e.id + ": note off the grid");
      assert.ok(n.d >= 2, e.id + ": note shorter than 1/12 beat");
      assert.equal(n.t, expect, e.id + ": gap or overlap at tick " + n.t);
      expect += n.d;
    });
    assert.equal(expect, p.totalTicks, e.id);
    p.lines.forEach((line) => {
      lines++;
      let sum = 0;
      line.bars.forEach((bar) => {
        assert.equal(bar.beats.length, p.beatsPerBar, e.id);
        bar.beats.forEach((beat) => {
          const beatSum = beat.notes.reduce((a, n) => a + n.d, 0);
          assert.equal(beatSum, N.TICKS_PER_BEAT, e.id + ": a beat that is not one beat long");
          sum += beatSum;
        });
      });
      assert.equal(sum % p.ticksPerBar, 0, e.id + ": line is not whole bars");
      assert.equal(sum / p.ticksPerBar, line.bars.length, e.id);
    });
  });
  assert.equal(lines, lineCount);
});

test("beat sizes map to the right note lengths", () => {
  assert.deepEqual(ticks("R / L R / R L R / R L R L"), [[0, 24], [24, 12], [36, 12], [48, 8], [56, 8], [64, 8], [72, 6], [78, 6], [84, 6], [90, 6]]);
  assert.deepEqual(ticks("R L R L R L / R L R L R L R L / - / -").slice(0, 7).map((x) => x[1]), [4, 4, 4, 4, 4, 4, 3]);
});

test("groups split one slot: 32nds, 16th triplets and sextuplets", () => {
  assert.deepEqual(ticks("(R L) R L L / - / - / -").slice(0, 5), [[0, 3], [3, 3], [6, 6], [12, 6], [18, 6]]);
  const p = N.parse("(R L R) L / (R L) R L / R L R / (R L R L R L)");
  const b = p.lines[0].bars[0].beats;
  assert.deepEqual(b[0].notes.map((n) => n.d), [4, 4, 4, 12]);
  assert.deepEqual(b[0].tuplets.map((t) => t.n), [3]);
  assert.deepEqual(b[1].notes.map((n) => n.d), [4, 4, 8, 8]);
  assert.deepEqual(b[1].tuplets.map((t) => t.n), [3], "a pair inside a triplet beat adds no number of its own");
  assert.deepEqual(b[2].tuplets.map((t) => t.n), [3]);
  assert.deepEqual(b[3].notes.map((n) => n.d), [4, 4, 4, 4, 4, 4]);
  assert.deepEqual(b[3].tuplets.map((t) => t.n), [6]);
});

test("notes: sticking, drums, stacks and marks", () => {
  const p = N.parse("R L> F R:t1~ / hh+bd L_ Lz sn^ / R^^ - cr+bd> R:hh+sn / R L R L");
  const n = p.notes;
  assert.deepEqual([n[0].stick, n[0].voices], ["R", ["sn"]]);
  assert.equal(n[1].accent, true);
  assert.deepEqual([n[2].stick, n[2].voices], ["F", ["bd"]]);
  assert.deepEqual([n[3].voices, n[3].medium], [["t1"], true]);
  assert.deepEqual([n[4].stick, n[4].voices], ["", ["hh", "bd"]]);
  assert.equal(n[5].ghost, true);
  assert.equal(n[6].buzz, true);
  assert.equal(n[7].grace, 1);
  assert.equal(n[8].grace, 2);
  assert.equal(n[9].rest, true);
  assert.deepEqual([n[10].voices, n[10].accent], [["cr", "bd"], true]);
  assert.deepEqual([n[11].stick, n[11].voices], ["R", ["hh", "sn"]]);
  assert.equal(p.hasAccents, true);
});

test("settings, comments, bar lines and several lines", () => {
  const p = N.parse("# a waltz\ntime: 3/4\nswing: on\n| R L / R L / R L | F F / F F / F F |\nR / L / R  # second line\n");
  assert.equal(p.beatsPerBar, 3);
  assert.equal(p.swing, true);
  assert.equal(p.lines.length, 2);
  assert.equal(p.lines[0].line, 4);
  assert.equal(p.lines[1].line, 5);
  assert.equal(p.barCount, 3);
  assert.equal(p.totalTicks, 3 * 72);
});

/* Each malformed input, the line and column it must name, and words the message must contain. */
const BAD = [
  ["R L R L L / R L R L / R L R L / R L R L", 1, 1, /5 notes in one beat/],
  ["R L R L / R L R:sx L / R L R L / R L R L", 1, 15, /unknown drum "sx"/],
  ["R L R L / R L R L / R L R L", 1, 1, /3 beats but the time is 4\/4/],
  ["R L R L / (R L R L / R L R L / R L R L", 1, 20, /inside a \( \) group/],
  ["R L R L / R L R L / R L R L / R L (R L", 1, 35, /never closed/],
  ["R L R L / R L R L / R L R L / R L R L\nR L / R K / R / R", 2, 9, /unknown sticking "K"/],
  ["# comment\n\nR L R L / R>> L R L / R L R L / R L R L", 3, 11, /written twice/],
  ["R L R L / F^ L R L / R L R L / R L R L", 1, 11, /need a hand, not a foot/],
  ["R L R L / -> L R L / R L R L / R L R L", 1, 11, /rest \(-\) can't carry marks/],
  ["R L R L / R L R L / / R L R L", 1, 21, /empty beat/],
  ["R L R L / R L R L / R L R L / R L R L ||", 1, 40, /empty bar/],
  ["R L R L / R L R L / R L R L / R L R L\ntime: 3/4", 2, 1, /go before the first line of music/],
  ["time: 9/8\nR L", 1, 1, /time must be 1\/4 to 7\/4/],
  ["tempo: 80\nR L", 1, 1, /unknown setting "tempo"/],
  ["RL / R / R / R", 1, 1, /Separate notes with spaces/],
  ["R L R L / R L R (L R L R) / R L R L / R L R L", 1, 17, /group of 4 inside a beat of 4 would fall off/],
  ["R L R L / (R L R L R L) L R L / R L R L / R L R L", 1, 11, /too fast; the shortest note is 1\/12 of a beat/],
  ["R L R L R L R L / (R L) R L R L R L R / R L R L / R L R L", 1, 19, /group of 2 inside a beat of 8 would fall off/],
  ["R L R L / R L R L / R L R L / R L) R L", 1, 34, /without a matching/],
  ["Rz:t1 L R L / R / R / R", 1, 1, /unknown note/],
  ["R:t1z L R L / R / R / R", 1, 1, /buzz \(z\) is a snare stroke/],
  ["R> ~ L R / R / R / R", 1, 4, /marks but no note/],
  ["", 1, 1, /no music/]
];

test("malformed notation gives a clear error naming the line and column", () => {
  BAD.forEach(([text, line, column, words]) => {
    assert.throws(() => N.parse(text), (err) => {
      assert.equal(err.name, "NotationError", text);
      assert.equal(err.line, line, "line for " + JSON.stringify(text) + ": " + err.message);
      assert.equal(err.column, column, "column for " + JSON.stringify(text) + ": " + err.message);
      assert.ok(err.message.indexOf("Line " + line + ", column " + column + ": ") === 0, err.message);
      assert.match(err.message, words);
      assert.ok(N.isNotationError(err));
      return true;
    });
  });
});

test("parse() rejects input that is not text", () => {
  assert.throws(() => N.parse(null), TypeError);
  assert.equal(N.isNotationError(new Error("x")), false);
});

test("beam counts follow note length", () => {
  assert.deepEqual([24, 12, 8, 6, 4, 3, 2].map(N.beamsFor), [0, 1, 1, 2, 2, 3, 3]);
});

test("the examples and error messages in docs/NOTATION.md are real", () => {
  const doc = fs.readFileSync(path.join(__dirname, "..", "docs", "NOTATION.md"), "utf8");
  const blocks = [];
  let section = "";
  let inBlock = null;
  doc.split("\n").forEach((line) => {
    if (inBlock !== null) {
      if (line.indexOf("```") === 0) { blocks.push({ section, text: inBlock.join("\n") }); inBlock = null; }
      else inBlock.push(line);
    } else if (line.indexOf("```") === 0) {
      inBlock = [];
    } else if (line.indexOf("## ") === 0) {
      section = line.slice(3);
    }
  });
  const music = blocks.filter((b) => ["", "Several lines", "Examples"].indexOf(b.section) !== -1);
  assert.ok(music.length >= 5);
  music.forEach((b) => N.parse(b.text));
  /* settings block: valid on top of any music */
  const settings = blocks.find((b) => b.section === "Settings").text;
  const p = N.parse(settings + "\nR / L / R");
  assert.equal(p.beatsPerBar, 3);
  assert.equal(p.swing, true);
  /* the error block shows exactly what the parser says for these inputs */
  const errors = blocks.find((b) => b.section === "Errors").text.split("\n");
  const inputs = [
    "R L R L / R L R L / R L R L / R L R L\nR L / R:sx L / R / R",
    "R L R L L / R L R L / R L R L / R L R L",
    "R L R L / R L R L / R L R L"
  ];
  inputs.forEach((text, i) => {
    assert.throws(() => N.parse(text), (err) => err.message === errors[i]);
  });
});
