"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const N = require("../js/notation.js");
const P = require("../js/player.js");
const K = require("../js/kit.js");

const SIXTEENTHS = "R L R L / R L R L / R L R L / R L R L";
const EPS = 1e-9;

/*
 * Drive a scheduler with a fake clock that ticks every `step` seconds, the way the
 * browser timer would, and record each event with the clock time it was queued at.
 */
function run(text, opts, until, hooks) {
  const events = [];
  let ended = null;
  let now = opts.clockStart === undefined ? 0 : opts.clockStart;
  const s = P.createScheduler(N.parse(text), Object.assign({}, opts, {
    onEvent: (e) => { e.queuedAt = now; events.push(e); },
    onEnd: (t) => { ended = t; }
  }));
  s.start(opts.startAt === undefined ? now + 0.1 : opts.startAt);
  const step = opts.step || 0.025;
  /* opts.jitter(): extra delay in seconds added to each timer gap, as a busy page would */
  const gap = () => step + (opts.jitter ? opts.jitter() : 0);
  for (; now <= until + EPS; now = Math.round((now + gap()) * 1e6) / 1e6) {
    if (hooks && hooks[now.toFixed(3)]) hooks[now.toFixed(3)](s);
    s.tick(now);
  }
  return { events, ended, s, notes: events.filter((e) => e.kind === "note"), clicks: events.filter((e) => e.kind === "click") };
}

function close(a, b, msg) {
  assert.ok(Math.abs(a - b) < 1e-6, (msg || "") + " expected " + b + ", got " + a);
}

function checkWindow(events, lookahead) {
  if (lookahead === undefined) lookahead = P.LOOKAHEAD;
  let last = -Infinity;
  events.forEach((e) => {
    assert.ok(e.time >= e.queuedAt - EPS, "queued after its time: " + e.time + " at " + e.queuedAt);
    assert.ok(e.time < e.queuedAt + lookahead + EPS, "queued too early: " + e.time + " at " + e.queuedAt);
    assert.ok(e.time >= last - EPS, "events out of order");
    last = e.time;
  });
}

test("without a count-in: 16 hits in the bar's window, none early or late", () => {
  const r = run(SIXTEENTHS, { bpm: 120, startAt: 1, lookahead: 0.1 }, 4);
  assert.equal(r.notes.length, 16);
  assert.equal(r.clicks.length, 0);
  r.notes.forEach((e, k) => close(e.time, 1 + k * 0.125, "note " + k));
  assert.ok(r.notes.every((e) => e.time >= 1 - EPS && e.time < 3));
  checkWindow(r.events, 0.1);
  close(r.ended, 3, "end");
  assert.equal(r.s.state().running, false);
});

test("with a count-in: one bar of clicks first, then the same 16 hits a bar later", () => {
  const r = run(SIXTEENTHS, { bpm: 120, startAt: 1, countIn: true }, 6);
  assert.equal(r.clicks.length, 4);
  r.clicks.forEach((c, k) => {
    close(c.time, 1 + k * 0.5, "click " + k);
    assert.equal(c.countIn, true);
    assert.equal(c.strong, k === 0);
    assert.equal(c.bar, -1);
  });
  assert.equal(r.notes.length, 16);
  assert.ok(r.notes.every((e) => e.time >= 3 - EPS && e.time < 5));
  close(r.notes[0].time, 3);
  checkWindow(r.events);
  close(r.ended, 5, "end");
});

test("the count-in follows the time signature", () => {
  const r = run("time: 3/4\nR / L / R", { bpm: 60, startAt: 0, countIn: true }, 7);
  assert.equal(r.clicks.length, 3);
  assert.equal(r.notes.length, 3);
  close(r.notes[0].time, 3);
  close(r.ended, 6);
});

test("the click adds one tick per beat, before the note on the same beat", () => {
  const r = run(SIXTEENTHS, { bpm: 120, startAt: 1, click: true }, 4);
  assert.equal(r.clicks.length, 4);
  assert.equal(r.notes.length, 16);
  assert.equal(r.events[0].kind, "click");
  assert.equal(r.events[1].kind, "note");
  r.clicks.forEach((c, k) => { close(c.time, 1 + k * 0.5); assert.equal(c.countIn, false); });
});

test("looping repeats the exercise without a gap and keeps counting passes", () => {
  const r = run(SIXTEENTHS + " | R / R / R / R", { bpm: 120, startAt: 1, loop: true, countIn: true }, 11.05);
  const notes = r.notes;
  /* count-in 1..3 s, then a 4 s pass (two bars) from 3, 7, 11 */
  assert.equal(notes.filter((e) => e.pass === 0).length, 20);
  assert.equal(notes.filter((e) => e.pass === 1).length, 20);
  close(notes.find((e) => e.pass === 1).time, 7);
  close(notes.find((e) => e.pass === 2).time, 11);
  assert.equal(r.clicks.length, 4, "the count-in is not repeated");
  assert.equal(r.ended, null);
  assert.equal(r.s.state().running, true);
  checkWindow(r.events);
});

