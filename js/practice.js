/*
 * practice.js - the rules behind the practice view: playback speed, A-B loop points and the
 * size limits for transcribing a recording the user opens from their own computer.
 *
 * Pure functions only; app.js connects them to the page's <video> element. Times are in
 * seconds of the recording, so a loop stays put whatever the playback speed.
 *
 * Works as a browser script (sets window.DrumPractice) and as a CommonJS module.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.DrumPractice = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var MIN_SPEED = 0.5;     // below about half speed, browsers' pitch-preserving stretch smears drum hits
  var MAX_SPEED = 1;
  var SPEED_STEP = 0.05;
  var MIN_LOOP = 0.2;      // seconds; a shorter A-B loop would just stutter
  var MAX_DECODE_BYTES = 500 * 1024 * 1024;   // Transcribe reads the whole file into memory to decode its sound
  var MAX_DECODE_MINUTES = 20;                // and decodes the whole sound track before any trimming

  function round2(x) { return Math.round(x * 100) / 100; }

  /* A speed from 0.5 to 1 on 5% steps. Anything unreadable plays at full speed. */
  function clampSpeed(x) {
    var v = typeof x === "number" ? x : parseFloat(x);
    if (!isFinite(v)) return MAX_SPEED;
    v = Math.round(v / SPEED_STEP) * SPEED_STEP;
    return round2(Math.min(MAX_SPEED, Math.max(MIN_SPEED, v)));
  }

  function speedLabel(speed) {
    return Math.round(clampSpeed(speed) * 100) + "%";
  }

  /* duration is NaN or Infinity until the browser knows it (or for a live stream): then only 0 bounds the time. */
  function knownDuration(duration) {
    return typeof duration === "number" && isFinite(duration) && duration > 0 ? duration : null;
  }

  /* A time in the recording, clamped to [0, duration] and rounded to 1/100 s. */
  function clampTime(t, duration) {
    var v = typeof t === "number" ? t : parseFloat(t);
    if (!isFinite(v) || v < 0) v = 0;
    var dur = knownDuration(duration);
    if (dur !== null && v > dur) v = dur;
    return round2(v);
  }

  /*
   * setPoint(loop, "a" | "b", t, duration) -> a new { a, b } (either may be null).
   *   A moved to or past B starts a new loop: B is cleared.
   *   B with no A starts the loop at 0. B before A swaps them. B within MIN_LOOP after A
   *   is pushed out to MIN_LOOP (and A pulled back if that would pass the end).
   */
  function setPoint(loop, which, t, duration) {
    var a = loop && typeof loop.a === "number" ? loop.a : null;
    var b = loop && typeof loop.b === "number" ? loop.b : null;
    var dur = knownDuration(duration);
    t = clampTime(t, duration);
    if (which === "a") {
      a = t;
      if (b !== null && b - a < MIN_LOOP) b = null;
      return { a: a, b: b };
    }
    if (which !== "b") throw new TypeError('setPoint() takes "a" or "b"');
    if (a === null) a = 0;
    if (a - t >= MIN_LOOP) return { a: t, b: a };
    b = Math.max(t, a + MIN_LOOP);
    if (dur !== null && b > dur) {
      b = dur;
      a = Math.max(0, Math.min(a, dur - MIN_LOOP));
    }
    return { a: round2(a), b: round2(b) };
  }

  /* Where to jump to, or null: back to A once playback reaches B. */
  function loopTarget(loop, t, enabled) {
    if (!enabled || !loop || loop.a === null || loop.b === null) return null;
    return t >= loop.b ? loop.a : null;
  }

  /* Where the Play button starts: from where it is inside the loop (or with no loop), otherwise from A. */
  function playFrom(loop, t, enabled) {
    if (!enabled || !loop || loop.a === null || loop.b === null) return t;
    return t >= loop.a && t < loop.b ? t : loop.a;
  }

  /* The loop's place on a bar the width of the whole recording, in percent; null without both points. */
  function loopRegion(loop, duration) {
    var dur = knownDuration(duration);
    if (dur === null || !loop || loop.a === null || loop.b === null) return null;
    var left = Math.min(100, Math.max(0, loop.a / dur * 100));
    var right = Math.min(100, Math.max(left, loop.b / dur * 100));
    return { left: round2(left), width: round2(right - left) };
  }

  /*
   * Whether Transcribe may decode a file: "bytes" or "minutes" when it is over a limit, "wait"
   * while the player is still reading its length (duration NaN), or "" to go ahead. When the
   * player can't play the file (failed), no length will come, so only the size counts; app.js
   * checks the decoded sound's length again.
   */
  function decodeCheck(bytes, duration, failed) {
    if (bytes > MAX_DECODE_BYTES) return "bytes";
    if (!failed && typeof duration === "number" && isNaN(duration)) return "wait";
    if (isFinite(duration) && duration > MAX_DECODE_MINUTES * 60) return "minutes";
    return "";
  }

  /* 65.25 -> "1:05.2"; null -> "-" */
  function formatTime(t) {
    if (typeof t !== "number" || !isFinite(t)) return "-";
    var tenths = Math.floor(Math.max(0, t) * 10 + 1e-6);
    var m = Math.floor(tenths / 600);
    var s = (tenths % 600) / 10;
    return m + ":" + (s < 10 ? "0" : "") + s.toFixed(1);
  }

  return {
    MIN_SPEED: MIN_SPEED,
    MAX_SPEED: MAX_SPEED,
    SPEED_STEP: SPEED_STEP,
    MIN_LOOP: MIN_LOOP,
    MAX_DECODE_BYTES: MAX_DECODE_BYTES,
    MAX_DECODE_MINUTES: MAX_DECODE_MINUTES,
    clampSpeed: clampSpeed,
    speedLabel: speedLabel,
    clampTime: clampTime,
    setPoint: setPoint,
    loopTarget: loopTarget,
    playFrom: playFrom,
    loopRegion: loopRegion,
    formatTime: formatTime,
    decodeCheck: decodeCheck
  };
});
