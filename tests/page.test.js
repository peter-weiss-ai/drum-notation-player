"use strict";
/*
 * page.test.js - checks on the static page and the CI workflow rather than the music code.
 * The page is meant to be served as plain static files (for example by GitHub Pages, where
 * every site on an account shares one origin), so it must load nothing from other hosts and
 * run no inline code. CI must run with a read-only token that is not left on disk.
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
const workflow = fs.readFileSync(path.join(root, ".github", "workflows", "tests.yml"), "utf8");

function readPolicy() {
  const m = html.match(/<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]*)"/i);
  assert.ok(m, "index.html has no Content-Security-Policy meta tag");
  const policy = {};
  m[1].split(";").forEach((part) => {
    const words = part.trim().split(/\s+/).filter(Boolean);
    if (words.length) policy[words[0]] = words.slice(1);
  });
  return { policy: policy, at: m.index };
}

test("the page's Content-Security-Policy allows only its own files", () => {
  const { policy, at } = readPolicy();
  assert.deepEqual(policy["default-src"], ["'none'"]);
  assert.deepEqual(policy["script-src"], ["'self'"]);
  assert.deepEqual(policy["style-src"], ["'self'"]);
  assert.deepEqual(policy["connect-src"], ["'self'"], "exercises.json and the recordings are fetched from the same site");
  assert.deepEqual(policy["img-src"], ["'self'", "data:"], "data: is for the inline favicon only");
  assert.deepEqual(policy["base-uri"], ["'none'"]);
  assert.deepEqual(policy["form-action"], ["'none'"]);
  Object.keys(policy).forEach((directive) => {
    policy[directive].forEach((source) => {
      assert.ok(["'self'", "'none'", "data:"].indexOf(source) !== -1, directive + " allows " + source);
    });
  });
  /* A policy in a meta tag only covers what comes after it. */
  const firstLoad = html.search(/<(script|link)\b/i);
  assert.ok(firstLoad > 0 && at < firstLoad, "the policy must come before the first script or stylesheet");
});

test("the page loads its scripts and styles from relative paths and has no inline code", () => {
  const scripts = html.match(/<script\b[^>]*>/gi) || [];
  assert.equal(scripts.length, 5);
  scripts.forEach((tag) => {
    const src = tag.match(/\ssrc="([^"]+)"/);
    assert.ok(src, "inline script: " + tag);
    assert.match(src[1], /^js\/[a-z]+\.js$/, "script from outside js/: " + src[1]);
  });
  assert.ok(!/<script\b[^>]*>[^<]/i.test(html), "a script tag holds inline code");
  assert.ok(!/<style\b/i.test(html), "inline <style> block");
  assert.ok(!/\sstyle\s*=/i.test(html), "inline style attribute");
  assert.ok(!/\son[a-z]+\s*=/i.test(html), "inline event handler");
  assert.ok(!/javascript:/i.test(html), "javascript: URL");
  const links = html.match(/<link\b[^>]*>/gi) || [];
  assert.equal(links.length, 2);
  links.forEach((tag) => {
    const href = tag.match(/\shref="([^"]+)"/)[1];
    assert.ok(/^(css\/[a-z]+\.css|data:image\/svg\+xml,)/.test(href), "link to " + href);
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
