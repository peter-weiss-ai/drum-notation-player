/*
 * player.js - look-ahead scheduler and the player that drives the kit with it.
 *
 * The scheduler is plain logic with no timers and no audio: give it the parsed exercise
 * and call tick(now) often; it emits every event that falls before now + lookahead, each
 * with its exact time on the audio clock. A browser timer only decides when to look, so a
 * late timer moves nothing as long as it fires within the margin LOOKAHEAD leaves (below).
 * Tempo is fixed per bar: a new tempo is used from the first bar line the scheduler has
 * not reached yet, so a bar never changes speed halfway.
 *
 * Works as a browser script (sets window.DrumPlayer) and as a CommonJS module.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.DrumPlayer = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var TPB = 24;                 // ticks per beat, as in notation.js
  var MIN_BPM = 30;
  var MAX_BPM = 300;
  /*
   * How far ahead events are emitted, in seconds. A drag's first grace stroke sounds 72 ms
   * before its note (kit.js GRACE), and the page's timer runs every 25 ms, so 150 ms leaves
   * 150 - 25 - 72 = 53 ms for the timer to fire late before any stroke would be queued
   * after its time. With 100 ms that margin would be only 3 ms.
   */
  var LOOKAHEAD = 0.15;

  function checkTempo(bpm) {
    if (typeof bpm !== "number" || !isFinite(bpm) || bpm < MIN_BPM || bpm > MAX_BPM) {
      throw new RangeError("tempo must be a number from " + MIN_BPM + " to " + MAX_BPM + " bpm (got " + bpm + ")");
    }
    return bpm;
  }

  /*
   * How hard a voice of a note is played, 0..1. Marks always win: accent 1, medium 0.5,
   * ghost 0.17. Unmarked notes depend on the exercise: with no accents anywhere everything
   * is even; in an exercise with accents, unmarked snare notes are ghosts and unmarked toms
   * and cymbals play a normal medium stroke. Kick, cross-stick, crash and hi-hat foot keep
   * their own levels.
   */
  function velocityFor(note, voice, hasAccents) {
    if (voice === "bd") return note.accent ? 0.95 : hasAccents ? 0.7 : 0.85;
    if (voice === "cs") return note.accent ? 1 : 0.78;
    if (voice === "cr") return note.accent ? 1 : 0.9;
    if (voice === "hf") return 0.55;
    if (voice === "cb") return note.accent ? 1 : note.ghost ? 0.3 : 0.74;
    if (note.accent) return 1;
    if (note.medium) return 0.5;
    if (note.ghost) return 0.17;
    if (!hasAccents) return 0.6;
    return voice === "sn" ? 0.17 : 0.5;
  }

  /* Swung 16ths: the e and the a of each beat move to the last third of their 8th note. */
  function swungTick(tick) {
    var within = tick % TPB;
    return within === 6 || within === 18 ? tick + 2 : tick;
  }

  /* The notes of every bar, as ticks from the bar line, rests left out. */
  function notesByBar(parsed) {
    var bars = [];
    for (var b = 0; b < parsed.barCount; b++) bars.push([]);
    parsed.notes.forEach(function (n) {
      if (n.rest) return;
      var rel = n.t - n.bar * parsed.ticksPerBar;
      bars[n.bar].push({ tick: parsed.swing ? swungTick(rel) : rel, note: n });
    });
    return bars;
  }

  /*
   * createScheduler(parsed, {
   *   bpm, countIn (bool), click (bool), loop (bool), lookahead (seconds, default LOOKAHEAD),
   *   onEvent(e), onEnd(time)
   * })
   * Events: { kind: "note", time, note, voices: [{ voice, velocity }], bar, pass }
   *         { kind: "click", time, beat, strong, countIn, bar, pass }
   * bar is the exercise bar (-1 during the count-in); pass counts loops from 0.
   */
  function createScheduler(parsed, options) {
    if (!parsed || !parsed.notes || !parsed.ticksPerBar) throw new TypeError("createScheduler() needs the result of DrumNotation.parse()");
    var o = options || {};
    var bars = notesByBar(parsed);
    var beatsPerBar = parsed.beatsPerBar;
    var bpm = checkTempo(o.bpm === undefined ? 80 : o.bpm);
    var pendingBpm = null;
    var countIn = !!o.countIn;
    var click = !!o.click;
    var loop = !!o.loop;
    var lookahead = o.lookahead === undefined ? LOOKAHEAD : o.lookahead;
    var onEvent = o.onEvent || function () {};
    var onEnd = o.onEnd || function () {};

    var running = false;
    var barStart = 0;          // audio-clock time of the current bar line
    var spb = 60 / bpm;        // seconds per beat in the current bar
    var bar = 0;               // exercise bar, or -1 while counting in
    var pass = 0;
    var queue = [];            // events of the current bar not yet emitted, sorted by tick
    var endTime = null;

    function buildBar() {
      var evs = [];
      var b;
      if (bar === -1) {
        for (b = 0; b < beatsPerBar; b++) evs.push({ tick: b * TPB, kind: "click", beat: b, countIn: true });
        return evs;
      }
      if (click) for (b = 0; b < beatsPerBar; b++) evs.push({ tick: b * TPB, kind: "click", beat: b, countIn: false });
      bars[bar].forEach(function (x) { evs.push({ tick: x.tick, kind: "note", note: x.note }); });
      /* clicks first at equal ticks, so a downbeat click never trails its note */
      evs.sort(function (a, c) { return a.tick - c.tick || (a.kind === "click" ? -1 : 0) - (c.kind === "click" ? -1 : 0); });
      return evs;
    }

    function enterBar() {
      if (pendingBpm !== null) { bpm = pendingBpm; pendingBpm = null; }
      spb = 60 / bpm;
      queue = buildBar();
    }

    function emit(ev, time) {
      if (ev.kind === "click") {
        onEvent({ kind: "click", time: time, beat: ev.beat, strong: ev.beat === 0, countIn: ev.countIn, bar: bar, pass: pass });
        return;
      }
      var n = ev.note;
      onEvent({
        kind: "note",
        time: time,
        note: n,
        voices: n.voices.map(function (v) { return { voice: v, velocity: velocityFor(n, v, parsed.hasAccents) }; }),
        bar: bar,
        pass: pass
      });
    }

    /* Move to the next bar line; false when the exercise is over. */
    function advance() {
      barStart += beatsPerBar * spb;
      if (bar === -1) bar = 0;
      else if (bar + 1 < bars.length) bar++;
      else if (loop) { bar = 0; pass++; }
      else return false;
      enterBar();
      return true;
    }

    function start(atTime) {
      if (typeof atTime !== "number" || !isFinite(atTime)) throw new TypeError("start() needs the audio-clock time to start at");
      running = true;
      endTime = null;
      barStart = atTime;
      pass = 0;
      bar = countIn ? -1 : 0;
      enterBar();
    }

    /* Emit everything due before now + lookahead. Returns how many events were emitted. */
    function tick(now) {
      if (!running) return 0;
      var horizon = now + lookahead;
      var count = 0;
      for (;;) {
        while (queue.length) {
          var t = barStart + queue[0].tick / TPB * spb;
          if (t >= horizon) return count;
          emit(queue.shift(), t);
          count++;
        }
        var next = barStart + beatsPerBar * spb;
        if (next >= horizon) return count;
        if (!advance()) {
          running = false;
          endTime = next;
          onEnd(next);
          return count;
        }
      }
    }

    function setTempo(newBpm) {
      checkTempo(newBpm);
      if (!running) { bpm = newBpm; spb = 60 / bpm; pendingBpm = null; return; }
      pendingBpm = newBpm;
    }

    return {
      start: start,
      tick: tick,
      stop: function () { running = false; queue = []; },
      setTempo: setTempo,
      setClick: function (on) { click = !!on; },
      setLoop: function (on) { loop = !!on; },
      setLookahead: function (s) { lookahead = s; },
      state: function () {
        return { running: running, bar: bar, pass: pass, bpm: bpm, pendingBpm: pendingBpm, barStart: barStart, endTime: endTime };
      }
    };
  }

  /*
   * createPlayer(ctx, kit, { onNote(time, noteIndex), onCount(time, beat), onEnd(time) })
   * Browser glue: runs a scheduler on a 25 ms timer and sends its events to the kit.
   * play(parsed, settings) starts a fresh run; settings: bpm, countIn, click, loop.
   */
  function createPlayer(ctx, kit, hooks) {
    hooks = hooks || {};
    var sched = null;
    var timer = null;
    var INTERVAL_MS = 25;
    var START_DELAY = 0.15;   // room for grace notes before the first stroke

    function onEvent(e) {
      if (e.kind === "click") {
        kit.click(e.time, e.strong);
        if (e.countIn && hooks.onCount) hooks.onCount(e.time, e.beat);
        return;
      }
      e.voices.forEach(function (v) {
        kit.hit(v.voice, e.time, v.velocity, { grace: e.note.grace, buzz: e.note.buzz });
      });
      if (hooks.onNote) hooks.onNote(e.time, e.note.i);
    }

    function stop() {
      if (timer !== null) { clearInterval(timer); timer = null; }
      if (sched) sched.stop();
      sched = null;
      kit.stopAll();
    }

    function play(parsed, settings) {
      stop();
      sched = createScheduler(parsed, {
        bpm: settings.bpm, countIn: settings.countIn, click: settings.click, loop: settings.loop,
        onEvent: onEvent,
        onEnd: function (t) {
          if (timer !== null) { clearInterval(timer); timer = null; }
          if (hooks.onEnd) hooks.onEnd(t);
        }
      });
      sched.start(ctx.currentTime + START_DELAY);
      sched.tick(ctx.currentTime);
      timer = setInterval(function () { if (sched) sched.tick(ctx.currentTime); }, INTERVAL_MS);
    }

    return {
      play: play,
      stop: stop,
      playing: function () { return !!sched && sched.state().running; },
      setTempo: function (b) { if (sched) sched.setTempo(b); },
      setClick: function (on) { if (sched) sched.setClick(on); },
      setLoop: function (on) { if (sched) sched.setLoop(on); }
    };
  }

  return {
    createScheduler: createScheduler,
    createPlayer: createPlayer,
    velocityFor: velocityFor,
    swungTick: swungTick,
    LOOKAHEAD: LOOKAHEAD,
    MIN_BPM: MIN_BPM,
    MAX_BPM: MAX_BPM
  };
});
