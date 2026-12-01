/*
 * app.js - the page: loads the exercises, engraves them, and wires the transport.
 * Browser only. Depends on notation.js, engrave.js, kit.js, player.js, practice.js and transcribe.js.
 */
(function () {
  "use strict";

  var Notation = window.DrumNotation;
  var Engrave = window.DrumEngrave;
  var Kit = window.DrumKit;
  var Player = window.DrumPlayer;
  var Practice = window.DrumPractice;
  var Transcribe = window.DrumTranscribe;

  var PAD_KEY = "drum-notation-player:pad";
  var MAX_SECONDS = 60;                       // with no A-B loop, the start of the recording is transcribed
  var EDITOR = "(editor)";   // the editor's key among the exercises; exercise ids never contain brackets
  var PAD_DEFAULT = [
    "# Try the notation. Bars split with |, beats with /, notes with spaces.",
    "cr+bd hh / hh+sn hh / hh+bd hh+bd / hh+sn hh",
    "R L R / L R L / R:t1 L:t1 R:t1 / L:ft R:ft L:ft"
  ].join("\n");

  var state = {
    exercises: {},       // id -> { ex, parsed, rowEl }
    current: null,       // id of the exercise that plays from the transport
    playingId: null,
    bpm: 72,
    ctx: null,
    kit: null,
    player: null,
    kitReady: null,
    visual: [],          // { time, id, i } note highlights waiting for their moment
    counts: [],          // { time, beat } count-in numbers
    lit: null,
    endTimer: null
  };

  function $(sel) { return document.querySelector(sel); }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  function settings() {
    return {
      bpm: state.bpm,
      countIn: $("#count-in").checked,
      click: $("#click").checked,
      loop: $("#loop").checked
    };
  }

  /* ---- staff rendering ---- */
  function staffInto(container, parsed, opts) {
    var out = Engrave.engrave(parsed, opts);
    container.textContent = "";
    out.svgs.forEach(function (svg, i) {
      var row = el("div", "staff-row");
      row.style.setProperty("--w", out.layout.lines[i].width);
      row.innerHTML = svg;   // markup built by engrave.js with every text value escaped
      container.appendChild(row);
    });
  }

  /* ---- audio ---- */
  function ensureAudio() {
    if (state.ctx) {
      if (state.ctx.state === "suspended") state.ctx.resume();
      return state.kitReady;
    }
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) {
      setStatus("This browser has no Web Audio, so nothing can play.", true);
      return null;
    }
    state.ctx = new AC();
    state.kit = Kit.createKit(state.ctx);
    state.player = Player.createPlayer(state.ctx, state.kit, {
      onNote: function (time, i) { state.visual.push({ time: time, id: state.playingId, i: i }); },
      onCount: function (time, beat) { state.counts.push({ time: time, beat: beat }); },
      onEnd: function (time) {
        var wait = Math.max(0, (time - state.ctx.currentTime) * 1000);
        clearTimeout(state.endTimer);
        state.endTimer = setTimeout(stopped, wait);
      }
    });
    setStatus("Loading sounds...");
    state.kitReady = state.kit.load("sounds/").then(function () {
      var rec = state.kit.recorded();
      if (rec.length === 5) setStatus("Sound: recorded snare, toms and hi-hat; synthesized kick and cymbals.");
      else if (rec.length === 0) setStatus("Sound: all synthesized (the recordings did not load).", true);
      else setStatus("Sound: recorded " + rec.join(", ") + "; the rest synthesized (some recordings did not load).", true);
    });
    return state.kitReady;
  }

  /* warn: a problem the listener should know about; it stays visible on narrow screens too */
  function setStatus(text, warn) {
    var box = $("#sound-status");
    box.textContent = text;
    box.classList.toggle("warn", !!warn);
  }

  function play(id) {
    var item = state.exercises[id];
    if (!item || !item.parsed) return;
    var ready = ensureAudio();
    if (!ready) return;
    select(id);
    state.playingId = id;
    markPlaying();
    ready.then(function () {
      if (state.playingId !== id) return;      // stopped or switched while the sounds loaded
      clearTimeout(state.endTimer);
      clearLit();
      state.visual = [];
      state.counts = [];
      state.player.play(item.parsed, settings());
    });
  }

  function stop() {
    if (state.player) state.player.stop();
    stopped();
  }

  function stopped() {
    clearTimeout(state.endTimer);
    state.playingId = null;
    state.visual = [];
    state.counts = [];
    clearLit();
    $("#count").textContent = "";
    markPlaying();
  }

  function toggle(id) {
    if (state.playingId === id) stop();
    else play(id);
  }

  function select(id) {
    state.current = id;
    var item = state.exercises[id];
    $("#now-title").textContent = item ? item.ex.title : "";
  }

  function markPlaying() {
    Object.keys(state.exercises).forEach(function (id) {
      var b = state.exercises[id].button;
      if (!b) return;
      var on = state.playingId === id;
      b.classList.toggle("on", on);
      if (b.classList.contains("play")) {
        b.setAttribute("aria-label", (on ? "Stop " : "Play ") + state.exercises[id].ex.title);
        b.textContent = on ? "■" : "▶";
      } else {
        b.textContent = on ? "Stop" : "Play";
      }
    });
    var main = $("#main-play");
    var playing = state.playingId !== null;
    main.textContent = playing ? "Stop" : "Play";
    main.classList.toggle("on", playing);
  }

  /* ---- note highlight and count-in, in step with the audio clock ---- */
  function clearLit() {
    if (state.lit) state.lit.classList.remove("on");
    state.lit = null;
  }

  function frame() {
    if (state.ctx) {
      var now = state.ctx.currentTime;
      while (state.visual.length && state.visual[0].time <= now) {
        var v = state.visual.shift();
        var item = state.exercises[v.id];
        if (!item) continue;
        var g = item.staff.querySelector('g.note[data-i="' + v.i + '"]');
        clearLit();
        if (g) { g.classList.add("on"); state.lit = g; }
      }
      while (state.counts.length && state.counts[0].time <= now) {
        var c = state.counts.shift();
        showCount(String(c.beat + 1));
      }
    }
    requestAnimationFrame(frame);
  }
  var countShown = 0;
  function showCount(text) {
    var mine = ++countShown;
    $("#count").textContent = text;
    setTimeout(function () { if (mine === countShown) $("#count").textContent = ""; }, 450);
  }

  /* ---- building the page ---- */
  function exerciseCard(ex) {
    var card = el("article", "ex");
    card.id = "ex-" + ex.id;
    var head = el("div", "ex-head");
    var btn = el("button", "play", "▶");
    btn.type = "button";
    btn.setAttribute("aria-label", "Play " + ex.title);
    var title = el("h3", "ex-title", ex.title);
    var tempo = el("button", "tempo-hint", "♩ = " + ex.tempo);
    tempo.type = "button";
    tempo.title = "Use this tempo";
    head.appendChild(btn);
    head.appendChild(title);
    head.appendChild(tempo);
    card.appendChild(head);

    var staff = el("div", "staff");
    card.appendChild(staff);
    if (ex.note) card.appendChild(el("p", "ex-note", ex.note));

    var text = ex.notation.join("\n");
    var details = el("details", "src");
    details.appendChild(el("summary", null, "Notation text"));
    details.appendChild(el("pre", null, text));
    var edit = el("button", "linkish", "Open in the editor");
    edit.type = "button";
    details.appendChild(edit);
    card.appendChild(details);

    var item = { ex: ex, parsed: null, staff: staff, button: btn };
    try {
      item.parsed = Notation.parse(text);
      staffInto(staff, item.parsed, { counts: !!ex.counts, label: ex.title });
    } catch (e) {
      staff.appendChild(el("p", "err", Notation.isNotationError(e) ? e.message : "Could not draw this exercise."));
      btn.disabled = true;
    }
    state.exercises[ex.id] = item;

    btn.addEventListener("click", function () { toggle(ex.id); });
    tempo.addEventListener("click", function () { setTempo(ex.tempo); select(ex.id); });
    edit.addEventListener("click", function () {
      $("#pad-text").value = text;
      updatePad();
      $("#try").scrollIntoView({ behavior: "smooth", block: "start" });
      $("#pad-text").focus({ preventScroll: true });
    });
    return card;
  }

  function buildSections(data) {
    var host = $("#sections");
    var toc = $("#toc");
    data.sections.forEach(function (s) {
      var sec = el("section", "sec");
      sec.id = "sec-" + s.id;
      var head = el("div", "sec-head");
      head.appendChild(el("h2", null, s.title));
      var sheet = el("a", "linkish", "Worksheet");
      sheet.href = "worksheet.html?section=" + encodeURIComponent(s.id);
      sheet.setAttribute("aria-label", "Printable worksheet: " + s.title);
      head.appendChild(sheet);
      sec.appendChild(head);
      if (s.intro) sec.appendChild(el("p", "intro", s.intro));
      var grid = el("div", "ex-grid");
      s.exercises.forEach(function (ex) { grid.appendChild(exerciseCard(ex)); });
      sec.appendChild(grid);
      host.appendChild(sec);
      var a = el("a", null, s.title);
      a.href = "#sec-" + s.id;
      toc.appendChild(a);
    });
    var first = data.sections[0] && data.sections[0].exercises[0];
    if (first) select(first.id);
  }

  function buildLegend() {
    var host = $("#legend");
    Object.keys(Notation.VOICES).forEach(function (v) {
      var cell = el("div", "legend-cell");
      var staff = el("div", "staff mini");
      staffInto(staff, Notation.parse("time: 1/4\n" + v), { repeat: false, label: Notation.VOICES[v] });
      cell.appendChild(staff);
      var cap = el("div", "legend-cap");
      cap.appendChild(el("code", null, v));
      cap.appendChild(document.createTextNode(" " + Notation.VOICES[v]));
      cell.appendChild(cap);
      host.appendChild(cell);
    });
  }

  /* ---- the editor ---- */
  var padTimer = null;
  function updatePad() {
    var text = $("#pad-text").value;
    try { localStorage.setItem(PAD_KEY, text); } catch (e) { /* storage blocked: the pad just won't be remembered */ }
    var out = $("#pad-out");
    var err = $("#pad-error");
    var btn = $("#pad-play");
    var item = state.exercises[EDITOR];
    try {
      var parsed = Notation.parse(text);
      item.parsed = parsed;
      staffInto(out, parsed, { label: "Your exercise" });
      err.hidden = true;
      err.textContent = "";
      btn.disabled = false;
    } catch (e) {
      if (!Notation.isNotationError(e)) throw e;
      item.parsed = null;
      btn.disabled = true;
      if (state.playingId === EDITOR) stop();
      err.hidden = false;
      err.textContent = "";
      err.appendChild(el("div", "err-msg", e.message));
      var line = text.split(/\r\n|\r|\n/)[e.line - 1];
      if (line !== undefined && line.trim()) {
        var pre = el("pre", "err-where");
        pre.textContent = line + "\n" + new Array(e.column).join(" ") + "^";
        err.appendChild(pre);
      }
    }
  }

  function setupPad() {
    var saved = null;
    try { saved = localStorage.getItem(PAD_KEY); } catch (e) { saved = null; }
    $("#pad-text").value = saved || PAD_DEFAULT;
    var btn = $("#pad-play");
    state.exercises[EDITOR] = { ex: { id: EDITOR, title: "Your exercise" }, parsed: null, staff: $("#pad-out"), button: btn };
    $("#pad-text").addEventListener("input", function () {
      clearTimeout(padTimer);
      padTimer = setTimeout(updatePad, 150);
    });
    btn.addEventListener("click", function () { toggle(EDITOR); });
    $("#pad-reset").addEventListener("click", function () { $("#pad-text").value = PAD_DEFAULT; updatePad(); });
    updatePad();
  }

  /* ---- transport ---- */
  function setTempo(bpm) {
    var b = Math.round(Math.min(Player.MAX_BPM, Math.max(Player.MIN_BPM, +bpm || 0)));
    var range = $("#tempo");
    b = Math.min(+range.max, Math.max(+range.min, b));
    state.bpm = b;
    range.value = String(b);
    $("#tempo-num").value = String(b);
    $("#pad-sheet").href = "worksheet.html?from=editor&bpm=" + b;
    if (state.player) state.player.setTempo(b);
  }

  function setupTransport() {
    $("#main-play").addEventListener("click", function () {
      if (state.playingId !== null) stop();
      else if (state.current) play(state.current);
    });
    $("#tempo").addEventListener("input", function (e) { setTempo(e.target.value); });
    $("#tempo-num").addEventListener("change", function (e) { setTempo(e.target.value); });
    $("#tempo-down").addEventListener("click", function () { setTempo(state.bpm - 4); });
    $("#tempo-up").addEventListener("click", function () { setTempo(state.bpm + 4); });
    $("#click").addEventListener("change", function (e) { if (state.player) state.player.setClick(e.target.checked); });
    $("#loop").addEventListener("change", function (e) { if (state.player) state.player.setLoop(e.target.checked); });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && state.playingId !== null) stop();
    });
    setTempo(state.bpm);
  }

  /* ---- practice with a recording: a file from the user's computer, slowed down and looped ---- */
  function setupPractice() {
    var media = $("#media");
    var loop = { a: null, b: null };
    var url = null;
    var file = null;
    var decoded = { file: null, promise: null };
    var speed = 1;
    var watching = false;

    function showLoop() {
      $("#a-time").textContent = Practice.formatTime(loop.a);
      $("#b-time").textContent = Practice.formatTime(loop.b);
      var r = Practice.loopRegion(loop, media.duration);
      var region = $("#loop-region");
      region.hidden = !r;
      if (r) {
        region.style.left = r.left + "%";
        region.style.width = r.width + "%";
      }
    }
    function showHead() {
      var d = media.duration;
      $("#loop-head").style.left = (isFinite(d) && d > 0 ? Math.min(100, media.currentTime / d * 100) : 0) + "%";
    }
    function setSpeed(v) {
      speed = Practice.clampSpeed(v);
      media.defaultPlaybackRate = speed;   // kept when a new file loads
      media.playbackRate = speed;          // pitch stays put: browsers preserve it by default
      $("#speed").value = String(Math.round(speed * 100));
      $("#speed-out").textContent = Practice.speedLabel(speed);
    }
    /* back to A at B; runs every frame while playing, and on timeupdate for when frames pause in a background tab */
    function check() {
      var to = Practice.loopTarget(loop, media.currentTime, $("#ab-loop").checked);
      if (to !== null) media.currentTime = to;
      showHead();
    }
    function watch() {
      if (media.paused) { watching = false; return; }
      check();
      requestAnimationFrame(watch);
    }

    $("#media-file").addEventListener("change", function (e) {
      var picked = e.target.files && e.target.files[0];
      if (!picked) return;
      file = picked;
      if (url) URL.revokeObjectURL(url);
      url = URL.createObjectURL(file);   // a blob: URL for the local file; it never leaves the browser
      loop = { a: null, b: null };
      $("#media-error").hidden = true;
      $("#tx-sheet").hidden = true;
      txStatus("");
      $("#media-name").textContent = file.name;
      $("#media-box").hidden = false;
      $("#duo").classList.add("side");
      media.src = url;
      setSpeed(speed);
      showLoop();
    });
    media.addEventListener("loadedmetadata", function () {
      $("#media-box").classList.toggle("audio-only", !media.videoWidth);
      media.playbackRate = speed;
      showLoop();
      showHead();
    });
    media.addEventListener("error", function () {
      if (!media.getAttribute("src")) return;
      var box = $("#media-error");
      box.hidden = false;
      box.textContent = "This browser can't play that file. Try an MP4, M4A, MP3 or WAV.";
    });
    function showPlaying() {
      var b = $("#media-play");
      b.textContent = media.paused ? "Play" : "Pause";
      b.classList.toggle("on", !media.paused);
    }
    media.addEventListener("play", function () {
      showPlaying();
      if (!watching) { watching = true; requestAnimationFrame(watch); }
    });
    media.addEventListener("pause", showPlaying);
    $("#media-play").addEventListener("click", function () {
      if (!media.paused) { media.pause(); return; }
      var from = Practice.playFrom(loop, media.currentTime, $("#ab-loop").checked);
      if (from !== media.currentTime) media.currentTime = from;
      media.play();
    });
    media.addEventListener("timeupdate", check);
    media.addEventListener("seeked", showHead);
    media.addEventListener("ended", function () {
      var to = Practice.loopTarget(loop, media.duration, $("#ab-loop").checked);
      if (to !== null) { media.currentTime = to; media.play(); }
    });

    $("#speed").addEventListener("input", function (e) { setSpeed(e.target.value / 100); });
    $("#speed-down").addEventListener("click", function () { setSpeed(speed - Practice.SPEED_STEP); });
    $("#speed-up").addEventListener("click", function () { setSpeed(speed + Practice.SPEED_STEP); });
    $("#set-a").addEventListener("click", function () { loop = Practice.setPoint(loop, "a", media.currentTime, media.duration); showLoop(); });
    $("#set-b").addEventListener("click", function () { loop = Practice.setPoint(loop, "b", media.currentTime, media.duration); showLoop(); });
    $("#ab-clear").addEventListener("click", function () { loop = { a: null, b: null }; showLoop(); });
    /* ---- transcription: the file's sound, decoded in the browser, to a draft in the editor ---- */
    function txStatus(text, warn) {
      var box = $("#tx-status");
      box.hidden = !text;
      box.textContent = text;
      box.classList.toggle("warn", !!warn);
    }
    /* Decodes the whole file once, resampled to the transcriber's rate; video files give their sound track. */
    function decodeFile() {
      if (decoded.file === file) return decoded.promise;
      var mine = file;
      decoded.file = mine;
      decoded.promise = mine.arrayBuffer().then(function (bytes) {
        var OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
        if (!OAC) throw new Error("no Web Audio");
        var ctx;
        try { ctx = new OAC(1, 1, Transcribe.RATE); } catch (e) { ctx = new OAC(1, 1, 44100); }
        return new Promise(function (resolve, reject) {
          var p = ctx.decodeAudioData(bytes, resolve, reject);   // older Safari has only the callback form
          if (p && typeof p.then === "function") p.then(resolve, reject);
        });
      });
      decoded.promise.catch(function () { if (decoded.file === mine) decoded.file = null; });
      return decoded.promise;
    }
    function tooLong() {
      txStatus("This recording is over " + Practice.MAX_DECODE_MINUTES + " minutes, too long to read into memory here. A shorter clip of the passage you want will work.", true);
    }
    function transcribe() {
      if (!file) return;
      /* until the length is known, a long file would be decoded whole, so wait for it */
      var limit = Practice.decodeCheck(file.size, media.duration, !!media.error);
      if (limit === "bytes") {
        txStatus("This file is over 500 MB, too big to read into memory here. A shorter clip, or the sound alone, will work.", true);
        return;
      }
      if (limit === "wait") {
        txStatus("Still reading the file's length. Try again in a moment.");
        return;
      }
      if (limit === "minutes") {
        tooLong();
        return;
      }
      var btn = $("#tx-run");
      var mine = file;
      btn.disabled = true;
      txStatus("Reading the sound...");
      decodeFile().then(function (buf) {
        if (file !== mine) return;          // another file was opened meanwhile
        if (Practice.decodeCheck(0, buf.duration, false) === "minutes") {
          decoded.file = decoded.promise = null;   // don't keep the long sound in memory
          tooLong();
          return;
        }
        txStatus("Transcribing...");
        return new Promise(function (resolve) { setTimeout(resolve, 30); }).then(function () { draft(buf); });
      }, function () {
        txStatus("This browser can't read the sound in this file, so it can't be transcribed. An audio file (WAV, MP3, M4A) or an MP4 video usually works.", true);
      }).then(function () { btn.disabled = false; }, function () {
        btn.disabled = false;
        txStatus("Something went wrong while transcribing this file.", true);
      });
    }
    function draft(buf) {
      var useLoop = $("#tx-ab").checked && loop.a !== null && loop.b !== null;
      var from = useLoop ? loop.a : 0;
      var to = useLoop ? Math.min(loop.b, buf.duration) : Math.min(buf.duration, MAX_SECONDS);
      var rate = buf.sampleRate;
      var i0 = Math.floor(from * rate);
      var i1 = Math.min(buf.length, Math.ceil(to * rate));
      var channels = [];
      for (var c = 0; c < buf.numberOfChannels; c++) channels.push(buf.getChannelData(c).subarray(i0, i1));
      var typed = parseFloat($("#tx-bpm").value);
      var res = i1 - i0 > rate * 0.5 ? Transcribe.transcribe(Transcribe.mixDown(channels), rate, typed >= 40 && typed <= 200 ? { bpm: typed } : {}) : null;
      var where = Practice.formatTime(from) + " to " + Practice.formatTime(to);
      if (!res) {
        txStatus("No clear drum hits from " + where + ". Try a passage where the drums are louder, or a longer one.", true);
        return;
      }
      var pad = $("#pad-text");
      pad.value = Transcribe.draftText(res, where);
      pad.style.height = "auto";
      pad.style.height = Math.min(pad.scrollHeight + 4, 420) + "px";   // show the whole draft
      updatePad();
      setTempo(res.bpm);
      var bpm = Math.round(res.bpm);
      var sheet = $("#tx-sheet");
      sheet.href = "worksheet.html?from=editor&bpm=" + bpm;
      sheet.hidden = false;
      txStatus("Draft in the editor: " + bpm + " bpm" + (res.tempoGuessed ? " (detected)" : " (from your tempo)") + ", " +
        (res.truncated ? "the first " : "") + res.bars + " bar" + (res.bars === 1 ? "" : "s") + " from " + where + "; " +
        res.counts.bd + " kick, " + res.counts.sn + " snare, " + res.counts.hh + " hi-hat. It's a guess from the sound: " +
        "play it next to the recording and correct it by ear. Wrong tempo? Type it and transcribe again.");
    }
    $("#tx-run").addEventListener("click", transcribe);

    $("#loopbar").addEventListener("click", function (e) {
      var d = media.duration;
      if (!isFinite(d) || d <= 0) return;
      var r = e.currentTarget.getBoundingClientRect();
      media.currentTime = Practice.clampTime((e.clientX - r.left) / r.width * d, d);
      showHead();
    });
    setSpeed(1);
  }

  function showLoadError(message) {
    var box = el("div", "load-error");
    box.appendChild(el("p", null, message));
    if (location.protocol === "file:") {
      box.appendChild(el("p", null, "Browsers don't let a page opened from a file read other files. From the project folder, run:"));
      box.appendChild(el("pre", null, "python3 -m http.server 8000 --bind 127.0.0.1"));
      box.appendChild(el("p", null, "and open http://127.0.0.1:8000/ instead."));
    }
    $("#sections").appendChild(box);
  }

  function init() {
    setupTransport();
    setupPad();
    setupPractice();
    buildLegend();
    requestAnimationFrame(frame);
    var controller = typeof AbortController === "function" ? new AbortController() : null;
    var timer = setTimeout(function () { if (controller) controller.abort(); }, 10000);
    fetch("exercises/exercises.json", controller ? { signal: controller.signal } : undefined)
      .then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      })
      .then(function (data) { clearTimeout(timer); buildSections(data); })
      .catch(function () {
        clearTimeout(timer);
        showLoadError("The exercises (exercises/exercises.json) could not be loaded.");
      });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
