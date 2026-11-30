"use strict";
/*
 * page.test.js - checks on the static page and the CI workflow rather than the music code.
 * The pages are meant to be served as plain static files (for example by GitHub Pages, where
 * every site on an account shares one origin), so they must load nothing from other hosts and
 * run no inline code. CI must run with a read-only token that is not left on disk.
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const pages = {
  "index.html": { scripts: 6, links: 2, media: true },
  "worksheet.html": { scripts: 4, links: 3, media: false }
};
const html = {};
Object.keys(pages).forEach((p) => { html[p] = fs.readFileSync(path.join(root, p), "utf8"); });
const workflow = fs.readFileSync(path.join(root, ".github", "workflows", "tests.yml"), "utf8");

function readPolicy(page) {
  const m = html[page].match(/<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]*)"/i);
  assert.ok(m, page + " has no Content-Security-Policy meta tag");
  const policy = {};
  m[1].split(";").forEach((part) => {
    const words = part.trim().split(/\s+/).filter(Boolean);
    if (words.length) policy[words[0]] = words.slice(1);
  });
  return { policy: policy, at: m.index };
}

test("each page's Content-Security-Policy allows only its own files (and, for the practice view, a file the user opens)", () => {
  Object.keys(pages).forEach((page) => {
    const { policy, at } = readPolicy(page);
    assert.deepEqual(policy["default-src"], ["'none'"]);
    assert.deepEqual(policy["script-src"], ["'self'"]);
    assert.deepEqual(policy["style-src"], ["'self'"]);
    assert.deepEqual(policy["connect-src"], ["'self'"], "exercises.json and the recordings are fetched from the same site");
    assert.deepEqual(policy["img-src"], ["'self'", "data:"], "data: is for the inline favicon only");
    assert.deepEqual(policy["base-uri"], ["'none'"]);
    assert.deepEqual(policy["form-action"], ["'none'"]);
    /* blob: is the recording the user picks in the practice view, played from memory; it can't name another host */
    assert.deepEqual(policy["media-src"], pages[page].media ? ["blob:"] : undefined, page + " media-src");
    Object.keys(policy).forEach((directive) => {
      policy[directive].forEach((source) => {
        const allowed = directive === "media-src" ? ["blob:"] : ["'self'", "'none'", "data:"];
        assert.ok(allowed.indexOf(source) !== -1, page + ": " + directive + " allows " + source);
      });
    });
    /* A policy in a meta tag only covers what comes after it. */
    const firstLoad = html[page].search(/<(script|link)\b/i);
    assert.ok(firstLoad > 0 && at < firstLoad, page + ": the policy must come before the first script or stylesheet");
  });
});

test("the pages load their scripts and styles from relative paths and have no inline code", () => {
  Object.keys(pages).forEach((page) => {
    const h = html[page];
    const scripts = h.match(/<script\b[^>]*>/gi) || [];
    assert.equal(scripts.length, pages[page].scripts, page);
    scripts.forEach((tag) => {
      const src = tag.match(/\ssrc="([^"]+)"/);
      assert.ok(src, "inline script: " + tag);
      assert.match(src[1], /^js\/[a-z]+\.js$/, "script from outside js/: " + src[1]);
      assert.ok(fs.readFileSync(path.join(root, src[1]), "utf8").length > 0, page + " loads a missing script " + src[1]);
    });
    assert.ok(!/<script\b[^>]*>[^<]/i.test(h), page + ": a script tag holds inline code");
    assert.ok(!/<style\b/i.test(h), page + ": inline <style> block");
    assert.ok(!/\sstyle\s*=/i.test(h), page + ": inline style attribute");
    assert.ok(!/\son[a-z]+\s*=/i.test(h), page + ": inline event handler");
    assert.ok(!/javascript:/i.test(h), page + ": javascript: URL");
    const links = h.match(/<link\b[^>]*>/gi) || [];
    assert.equal(links.length, pages[page].links, page);
    links.forEach((tag) => {
      const href = tag.match(/\shref="([^"]+)"/)[1];
      assert.ok(/^(css\/[a-z]+\.css|data:image\/svg\+xml,)/.test(href), page + ": link to " + href);
    });
  });
});

test("CI runs with a read-only token that is not left in the checkout", () => {
  assert.match(workflow, /^permissions:\n  contents: read\n/m, "a top-level permissions block with contents: read");
  assert.ok(!/\bwrite\b/.test(workflow), "a write permission");
  const checkouts = workflow.match(/uses: actions\/checkout@/g) || [];
  const noPersist = workflow.match(/^\s+persist-credentials: false$/gm) || [];
  assert.ok(checkouts.length >= 1, "no checkout step found");
  assert.equal(noPersist.length, checkouts.length, "every checkout sets persist-credentials: false");
  assert.ok(!/pull_request_target|workflow_run|secrets\./.test(workflow), "a trigger or secret that hands out more access");
  assert.match(workflow, /^\s+timeout-minutes: \d+$/m, "a job time limit");
});
