/*
 * sheet.js - the printable worksheet page (worksheet.html).
 * Browser only. Depends on notation.js, engrave.js and worksheet.js.
 *
 *   worksheet.html?set=example         worksheets/example.json (the skill saves its sets there)
 *   worksheet.html?section=grooves     one section of exercises/exercises.json
 *   worksheet.html?from=editor&bpm=80  the text in the player's editor, split at "## Title" lines
 */
(function () {
  "use strict";

  var Notation = window.DrumNotation;
  var Engrave = window.DrumEngrave;
  var Worksheet = window.DrumWorksheet;

  var PAD_KEY = "drum-notation-player:pad";   // where the player page keeps the editor's text
  var NAME = /^[a-z0-9][a-z0-9-]{0,60}$/;     // set and section names: no dots or slashes, so no other paths

  function $(sel) { return document.querySelector(sel); }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  function fetchJson(url) {
    return fetch(url).then(function (r) {
      if (!r.ok) throw new Error(url + " could not be loaded (HTTP " + r.status + ").");
      return r.json();
    });
  }

  /* -> a promise of a set, from the page's query string */
  function loadSet(params) {
    var set = params.get("set");
    var section = params.get("section");
    if (params.get("from") === "editor") {
      var text = null;
      try { text = localStorage.getItem(PAD_KEY); } catch (e) { text = null; }
      if (!text) return Promise.reject(new Error("The editor is empty. Write an exercise on the player page first."));
      return Promise.resolve(Worksheet.splitExercises(text, params.get("bpm")));
    }
    if (section !== null) {
      if (!NAME.test(section)) return Promise.reject(new Error("Unknown section."));
      return fetchJson("exercises/exercises.json").then(function (data) {
        var s = data.sections.filter(function (x) { return x.id === section; })[0];
        if (!s) throw new Error('There is no section "' + section + '".');
        return {
          title: s.title,
          intro: s.intro,
          exercises: s.exercises.slice(0, Worksheet.MAX_EXERCISES).map(function (ex) {
            return { title: ex.title, tempo: ex.tempo, notation: ex.notation, note: ex.note };
          })
        };
      });
    }
    var name = set === null ? "example" : set;
    if (!NAME.test(name)) return Promise.reject(new Error("A worksheet name has only lowercase letters, digits and dashes."));
    return fetchJson("worksheets/" + name + ".json");
  }

  function render(data) {
    document.title = data.title + " - drum worksheet";
    $("#ws-title").textContent = data.title;
    $("#ws-intro").textContent = data.intro;
    $("#ws-intro").hidden = !data.intro;
    var host = $("#ws-items");
    host.textContent = "";

    var engraved = data.items.map(function (it) {
      return it.parsed ? Engrave.engrave(it.parsed, { counts: true, label: it.title }) : null;
    });
    var widths = [];
    engraved.forEach(function (out) { if (out) out.layout.lines.forEach(function (l) { widths.push(l.width); }); });
    host.style.setProperty("--zoom", Worksheet.fitZoom(widths));

    data.items.forEach(function (it, i) {
      var card = el("article", "ws-item");
      var head = el("div", "ws-item-head");
      head.appendChild(el("span", "ws-n", String(it.n)));
      head.appendChild(el("h2", "ws-item-title", it.title));
      head.appendChild(el("span", "ws-tempo", "Start ♩ = " + it.start + " · Goal ♩ = " + it.target + " · Today ♩ = ____"));
      card.appendChild(head);
      var staff = el("div", "staff");
      if (engraved[i]) {
        engraved[i].svgs.forEach(function (svg, li) {
          var row = el("div", "staff-row");
          row.style.setProperty("--w", engraved[i].layout.lines[li].width);
          row.innerHTML = svg;   // markup built by engrave.js with every text value escaped
          staff.appendChild(row);
        });
      } else {
        staff.appendChild(el("p", "err", it.error || "This exercise could not be read."));
      }
      card.appendChild(staff);
      if (it.note) card.appendChild(el("p", "ws-note", it.note));
      host.appendChild(card);
    });
    if (!data.items.length) showError("There are no exercises to show.");
  }

  function showError(message) {
    var box = $("#ws-error");
    box.hidden = false;
    box.textContent = message;
  }

  function init() {
    $("#print").addEventListener("click", function () { window.print(); });
    var params = new URLSearchParams(location.search);
    loadSet(params)
      .then(function (set) { render(Worksheet.worksheetData(set, Notation)); })
      .catch(function (e) {
        showError(e && e.message ? e.message : "The worksheet could not be loaded.");
        if (location.protocol === "file:") showError("Open this page through a web server; see Quick start in the README.");
      });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
