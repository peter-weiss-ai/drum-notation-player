"use strict";
/*
 * practice.test.js - the practice view's speed and A-B loop rules (js/practice.js).
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const P = require("../js/practice.js");

test("speed stays between 50% and 100% on 5% steps", () => {
  assert.equal(P.clampSpeed(0.3), 0.5);
  assert.equal(P.clampSpeed(0), 0.5);
  assert.equal(P.clampSpeed(-1), 0.5);
  assert.equal(P.clampSpeed(1.4), 1);
  assert.equal(P.clampSpeed(0.73), 0.75);
  assert.equal(P.clampSpeed(0.62), 0.6);
  assert.equal(P.clampSpeed("0.8"), 0.8, "a range input's value is text");
  assert.equal(P.clampSpeed(NaN), 1, "unreadable plays at full speed");
  assert.equal(P.clampSpeed(undefined), 1);
  assert.equal(P.clampSpeed(Infinity), 1);
  for (let pct = 50; pct <= 100; pct += 5) {
    assert.equal(P.clampSpeed(pct / 100), pct / 100, pct + "% is kept exactly");
    assert.equal(P.speedLabel(pct / 100), pct + "%");
  }
  /* the minus and plus buttons step from the current speed and stop at the ends */
  let s = 1;
  for (let i = 0; i < 20; i++) s = P.clampSpeed(s - P.SPEED_STEP);
  assert.equal(s, P.MIN_SPEED);
  for (let i = 0; i < 20; i++) s = P.clampSpeed(s + P.SPEED_STEP);
  assert.equal(s, P.MAX_SPEED);
});

test("loop points are clamped to the recording and rounded to 1/100 s", () => {
  assert.equal(P.clampTime(-3, 60), 0);
  assert.equal(P.clampTime(75, 60), 60);
  assert.equal(P.clampTime(12.3456, 60), 12.35);
  assert.equal(P.clampTime(NaN, 60), 0);
  assert.equal(P.clampTime(500, NaN), 500, "no upper bound until the duration is known");
  assert.equal(P.clampTime(500, Infinity), 500, "or for a stream with no end");
});

test("setting A and B makes a loop, in either order", () => {
  let loop = { a: null, b: null };
  loop = P.setPoint(loop, "a", 10, 60);
  assert.deepEqual(loop, { a: 10, b: null });
  loop = P.setPoint(loop, "b", 12.5, 60);
  assert.deepEqual(loop, { a: 10, b: 12.5 });
  /* B set before A swaps them */
  assert.deepEqual(P.setPoint({ a: 10, b: null }, "b", 4, 60), { a: 4, b: 10 });
  /* B with no A loops from the start */
  assert.deepEqual(P.setPoint({ a: null, b: null }, "b", 8, 60), { a: 0, b: 8 });
  /* moving A keeps B when the loop still has room */
  assert.deepEqual(P.setPoint({ a: 10, b: 12.5 }, "a", 11, 60), { a: 11, b: 12.5 });
});

test("a loop is never shorter than the minimum, even at the ends of the recording", () => {
  /* B on top of A is pushed out */
  assert.deepEqual(P.setPoint({ a: 10, b: null }, "b", 10, 60), { a: 10, b: 10 + P.MIN_LOOP });
  assert.deepEqual(P.setPoint({ a: 10, b: null }, "b", 9.95, 60), { a: 10, b: 10 + P.MIN_LOOP }, "just before A is too close to swap");
  /* near the end, A is pulled back instead */
  assert.deepEqual(P.setPoint({ a: 59.9, b: null }, "b", 60, 60), { a: 60 - P.MIN_LOOP, b: 60 });
  /* A moved onto or past B starts a new loop */
  assert.deepEqual(P.setPoint({ a: 10, b: 12.5 }, "a", 12.4, 60), { a: 12.4, b: null });
  assert.deepEqual(P.setPoint({ a: 10, b: 12.5 }, "a", 30, 60), { a: 30, b: null });
  /* a recording shorter than the minimum loops whole */
  assert.deepEqual(P.setPoint({ a: null, b: null }, "b", 0.1, 0.15), { a: 0, b: 0.15 });
  /* points outside the recording land on its ends */
  assert.deepEqual(P.setPoint({ a: null, b: null }, "a", -2, 60), { a: 0, b: null });
  assert.deepEqual(P.setPoint({ a: 50, b: null }, "b", 99, 60), { a: 50, b: 60 });
  assert.throws(() => P.setPoint({ a: 1, b: 2 }, "c", 1, 60), TypeError);
  /* every result is a usable loop */
  const times = [0, 0.05, 0.1, 0.2, 5, 9.9, 10, 10.1, 30, 59.85, 59.9, 60, 61];
  times.forEach((a) => times.forEach((b) => {
    const loop = P.setPoint(P.setPoint({ a: null, b: null }, "a", a, 60), "b", b, 60);
    assert.ok(loop.a >= 0 && loop.b <= 60, JSON.stringify(loop));
    assert.ok(loop.b - loop.a >= P.MIN_LOOP - 1e-9, "A " + a + ", B " + b + " gave " + JSON.stringify(loop));
  }));
});

