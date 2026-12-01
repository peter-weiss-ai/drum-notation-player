/*
 * check.js - checks a worksheet file with the page's own parser before it is saved or opened.
 * Run it from the repository root:
 *
 *   node skill/check.js worksheets/<name>.json
 *   jsc skill/check.js -- worksheets/<name>.json      (macOS without Node; jsc lives in
 *       /System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc)
 *
 * Prints "OK" and the exercises, or one line per problem with the exercise, line and column.
 * Exits non-zero when there is a problem. It reads only worksheets/<name>.json of this
 * repository, and loads the parser from this repository, never from the current folder.
 */
(function (global) {
  "use strict";
  var isNode = typeof process === "object" && process && process.versions && !!process.versions.node;
  var Notation, Worksheet, args, read, out, fail;
  /* control and bidi characters in a title or key could rewrite what the terminal shows */
  function shown(s) { return String(s).replace(/[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb]/g, "?"); }
  if (isNode) {
    var path = require("path");
    var fs = require("fs");
    var repo = path.join(__dirname, "..");
    Notation = require(path.join(repo, "js", "notation.js"));
    Worksheet = require(path.join(repo, "js", "worksheet.js"));
    args = process.argv.slice(2);
    read = function (p) { return fs.readFileSync(path.join(repo, p), "utf8"); };
    out = function (s) { console.log(shown(s)); };
    fail = function () { process.exitCode = 1; };
  } else {
    /* jsc gives no script path, so the parser is loaded from the current folder: it must be this repository's root */
    var atRoot = ["js/notation.js", "js/worksheet.js", "skill/check.js", "worksheet.html"].every(function (f) {
      try { readFile(f); return true; } catch (e) { return false; }
    });
    if (!atRoot) {
      print("ERROR run this from the root of drum-notation-player (the folder with js/notation.js and skill/check.js)");
      setTimeout(function () { throw new Error("not run from the repository root"); }, 0);
      return;
    }
    load("js/notation.js");
    load("js/worksheet.js");
    Notation = global.DrumNotation;
    Worksheet = global.DrumWorksheet;
    args = Array.prototype.slice.call(global.arguments || []);
    read = readFile;
    out = function (s) { print(shown(s)); };
    /* jsc ignores exit codes from quit(); an exception thrown from a timer exits non-zero */
    fail = function () { setTimeout(function () { throw new Error("the worksheet has problems"); }, 0); };
  }

  if (args.length !== 1) {
    out("usage: node skill/check.js worksheets/<name>.json");
    fail();
    return;
  }
  if (!/^worksheets\/[a-z0-9][a-z0-9-]{0,60}\.json$/.test(args[0])) {
    out("ERROR " + args[0] + ": give worksheets/<name>.json, where <name> is lowercase letters, digits and dashes; the page opens only such files");
    fail();
    return;
  }
  var name = args[0].slice("worksheets/".length);
  var set;
  try {
    set = JSON.parse(read(args[0]));
  } catch (e) {
    out("ERROR " + name + ": not readable JSON (" + e.message + ")");
    fail();
    return;
  }
  var result = Worksheet.validateSet(set, Notation);
  if (result.errors.length) {
    result.errors.forEach(function (e) { out("ERROR " + e); });
    fail();
    return;
  }
  out("OK " + name + ": " + result.items.length + " exercise" + (result.items.length === 1 ? "" : "s"));
  result.items.forEach(function (it, i) {
    out("  " + (i + 1) + ". " + it.title + " - " + it.tempo + " bpm, " + it.parsed.barCount + " bar" + (it.parsed.barCount === 1 ? "" : "s") +
      " of " + it.parsed.beatsPerBar + "/4");
  });
  out("Open it: worksheet.html?set=" + name.replace(/\.json$/, ""));
})(this);
