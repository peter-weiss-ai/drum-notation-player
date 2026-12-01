"use strict";
/*
 * worksheet.test.js - the printable worksheet's data (js/worksheet.js) and the checks the
 * Claude Code skill runs on a worksheet file before it is saved and opened.
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const N = require("../js/notation.js");
const E = require("../js/engrave.js");
const W = require("../js/worksheet.js");

const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const example = JSON.parse(read("worksheets/example.json"));
const data = JSON.parse(read("exercises/exercises.json"));
const skill = read("skill/SKILL.md");

function set(exercises, extra) {
  return Object.assign({ title: "Test sheet", exercises: exercises }, extra || {});
}
const groove = { title: "Groove", tempo: 84, notation: ["hh+bd hh / hh+sn hh / hh+bd hh+bd / hh+sn hh"] };

test("the example worksheet and every section of the exercises pass the checks", () => {
  assert.deepEqual(W.validateSet(example, N).errors, []);
  data.sections.forEach((s) => {
    const r = W.validateSet({ title: s.title, intro: s.intro, exercises: s.exercises.slice(0, W.MAX_EXERCISES) }, N);
    assert.deepEqual(r.errors, [], s.id);
  });
});

test("a worksheet with a notation mistake names the exercise, line and column", () => {
  const r = W.validateSet(set([groove, { title: "Fill", tempo: 70, notation: ["R L R L / R L R L / R L R L / R L R L", "R L R L / R L R L R / R L / R"] }]), N);
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0], /^exercise 2 \("Fill"\): notation line 2, column 11: /);
  assert.equal(r.items.length, 2);
  assert.ok(r.items[0].parsed && !r.items[0].error);
  assert.match(r.items[1].error, /^Line 2, column 11: /);
});

test("a worksheet file with the wrong shape is refused with a reason", () => {
  const cases = [
    [null, /JSON object/],
    [[groove], /JSON object/],
    [set([]), /1 to 12 exercises/],
    [set(new Array(13).fill(groove)), /1 to 12 exercises/],
    [set([groove], { title: "" }), /^title must be text/],
    [set([groove], { level: 3 }), /^unknown key "level"/],
    [set([Object.assign({}, groove, { tempo: 30 })]), /tempo must be a whole number of bpm from 40 to 200/],
    [set([Object.assign({}, groove, { tempo: 84.5 })]), /tempo must be a whole number/],
    [set([Object.assign({}, groove, { tempo: "84" })]), /tempo must be a whole number/],
    [set([Object.assign({}, groove, { notation: "hh hh / hh hh / hh hh / hh hh" })]), /notation must be a list of lines/],
    [set([Object.assign({}, groove, { notation: ["hh hh / hh hh\nhh hh / hh hh"] })]), /one line of music each/],
    [set([Object.assign({}, groove, { notes: "typo" })]), /unknown key "notes"/],
    [set([Object.assign({}, groove, { counts: "yes" })]), /counts must be true or false/],
    [set([Object.assign({}, groove, { note: "x".repeat(301) })]), /note must be text of 1 to 300/],
    [set([Object.assign({}, groove, { notation: ["hh+xx hh / hh hh / hh hh / hh hh"] })]), /notation line 1, column 1: unknown drum "xx"/]
  ];
  cases.forEach(([input, want]) => {
    const r = W.validateSet(input, N);
    assert.ok(r.errors.some((e) => want.test(e)), JSON.stringify(input).slice(0, 80) + " gave " + JSON.stringify(r.errors));
  });
});

test("worksheet layout data: numbered items with a start and goal tempo, and errors kept in place", () => {
  const d = W.worksheetData(set([groove, { title: "Broken", tempo: 200, notation: ["R L"] }, { title: "Slow", tempo: 40, notation: ["R / L / R / L"], note: "Quarter notes." }], { intro: "Intro." }), N);
  assert.equal(d.title, "Test sheet");
  assert.equal(d.intro, "Intro.");
  assert.deepEqual(d.items.map((it) => it.n), [1, 2, 3]);
  assert.deepEqual(d.items.map((it) => [it.target, it.start]), [[84, 56], [200, 140], [40, 40]]);
  assert.equal(d.items[0].text, groove.notation[0]);
  assert.ok(d.items[0].parsed && d.items[2].parsed);
  assert.equal(d.items[1].parsed, null);
  assert.match(d.items[1].error, /^Line 1, column 1: /);
  assert.equal(d.items[2].note, "Quarter notes.");
  assert.equal(d.errors.length, 1);
  /* start tempos: about 70%, a multiple of 4, never below 40 or above the goal */
  for (let bpm = 40; bpm <= 200; bpm++) {
    const s = W.startTempo(bpm);
    assert.ok(s >= 40 && s <= bpm, bpm + " -> " + s);
    assert.ok(s === 40 || s % 4 === 0, bpm + " -> " + s);
  }
  assert.equal(W.worksheetData(null, N).title, "Practice worksheet");
});