test("playback jumps back to A at B, only while looping is on", () => {
  const loop = { a: 10, b: 12.5 };
  assert.equal(P.loopTarget(loop, 11, true), null);
  assert.equal(P.loopTarget(loop, 12.5, true), 10);
  assert.equal(P.loopTarget(loop, 40, true), 10, "seeking past B goes back to A too");
  assert.equal(P.loopTarget(loop, 5, true), null, "playing from before A is a lead-in");
  assert.equal(P.loopTarget(loop, 13, false), null);
  assert.equal(P.loopTarget({ a: 10, b: null }, 13, true), null);
  assert.equal(P.loopTarget({ a: null, b: null }, 13, true), null);
  /* the page's Play button starts inside the loop */
  assert.equal(P.playFrom(loop, 11, true), 11);
  assert.equal(P.playFrom(loop, 5, true), 10);
  assert.equal(P.playFrom(loop, 12.5, true), 10);
  assert.equal(P.playFrom(loop, 5, false), 5);
  assert.equal(P.playFrom({ a: 10, b: null }, 5, true), 5);
});

test("at half speed with a frame every 16 ms, a 2.5 s loop overshoots B by at most one frame (11 loops in 60 s)", () => {
  const loop = P.setPoint(P.setPoint({ a: null, b: null }, "a", 10, 180), "b", 12.5, 180);
  const speed = P.clampSpeed(0.5);
  const frame = 0.016;
  let t = loop.a;
  let jumps = 0;
  let overshoot = 0;
  for (let wall = 0; wall < 60 - 1e-9; wall += frame) {
    t += frame * speed;
    const to = P.loopTarget(loop, t, true);
    if (to !== null) {
      overshoot = Math.max(overshoot, t - loop.b);
      t = to;
      jumps++;
    }
    assert.ok(t >= loop.a && t < loop.b + frame * speed);
  }
  assert.equal(jumps, 11);
  assert.ok(overshoot <= frame * speed + 1e-9, "overshoot " + overshoot);
});

test("the loop bar and time labels", () => {
  assert.deepEqual(P.loopRegion({ a: 15, b: 30 }, 60), { left: 25, width: 25 });
  assert.deepEqual(P.loopRegion({ a: 0, b: 60 }, 60), { left: 0, width: 100 });
  assert.equal(P.loopRegion({ a: 15, b: null }, 60), null);
  assert.equal(P.loopRegion({ a: 15, b: 30 }, NaN), null, "nothing to draw before the duration is known");
  assert.equal(P.formatTime(0), "0:00.0");
  assert.equal(P.formatTime(65.25), "1:05.2");
  assert.equal(P.formatTime(59.96), "0:59.9", "rounds down, so a label never shows a later time than the point");
  assert.equal(P.formatTime(600), "10:00.0");
  assert.equal(P.formatTime(null), "-");
});

test("transcription refuses files over 500 MB or 20 minutes, and waits for the length", () => {
  const MB = 1024 * 1024;
  assert.equal(P.decodeCheck(10 * MB, 180, false), "");
  assert.equal(P.decodeCheck(501 * MB, 180, false), "bytes");
  assert.equal(P.decodeCheck(10 * MB, 21 * 60, false), "minutes");
  assert.equal(P.decodeCheck(10 * MB, NaN, false), "wait", "a long file would be decoded whole before its length is known");
  assert.equal(P.decodeCheck(10 * MB, NaN, true), "", "a file the player can't play gets no length: the size limit and the decoded length guard it");
  assert.equal(P.decodeCheck(501 * MB, NaN, true), "bytes");
  assert.equal(P.decodeCheck(10 * MB, Infinity, false), "", "a stream-like file has no length to check before decoding");
  assert.equal(P.decodeCheck(0, 20 * 60 + 1, false), "minutes", "the decoded sound's length is checked too");
});
