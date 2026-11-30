/*
 * check.js - checks a worksheet file with the page's own parser before it is saved or opened.
 * Run it from the repository root:
 *
 *   node skill/check.js worksheets/<name>.json
 *   jsc skill/check.js -- worksheets/<name>.json      (macOS without Node; jsc lives in
 *       /System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc)
 *
 * Prints "OK" and the exercises, or one line per problem with the exercise, line and column.
 * Exits non-zero when there is a problem.
 */
(function (global) {
  "use strict";
  var isNode = typeof process === "object" && process && process.versions && !!process.versions.node;
  var Notation, Worksheet, args, read, out, fail;
  if (isNode) {
    var path = require("path");
    var fs = require("fs");
    Notation = require(path.resolve("js/notation.js"));
    Worksheet = require(path.resolve("js/worksheet.js"));
    args = process.argv.slice(2);
    read = function (p) { return fs.readFileSync(p, "utf8"); };
    out = function (s) { console.log(s); };
    fail = function () { process.exitCode = 1; };
  } else {
    load("js/notation.js");
    load("js/worksheet.js");
    Notation = global.DrumNotation;
    Worksheet = global.DrumWorksheet;
    args = Array.prototype.slice.call(global.arguments || []);
    read = readFile;
    out = print;
    /* jsc ignores exit codes from quit(); an exception thrown from a timer exits non-zero */
    fail = function () { setTimeout(function () { throw new Error("the worksheet has problems"); }, 0); };
  }

  if (args.length !== 1) {
    out("usage: node skill/check.js worksheets/<name>.json");
    fail();
    return;
  }
  var name = args[0].replace(/^.*\//, "");
  if (!/^[a-z0-9][a-z0-9-]{0,60}\.json$/.test(name)) {
    out("ERROR " + name + ": name it with lowercase letters, digits and dashes, ending in .json; the page opens only such names");
    fail();
    return;
  }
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
