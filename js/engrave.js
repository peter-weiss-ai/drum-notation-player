/*
 * engrave.js - turns a parsed exercise (from notation.js) into SVG sheet music.
 *
 * One SVG per staff line, built as a string, so it runs the same in a browser and in a
 * test runner with no DOM. Five-line percussion staff, stems up, beams per beat,
 * tuplet numbers kept clear of accent marks, sticking letters under the staff.
 *
 * Works as a browser script (sets window.DrumEngrave) and as a CommonJS module.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.DrumEngrave = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var LG = 5;            // gap between staff lines
  var BGAP = 4.2;        // distance between beam levels
  var BT = 2.6;          // beam thickness
  var TUP_CLEAR = 9;     // how far a slid tuplet number keeps from any accent
  var TUP_NEAR = 8;      // an accent closer than this to the centered number moves it

  /* Height of each instrument, measured down from the top staff line. */
  var POS = { cr: -5, hh: -2.5, cb: -2.5, rd: 0, t1: 2.5, t2: 5, sn: 7.5, cs: 7.5, ft: 12.5, bd: 17.5, hf: 22.5 };
  var XHEAD = { hh: 1, rd: 1, cr: 1, cs: 1, hf: 1 };

  /* Horizontal room for a note, by its length in ticks (24 = a quarter note). */
  function widthFor(d) {
    if (d >= 24) return 26;
    if (d >= 12) return 20;
    if (d >= 8) return 17;
    if (d >= 6) return 13.5;
    if (d >= 4) return 11.5;
    if (d >= 3) return 10;
    return 9.5;
  }

  function beamsFor(d) {
    if (d >= 24) return 0;
    if (d >= 8) return 1;
    if (d >= 4) return 2;
    return 3;
  }

  function f(n) {
    if (typeof n !== "number" || !isFinite(n)) throw new Error("engrave: bad coordinate " + n);
    return String(Math.round(n * 100) / 100);
  }

  function esc(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  /* Count label for a note: 1 e & a on the 16th grid, beat numbers on the beat. */
  function countLabel(note) {
    var within = note.t % 24;
    if (within === 0) return String(note.beat + 1);
    if (within === 6) return "e";
    if (within === 12) return "&";
    if (within === 18) return "a";
    return "";
  }

  /*
   * Horizontal layout of every line: x of each note, accents, tuplet numbers.
   * Vertical geometry depends on the whole exercise and is worked out afterwards.
   */
  function layoutLines(parsed, opts) {
    var repeat = opts.repeat !== false;
    var out = [];
    var lines = parsed.lines;
    for (var li = 0; li < lines.length; li++) {
      var x = 8;
      var items = [];            // drawing commands that only need x
      var placed = [];           // every note and rest with its x
      var beatsInfo = [];
      if (repeat && li === 0) { items.push({ k: "repeatStart", x: x }); x += 14; }
      var bars = lines[li].bars;
      for (var b = 0; b < bars.length; b++) {
        if (b > 0) { items.push({ k: "bar", x: x + 1 }); x += 10; }
        var beats = bars[b].beats;
        for (var be = 0; be < beats.length; be++) {
          var beat = beats[be];
          var xs = [];
          for (var n = 0; n < beat.notes.length; n++) {
            var note = beat.notes[n];
            var pre = note.rest ? 0 : note.grace === 2 ? 9 : note.grace === 1 ? 4 : 0;
            var w = widthFor(note.d) + pre;
            var cx = x + pre + (w - pre) / 2;
            var p = { note: note, cx: cx, sx: cx + 3.3, ax: cx + 1.5, beams: beamsFor(note.d) };
            placed.push(p);
            xs.push(p);
            x += w;
          }
          beatsInfo.push({ beat: beat, xs: xs });
          x += be < beats.length - 1 ? 11 : 6;
        }
      }
      var isLast = li === lines.length - 1;
      if (repeat && isLast) { items.push({ k: "repeatEnd", x: x + 3 }); x += 15; }
      else { items.push({ k: "end", x: x + 3 }); x += 6; }
      x += 4;
      out.push({ items: items, placed: placed, beats: beatsInfo, width: x });
    }

    /* Tuplet numbers share the accent row. Center each one over its notes; if an accent
       sits within TUP_NEAR px, slide it over the nearest unaccented note that keeps
       TUP_CLEAR px from every accent on the line; if there is none, lift it a row. */
    for (var l = 0; l < out.length; l++) {
      var L = out[l];
      var accents = L.placed.filter(function (p) { return !p.note.rest && p.note.accent; }).map(function (p) { return p.ax; });
      L.accents = accents;
      L.tuplets = [];
      L.beats.forEach(function (bi) {
        bi.beat.tuplets.forEach(function (tp) {
          var ps = bi.xs.filter(function (p) { return tp.notes.indexOf(p.note) !== -1; });
          var tx = (ps[0].sx + ps[ps.length - 1].sx) / 2;
          var raised = false;
          var moved = false;
          var near = accents.some(function (a) { return Math.abs(a - tx) < TUP_NEAR; });
          if (near) {
            var free = ps.filter(function (p) { return !p.note.accent; }).map(function (p) { return p.ax; })
              .filter(function (q) { return accents.every(function (a) { return Math.abs(a - q) >= TUP_CLEAR; }); });
            if (free.length) {
              tx = free.reduce(function (best, q) { return Math.abs(q - tx) < Math.abs(best - tx) ? q : best; });
              moved = true;
            } else {
              raised = true;
            }
          }
          L.tuplets.push({ n: tp.n, x: tx, raised: raised, moved: moved });
        });
      });
    }
    return out;
  }

  /* Vertical geometry shared by every line of one exercise. */
  function geometry(parsed, layouts, opts) {
    var maxBeams = 0, top = Infinity, hasHF = false, hasStick = false, hasMarks = false, raised = false;
    parsed.notes.forEach(function (n) {
      if (n.rest) return;
      maxBeams = Math.max(maxBeams, beamsFor(n.d));
      n.voices.forEach(function (v) {
        top = Math.min(top, POS[v]);
        if (v === "hf") hasHF = true;
      });
      if (n.stick) hasStick = true;
      if (n.accent) hasMarks = true;
    });
    layouts.forEach(function (L) {
      if (L.tuplets.length) hasMarks = true;
      L.tuplets.forEach(function (t) { if (t.raised) raised = true; });
    });
    if (top === Infinity) top = POS.sn;
    var BY = raised ? 24 : hasMarks ? 15 : 7;
    var beamBottom = BY + (maxBeams > 0 ? (maxBeams - 1) * BGAP + BT : 0);
    var headTop = top - (top === POS.cr ? 4 : 3.2);
    var Y0 = Math.max(beamBottom + 5, beamBottom + 3 - headTop);
    var below = Y0 + 4 * LG + (hasHF ? 6.5 : 0);
    var stickY = below + 11;
    var counts = !!opts.counts;
    var countY = hasStick ? stickY + 10.5 : stickY;
    var height = counts ? countY + 4 : hasStick ? stickY + 4 : below + 6;
    return { BY: BY, Y0: Y0, stickY: stickY, countY: countY, height: Math.ceil(height), counts: counts };
  }

  function head(x, y, v) {
    if (v === "cb") {
      return '<path d="M' + f(x - 3.9) + " " + f(y + 2.9) + " L" + f(x + 3.9) + " " + f(y + 2.9) + " L" + f(x) + " " + f(y - 3.7) + ' Z" fill="currentColor"/>';
    }
    if (XHEAD[v]) {
      var ledger = v === "cr" ? '<line x1="' + f(x - 6.2) + '" y1="' + f(y) + '" x2="' + f(x + 6.2) + '" y2="' + f(y) + '" stroke="currentColor" stroke-width="0.9"/>' : "";
      return ledger + '<path d="M' + f(x - 3) + " " + f(y - 3) + " l6 6 M" + f(x - 3) + " " + f(y + 3) + ' l6 -6" stroke="currentColor" stroke-width="1.5" fill="none"/>';
    }
    return '<ellipse cx="' + f(x) + '" cy="' + f(y) + '" rx="3.6" ry="2.6" transform="rotate(-18 ' + f(x) + " " + f(y) + ')" fill="currentColor"/>';
  }

  function ghostMarks(x, y) {
    return '<path d="M' + f(x - 5.2) + " " + f(y - 4) + " q-2.4 4 0 8 M" + f(x + 5.2) + " " + f(y - 4) + ' q2.4 4 0 8" stroke="currentColor" stroke-width="0.9" fill="none"/>';
  }

  function rest(x, Y0, beams) {
    var y = Y0 + 5;
    if (beams === 0) {
      return '<path d="M' + f(x - 1.8) + " " + f(y - 2) + ' l4 5.2 l-4.4 4 l4.4 5 q-5.6 -2.2 -3.6 3.4" stroke="currentColor" stroke-width="1.5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>';
    }
    var s = '<g stroke="currentColor" stroke-width="1.2" fill="none" stroke-linecap="round">';
    var len = beams === 1 ? 9 : beams === 2 ? 12 : 15;
    s += '<path d="M' + f(x + 2.6) + " " + f(y) + " L" + f(x - 1.2) + " " + f(y + len) + '"/>';
    var dots = "";
    for (var i = 0; i < beams; i++) {
      var hy = y + i * 5;
      s += '<path d="M' + f(x + 2.6 - i * 1.3) + " " + f(hy) + ' q-2.2 2.6 -4.6 1.2"/>';
      dots += '<circle cx="' + f(x - 2.2 - i * 1.6) + '" cy="' + f(hy + 0.9) + '" r="1.4" fill="currentColor"/>';
    }
    return s + "</g>" + dots;
  }

  function repeatSign(x, Y0, left) {
    var t = Y0, b = Y0 + 4 * LG, d = left ? 1 : -1;
    return '<rect x="' + f(left ? x : x - 2.8) + '" y="' + f(t) + '" width="2.8" height="' + f(b - t) + '" fill="currentColor"/>' +
      '<line x1="' + f(x + d * 5) + '" y1="' + f(t) + '" x2="' + f(x + d * 5) + '" y2="' + f(b) + '" stroke="currentColor" stroke-width="1"/>' +
      '<circle cx="' + f(x + d * 8.5) + '" cy="' + f(Y0 + 7.5) + '" r="1.6" fill="currentColor"/>' +
      '<circle cx="' + f(x + d * 8.5) + '" cy="' + f(Y0 + 12.5) + '" r="1.6" fill="currentColor"/>';
  }

  function barLine(x, Y0, w) {
    return '<line x1="' + f(x) + '" y1="' + f(Y0) + '" x2="' + f(x) + '" y2="' + f(Y0 + 4 * LG) + '" stroke="currentColor" stroke-width="' + (w || 1.1) + '"/>';
  }

  function graceNotes(cx, y, count) {
    var s = "";
    if (count === 1) {
      var fx = cx - 7.4;
      s += '<ellipse cx="' + f(fx) + '" cy="' + f(y - 0.6) + '" rx="2.3" ry="1.7" transform="rotate(-18 ' + f(fx) + " " + f(y - 0.6) + ')" fill="currentColor"/>';
      s += '<line x1="' + f(fx + 2.1) + '" y1="' + f(y - 1.2) + '" x2="' + f(fx + 2.1) + '" y2="' + f(y - 11) + '" stroke="currentColor" stroke-width="0.9"/>';
      s += '<line x1="' + f(fx - 0.4) + '" y1="' + f(y - 5.2) + '" x2="' + f(fx + 4.6) + '" y2="' + f(y - 9) + '" stroke="currentColor" stroke-width="0.8"/>';
      return s;
    }
    var g1 = cx - 13, g2 = cx - 8;
    [g1, g2].forEach(function (gx) {
      s += '<ellipse cx="' + f(gx) + '" cy="' + f(y - 0.6) + '" rx="2.1" ry="1.6" transform="rotate(-18 ' + f(gx) + " " + f(y - 0.6) + ')" fill="currentColor"/>';
      s += '<line x1="' + f(gx + 1.9) + '" y1="' + f(y - 1.2) + '" x2="' + f(gx + 1.9) + '" y2="' + f(y - 11) + '" stroke="currentColor" stroke-width="0.8"/>';
    });
    s += '<line x1="' + f(g1 + 1.9) + '" y1="' + f(y - 10.6) + '" x2="' + f(g2 + 1.9) + '" y2="' + f(y - 10.6) + '" stroke="currentColor" stroke-width="1.1"/>';
    s += '<line x1="' + f(g1 + 1.9) + '" y1="' + f(y - 8.4) + '" x2="' + f(g2 + 1.9) + '" y2="' + f(y - 8.4) + '" stroke="currentColor" stroke-width="1.1"/>';
    return s;
  }

  function renderLine(L, G, li, opts) {
    var Y0 = G.Y0, BY = G.BY;
    var P = [];
    L.items.forEach(function (it) {
      if (it.k === "repeatStart") P.push(repeatSign(it.x, Y0, true));
      else if (it.k === "repeatEnd") P.push(repeatSign(it.x, Y0, false));
      else if (it.k === "bar") P.push(barLine(it.x, Y0));
      else if (it.k === "end") P.push(barLine(it.x, Y0, 1.1));
    });

    L.placed.forEach(function (p) {
      var n = p.note;
      var g = [];
      if (n.rest) {
        g.push(rest(p.cx, Y0, p.beams));
      } else {
        var ys = n.voices.map(function (v) { return Y0 + POS[v]; });
        var low = Math.max.apply(null, ys);
        var high = Math.min.apply(null, ys);
        n.voices.forEach(function (v, k) {
          g.push(head(p.cx, ys[k], v));
          if (n.ghost) g.push(ghostMarks(p.cx, ys[k]));
        });
        g.push('<line x1="' + f(p.sx) + '" y1="' + f(low - 1.5) + '" x2="' + f(p.sx) + '" y2="' + f(BY) + '" stroke="currentColor" stroke-width="1.3"/>');
        if (n.grace) g.push(graceNotes(p.cx, high, n.grace));
        if (n.buzz) {
          var beamLow = BY + Math.max(0, p.beams - 1) * BGAP + BT;
          g.push('<text x="' + f(p.sx) + '" y="' + f((beamLow + high) / 2 + 3.2) + '" class="bz">z</text>');
        }
        if (n.accent) g.push('<text x="' + f(p.ax) + '" y="' + f(BY - 4.5) + '" class="acc">&gt;</text>');
        if (n.stick) g.push('<text x="' + f(p.cx) + '" y="' + f(G.stickY) + '" class="stk' + (n.stick === "F" ? " f" : "") + '">' + esc(n.stick) + "</text>");
      }
      if (G.counts) {
        var c = countLabel(n);
        if (c) g.push('<text x="' + f(p.cx) + '" y="' + f(G.countY) + '" class="cnt">' + esc(c) + "</text>");
      }
      P.push('<g class="note" data-i="' + n.i + '">' + g.join("") + "</g>");
    });

    /* Beams join the sounding notes of a beat, across rests. A note alone in its beat
       gets flags; a short note with no partner at its level gets a short stub. */
    L.beats.forEach(function (bi) {
      var snd = bi.xs.filter(function (p) { return !p.note.rest && p.beams > 0; });
      if (snd.length === 0) return;
      if (snd.length === 1) {
        for (var l = 1; l <= snd[0].beams; l++) {
          P.push('<path d="M' + f(snd[0].sx) + " " + f(BY + (l - 1) * BGAP) + ' q5.6 2 4.4 8.6" stroke="currentColor" stroke-width="1.5" fill="none" stroke-linecap="round"/>');
        }
        return;
      }
      for (var lv = 1; lv <= 3; lv++) {
        for (var i = 0; i < snd.length; i++) {
          if (snd[i].beams < lv) continue;
          var y = BY + (lv - 1) * BGAP;
          var nextOk = i + 1 < snd.length && snd[i + 1].beams >= lv;
          var prevOk = i > 0 && snd[i - 1].beams >= lv;
          if (nextOk) {
            P.push('<rect x="' + f(snd[i].sx - 0.65) + '" y="' + f(y) + '" width="' + f(snd[i + 1].sx - snd[i].sx + 1.3) + '" height="' + BT + '" fill="currentColor"/>');
          } else if (!prevOk) {
            var right = i + 1 < snd.length;
            var x0 = right ? snd[i].sx - 0.65 : snd[i].sx - 5.65;
            P.push('<rect x="' + f(x0) + '" y="' + f(y) + '" width="6.3" height="' + BT + '" fill="currentColor"/>');
          }
        }
      }
    });

    L.tuplets.forEach(function (t) {
      var ty = t.raised ? BY - 14 : BY - 4.5;
      P.push('<text x="' + f(t.x) + '" y="' + f(ty) + '" class="tup">' + t.n + "</text>");
    });

    var w = L.width;
    var staff = "";
    for (var s = 0; s < 5; s++) {
      staff += '<line class="sl" x1="2" y1="' + f(Y0 + s * LG) + '" x2="' + f(w - 2) + '" y2="' + f(Y0 + s * LG) + '"/>';
    }
    var label = opts.label ? esc(opts.label) + (opts.lineCount > 1 ? ", line " + (li + 1) : "") : "Drum notation, line " + (li + 1);
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + f(w) + " " + G.height + '" width="' + f(w) + '" height="' + G.height +
      '" class="staff" role="img" aria-label="' + label + '">' + staff + P.join("") + "</svg>";
  }

  /*
   * engrave(parsed, { counts, repeat, label }) -> { svgs: [one SVG string per line], layout }
   * layout carries the numbers the drawing used (accent and tuplet positions, sizes) for tests.
   */
  function engrave(parsed, opts) {
    opts = opts || {};
    if (!parsed || !parsed.lines || !parsed.notes) throw new TypeError("engrave() needs the result of DrumNotation.parse()");
    var layouts = layoutLines(parsed, opts);
    var G = geometry(parsed, layouts, opts);
    var o = { label: opts.label, lineCount: layouts.length };
    var svgs = layouts.map(function (L, li) { return renderLine(L, G, li, o); });
    return {
      svgs: svgs,
      layout: {
        height: G.height,
        accentY: G.BY - 4.5,
        lines: layouts.map(function (L) {
          return {
            width: L.width,
            accents: L.accents.map(function (x) { return { x: x, y: G.BY - 4.5 }; }),
            tuplets: L.tuplets.map(function (t) { return { n: t.n, x: t.x, y: t.raised ? G.BY - 14 : G.BY - 4.5, moved: t.moved, raised: t.raised }; })
          };
        })
      }
    };
  }

  return { engrave: engrave, countLabel: countLabel, POS: POS };
});