test("one staff size fits the widest line on the paper (every exercise section, the example and a long line)", () => {
  assert.equal(W.fitZoom([296, 240]), 1.25, "short lines print at screen size");
  assert.equal(W.fitZoom([680]), 1);
  assert.equal(W.fitZoom([850]), 0.8);
  assert.equal(W.fitZoom([]), 1.25);
  assert.equal(W.fitZoom([NaN, 100]), 1.25);
  const sheets = data.sections.map((s) => s.exercises).concat([example.exercises]);
  sheets.push([{ title: "Long", tempo: 60, notation: [new Array(4).fill("R L R L L R L R / R L R L L R L R / R L R L L R L R / R L R L L R L R").join(" | ")] }]);
  sheets.forEach((list) => {
    const widths = [];
    list.forEach((ex) => E.engrave(N.parse(ex.notation.join("\n")), { counts: true }).layout.lines.forEach((l) => widths.push(l.width)));
    const z = W.fitZoom(widths);
    assert.ok(z > 0 && z <= 1.25);
    widths.forEach((w) => assert.ok(w * z <= W.PAGE_WIDTH + 1e-9, w + " px at " + z));
  });
});

test("the editor's text splits into exercises at ## headings, with tempos", () => {
  const text = [
    "# a plain comment stays with the music",
    "R L R L / R L R L / R L R L / R L R L",
    "## Ghost notes (88 bpm)",
    "hh+bd hh / (hh+sn sn_) hh / hh+bd hh+bd / hh+sn hh",
    "",
    "##Shuffle(300 BPM)",
    "swing: on",
    "hh+bd hh / hh+sn hh / hh+bd hh / hh+sn hh",
    "## Only a comment here",
    "# nothing to play",
    "### three hashes are just a comment",
    "##   ",
    "R / L / R / L"
  ].join("\n");
  const s = W.splitExercises(text, 66);
  assert.deepEqual(s.exercises.map((e) => [e.title, e.tempo, e.notation.length]), [
    ["Your exercise", 66, 2],
    ["Ghost notes", 88, 1],
    ["Shuffle", 200, 2],
    ["Exercise 5", 66, 1]
  ]);
  assert.deepEqual(W.validateSet(s, N).errors, [], "every split exercise is readable on its own");
  assert.equal(W.splitExercises("R L R L / R L R L / R L R L / R L R L", "abc").exercises[0].tempo, 72, "an unreadable tempo falls back to 72");
  assert.deepEqual(W.splitExercises("# just a comment", 80).exercises, []);
  assert.equal(W.splitExercises(new Array(20).fill("## X\nR / L / R / L").join("\n"), 80).exercises.length, W.MAX_EXERCISES);
  // long runs of spaces in a heading take linear time (they took seconds when the regex was quadratic)
  const spaces = " ".repeat(200000);
  const started = Date.now();
  const long = W.splitExercises(["## a" + spaces + "b", "##" + spaces + "c" + spaces + "(90 bpm)" + spaces, "## d (" + spaces + "x", "R / L / R / L"].join("\n"), 80);
  assert.ok(Date.now() - started < 1000, "splitting took " + (Date.now() - started) + " ms");
  assert.equal(long.exercises.length, 1);
  assert.equal(long.exercises[0].title.slice(0, 3), "d (");
  assert.equal(W.splitExercises("##" + spaces + "c" + spaces + "(90 bpm)" + spaces + "\nR / L / R / L", 80).exercises[0].tempo, 90);
});

test("the skill's example worksheet passes the same checks, and the skill runs the checker before opening", () => {
  const blocks = skill.match(/```json\n([\s\S]*?)```/g) || [];
  assert.equal(blocks.length, 1, "SKILL.md has one JSON example");
  const sample = JSON.parse(blocks[0].replace(/^```json\n|```$/g, ""));
  assert.deepEqual(W.validateSet(sample, N).errors, []);
  assert.match(skill, /^---\nname: [a-z-]+\ndescription: .+\n---\n/);
  assert.match(skill, /node skill\/check\.js worksheets\/<name>\.json/);
  assert.match(skill, /jsc skill\/check\.js -- worksheets\/<name>\.json/);
  assert.ok(skill.indexOf("check.js") < skill.indexOf("worksheet.html?set="), "check, then open");
  W.SET_KEYS.concat(W.EXERCISE_KEYS.filter((k) => k !== "id")).forEach((k) => assert.ok(skill.indexOf("`" + k + "`") !== -1, "SKILL.md documents " + k));
  assert.ok(!/yt-dlp|youtube-dl|\bwget\b|\bcurl\b/i.test(skill), "the skill never fetches media");
});
