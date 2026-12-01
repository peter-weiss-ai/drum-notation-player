"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const N = require("../js/notation.js");
const E = require("../js/engrave.js");

const data = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "exercises", "exercises.json"), "utf8"));
const exercises = [];
data.sections.forEach((s) => s.exercises.forEach((e) => exercises.push(e)));

function engraveText(text, opts) {
  return E.engrave(N.parse(text), opts);
}

/* Tags must nest and close; attribute values must be quoted. Enough to catch broken markup. */
function checkWellFormed(svg, where) {
  const stack = [];
  const re = /<(\/?)([a-zA-Z]+)((?:\s+[a-zA-Z][a-zA-Z0-9:-]*="[^"<>]*")*)\s*(\/?)>/g;
  let pos = 0;
  let m;
  while ((m = re.exec(svg)) !== null) {
    const between = svg.slice(pos, m.index);
    assert.ok(between.indexOf("<") === -1, where + ": stray < near " + JSON.stringify(svg.slice(pos, pos + 40)));
    pos = re.lastIndex;
    if (m[1]) assert.equal(stack.pop(), m[2], where + ": mismatched </" + m[2] + ">");
    else if (!m[4]) stack.push(m[2]);
  }
  assert.ok(svg.slice(pos).indexOf("<") === -1, where + ": unparsed markup at the end");
  assert.equal(stack.length, 0, where + ": unclosed " + stack.join(", "));
}

function distance(a, b) {
  return Math.sqrt((a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y));
}

test("every exercise engraves to clean SVG with no NaN or undefined", () => {
  let count = 0;
  exercises.forEach((e) => {
    const parsed = N.parse(e.notation.join("\n"));
    const out = E.engrave(parsed, { counts: !!e.counts, label: e.title });
    assert.equal(out.svgs.length, parsed.lines.length, e.id);
    out.svgs.forEach((svg, i) => {
      count++;
      assert.ok(!/NaN|undefined|Infinity|null|\[object/.test(svg), e.id + " line " + (i + 1) + " has a bad token");
      assert.ok(svg.indexOf("<svg ") === 0, e.id);
      checkWellFormed(svg, e.id + " line " + (i + 1));
      const w = +/ width="([\d.]+)"/.exec(svg)[1];
      const h = +/ height="([\d.]+)"/.exec(svg)[1];
      assert.ok(w > 50 && w < 1200 && h > 30 && h < 160, e.id + " size " + w + "x" + h);
    });
  });
  assert.ok(count >= exercises.length);
});

test("every sounding note is drawn once and can be found by its index", () => {
  exercises.forEach((e) => {
    const parsed = N.parse(e.notation.join("\n"));
    const all = E.engrave(parsed).svgs.join("");
    parsed.notes.forEach((n) => {
      const hits = all.split('data-i="' + n.i + '"').length - 1;
      assert.equal(hits, 1, e.id + " note " + n.i);
    });
  });
});

/* Measured once at load so the test name reports the numbers. */
const tuplets = (() => {
  const r = { checked: 0, parsed: 0, moved: 0, closest: Infinity, failures: [] };
  exercises.forEach((e) => {
    const parsed = N.parse(e.notation.join("\n"));
    parsed.lines.forEach((l) => l.bars.forEach((b) => b.beats.forEach((be) => { r.parsed += be.tuplets.length; })));
    const out = E.engrave(parsed, { counts: !!e.counts });
    out.layout.lines.forEach((line) => {
      line.tuplets.forEach((t) => {
        r.checked++;
        if (t.moved) r.moved++;
        line.accents.forEach((a) => {
          const d = distance(a, t);
          r.closest = Math.min(r.closest, d);
          if (d < 8) r.failures.push(e.id + ": tuplet " + t.n + " at x=" + t.x + " is " + d.toFixed(1) + " px from an accent");
        });
      });
    });
  });
  return r;
})();

test("tuplet numbers sit at least 8 px from accent marks (" + tuplets.checked + " numbers, " + tuplets.moved +
     " moved off an accent, closest " + tuplets.closest.toFixed(1) + " px)", () => {
  assert.deepEqual(tuplets.failures, []);
  assert.equal(tuplets.checked, tuplets.parsed, "every tuplet the parser found is drawn and checked");
  assert.ok(tuplets.checked > 100, "expected the exercises to contain tuplets");
  assert.ok(tuplets.moved > 0, "expected at least one number to have been moved off an accent");
});

test("a centered tuplet number that would hit an accent slides to a free note", () => {
  const out = engraveText("R L> R> L R F / R L R L R L / R L R L R L / R L R L R L");
  const t = out.layout.lines[0].tuplets[0];
  assert.equal(t.moved, true);
  assert.equal(t.raised, false);
  out.layout.lines[0].accents.forEach((a) => assert.ok(Math.abs(a.x - t.x) >= 9));
});

test("with no free note left, the tuplet number moves up a row", () => {
  const out = engraveText("R> L> R> L> R> L> / R> L> R> L> R> L> / R L R L / R L R L");
  const line = out.layout.lines[0];
  assert.equal(line.tuplets.length, 2);
  line.tuplets.forEach((t) => {
    assert.equal(t.raised, true);
    assert.ok(t.y < out.layout.accentY - 8);
    line.accents.forEach((a) => assert.ok(distance(a, t) >= 8));
  });
});

test("beams: 16ths get two levels, 8ths one, quarters none, a lone 8th gets a flag", () => {
  const beams = (svg) => (svg.match(/<rect [^>]*height="2.6"/g) || []).length;
  const flags = (svg) => (svg.match(/q5.6 2 4.4 8.6/g) || []).length;
  assert.equal(beams(engraveText("R L R L / R / R / R").svgs[0]), 6);
  assert.equal(beams(engraveText("R L / R / R / R").svgs[0]), 1);
  assert.equal(beams(engraveText("R / R / R / R").svgs[0]), 0);
  assert.equal(flags(engraveText("R - / R / R / R").svgs[0]), 1);
  assert.equal(beams(engraveText("(R L) R L L / R / R / R").svgs[0]), 4 + 4 + 1, "two 32nds and three 16ths: two full levels plus a 32nd beam over the pair");
});

test("marks: accents, stickings, ghosts, grace notes, buzz and counts", () => {
  const svg = engraveText("R> L_ F Lz / sn^ sn^^ hh cr / R L R L / R L R L", { counts: true }).svgs[0];
  assert.equal((svg.match(/class="acc"/g) || []).length, 1);
  assert.equal((svg.match(/class="stk"/g) || []).length, 11);
  assert.equal((svg.match(/class="stk f"/g) || []).length, 1, "the foot letter is styled apart");
  assert.equal((svg.match(/class="bz"/g) || []).length, 1);
  assert.equal((svg.match(/q-2.4 4 0 8/g) || []).length, 1, "ghost in parentheses");
  assert.equal((svg.match(/rx="2.[13]"/g) || []).length, 3, "one flam grace note plus two for the drag");
  const counts = (svg.match(/class="cnt">([^<]*)</g) || []).map((s) => s.replace(/.*>/, "").replace("<", ""));
  assert.deepEqual(counts.slice(0, 4), ["1", "e", "&amp;", "a"]);
});

test("repeat signs open the first line and close the last", () => {
  const out = engraveText("R L R L / R L R L / R L R L / R L R L\nR R L L / R R L L / R R L L / R R L L");
  const dots = (svg) => (svg.match(/r="1.6"/g) || []).length;
  assert.equal(dots(out.svgs[0]), 2);
  assert.equal(dots(out.svgs[1]), 2);
  assert.ok(out.svgs[0].indexOf('x="8"') !== -1, "start repeat at the left edge of line 1");
  const plain = engraveText("R / R / R / R", { repeat: false }).svgs[0];
  assert.equal(dots(plain), 0);
});

test("all lines of an exercise share one height, and labels are escaped", () => {
  const out = engraveText("cr / R / R / R\nR / R / R / R", { label: 'Fill <"A">' });
  const heights = out.svgs.map((s) => / height="([\d.]+)"/.exec(s)[1]);
  assert.equal(heights[0], heights[1]);
  assert.ok(out.svgs[0].indexOf('aria-label="Fill &lt;&quot;A&quot;&gt;, line 1"') !== -1);
});

test("engrave() rejects input that was not parsed", () => {
  assert.throws(() => E.engrave({}), TypeError);
  assert.throws(() => E.engrave(null), TypeError);
});

/* Maps a height below the top staff line to the phrase docs/NOTATION.md uses for it. */
function placeName(y) {
  const names = {
    "-5": "on a ledger line above the staff", "-2.5": "above the top line",
    "0": "top line", "5": "second line from the top", "10": "middle line", "15": "second line from the bottom", "20": "bottom line",
    "2.5": "top space", "7.5": "second space from the top", "12.5": "second space from the bottom", "17.5": "bottom space",
    "22.5": "below the staff"
  };
  return names[String(y)];
}

test("the drum table in docs/NOTATION.md says where the engraver draws each drum", () => {
  const doc = fs.readFileSync(path.join(__dirname, "..", "docs", "NOTATION.md"), "utf8");
  const rows = {};
  doc.split("\n").forEach((line) => {
    const m = /^\| `([a-z0-9]+)` \| [^|]+ \| ([^|]+) \|$/.exec(line);
    if (m) rows[m[1]] = m[2];
  });
  Object.keys(N.VOICES).forEach((v) => {
    assert.ok(rows[v], "no row for " + v);
    const where = placeName(E.POS[v]);
    assert.ok(where, v + " sits at an unnamed height " + E.POS[v]);
    assert.ok(rows[v].indexOf(where) !== -1, v + ": the table says '" + rows[v] + "', the engraver draws it " + where);
  });
});
