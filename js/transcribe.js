/*
 * transcribe.js - a first draft of the notation from a recording: kick, snare and hi-hat on a
 * 16th-note grid, with accents and ghost notes on the snare.
 *
 *   1. Band levels. The sound is split into 8 frequency bands with biquad filters, and each
 *      band's level is measured every 5 ms (over a 20 ms window).
 *   2. Which drum. Each frame's 8 levels are split among kick, snare and hi-hat by fitting
 *      each drum's band profile (non-negative least squares). Low bands mean kick, the middle
 *      snare and the top hi-hat, but a kick or a hi-hat also sounds in the snare's bands,
 *      louder than a ghost note; fitting whole profiles keeps that spill from reading as a hit.
 *   3. Hits. A hit is a sharp rise in a drum's attack level (an energy rise over 25 ms) with an
 *      adaptive threshold: it must stand out from that drum's loud hits, from the loudest
 *      drum, and from any louder hit just before it or at the same moment.
 *   4. Tempo. The autocorrelation of the hits, scored at the beat, its 8th and its 16th,
 *      picks a tempo from 60 to 180 bpm (or starts from the tempo you type). Half or double
 *      the tempo often scores almost as well, so two checks follow: hits between the 16ths
 *      mean double, and so does a backbeat that lands on the "and"s. A least-squares fit of
 *      the hits to the grid then fine-tunes it, so it doesn't drift over a long passage.
 *   5. Notation. Hits snap to the nearest 16th from the first hit, which is taken as beat 1.
 *      Snare levels become accents, normal strokes and ghost notes only where the gaps
 *      between them are clear.
 *
 * The result is a draft to check by ear: see eval/ and the README for how it was measured.
 * Pure functions only; app.js decodes the file and calls transcribe(). Works as a browser
 * script (sets window.DrumTranscribe) and as a CommonJS module.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.DrumTranscribe = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var RATE = 22050;                                            // the page decodes recordings at this rate
  var EDGES = [90, 180, 350, 700, 1400, 2800, 5600, 10000];   // Hz: bands 0-90, 90-180, ... 5600-10000
  var HOP = 0.005;                                             // seconds per analysis frame
  var SMOOTH = 2;                                              // frames each side in a band level's window
  var DRUMS = ["bd", "sn", "hh"];
  /*
   * Band profiles (unit length): how each drum's level spreads over the 8 bands, measured on this
   * project's own kick, snare and hi-hat at several strengths. The kick and snare change color
   * as they ring, so each has one profile for the first 15 ms and one for after. Real kits differ.
   */
  var PROFILES = [
    { drum: "bd", attack: true, v: [0.603, 0.687, 0.365, 0.122, 0.069, 0.072, 0.069, 0.041] },
    { drum: "bd", attack: false, v: [0.959, 0.283, 0.034, 0.003, 0.001, 0, 0, 0] },
    { drum: "sn", attack: true, v: [0.043, 0.304, 0.674, 0.6, 0.276, 0.103, 0.052, 0.037] },
    { drum: "sn", attack: false, v: [0.035, 0.254, 0.596, 0.597, 0.258, 0.242, 0.232, 0.209] },
    { drum: "hh", attack: true, v: [0.023, 0.057, 0.164, 0.235, 0.152, 0.241, 0.5, 0.763] }
  ];
  var MIN_BPM = 60, MAX_BPM = 180;       // the automatic tempo search; a tempo you type may be 40 to 200
  var MAX_BARS = 32;                     // the longest draft
  var RISE_FRAMES = 5;                   // a hit's level is compared with the lowest of the 25 ms before it
  var PEAK_FRAMES = 10;                  // one hit per drum within +-50 ms
  /* The thresholds in onsets(), set on the synthetic clips in eval/ (see the README). */
  var FLOOR_OWN = 0.04;                  // of the drum's third-largest jump
  var FLOOR_ALL = 0.03;                  // of the largest jump of any drum
  var GATE = 1;                          // the largest jump against the median level: below it, no hits
  var MASK = 0.15;                       // of a hit from 15 ms after to 100 ms before
  var MASK_FRAMES = 20;
  var MASK_TAIL = 0.08;                  // of a hit 100 to 150 ms before
  var MASK_TAIL_FRAMES = 30;
  var GHOST_DB = -12;                    // a snare hit this far under the loud ones is a ghost note
  var ACCENT_GAP_DB = 3.5;               // the smallest gap between two groups of louder hits read as accents

  /* RBJ audio-EQ-cookbook biquads: "lowpass", "highpass" or "bandpass" (0 dB peak). */
  function filterCoefficients(type, freq, q, sampleRate) {
    var w = 2 * Math.PI * Math.min(freq, sampleRate * 0.49) / sampleRate;
    var cos = Math.cos(w);
    var alpha = Math.sin(w) / (2 * q);
    var b0, b1, b2;
    if (type === "lowpass") { b0 = (1 - cos) / 2; b1 = 1 - cos; b2 = b0; }
    else if (type === "highpass") { b0 = (1 + cos) / 2; b1 = -(1 + cos); b2 = b0; }
    else if (type === "bandpass") { b0 = alpha; b1 = 0; b2 = -alpha; }
    else throw new TypeError("unknown filter type " + type);
    var a0 = 1 + alpha;
    return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: -2 * cos / a0, a2: (1 - alpha) / a0 };
  }

  function biquad(input, c) {
    var out = new Float32Array(input.length);
    var x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (var i = 0; i < input.length; i++) {
      var x = input[i];
      var y = c.b0 * x + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
      x2 = x1; x1 = x; y2 = y1; y1 = y;
      out[i] = y;
    }
    return out;
  }

  /* The average of a recording's channels (Float32Arrays of the same length). */
  function mixDown(channels) {
    if (channels.length === 1) return channels[0];
    var out = new Float32Array(channels[0].length);
    for (var c = 0; c < channels.length; c++) {
      var ch = channels[c];
      for (var i = 0; i < out.length; i++) out[i] += ch[i] / channels.length;
    }
    return out;
  }

  /* Band levels: the RMS of each band in each 5 ms frame. Each band is a 4th-order high-pass and low-pass pair. */
  function bandFrames(samples, sampleRate) {
    var hop = Math.max(1, Math.round(HOP * sampleRate));
    var frames = Math.floor(samples.length / hop);
    var bands = [];
    for (var b = 0; b < EDGES.length; b++) {
      var y = samples;
      if (b > 0) {
        var hp = filterCoefficients("highpass", EDGES[b - 1], Math.SQRT1_2, sampleRate);
        y = biquad(biquad(y, hp), hp);
      }
      var lp = filterCoefficients("lowpass", EDGES[b], Math.SQRT1_2, sampleRate);
      y = biquad(biquad(y, lp), lp);
      var energy = new Float32Array(frames);
      for (var f = 0; f < frames; f++) {
        var sum = 0;
        for (var i = f * hop; i < (f + 1) * hop; i++) sum += y[i] * y[i];
        energy[f] = sum / hop;
      }
      /* a 20 ms window centered on the frame: a 5 ms frame is shorter than one cycle of a kick */
      var level = new Float32Array(frames);
      for (var f2 = 0; f2 < frames; f2++) {
        var e = 0, n = 0;
        for (var k = f2 - SMOOTH; k <= f2 + SMOOTH - 1; k++) if (k >= 0 && k < frames) { e += energy[k]; n++; }
        level[f2] = Math.sqrt(e / n);
      }
      bands.push(level);
    }
    return { bands: bands, frames: frames, frameTime: hop / sampleRate };
  }

  /* Least squares for each subset of the profiles, solved once: exact NNLS for 5 unknowns is the best non-negative one of these. */
  var SUBSETS = (function () {
    var out = [];
    for (var mask = 1; mask < (1 << PROFILES.length); mask++) {
      var idx = [];
      for (var k = 0; k < PROFILES.length; k++) if (mask & (1 << k)) idx.push(k);
      var cols = idx.map(function (k) { return PROFILES[k].v; });
      var g = cols.map(function (a) { return cols.map(function (b) { return dot(a, b); }); });   // Gram matrix
      out.push({ idx: idx, cols: cols, inv: invert(g) });
    }
    return out;
  })();

  function dot(a, b) { var s = 0; for (var i = 0; i < a.length; i++) s += a[i] * b[i]; return s; }

  function invert(m) {                              // a small matrix, by Gauss-Jordan
    var n = m.length;
    var a = m.map(function (row, i) { return row.concat(row.map(function (_, j) { return i === j ? 1 : 0; })); });
    for (var c = 0; c < n; c++) {
      var p = c;
      for (var r = c + 1; r < n; r++) if (Math.abs(a[r][c]) > Math.abs(a[p][c])) p = r;
      var tmp = a[c]; a[c] = a[p]; a[p] = tmp;
      var d = a[c][c];
      for (var j = 0; j < 2 * n; j++) a[c][j] /= d;
      for (var r2 = 0; r2 < n; r2++) {
        if (r2 === c) continue;
        var f = a[r2][c];
        for (var j2 = 0; j2 < 2 * n; j2++) a[r2][j2] -= f * a[c][j2];
      }
    }
    return a.map(function (row) { return row.slice(n); });
  }

  /* -> { bd, sn, hh }: each drum's level in each frame, from the band levels */
  function drumLevels(bf) {
    var out = { attack: {}, total: {} };
    DRUMS.forEach(function (d) { out.attack[d] = new Float32Array(bf.frames); out.total[d] = new Float32Array(bf.frames); });
    var x = new Array(EDGES.length);
    for (var f = 0; f < bf.frames; f++) {
      for (var b = 0; b < EDGES.length; b++) x[b] = bf.bands[b][f];
      var best = null, bestErr = Infinity;
      for (var s = 0; s < SUBSETS.length; s++) {
        var sub = SUBSETS[s];
        var rhs = sub.cols.map(function (col) { return dot(col, x); });
        var a = sub.inv.map(function (row) { return dot(row, rhs); });
        if (a.some(function (v) { return v < 0; })) continue;
        var err = 0;
        for (var b2 = 0; b2 < x.length; b2++) {
          var fit = 0;
          for (var k = 0; k < a.length; k++) fit += sub.cols[k][b2] * a[k];
          err += (x[b2] - fit) * (x[b2] - fit);
        }
        if (err < bestErr) { bestErr = err; best = { sub: sub, a: a }; }
      }
      if (best) best.sub.idx.forEach(function (k, i) {
        out.total[PROFILES[k].drum][f] += best.a[i];
        if (PROFILES[k].attack) out.attack[PROFILES[k].drum][f] += best.a[i];
      });
    }
    return out;
  }

  /* Candidate hits of one drum: frames where its level jumps, the biggest jump within +-30 ms. */
  function candidates(level, total, drum) {
    var rise = new Float32Array(level.length);
    for (var f = 1; f < level.length; f++) {
      var low = Infinity;
      for (var k = Math.max(0, f - RISE_FRAMES); k < f; k++) if (level[k] < low) low = level[k];
      rise[f] = Math.max(0, level[f] - low);
    }
    var out = [];
    for (var f2 = 1; f2 < level.length; f2++) {
      if (rise[f2] <= 0) continue;
      var isPeak = true;
      for (var j = Math.max(0, f2 - PEAK_FRAMES); j <= Math.min(level.length - 1, f2 + PEAK_FRAMES); j++) {
        if (rise[j] > rise[f2] || (rise[j] === rise[f2] && j < f2)) { isPeak = false; break; }
      }
      if (!isPeak) continue;
      var peak = 0;
      for (var p = f2; p < Math.min(level.length, f2 + 4); p++) if (total[p] > peak) peak = total[p];
      /* the hit's time: where the level first passed halfway up the jump */
      var half = level[f2] - rise[f2] / 2;
      var at = f2;
      while (at > 0 && f2 - at < RISE_FRAMES && level[at - 1] > half) at--;
      out.push({ drum: drum, frame: at, rise: rise[f2], peak: peak });
    }
    return out;
  }

  /* the n-th largest value, or the largest when there are fewer */
  function nthLargest(values, n) {
    var s = values.slice().sort(function (a, b) { return b - a; });
    return s.length ? s[Math.min(n, s.length) - 1] : 0;
  }

  /*
   * onsets(samples, sampleRate) -> [{ drum, time, strength, rise }] in time order. A candidate
   * is kept when its jump is at least FLOOR_OWN of that drum's third-largest jump and FLOOR_ALL
   * of the largest jump of any drum, so a drum that isn't played doesn't turn spill and noise
   * into hits. If even the largest jump is under GATE times the median level, there are none.
   * A loud hit also lifts the other drums' levels a little where its sound doesn't match the
   * profiles exactly, and its ring can jump again a little later. So a candidate from 15 ms
   * before a hit to 100 ms after it must jump at least MASK as far as that hit did, and one
   * 100 to 150 ms after it at least MASK_TAIL as far.
   */
  function onsets(samples, sampleRate) {
    var bf = bandFrames(samples, sampleRate);
    var levels = drumLevels(bf);
    var all = {};
    var loud = {};
    var loudest = 0;
    DRUMS.forEach(function (d) {
      all[d] = candidates(levels.attack[d], levels.total[d], d);
      var rises = all[d].map(function (c) { return c.rise; });
      loud[d] = nthLargest(rises, 3);
      loudest = Math.max(loudest, nthLargest(rises, 1));
    });
    /* no hit stands out from the background: noise, or no drums */
    var background = [];
    for (var f = 0; f < bf.frames; f++) background.push(levels.total.bd[f] + levels.total.sn[f] + levels.total.hh[f]);
    if (!(loudest > 0) || loudest < GATE * nthLargest(background, Math.ceil(background.length / 2))) return [];
    var out = [];
    DRUMS.forEach(function (d) {
      var floor = Math.max(FLOOR_OWN * loud[d], FLOOR_ALL * loudest);
      all[d].forEach(function (c) {
        if (c.rise < floor) return;
        var masked = DRUMS.some(function (o) {
          return all[o].some(function (k) {
            if (k === c || k.frame > c.frame + 3 || k.frame < c.frame - MASK_TAIL_FRAMES) return false;
            return c.rise < (k.frame >= c.frame - MASK_FRAMES ? MASK : MASK_TAIL) * k.rise;
          });
        });
        if (masked) return;
        out.push({ drum: d, time: c.frame * bf.frameTime, strength: c.peak, rise: c.rise / loudest });
      });
    });
    out.sort(function (a, b) { return a.time - b.time; });
    return out;
  }

  /* Autocorrelation of the hits (Gaussian bumps weighted by how hard they jump), read between frames. */
  function hitCurve(hits, frameTime) {
    var n = Math.ceil((hits.length ? hits[hits.length - 1].time : 0) / frameTime) + 8;
    var curve = new Float32Array(n);
    hits.forEach(function (h) {
      var c = h.time / frameTime;
      for (var k = Math.max(0, Math.floor(c - 6)); k <= Math.min(n - 1, Math.ceil(c + 6)); k++) {
        curve[k] += h.rise * Math.exp(-0.5 * Math.pow((k - c) / 2, 2));
      }
    });
    return curve;
  }

  function autocorrelation(curve, maxLag) {
    var acf = new Float32Array(maxLag + 2);
    for (var lag = 0; lag < acf.length; lag++) {
      var s = 0;
      for (var i = 0; i + lag < curve.length; i++) s += curve[i] * curve[i + lag];
      acf[lag] = s;
    }
    var zero = acf[0] || 1;
    for (var j = 0; j < acf.length; j++) acf[j] /= zero;
    return acf;
  }

  function at(acf, lag) {
    var i = Math.floor(lag);
    if (i + 1 >= acf.length) return 0;
    return acf[i] + (acf[i + 1] - acf[i]) * (lag - i);
  }

  /*
   * The beat that best explains the hits: high autocorrelation at the beat, its 8th and its
   * 16th, from 60 to 180 bpm in steps of 0.25, weighted gently towards 80 bpm. Half or
   * double the tempo often scores almost as well; transcribe() checks the octave after.
   * Returns 0 with fewer than 4 hits.
   */
  function estimateTempo(hits, frameTime) {
    if (hits.length < 4) return 0;
    var curve = hitCurve(hits, frameTime);
    var acf = autocorrelation(curve, Math.ceil(60 / MIN_BPM / frameTime));
    var best = 0, bestScore = -Infinity;
    for (var bpm = MIN_BPM; bpm <= MAX_BPM; bpm += 0.25) {
      var beat = 60 / bpm / frameTime;
      var prior = Math.exp(-0.5 * Math.pow(Math.log(bpm / 80) / Math.LN2, 2));
      var score = (at(acf, beat) + at(acf, beat / 2) + at(acf, beat / 4)) * prior;
      if (score > bestScore + 1e-9) { bestScore = score; best = bpm; }
    }
    return best;
  }

  /*
   * True when most loud snare hits land on the "and" of a beat rather than on a beat: a
   * backbeat read at half its tempo (8th notes at 120 bpm read as 16ths at 60).
   */
  function offbeatBackbeat(hits, g) {
    var sn = hits.filter(function (h) { return h.drum === "sn"; });
    if (sn.length < 2) return false;
    var top = nthLargest(sn.map(function (h) { return h.strength; }), Math.max(1, Math.ceil(sn.length * 0.1)));
    var on = 0, off = 0;
    sn.forEach(function (h) {
      if (20 * Math.log10(h.strength / top) < GHOST_DB) return;
      var slot = Math.round((h.time - g.start) / g.step) % 4;
      if (slot === 0) on++;
      else if (slot === 2) off++;
    });
    return off >= 2 && off >= 3 * on;
  }

  /* The share of hits within a quarter of a 16th of the grid. */
  function onGrid(hits, g) {
    var n = 0;
    hits.forEach(function (h) {
      var x = (h.time - g.start) / g.step;
      if (Math.abs(x - Math.round(x)) <= 0.25) n++;
    });
    return n / hits.length;
  }

  /*
   * fitGrid(hits, bpm) -> { start, step, bpm }: the 16th-note grid (start time and step in
   * seconds) that best fits the hits by least squares, from a first guess of the tempo. The fit
   * starts on the first bar and doubles its span each round, so a small error in the first
   * guess is corrected before it can add up to a whole 16th. Hits more than a third of a step
   * off the grid are left out of the fit.
   */
  function fitGrid(hits, bpm) {
    var step = 60 / bpm / 4;
    var start = hits[0].time;
    var end = hits[hits.length - 1].time;
    for (var span = 16; ; span *= 2) {
      var horizon = start + (span + 0.5) * step;
      for (var round = 0; round < 2; round++) {
        var n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
        hits.forEach(function (h) {
          if (h.time > horizon) return;
          var x = Math.round((h.time - start) / step);
          if (Math.abs(h.time - start - x * step) > step / 3) return;
          n++; sx += x; sy += h.time; sxx += x * x; sxy += x * h.time;
        });
        var den = n * sxx - sx * sx;
        if (n < 3 || den <= 0) break;
        var newStep = (n * sxy - sx * sy) / den;
        if (newStep < step * 0.92 || newStep > step * 1.08) break;   // keep the tempo near the guess
        step = newStep;
        start = (sy - step * sx) / n;
      }
      if (horizon >= end) break;
    }
    return { start: start, step: step, bpm: 60 / step / 4 };
  }

  /* Snare levels -> "accent" | "normal" | "ghost", only where the groups are clearly apart. */
  function snareLevels(hits) {
    var sn = hits.filter(function (h) { return h.drum === "sn"; });
    if (!sn.length) return;
    var db = sn.map(function (h) { return 20 * Math.log10(h.strength); });
    var top = nthLargest(db, Math.max(1, Math.ceil(sn.length * 0.1)));
    var rest = [];
    sn.forEach(function (h, i) {
      h.level = db[i] - top < GHOST_DB ? "ghost" : "normal";
      if (h.level === "normal") rest.push(db[i]);
    });
    rest.sort(function (a, b) { return a - b; });
    var gap = 0, cut = null;
    for (var i = 1; i < rest.length; i++) if (rest[i] - rest[i - 1] > gap) { gap = rest[i] - rest[i - 1]; cut = (rest[i] + rest[i - 1]) / 2; }
    var ghosts = sn.length - rest.length;
    sn.forEach(function (h, i) {
      if (h.level !== "normal") return;
      if (gap >= ACCENT_GAP_DB) { if (db[i] > cut) h.level = "accent"; }
      else if (ghosts) h.level = "accent";       // loud strokes over ghost notes, as in a backbeat
    });
  }

  var ORDER = ["hh", "sn", "bd"];

  function noteText(voices, level, accents) {
    if (!voices.length) return "-";
    var word = ORDER.filter(function (v) { return voices.indexOf(v) !== -1; }).join("+");
    if (level === "accent") return word + ">";
    if (level === "ghost") return word + "_";
    if (level === "normal" && accents) return word + "~";   // with accents in the exercise, an unmarked snare plays as a ghost note
    return word;
  }

  /* -> the notation text: 4/4, one bar per line for 16ths, two for 8ths or slower */
  function toNotation(grid, bars) {
    var accents = grid.some(function (cell) { return cell && cell.level === "accent"; });
    var barTexts = [];
    for (var b = 0; b < bars; b++) {
      var beats = [];
      var notes = 0;
      for (var beat = 0; beat < 4; beat++) {
        var base = b * 16 + beat * 4;
        var cells = [0, 1, 2, 3].map(function (k) { return grid[base + k] || null; });
        var picks = cells[1] || cells[3] ? [0, 1, 2, 3] : cells[2] ? [0, 2] : [0];
        notes += picks.length;
        beats.push(picks.map(function (k) {
          var c = cells[k];
          return c ? noteText(c.voices, c.level, accents) : "-";
        }).join(" "));
      }
      barTexts.push({ text: beats.join(" / "), notes: notes });
    }
    var lines = [];
    var cur = [], count = 0;
    barTexts.forEach(function (bt) {
      if (cur.length && count + bt.notes > 16) { lines.push(cur.join(" | ")); cur = []; count = 0; }
      cur.push(bt.text);
      count += bt.notes;
    });
    if (cur.length) lines.push(cur.join(" | "));
    return lines.join("\n");
  }

  /*
   * transcribe(samples, sampleRate, { bpm }) -> {
   *   bpm, notation, bars, hits: [{ drum, time, slot, level }], counts: { bd, sn, hh },
   *   tempoGuessed, truncated (more than MAX_BARS bars: the rest was left out)
   * }
   * samples: one channel (Float32Array). bpm: a tempo to start from instead of the automatic
   * one (the grid fit still fine-tunes it by up to 8%). Returns null with fewer than 4 hits.
   */
  function transcribe(samples, sampleRate, opts) {
    var o = opts || {};
    var found = onsets(samples, sampleRate);
    if (found.length < 4) return null;
    var guessed = !(o.bpm >= 40 && o.bpm <= 200);
    var first = guessed ? estimateTempo(found, HOP) : o.bpm;
    if (!first) return null;
    var g = fitGrid(found, first);
    if (guessed && g.bpm * 2 <= 200) {
      /* hits between the 16ths of the guessed tempo, or a backbeat on the 8th-note offbeats: the tempo is double */
      var twice = fitGrid(found, g.bpm * 2);
      if ((onGrid(found, g) < 0.9 && onGrid(found, twice) > onGrid(found, g)) || offbeatBackbeat(found, g)) g = twice;
    }
    var bySlot = {};
    var hits = [];
    var last = 0;
    var truncated = false;
    found.forEach(function (h) {
      var slot = Math.max(0, Math.round((h.time - g.start) / g.step));
      if (slot >= MAX_BARS * 16) { truncated = true; return; }
      var key = h.drum + slot;
      if (bySlot[key]) { if (h.strength > bySlot[key].strength) bySlot[key].strength = h.strength; return; }
      var hit = { drum: h.drum, time: g.start + slot * g.step, slot: slot, strength: h.strength, level: null };
      bySlot[key] = hit;
      hits.push(hit);
      if (slot > last) last = slot;
    });
    snareLevels(hits);
    var bars = Math.floor(last / 16) + 1;
    var grid = new Array(bars * 16);
    var counts = { bd: 0, sn: 0, hh: 0 };
    hits.forEach(function (h) {
      counts[h.drum]++;
      var cell = grid[h.slot] || (grid[h.slot] = { voices: [], level: null });
      cell.voices.push(h.drum);
      if (h.drum === "sn") cell.level = h.level;
    });
    return {
      bpm: Math.round(g.bpm * 10) / 10,
      notation: toNotation(grid, bars),
      bars: bars,
      hits: hits.map(function (h) { return { drum: h.drum, time: h.time, slot: h.slot, level: h.level }; }),
      counts: counts,
      tempoGuessed: guessed,
      truncated: truncated
    };
  }

  /*
   * draftText(result, from) -> the editor's text for a draft: a "## Transcribed draft (92 bpm)"
   * heading, so a worksheet made from the editor gets the tempo as its goal; a reminder that it
   * is a draft; then the notation. from: where in the recording it came from, as text.
   */
  function draftText(result, from) {
    return [
      "## Transcribed draft" + (from ? ", " + from : "") + " (" + Math.round(result.bpm) + " bpm)",
      "# A draft from the recording. Check it by ear.",
      result.notation
    ].join("\n");
  }

  return {
    RATE: RATE,
    EDGES: EDGES,
    PROFILES: PROFILES,
    MIN_BPM: MIN_BPM,
    MAX_BPM: MAX_BPM,
    MAX_BARS: MAX_BARS,
    filterCoefficients: filterCoefficients,
    biquad: biquad,
    mixDown: mixDown,
    bandFrames: bandFrames,
    drumLevels: drumLevels,
    onsets: onsets,
    estimateTempo: estimateTempo,
    fitGrid: fitGrid,
    toNotation: toNotation,
    transcribe: transcribe,
    draftText: draftText
  };
});
