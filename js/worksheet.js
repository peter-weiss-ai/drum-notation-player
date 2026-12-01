/*
 * worksheet.js - turns a set of exercises into the data for a printable worksheet, and checks
 * a worksheet file (worksheets/<name>.json) with the notation parser before it is used.
 *
 * A set looks like one section of exercises/exercises.json:
 *   { "title": "...", "intro": "...", "exercises": [
 *       { "title": "...", "tempo": 80, "notation": ["one line of music", ...], "note": "..." } ] }
 *
 * Pure functions only: the page (sheet.js) and the skill's checker (skill/check.js) pass the
 * notation module in, so this file runs the same in a browser, Node and JavaScriptCore.
 *
 * Works as a browser script (sets window.DrumWorksheet) and as a CommonJS module.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.DrumWorksheet = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var MIN_BPM = 40;
  var MAX_BPM = 200;
  var MAX_EXERCISES = 12;
  var LIMITS = { title: 80, intro: 400, note: 300 };
  var SET_KEYS = ["title", "intro", "exercises"];
  var EXERCISE_KEYS = ["id", "title", "tempo", "notation", "note", "counts"];
  var PAGE_WIDTH = 680;     // px of staff that fit across A4 or Letter with 12 mm margins and the card padding
  var MAX_ZOOM = 1.25;      // the page's own staff size on screen

  function clampBpm(x) {
    var v = Math.round(+x);
    if (!isFinite(v)) return 72;
    return Math.min(MAX_BPM, Math.max(MIN_BPM, v));
  }

  /* A slower tempo to start at: about 70% of the target, on a multiple of 4, never under 40. */
  function startTempo(target) {
    var t = clampBpm(target);
    return Math.max(MIN_BPM, Math.min(t, Math.floor(t * 0.7 / 4) * 4));
  }

  function isText(v, max) { return typeof v === "string" && v.trim() !== "" && v.length <= max; }

  /*
   * validateSet(set, Notation) -> { errors: [string], items: [...] }
   * errors is empty when the set is safe to save and open. Every exercise's notation goes
   * through Notation.parse(); a NotationError is reported with its exercise, line and column.
   */
  function validateSet(set, Notation) {
    var errors = [];
    var items = [];
    if (!set || typeof set !== "object" || Array.isArray(set)) {
      return { errors: ["the worksheet must be a JSON object with a title and a list of exercises"], items: items };
    }
    Object.keys(set).forEach(function (k) {
      if (SET_KEYS.indexOf(k) === -1) errors.push('unknown key "' + k + '" (allowed: ' + SET_KEYS.join(", ") + ")");
    });
    if (!isText(set.title, LIMITS.title)) errors.push("title must be text of 1 to " + LIMITS.title + " characters");
    if (set.intro !== undefined && !isText(set.intro, LIMITS.intro)) errors.push("intro must be text of 1 to " + LIMITS.intro + " characters");
    var list = set.exercises;
    if (!Array.isArray(list) || list.length === 0 || list.length > MAX_EXERCISES) {
      errors.push("exercises must be a list of 1 to " + MAX_EXERCISES + " exercises");
      return { errors: errors, items: items };
    }
    list.forEach(function (ex, i) {
      var where = "exercise " + (i + 1);
      if (!ex || typeof ex !== "object" || Array.isArray(ex)) { errors.push(where + " must be an object"); return; }
      if (isText(ex.title, LIMITS.title)) where += ' ("' + ex.title + '")';
      else errors.push(where + ": title must be text of 1 to " + LIMITS.title + " characters");
      Object.keys(ex).forEach(function (k) {
        if (EXERCISE_KEYS.indexOf(k) === -1) errors.push(where + ': unknown key "' + k + '" (allowed: ' + EXERCISE_KEYS.join(", ") + ")");
      });
      if (typeof ex.tempo !== "number" || ex.tempo % 1 !== 0 || ex.tempo < MIN_BPM || ex.tempo > MAX_BPM) {
        errors.push(where + ": tempo must be a whole number of bpm from " + MIN_BPM + " to " + MAX_BPM);
      }
      if (ex.note !== undefined && !isText(ex.note, LIMITS.note)) errors.push(where + ": note must be text of 1 to " + LIMITS.note + " characters");
      if (ex.counts !== undefined && typeof ex.counts !== "boolean") errors.push(where + ": counts must be true or false");
      var lines = ex.notation;
      var item = { title: typeof ex.title === "string" ? ex.title : "", tempo: ex.tempo, note: ex.note || "", text: "", parsed: null, error: null };
      if (!Array.isArray(lines) || lines.length === 0 || !lines.every(function (l) { return typeof l === "string" && l.indexOf("\n") === -1; })) {
        errors.push(where + ": notation must be a list of lines of text, one line of music each");
        item.error = "No notation.";
      } else {
        item.text = lines.join("\n");
        try {
          item.parsed = Notation.parse(item.text);
        } catch (e) {
          if (!Notation.isNotationError(e)) throw e;
          item.error = "Line " + e.line + ", column " + e.column + ": " + e.detail;
          errors.push(where + ": notation line " + e.line + ", column " + e.column + ": " + e.detail);
        }
      }
      items.push(item);
    });
    return { errors: errors, items: items };
  }

  /*
   * worksheetData(set, Notation) -> { title, intro, items, errors }
   * items are numbered from 1 and carry the target tempo, a start tempo and the parsed music,
   * or an error to print in place of the staff. An exercise that can't be read stays on the
   * sheet with its error, so a typo in one doesn't hide the rest.
   */
  function worksheetData(set, Notation) {
    var checked = validateSet(set, Notation);
    var title = set && isText(set.title, LIMITS.title) ? set.title : "Practice worksheet";
    var intro = set && typeof set.intro === "string" ? set.intro.slice(0, LIMITS.intro) : "";
    return {
      title: title,
      intro: intro,
      errors: checked.errors,
      items: checked.items.map(function (it, i) {
        var target = clampBpm(it.tempo);
        return {
          n: i + 1,
          title: it.title || "Exercise " + (i + 1),
          text: it.text,
          note: typeof it.note === "string" ? it.note.slice(0, LIMITS.note) : "",
          target: target,
          start: startTempo(target),
          parsed: it.parsed,
          error: it.error
        };
      })
    };
  }

  /* One staff size for the whole sheet: as big as the screen page, but the widest line must fit the paper. */
  function fitZoom(widths, pageWidth, maxZoom) {
    var page = pageWidth || PAGE_WIDTH;
    var most = maxZoom || MAX_ZOOM;
    var widest = 0;
    (widths || []).forEach(function (w) { if (typeof w === "number" && isFinite(w) && w > widest) widest = w; });
    if (widest <= 0) return most;
    return Math.min(most, Math.floor(page / widest * 100) / 100);
  }

  /*
   * splitExercises(text, bpm) -> a set, from the editor's text.
   * A comment line "## Title" starts a new exercise and "## Title (84 bpm)" gives its tempo;
   * the parser ignores these lines, so the editor still plays the whole text. Music before the
   * first heading is one exercise of its own. Headings with no music under them are dropped.
   */
  function splitExercises(text, bpm) {
    var fallback = clampBpm(bpm);
    var exercises = [];
    var cur = null;
    function start(title, tempo) {
      cur = { title: title, tempo: tempo, notation: [] };
      exercises.push(cur);
    }
    String(text || "").split(/\r\n|\r|\n/).forEach(function (line) {
      /* trim first and keep \s* runs apart, so a long run of spaces stays linear */
      var h = /^##(?!#)([\s\S]*)$/.exec(line.trim());
      if (h) {
        var head = h[1].trim();
        var m = /\(\s*(\d{1,3})\s*bpm\s*\)$/i.exec(head);
        var title = (m ? head.slice(0, m.index).trim() : head).slice(0, LIMITS.title);
        start(title || "Exercise " + (exercises.length + 1), m ? clampBpm(m[1]) : fallback);
        return;
      }
      if (!line.trim()) return;
      if (!cur) start("Your exercise", fallback);
      cur.notation.push(line);
    });
    var kept = exercises.filter(function (ex) {
      return ex.notation.some(function (l) { return !/^\s*#/.test(l); });
    }).slice(0, MAX_EXERCISES);
    return { title: "Practice worksheet", exercises: kept };
  }

  return {
    MIN_BPM: MIN_BPM,
    MAX_BPM: MAX_BPM,
    MAX_EXERCISES: MAX_EXERCISES,
    PAGE_WIDTH: PAGE_WIDTH,
    SET_KEYS: SET_KEYS,
    EXERCISE_KEYS: EXERCISE_KEYS,
    startTempo: startTempo,
    validateSet: validateSet,
    worksheetData: worksheetData,
    fitZoom: fitZoom,
    splitExercises: splitExercises
  };
});