test("a tempo change takes effect at the next bar line", () => {
  const hooks = { "1.500": (s) => s.setTempo(120) };
  const r = run("R / R / R / R | R / R / R / R", { bpm: 60, startAt: 0 }, 7, hooks);
  const times = r.notes.map((e) => Math.round(e.time * 1000) / 1000);
  assert.deepEqual(times, [0, 1, 2, 3, 4, 4.5, 5, 5.5]);
  close(r.ended, 6);
  assert.equal(r.s.state().bpm, 120);
});

test("a tempo change inside the look-ahead window waits for the bar after", () => {
  assert.equal(P.LOOKAHEAD, 0.15);
  /* at 3.875 s the scheduler already looks past the bar line at 4 s and fixes bar 2 at 60 bpm */
  const hooks = { "3.900": (s) => s.setTempo(120) };
  const r = run("R / R / R / R | R / R / R / R | R / R / R / R", { bpm: 60, startAt: 0 }, 11, hooks);
  const times = r.notes.map((e) => Math.round(e.time * 1000) / 1000);
  assert.deepEqual(times, [0, 1, 2, 3, 4, 5, 6, 7, 8, 8.5, 9, 9.5]);
  close(r.ended, 10);
});

test("tempo set before starting is used from the first bar; bad tempos are refused", () => {
  const s = P.createScheduler(N.parse("R / R / R / R"), { bpm: 60 });
  s.setTempo(240);
  assert.equal(s.state().bpm, 240);
  assert.throws(() => s.setTempo(10), RangeError);
  assert.throws(() => s.setTempo(NaN), RangeError);
  assert.throws(() => P.createScheduler(N.parse("R / R / R / R"), { bpm: 1000 }), RangeError);
  assert.throws(() => P.createScheduler({}), TypeError);
  assert.throws(() => s.start(), TypeError);
});

test("rests make no sound, stacked notes sound every drum", () => {
  const r = run("hh+bd - hh+sn - / - / - / -", { bpm: 120, startAt: 0 }, 3);
  assert.equal(r.notes.length, 2);
  assert.deepEqual(r.notes[0].voices.map((v) => v.voice), ["hh", "bd"]);
  assert.deepEqual(r.notes[1].voices.map((v) => v.voice), ["hh", "sn"]);
  close(r.notes[1].time, 0.25);
});

test("swing moves the e and the a of each beat to the last third of their 8th", () => {
  const r = run("swing: on\n" + SIXTEENTHS, { bpm: 60, startAt: 0 }, 5);
  const firstBeat = r.notes.slice(0, 4).map((e) => Math.round(e.time * 1e4) / 1e4);
  assert.deepEqual(firstBeat, [0, 0.3333, 0.5, 0.8333]);
  assert.equal(P.swungTick(30), 32);
  assert.equal(P.swungTick(36), 36);
});

test("stop() ends the run at once", () => {
  const hooks = { "0.500": (s) => s.stop() };
  const r = run(SIXTEENTHS, { bpm: 60, startAt: 0 }, 5, hooks);
  assert.ok(r.notes.length < 16 && r.notes.length > 0);
  assert.ok(r.notes.every((e) => e.time < 0.6 + EPS));
  assert.equal(r.ended, null);
});

test("dynamics: marks win, unmarked snare ghosts only in accented exercises", () => {
  const v = (text, i, voice) => {
    const p = N.parse(text);
    return P.velocityFor(p.notes[i], voice || p.notes[i].voices[0], p.hasAccents);
  };
  const accented = "R> L R:t1 L~ / L_ hh F cs / R L R L / R L R L";
  assert.equal(v(accented, 0), 1);
  assert.equal(v(accented, 1), 0.17, "unmarked snare in an accented line is a ghost");
  assert.equal(v(accented, 2), 0.5, "unmarked tom plays medium");
  assert.equal(v(accented, 3), 0.5);
  assert.equal(v(accented, 4), 0.17);
  assert.equal(v(accented, 5), 0.5);
  assert.equal(v(accented, 6), 0.7);
  assert.equal(v(accented, 7), 0.78);
  const even = "R L R:t1 F / R / R / R";
  assert.equal(v(even, 0), 0.6);
  assert.equal(v(even, 2), 0.6);
  assert.equal(v(even, 3), 0.85);
});

