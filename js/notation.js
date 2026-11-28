/*
 * notation.js - parser for a small text notation for drum exercises.
 *
 * Text in, structure out. Each line of text is one staff line; bars are split by "|",
 * beats by "/", and notes by spaces. Time is counted in ticks, 24 to the beat, so
 * every note starts and ends on an exact integer and nothing drifts.
 * The language is described in docs/NOTATION.md.
 *
 * Works as a browser script (sets window.DrumNotation) and as a CommonJS module.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.DrumNotation = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var TICKS_PER_BEAT = 24;
  var MIN_TICKS = 2;                 // shortest note: 1/12 of a beat
  var BEAT_SIZES = [1, 2, 3, 4, 6, 8];
  var GROUP_SIZES = [2, 3, 4, 6];
  var MAX_BARS = 64;
  var MAX_NOTES = 2000;

  var VOICES = {
    cr: "crash",
    hh: "hi-hat",
    cb: "cowbell (or a rim click)",
    rd: "ride",
    t1: "high tom",
    t2: "mid tom",
    sn: "snare",
    cs: "cross-stick",
    ft: "floor tom",
    bd: "bass drum",
    hf: "hi-hat with the foot"
  };
  var VOICE_LIST = Object.keys(VOICES);
  var DEFAULT_VOICE = { R: "sn", L: "sn", F: "bd" };
  var MOD_CHARS = ">~_z^";
  var SEPARATORS = " \t()/|";

  function NotationError(message, line, column) {
    var err = new Error("Line " + line + ", column " + column + ": " + message);
    err.name = "NotationError";
    err.line = line;
    err.column = column;
    err.detail = message;
    return err;
  }

  function isNotationError(e) {
    return !!e && e.name === "NotationError" && typeof e.line === "number";
  }

  /* Split one line of music into tokens: punctuation ( ) / | and note words. */
  function tokenize(text) {
    var out = [];
    var i = 0;
    while (i < text.length) {
      var c = text.charAt(i);
      if (c === " " || c === "\t") { i++; continue; }
      if (c === "(" || c === ")" || c === "/" || c === "|") {
        out.push({ type: c, text: c, col: i + 1 });
        i++;
        continue;
      }
      var start = i;
      while (i < text.length && SEPARATORS.indexOf(text.charAt(i)) === -1) i++;
      out.push({ type: "word", text: text.slice(start, i), col: start + 1 });
    }
    return out;
  }

  /* Parse one note word such as R, L>, R:t1>, F, hh+bd, Lz, sn>^ or a rest (-). */
  function parseWord(word, lineNo, col) {
    var body = word;
    var mods = "";
    while (body.length && MOD_CHARS.indexOf(body.charAt(body.length - 1)) !== -1) {
      mods = body.charAt(body.length - 1) + mods;
      body = body.slice(0, -1);
    }
    if (body === "-") {
      if (mods) throw NotationError('a rest (-) can\'t carry marks such as "' + mods + '"', lineNo, col);
      return { rest: true };
    }
    if (!body) throw NotationError('"' + word + '" has marks but no note. Put them after a note, as in R>', lineNo, col);

    var stick = "";
    var voicePart = body;
    var first = body.charAt(0);
    if (first === "R" || first === "L" || first === "F") {
      if (body.length === 1) {
        stick = first;
        voicePart = "";
      } else if (body.charAt(1) === ":") {
        stick = first;
        voicePart = body.slice(2);
        if (!voicePart) throw NotationError('"' + word + '" has a colon but no drum after it, as in R:t1', lineNo, col);
      } else {
        throw NotationError('unknown note "' + word + '". Separate notes with spaces (R L), and put a hand on a drum with a colon (R:t1)', lineNo, col);
      }
    } else if (/^[A-Z]/.test(first)) {
      throw NotationError('unknown sticking "' + first + '" in "' + word + '". Use R, L or F', lineNo, col);
    }

    var voices = [];
    if (voicePart) {
      var parts = voicePart.split("+");
      for (var p = 0; p < parts.length; p++) {
        var v = parts[p];
        if (v === "") throw NotationError('empty drum name in "' + word + '"', lineNo, col);
        if (!Object.prototype.hasOwnProperty.call(VOICES, v)) {
          throw NotationError('unknown drum "' + v + '" in "' + word + '". Drums: ' + VOICE_LIST.join(", "), lineNo, col);
        }
        if (voices.indexOf(v) !== -1) throw NotationError('"' + v + '" appears twice in "' + word + '"', lineNo, col);
        voices.push(v);
      }
    } else {
      voices.push(DEFAULT_VOICE[stick]);
    }

    var note = { rest: false, stick: stick, voices: voices, accent: false, medium: false, ghost: false, buzz: false, grace: 0 };
    for (var m = 0; m < mods.length; m++) {
      var ch = mods.charAt(m);
      if (ch === "^") { note.grace++; continue; }
      var key = ch === ">" ? "accent" : ch === "~" ? "medium" : ch === "_" ? "ghost" : "buzz";
      if (note[key]) throw NotationError('"' + ch + '" is written twice in "' + word + '"', lineNo, col);
      note[key] = true;
    }
    if (note.grace > 2) throw NotationError('"' + word + '" has ' + note.grace + " grace marks; use ^ for a flam or ^^ for a drag", lineNo, col);
    var levels = (note.accent ? 1 : 0) + (note.medium ? 1 : 0) + (note.ghost ? 1 : 0);
    if (levels > 1) throw NotationError('"' + word + '" mixes > (accent), ~ (medium) and _ (ghost); pick one', lineNo, col);
    if (stick === "F" && (note.grace || note.buzz)) throw NotationError('flams, drags and buzzes need a hand, not a foot: "' + word + '"', lineNo, col);
    if (note.buzz && note.voices.indexOf("sn") === -1) throw NotationError('a buzz (z) is a snare stroke; "' + word + '" has no snare', lineNo, col);
    return note;
  }

  function sizesText(list) {
    return list.slice(0, -1).join(", ") + " or " + list[list.length - 1];
  }

  function placeWord(tk, lineNo) {
    var n = parseWord(tk.text, lineNo, tk.col);
    n.line = lineNo;
    n.col = tk.col;
    return n;
  }

  /* Read the tokens of one beat into slots. Each slot is a note, a rest, or a ( ) group. */
  function parseBeat(tokens, lineNo, beatCol) {
    var slots = [];
    var i = 0;
    while (i < tokens.length) {
      var tk = tokens[i];
      if (tk.type === "word") {
        slots.push(placeWord(tk, lineNo));
        i++;
      } else if (tk.type === "(") {
        var j = i + 1;
        var inner = [];
        while (j < tokens.length && tokens[j].type !== ")") {
          if (tokens[j].type === "(") throw NotationError("groups can't be nested; close the first ( before opening another", lineNo, tokens[j].col);
          inner.push(placeWord(tokens[j], lineNo));
          j++;
        }
        if (j >= tokens.length) throw NotationError('this "(" is never closed', lineNo, tk.col);
        if (inner.length === 0) throw NotationError("empty group ( )", lineNo, tk.col);
        if (inner.length === 1) throw NotationError("a group needs at least 2 notes; a single note needs no brackets", lineNo, tk.col);
        slots.push({ group: true, notes: inner, line: lineNo, col: tk.col });
        i = j + 1;
      } else {
        throw NotationError('")" without a matching "("', lineNo, tk.col);
      }
    }
    if (slots.length === 0) throw NotationError("empty beat: put at least one note or a rest (-) between the slashes", lineNo, beatCol);
    var k = slots.length;
    if (BEAT_SIZES.indexOf(k) === -1) {
      throw NotationError(k + " notes in one beat would fall off the 1/24-beat grid. Use " + sizesText(BEAT_SIZES) +
        " per beat, or put two or three notes in a ( ) group", lineNo, beatCol);
    }
    var slotTicks = TICKS_PER_BEAT / k;
    var notes = [];
    var tuplets = [];
    var offset = 0;
    for (var s = 0; s < slots.length; s++) {
      var slot = slots[s];
      if (slot.group) {
        var m = slot.notes.length;
        var sub = slotTicks / m;
        if (GROUP_SIZES.indexOf(m) === -1 || sub !== Math.floor(sub)) {
          throw NotationError("a group of " + m + " inside a beat of " + k + " would fall off the 1/24-beat grid", lineNo, slot.col);
        }
        if (sub < MIN_TICKS) {
          throw NotationError("a group of " + m + " inside a beat of " + k + " is too fast; the shortest note is 1/12 of a beat", lineNo, slot.col);
        }
        for (var g = 0; g < m; g++) {
          slot.notes[g].offset = offset;
          slot.notes[g].d = sub;
          offset += sub;
          notes.push(slot.notes[g]);
        }
        if (k !== 3 && k !== 6 && (m === 3 || m === 6)) tuplets.push({ n: m, notes: slot.notes.slice() });
      } else {
        slot.offset = offset;
        slot.d = slotTicks;
        offset += slotTicks;
        notes.push(slot);
      }
    }
    if (k === 3 || k === 6) tuplets.unshift({ n: k, notes: notes.slice() });
    return { slots: k, notes: notes, tuplets: tuplets, line: lineNo, col: beatCol };
  }

  /* Split a music line into bars and beats. */
  function parseMusicLine(text, lineNo, beatsPerBar) {
    var tokens = tokenize(text);
    var bars = [];
    var chunks = [];
    var cur = [];
    var depth = 0;
    for (var i = 0; i < tokens.length; i++) {
      var t = tokens[i];
      if (t.type === "(") depth++;
      if (t.type === ")") depth = Math.max(0, depth - 1);
      if ((t.type === "|" || t.type === "/") && depth > 0) {
        throw NotationError('"' + t.type + '" inside a ( ) group; close the group first', lineNo, t.col);
      }
      if (t.type === "|") { chunks.push({ tokens: cur, end: t }); cur = []; continue; }
      cur.push(t);
    }
    chunks.push({ tokens: cur, end: null });
    for (var b = 0; b < chunks.length; b++) {
      var gt = chunks[b].tokens;
      if (gt.length === 0) {
        if (b === 0 || b === chunks.length - 1) continue;    // "| ... |" around the line is allowed
        throw NotationError("empty bar between two bar lines", lineNo, chunks[b].end.col);
      }
      var beats = [];
      var beatToks = [];
      var beatCol = gt[0].col;
      for (var q = 0; q < gt.length; q++) {
        if (gt[q].type === "/") {
          beats.push(parseBeat(beatToks, lineNo, beatCol));
          beatToks = [];
          beatCol = q + 1 < gt.length ? gt[q + 1].col : gt[q].col + 1;
          continue;
        }
        beatToks.push(gt[q]);
      }
      beats.push(parseBeat(beatToks, lineNo, beatCol));
      if (beats.length !== beatsPerBar) {
        throw NotationError("this bar has " + beats.length + " beat" + (beats.length === 1 ? "" : "s") + " but the time is " +
          beatsPerBar + "/4, so every bar needs " + beatsPerBar + " (separate beats with /)", lineNo, gt[0].col);
      }
      bars.push({ beats: beats, line: lineNo, col: gt[0].col });
    }
    if (bars.length === 0) throw NotationError("no notes on this line", lineNo, 1);
    return bars;
  }

  function stripComment(line) {
    var h = line.indexOf("#");
    return h === -1 ? line : line.slice(0, h);
  }

  /*
   * parse(text) -> {
   *   beatsPerBar, swing, ticksPerBar,
   *   lines: [{ line, bars: [{ beats: [{ slots, notes, tuplets }] }] }],
   *   notes: every note and rest in time order, each with t (start tick) and d (length in ticks),
   *   barCount, totalTicks, hasAccents
   * }
   * Throws a NotationError naming the line and column for anything it can't read.
   */
  function parse(text) {
    if (typeof text !== "string") throw new TypeError("parse() needs the notation as a string");
    var rawLines = text.split(/\r\n|\r|\n/);
    var beatsPerBar = 4;
    var swing = false;
    var seenMusic = false;
    var lines = [];
    for (var i = 0; i < rawLines.length; i++) {
      var lineNo = i + 1;
      var body = stripComment(rawLines[i]);
      if (!body.trim()) continue;
      var setting = /^(\s*)([a-z]{3,}):(.*)$/.exec(body);
      if (setting) {
        var name = setting[2];
        var value = setting[3].trim();
        var col = setting[1].length + 1;
        if (seenMusic) throw NotationError('settings such as "' + name + ':" go before the first line of music', lineNo, col);
        if (name === "time") {
          var tm = /^([1-7])\/4$/.exec(value);
          if (!tm) throw NotationError('time must be 1/4 to 7/4, as in "time: 3/4" (got "' + value + '")', lineNo, col);
          beatsPerBar = +tm[1];
        } else if (name === "swing") {
          if (value === "on") swing = true;
          else if (value === "off") swing = false;
          else throw NotationError('swing must be "on" or "off" (got "' + value + '")', lineNo, col);
        } else {
          throw NotationError('unknown setting "' + name + '". Settings: time, swing', lineNo, col);
        }
        continue;
      }
      seenMusic = true;
      lines.push({ line: lineNo, bars: parseMusicLine(body, lineNo, beatsPerBar) });
    }
    if (lines.length === 0) throw NotationError("there is no music to read", 1, 1);

    var ticksPerBar = beatsPerBar * TICKS_PER_BEAT;
    var notes = [];
    var barIndex = 0;
    var hasAccents = false;
    for (var li = 0; li < lines.length; li++) {
      var bars = lines[li].bars;
      for (var b = 0; b < bars.length; b++) {
        if (barIndex >= MAX_BARS) throw NotationError("too long: an exercise can have at most " + MAX_BARS + " bars", bars[b].line, bars[b].col);
        for (var be = 0; be < bars[b].beats.length; be++) {
          var beat = bars[b].beats[be];
          var beatStart = barIndex * ticksPerBar + be * TICKS_PER_BEAT;
          for (var n = 0; n < beat.notes.length; n++) {
            var note = beat.notes[n];
            note.t = beatStart + note.offset;
            note.lineIndex = li;
            note.bar = barIndex;
            note.beat = be;
            note.i = notes.length;
            if (note.accent) hasAccents = true;
            notes.push(note);
          }
        }
        barIndex++;
      }
    }
    if (notes.length > MAX_NOTES) throw NotationError("too long: an exercise can have at most " + MAX_NOTES + " notes", lines[0].line, 1);
    return {
      beatsPerBar: beatsPerBar,
      ticksPerBar: ticksPerBar,
      swing: swing,
      lines: lines,
      notes: notes,
      barCount: barIndex,
      totalTicks: barIndex * ticksPerBar,
      hasAccents: hasAccents
    };
  }

  /* Beams a note gets from its length in ticks (24 = quarter note). */
  function beamsFor(d) {
    if (d >= 24) return 0;
    if (d >= 8) return 1;      // 8ths and triplet 8ths
    if (d >= 4) return 2;      // 16ths and sextuplets
    return 3;                  // 32nds and faster
  }

  return {
    TICKS_PER_BEAT: TICKS_PER_BEAT,
    VOICES: VOICES,
    parse: parse,
    beamsFor: beamsFor,
    isNotationError: isNotationError
  };
});
