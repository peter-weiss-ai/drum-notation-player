/*
 * jsc-shim.js - runs the node:test files with JavaScriptCore when Node isn't installed.
 *
 *   jsc tests/jsc-shim.js -- tests/*.test.js
 *
 * Run it from the repository root (on macOS, jsc lives in
 * /System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc).
 * It provides only what the tests use: require() for relative files, node:test's test(),
 * node:assert/strict (ok, equal, notEqual, deepEqual, match, throws), node:fs readFileSync,
 * node:path join/dirname, console.log and clearTimeout. CI runs the same files with node --test.
 * Async tests (returning a promise) are awaited. Exits non-zero when any test fails.
 */
(function (global) {
  "use strict";

  if (typeof global.console === "undefined") {
    global.console = { log: print, error: print, warn: print, info: print };
  }
  /* jsc has setTimeout but no clearTimeout: wrap it so a cleared timer does nothing when it fires */
  if (typeof global.clearTimeout === "undefined" && typeof global.setTimeout === "function") {
    var nativeSetTimeout = global.setTimeout;
    var cancelled = {};
    var nextId = 1;
    global.setTimeout = function (fn, ms) {
      var id = nextId++;
      nativeSetTimeout(function () { if (!cancelled[id]) fn(); delete cancelled[id]; }, ms || 0);
      return id;
    };
    global.clearTimeout = function (id) { cancelled[id] = true; };
  }

  /* ---- paths (relative to the repository root, which is the working directory) ---- */
  function normalize(p) {
    var parts = [];
    p.split("/").forEach(function (seg) {
      if (seg === "" || seg === ".") return;
      if (seg === ".." && parts.length && parts[parts.length - 1] !== "..") parts.pop();
      else parts.push(seg);
    });
    return parts.join("/") || ".";
  }
  function join() { return normalize(Array.prototype.slice.call(arguments).join("/")); }
  function dirname(p) { var i = p.lastIndexOf("/"); return i === -1 ? "." : p.slice(0, i) || "/"; }

  /* ---- assert ---- */
  function AssertionError(message) {
    var e = new Error(message);
    e.name = "AssertionError";
    return e;
  }
  function show(v) {
    try { return typeof v === "string" ? JSON.stringify(v) : String(JSON.stringify(v)); } catch (e) { return String(v); }
  }
  function deepEqual(a, b) {
    if (Object.is(a, b)) return true;
    if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
    if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
    var ka = Object.keys(a), kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    for (var i = 0; i < ka.length; i++) {
      if (!Object.prototype.hasOwnProperty.call(b, ka[i]) || !deepEqual(a[ka[i]], b[ka[i]])) return false;
    }
    return true;
  }
  function matches(err, expected) {
    if (expected === undefined) return true;
    if (expected instanceof RegExp) return expected.test(String(err));
    if (typeof expected === "function") {
      if (expected.prototype !== undefined && err instanceof expected) return true;
      return expected(err) === true;
    }
    return Object.keys(expected).every(function (k) {
      var want = expected[k];
      if (want instanceof RegExp && typeof err[k] === "string") return want.test(err[k]);
      return deepEqual(err[k], want);
    });
  }
  var assert = {
    ok: function (v, msg) { if (!v) throw AssertionError(msg || "expected a truthy value, got " + show(v)); },
    equal: function (a, b, msg) { if (!Object.is(a, b)) throw AssertionError(msg || "expected " + show(a) + " to equal " + show(b)); },
    notEqual: function (a, b, msg) { if (Object.is(a, b)) throw AssertionError(msg || "expected " + show(a) + " not to equal " + show(b)); },
    deepEqual: function (a, b, msg) { if (!deepEqual(a, b)) throw AssertionError(msg || "expected " + show(a) + " to deep-equal " + show(b)); },
    match: function (s, re, msg) { if (!re.test(s)) throw AssertionError(msg || "expected " + show(s) + " to match " + re); },
    throws: function (fn, expected, msg) {
      try { fn(); } catch (err) {
        if (!matches(err, expected)) throw AssertionError(msg || "the error did not match: " + String(err));
        return;
      }
      throw AssertionError(msg || "expected the function to throw");
    }
  };
  assert.strict = assert;

  /* ---- node:test ---- */
  var tests = [];
  function test(name, fn) {
    if (typeof name === "function") { fn = name; name = fn.name || "(unnamed)"; }
    tests.push({ name: name, fn: fn, file: currentFile });
  }

  /* ---- require ---- */
  var cache = {};
  var builtins = {
    "node:test": { test: test },
    "node:assert": assert,
    "node:assert/strict": assert,
    "node:fs": { readFileSync: function (p) { return readFile(p); } },
    "node:path": { join: join, dirname: dirname }
  };
  var currentFile = null;
  function load(file) {
    if (cache[file]) return cache[file].exports;
    var module = { exports: {} };
    cache[file] = module;
    var dir = dirname(file);
    var body = readFile(file);
    var fn = new Function("module", "exports", "require", "__dirname", "__filename", body);
    fn.call(module.exports, module, module.exports, function (id) { return requireFrom(dir, id); }, dir, file);
    return module.exports;
  }
  function requireFrom(dir, id) {
    if (Object.prototype.hasOwnProperty.call(builtins, id)) return builtins[id];
    if (id.charAt(0) !== ".") throw new Error("jsc-shim: cannot require " + id);
    return load(join(dir, id));
  }

  /* ---- run ---- */
  var files = Array.prototype.slice.call(global.arguments || []);
  if (!files.length) throw new Error("usage: jsc tests/jsc-shim.js -- tests/<name>.test.js ...");
  files.forEach(function (f) { currentFile = normalize(f); load(currentFile); });

  /* Tests run one after another; an async test is awaited before the next starts. */
  var passed = 0;
  var failed = [];
  function report(t, err) {
    var n = passed + failed.length + 1;
    if (err === null) {
      passed++;
      print("ok " + n + " - " + t.name);
    } else {
      failed.push(t);
      print("not ok " + n + " - " + t.name + "  (" + t.file + ")");
      print("  " + String(err));
    }
  }
  function finish() {
    print("# tests " + tests.length);
    print("# pass " + passed);
    print("# fail " + failed.length);
    /* jsc ignores quit() codes and errors inside promise callbacks; a throw from a timer exits non-zero */
    if (failed.length) setTimeout(function () { throw new Error(failed.length + " test(s) failed"); }, 0);
  }
  function next(i) {
    if (i >= tests.length) { finish(); return; }
    var t = tests[i];
    var result;
    try {
      result = t.fn();
    } catch (e) {
      report(t, e);
      next(i + 1);
      return;
    }
    if (result && typeof result.then === "function") {
      result.then(function () { report(t, null); next(i + 1); }, function (e) { report(t, e); next(i + 1); });
    } else {
      report(t, null);
      next(i + 1);
    }
  }
  next(0);
})(this);