test("the player sends every stroke to the kit and stops its timer at the end", () => {
  const calls = { hit: [], click: [], stopAll: 0 };
  const kit = {
    hit: (voice, time, vel, o) => calls.hit.push({ voice, time, vel, o }),
    click: (time, strong) => calls.click.push({ time, strong }),
    stopAll: () => { calls.stopAll++; }
  };
  const ctx = { currentTime: 10 };
  const realSet = globalThis.setInterval;
  const realClear = globalThis.clearInterval;
  let timerFn = null;
  let cleared = 0;
  globalThis.setInterval = (fn) => { timerFn = fn; return 1; };
  globalThis.clearInterval = () => { cleared++; };
  try {
    let endedAt = null;
    const counts = [];
    const player = P.createPlayer(ctx, kit, { onEnd: (t) => { endedAt = t; }, onCount: (t, b) => counts.push(b) });
    player.play(N.parse("R> L^ Lz R:t1+bd / R / R / R"), { bpm: 120, countIn: true, click: false, loop: false });
    assert.equal(player.playing(), true);
    while (ctx.currentTime < 15 && endedAt === null) { ctx.currentTime += 0.025; timerFn(); }
    assert.deepEqual(counts, [0, 1, 2, 3]);
    assert.equal(calls.click.length, 4);
    assert.equal(calls.hit.length, 8, "seven notes, one of them a two-drum stack");
    assert.equal(calls.hit[1].o.grace, 1);
    assert.equal(calls.hit[2].o.buzz, true);
    close(calls.hit[0].time, 10.15 + 2, "first note after a 0.15 s start delay and the count-in");
    close(endedAt, 10.15 + 4);
    assert.ok(cleared >= 1);
    assert.equal(player.playing(), false);
    player.stop();
    assert.ok(calls.stopAll >= 2);
  } finally {
    globalThis.setInterval = realSet;
    globalThis.clearInterval = realClear;
  }
});

test("every exercise plays one full pass: every note once, ending on time", () => {
  const data = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "exercises", "exercises.json"), "utf8"));
  data.sections.forEach((sec) => sec.exercises.forEach((e) => {
    const parsed = N.parse(e.notation.join("\n"));
    const spb = 60 / e.tempo;
    const bars = parsed.barCount + 1;   // plus the count-in
    const r = run(e.notation.join("\n"), { bpm: e.tempo, startAt: 0.15, countIn: true, step: 0.05 }, 0.2 + bars * parsed.beatsPerBar * spb);
    const sounding = parsed.notes.filter((n) => !n.rest);
    assert.equal(r.notes.length, sounding.length, e.id);
    assert.deepEqual(r.notes.map((x) => x.note.i), sounding.map((n) => n.i), e.id + ": order");
    assert.equal(r.clicks.length, parsed.beatsPerBar, e.id);
    close(r.ended, 0.15 + bars * parsed.beatsPerBar * spb, e.id + " end");
    r.notes.forEach((x) => x.voices.forEach((v) => assert.ok(v.velocity > 0 && v.velocity <= 1, e.id)));
    checkWindow(r.events);
  }));
});

/* A small seeded generator, so the jittered runs below are the same every time. */
function seeded(seed) {
  let x = seed >>> 0;
  return () => {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    return x / 4294967296;
  };
}

/* 16th-note drags at 100 bpm for ten minutes, with a timer that fires up to `maxLate` s late. */
function lateGraceStrokes(lookahead, maxLate) {
  const rand = seeded(7);
  const first = Math.max.apply(null, K.GRACE[2].map((g) => g.before));
  const minutes = 10;
  const bars = minutes * 100 / 4;
  const r = run("R^^ L^^ R^^ L^^ / R^^ L^^ R^^ L^^ / R^^ L^^ R^^ L^^ / R^^ L^^ R^^ L^^", {
    bpm: 100, startAt: 0.15, loop: true, lookahead, jitter: () => rand() * maxLate
  }, 0.15 + bars * 2.4 - 0.2);
  const drags = r.notes.filter((e) => e.note.grace === 2);
  const late = drags.filter((e) => e.time - first < e.queuedAt - EPS);
  return { drags: drags.length, late: late.length, first };
}

/* Measured once at load so the test name reports the numbers. */
const graceNow = lateGraceStrokes(P.LOOKAHEAD, 0.04);
const graceShort = lateGraceStrokes(0.1, 0.04);

test("a drag's first grace stroke is queued before it sounds, even with a timer up to 40 ms late (" +
     graceNow.drags + " drags, " + graceNow.late + " late; " + graceShort.late + " late with a 100 ms look-ahead)", () => {
  assert.equal(graceNow.first, 0.072);
  assert.ok(graceNow.drags > 3900, "expected about 4,000 drags, got " + graceNow.drags);
  assert.equal(graceNow.late, 0, graceNow.late + " of " + graceNow.drags + " drags would start late");
  /* the shorter window is too short for the same timer, which is why LOOKAHEAD is 150 ms */
  assert.ok(graceShort.late > 0);
});
