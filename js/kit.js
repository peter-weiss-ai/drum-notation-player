/*
 * kit.js - the drum kit: recorded one-shots where they exist, synthesized voices for the rest.
 *
 * Snare, toms and hi-hat play CC0 recordings (see NOTICE) at several stroke strengths; the
 * snare and toms have two takes per strength, picked at random for each stroke. Kick, ride,
 * crash, cowbell, cross-stick and hi-hat foot are synthesized, and every voice falls back to
 * its synthesized version if the recordings can't be fetched or decoded (for example when
 * the page is opened from a file).
 *
 * Works as a browser script (sets window.DrumKit) and as a CommonJS module. Nothing runs
 * at load time; createKit() needs a Web Audio context.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.DrumKit = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  /* Velocity layers, soft to loud, and how many takes (rr1, rr2) each layer has. */
  var LAYERS = {
    sn: ["v3", "v5", "v7", "v9"],
    t1: ["v2", "v3", "v4"],
    ft: ["v2", "v3", "v4"],
    hh: ["v2", "v3", "v4"]
  };
  var ROUND_ROBIN = { sn: 2, t1: 2, ft: 2, hh: 1 };
  /* Which recording each voice uses, its playback rate (pitch) and level. */
  var SAMPLED = {
    sn: { src: "sn", rate: 1, level: 1 },
    t1: { src: "t1", rate: 1.15, level: 0.66 },
    t2: { src: "t1", rate: 0.97, level: 0.7 },
    ft: { src: "ft", rate: 1, level: 0.72 },
    hh: { src: "hh", rate: 1, level: 0.7 }
  };
  var LOAD_TIMEOUT_MS = 10000;   // per recording
  /* Grace strokes: seconds before the main stroke, and how hard they are played. */
  var GRACE = {
    1: [{ before: 0.032, velocity: 0.2 }],                                        // flam
    2: [{ before: 0.072, velocity: 0.16 }, { before: 0.037, velocity: 0.19 }]    // drag
  };

  function sampleNames() {
    var out = [];
    Object.keys(LAYERS).forEach(function (d) {
      LAYERS[d].forEach(function (layer) {
        for (var r = 1; r <= ROUND_ROBIN[d]; r++) out.push(d + "_" + layer + "_rr" + r);
      });
    });
    return out;
  }

  /*
   * Which recording plays for a voice at a velocity (0..1). rand is a function returning
   * [0, 1); tests pass a fixed one. Returns a sample name, or null for a synthesized voice.
   */
  function sampleFor(voice, velocity, rand) {
    var cfg = SAMPLED[voice];
    if (!cfg) return null;
    var src = cfg.src;
    var layers = LAYERS[src];
    var li;
    if (src === "sn") li = velocity >= 0.8 ? 3 : velocity >= 0.3 ? 2 : (rand() < 0.5 ? 1 : 0);  // ghosts use both soft layers
    else li = velocity >= 0.55 ? 2 : velocity >= 0.3 ? 1 : 0;
    var rr = 1 + Math.floor(rand() * ROUND_ROBIN[src]);
    return src + "_" + layers[li] + "_rr" + rr;
  }

  function withTimeout(promise, ms, what) {
    return new Promise(function (resolve, reject) {
      var timer = setTimeout(function () { reject(new Error(what + " timed out")); }, ms);
      promise.then(function (v) { clearTimeout(timer); resolve(v); }, function (e) { clearTimeout(timer); reject(e); });
    });
  }

  function decode(ctx, bytes) {
    /* Older Safari only has the callback form of decodeAudioData. */
    return new Promise(function (resolve, reject) {
      var p = ctx.decodeAudioData(bytes, resolve, reject);
      if (p && typeof p.then === "function") p.then(resolve, reject);
    });
  }

  /*
   * createKit(ctx, { rand, loadTimeoutMs }) -> {
   *   load(baseUrl) -> Promise<{ loaded, failed }>   fetch and decode the recordings
   *   hit(voice, time, velocity, opts)                 one stroke; opts.grace (1 flam, 2 drag), opts.buzz
   *   click(time, strong)                              metronome click
   *   stopAll()                                        silence everything scheduled
   *   recorded()                                       names of the voices that play recordings
   * }
   */
  function createKit(ctx, options) {
    options = options || {};
    var rand = options.rand || Math.random;
    var loadTimeout = options.loadTimeoutMs || LOAD_TIMEOUT_MS;
    var buffers = {};
    var active = new Set();
    var bus = null;
    var drive = null;

    function vary(spread) { return 1 + (rand() * 2 - 1) * spread; }

    function track(node, endTime) {
      active.add(node);
      node.onended = function () { active.delete(node); };
      if (typeof endTime === "number") node.stop(endTime);
    }

    /* Shared output: a short generated room plus a limiter that only catches overs. */
    function output() {
      if (bus) return bus;
      var lim = ctx.createDynamicsCompressor();
      lim.threshold.value = -1.5; lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = 0.001; lim.release.value = 0.08;
      lim.connect(ctx.destination);
      var len = Math.floor(0.32 * ctx.sampleRate);
      var ir = ctx.createBuffer(2, len, ctx.sampleRate);
      for (var c = 0; c < 2; c++) {
        var ch = ir.getChannelData(c);
        for (var i = 0; i < len; i++) ch[i] = (rand() * 2 - 1) * Math.pow(1 - i / len, 3.5);
      }
      var conv = ctx.createConvolver();
      conv.buffer = ir;
      var wet = ctx.createGain(); wet.gain.value = 0.07;
      conv.connect(wet); wet.connect(lim);
      var dry = ctx.createGain(); dry.gain.value = 0.7;
      dry.connect(lim); dry.connect(conv);
      bus = dry;
      return bus;
    }

    function load(baseUrl) {
      var base = baseUrl || "sounds/";
      var names = sampleNames();
      var loaded = 0;
      var failed = 0;
      if (typeof fetch !== "function" || !ctx.decodeAudioData) return Promise.resolve({ loaded: 0, failed: names.length });
      return Promise.all(names.map(function (name) {
        var controller = typeof AbortController === "function" ? new AbortController() : null;
        var req = fetch(base + name + ".m4a", controller ? { signal: controller.signal } : undefined)
          .then(function (r) {
            if (!r.ok) throw new Error(name + ": HTTP " + r.status);
            return r.arrayBuffer();
          })
          .then(function (bytes) { return decode(ctx, bytes); });
        return withTimeout(req, loadTimeout, name).then(function (buf) {
          var data = buf.getChannelData(0);
          var peak = 0;
          for (var i = 0; i < data.length; i++) { var a = Math.abs(data[i]); if (a > peak) peak = a; }
          var onset = 0;
          for (var j = 0; j < data.length; j++) { if (Math.abs(data[j]) > 0.03 * peak) { onset = j; break; } }
          /* AAC decoders may pad the start; play from the attack so the grid stays tight. */
          buffers[name] = { buf: buf, peak: peak || 1, offset: Math.max(0, onset / buf.sampleRate - 0.0008) };
          loaded++;
        }, function () {
          if (controller) controller.abort();
          failed++;
        });
      })).then(function () { return { loaded: loaded, failed: failed }; });
    }

    function recorded() {
      return Object.keys(SAMPLED).filter(function (v) {
        var src = SAMPLED[v].src;
        return LAYERS[src].every(function (layer) {
          for (var r = 1; r <= ROUND_ROBIN[src]; r++) if (!buffers[src + "_" + layer + "_rr" + r]) return false;
          return true;
        });
      });
    }

    function playSample(voice, t, vel, out) {
      var name = sampleFor(voice, vel, rand);
      var s = name && buffers[name];
      if (!s) return false;
      var cfg = SAMPLED[voice];
      var src = ctx.createBufferSource();
      src.buffer = s.buf;
      src.playbackRate.value = cfg.rate * vary(0.012);
      var g = ctx.createGain();
      g.gain.setValueAtTime(cfg.level * Math.pow(vel, 1.15) / s.peak, t);
      src.connect(g); g.connect(out);
      src.start(t, s.offset);
      track(src);
      return true;
    }

    /* ---- synthesized voices ---- */
    function synth(voice, t, vel, out) {
      var hard = Math.min(vel, 1);   // 0.17 ghost ... 1 accent: shapes brightness and length, not just volume
      function env(node, v0, d) {
        var g = ctx.createGain();
        g.gain.setValueAtTime(Math.min(v0, 1.2), t);
        g.gain.exponentialRampToValueAtTime(0.0005, t + d);
        node.connect(g); g.connect(out);
      }
      function osc(type, f0, f1, bendTime, d, v0) {
        var o = ctx.createOscillator();
        o.type = type;
        o.frequency.setValueAtTime(f0, t);
        if (f1) o.frequency.exponentialRampToValueAtTime(f1, t + bendTime);
        env(o, v0, d);
        o.start(t);
        track(o, t + d + 0.05);
      }
      function noise(d, v0, filters) {
        var len = Math.max(1, Math.floor(d * ctx.sampleRate));
        var buf = ctx.createBuffer(1, len, ctx.sampleRate);
        var ch = buf.getChannelData(0);
        for (var i = 0; i < len; i++) ch[i] = rand() * 2 - 1;
        var s = ctx.createBufferSource();
        s.buffer = buf;
        var node = s;
        filters.forEach(function (spec) {
          var f = ctx.createBiquadFilter();
          f.type = spec[0]; f.frequency.value = spec[1];
          if (spec[2]) f.Q.value = spec[2];
          node.connect(f); node = f;
        });
        env(node, v0, d);
        s.start(t);
        track(s);
      }
      /* detuned squares through a band-pass: the classic metallic cymbal recipe */
      function metal(mult, bpF, bpQ, hpF, v0, d) {
        var bp = ctx.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = bpF * vary(0.03); bp.Q.value = bpQ;
        var hp = ctx.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = hpF;
        bp.connect(hp); env(hp, v0, d);
        [263, 400, 421, 474, 587, 845].forEach(function (fr) {
          var o = ctx.createOscillator();
          o.type = "square"; o.frequency.value = fr * mult * vary(0.012);
          o.connect(bp); o.start(t);
          track(o, t + d + 0.05);
        });
      }

      if (voice === "bd") {          // sub thump + skin knock + beater click
        osc("sine", 145 * vary(0.03), 44, 0.028, 0.33, 0.95 * vel);
        osc("triangle", 90 * vary(0.04), 55, 0.025, 0.1, 0.32 * vel);
        noise(0.01, 0.55 * vel, [["lowpass", 2600 + 1500 * hard]]);
        noise(0.007, 0.3 * vel, [["bandpass", 3000, 0.7]]);
      } else if (voice === "sn") {   // ghost = short dark tap; accent = long bright wires + crack
        noise(0.09 + 0.16 * hard, 0.58 * vel, [["highpass", 700 + 900 * hard], ["lowpass", 2600 + 8500 * hard]]);
        noise(0.03, 0.86 * vel * hard, [["bandpass", 2800 + 3200 * hard, 0.9]]);
        osc("triangle", (178 + 14 * hard) * vary(0.015), 140, 0.03, 0.1, 0.5 * vel);
        osc("sine", 330 * vary(0.01), 0, 0, 0.07, 0.14 * vel);
      } else if (voice === "hh") {
        metal(1, 7600 + 2000 * hard, 0.8, 6800, 0.45 * vel, 0.035 + 0.04 * hard);
        noise(0.05, 0.25 * vel, [["highpass", 8500]]);
      } else if (voice === "hf") {   // hi-hat closed with the foot: a short, dull chick
        metal(1, 6200, 1.2, 4200, 0.46 * vel, 0.04);
        noise(0.028, 0.34 * vel, [["bandpass", 5200, 1.1]]);
      } else if (voice === "rd") {   // stick ping on a thin, longer wash
        metal(2.6, 5600, 0.7, 4200, 0.2 * vel, 0.5 + 0.3 * hard);
        osc("sine", 3380 * vary(0.008), 0, 0, 0.16, 0.085 * vel);
        noise(0.012, 0.24 * vel, [["highpass", 6500]]);
      } else if (voice === "cr") {   // bright burst with a long tail
        metal(2.9, 6800, 0.5, 3800, 0.3 * vel, 1.25);
        noise(1.1, 0.34 * vel, [["highpass", 4200]]);
      } else if (voice === "cb") {   // a hard tick with a little shell under it
        osc("triangle", 1180 * vary(0.012), 0, 0, 0.05, 0.5 * vel);
        osc("sine", 2460 * vary(0.012), 0, 0, 0.03, 0.2 * vel);
        osc("sine", 168 * vary(0.02), 118, 0.05, 0.12, 0.26 * vel);
      } else if (voice === "cs") {   // woody click
        osc("triangle", 820 * vary(0.01), 0, 0, 0.065, 0.62 * vel);
        osc("sine", 1730 * vary(0.01), 0, 0, 0.04, 0.28 * vel);
        noise(0.008, 0.3 * vel, [["lowpass", 2000]]);
      } else if (voice === "t1" || voice === "t2" || voice === "ft") {   // fundamental + overtone + stick
        var f0 = voice === "t1" ? 188 : voice === "t2" ? 150 : 112;
        var len = voice === "ft" ? 0.28 + 0.4 * hard : 0.2 + 0.32 * hard;
        osc("sine", (f0 + 10 * hard) * vary(0.02), f0 * 0.67, 0.06, len, 0.62 * vel);
        osc("sine", f0 * 1.58 * vary(0.02), f0 * 1.05, 0.05, 0.13, 0.2 * vel);
        noise(0.013, 0.44 * vel * (0.4 + 0.6 * hard), [["lowpass", 1700 + 4600 * hard]]);
      }
    }

    function stroke(voice, t, vel) {
      var out = output();
      var v = vel * vary(0.06);
      if (playSample(voice, t, v, out)) return;
      synth(voice, t, v, out);
    }

    function hit(voice, time, velocity, opts) {
      opts = opts || {};
      if (opts.buzz && voice === "sn") {      // the stick pressed in: a few fading bounces
        for (var k = 0; k < 5; k++) stroke("sn", time + k * 0.021, Math.max(0.12, velocity * 0.6) * Math.pow(0.8, k));
        return;
      }
      (GRACE[opts.grace] || []).forEach(function (g) { stroke(voice, time - g.before, g.velocity); });
      stroke(voice, time, velocity);
    }

    function click(time, strong) {
      var out = output();
      var o = ctx.createOscillator();
      o.type = "triangle";
      o.frequency.setValueAtTime(strong ? 1760 : 1320, time);
      var g = ctx.createGain();
      g.gain.setValueAtTime(strong ? 0.5 : 0.32, time);
      g.gain.exponentialRampToValueAtTime(0.0005, time + 0.04);
      o.connect(g); g.connect(out);
      o.start(time);
      track(o, time + 0.06);
    }

    function stopAll() {
      active.forEach(function (node) { try { node.stop(); } catch (e) { /* already stopped */ } });
      active.clear();
    }

    return { load: load, hit: hit, click: click, stopAll: stopAll, recorded: recorded, activeCount: function () { return active.size; } };
  }

  return { createKit: createKit, sampleFor: sampleFor, sampleNames: sampleNames, SAMPLED: SAMPLED, GRACE: GRACE };
});
