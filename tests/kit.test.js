"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const N = require("../js/notation.js");
const K = require("../js/kit.js");

/* A stand-in for the Web Audio API that records what gets started and stopped. */
function fakeContext() {
  const log = { starts: [], stops: [], params: [] };
  function param() {
    return {
      value: 0,
      setValueAtTime: (v, t) => log.params.push(["set", v, t]),
      exponentialRampToValueAtTime: (v, t) => log.params.push(["ramp", v, t]),
      setTargetAtTime: () => {}
    };
  }
  function node() {
    const n = {
      connect: () => {}, type: "", buffer: null, curve: null, onended: null,
      gain: param(), frequency: param(), Q: param(), playbackRate: param(),
      threshold: param(), knee: param(), ratio: param(), attack: param(), release: param(),
      start: (t, offset) => log.starts.push({ t, offset }),
      stop: (t) => { log.stops.push(t); }
    };
    return n;
  }
  return {
    log,
    currentTime: 0,
    sampleRate: 48000,
    destination: node(),
    createGain: node, createOscillator: node, createBiquadFilter: node, createDynamicsCompressor: node,
    createConvolver: node, createBufferSource: node, createWaveShaper: node,
    createBuffer: (ch, len) => ({ getChannelData: () => new Float32Array(len) })
  };
}

test("sample names cover every layer and round robin", () => {
  const names = K.sampleNames();
  assert.equal(names.length, 8 + 6 + 6 + 3);
  assert.ok(names.indexOf("sn_v9_rr2") !== -1);
  assert.ok(names.indexOf("hh_v4_rr1") !== -1);
  assert.equal(new Set(names).size, names.length);
});

test("velocity picks the layer; voices without recordings are synthesized", () => {
  const low = () => 0;
  const high = () => 0.99;
  assert.equal(K.sampleFor("sn", 1, low), "sn_v9_rr1");
  assert.equal(K.sampleFor("sn", 0.5, high), "sn_v7_rr2");
  assert.equal(K.sampleFor("sn", 0.17, low), "sn_v5_rr1");
  assert.equal(K.sampleFor("sn", 0.17, high), "sn_v3_rr2", "ghosts draw on both soft layers");
  assert.equal(K.sampleFor("t1", 0.6, low), "t1_v4_rr1");
  assert.equal(K.sampleFor("t2", 0.4, low), "t1_v3_rr1", "the mid tom is the high-tom recording, pitched down");
  assert.equal(K.sampleFor("hh", 0.2, high), "hh_v2_rr1");
  ["bd", "rd", "cr", "cb", "cs", "hf"].forEach((v) => assert.equal(K.sampleFor(v, 1, low), null));
});

test("with no recordings loaded every voice still sounds, at the time asked for", () => {
  const ctx = fakeContext();
  const kit = K.createKit(ctx, { rand: () => 0.5 });
  assert.deepEqual(kit.recorded(), []);
  Object.keys(N.VOICES).forEach((v) => {
    const before = ctx.log.starts.length;
    kit.hit(v, 1, 0.8);
    assert.ok(ctx.log.starts.length > before, v + " made no sound");
  });
  ctx.log.starts.forEach((s) => assert.equal(s.t, 1));
  ctx.log.params.forEach((p) => assert.ok(isFinite(p[1]) && isFinite(p[2]), "bad automation value"));
  kit.click(2, true);
  assert.equal(ctx.log.starts[ctx.log.starts.length - 1].t, 2);
});

test("flams, drags and buzzes put their extra strokes just before or after the note", () => {
  const ctx = fakeContext();
  const kit = K.createKit(ctx, { rand: () => 0.5 });
  const times = (fn) => { ctx.log.starts.length = 0; fn(); return Array.from(new Set(ctx.log.starts.map((s) => Math.round(s.t * 1000) / 1000))).sort(); };
  assert.deepEqual(times(() => kit.hit("sn", 1, 1, { grace: 1 })), [0.968, 1]);
  assert.deepEqual(times(() => kit.hit("sn", 1, 1, { grace: 2 })), [0.928, 0.963, 1]);
  assert.deepEqual(times(() => kit.hit("sn", 1, 0.5, { buzz: true })), [1, 1.021, 1.042, 1.063, 1.084]);
});

test("stopAll() stops every sound still scheduled", () => {
  const ctx = fakeContext();
  const kit = K.createKit(ctx, { rand: () => 0.5 });
  kit.hit("sn", 5, 1);
  kit.hit("cr", 5, 1);
  assert.ok(kit.activeCount() > 0);
  const before = ctx.log.stops.length;
  kit.stopAll();
  assert.equal(kit.activeCount(), 0);
  assert.ok(ctx.log.stops.length > before);
});

/* load() calls fetch synchronously for every file, so the real fetch is back before any await. */
function withFetch(fake, fn) {
  const real = globalThis.fetch;
  globalThis.fetch = fake;
  try {
    return Promise.resolve(fn());
  } finally {
    globalThis.fetch = real;
  }
}

test("load() reports failure instead of throwing when the recordings can't be fetched", () => {
  const ctx = fakeContext();
  ctx.decodeAudioData = () => Promise.reject(new Error("not audio"));
  const kit = K.createKit(ctx, { loadTimeoutMs: 500 });
  return withFetch(() => Promise.resolve({ ok: false, status: 404 }), () => kit.load("sounds/")).then((r) => {
    assert.deepEqual(r, { loaded: 0, failed: 23 });
    assert.deepEqual(kit.recorded(), []);
  });
});

test("loaded recordings play from their attack, and the synth covers the rest", () => {
  const ctx = fakeContext();
  const asked = [];
  ctx.decodeAudioData = () => {
    const data = new Float32Array(4800);
    for (let i = 480; i < 4800; i++) data[i] = 0.5;   // 10 ms of padding, then the hit
    return Promise.resolve({ sampleRate: 48000, getChannelData: () => data });
  };
  const kit = K.createKit(ctx, { rand: () => 0, loadTimeoutMs: 500 });
  const fake = (url) => { asked.push(url); return Promise.resolve({ ok: true, arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) }); };
  return withFetch(fake, () => kit.load("sounds/")).then((r) => {
    assert.deepEqual(r, { loaded: 23, failed: 0 });
    assert.ok(asked.every((u) => /^sounds\/(sn|t1|ft|hh)_v\d_rr\d\.m4a$/.test(u)), asked[0]);
    assert.deepEqual(kit.recorded().sort(), ["ft", "hh", "sn", "t1", "t2"]);
    ctx.log.starts.length = 0;
    kit.hit("sn", 2, 1);
    assert.equal(ctx.log.starts.length, 1, "one recorded stroke, no synth layers");
    assert.ok(Math.abs(ctx.log.starts[0].offset - (0.01 - 0.0008)) < 1e-9, "starts at the attack");
    ctx.log.starts.length = 0;
    kit.hit("bd", 2, 1);
    assert.ok(ctx.log.starts.length > 1, "the kick is synthesized");
  });
});
