// browser_visond, drop-in page: the viewer's side (drop_view.html, inside the frame of drop.html).
//
// The viewer (viewer.js and its modules) is the page every ViSoND page uses, unchanged. It reads a session from data/: five small
// files. Here those five files are not on a server: drop.html built them in memory, from the files a person dropped in
// (drop_build.js), and this script hands them over when the viewer asks. Nothing is sent anywhere: a request for data/ is
// answered from the parent page's memory, and a request for a name it does not hold is answered "not found".
//
// Loaded after the viewer's other scripts and before viewer.js, so that these changes are in place when viewer.js starts:
//   - fetch: data/ comes from memory. A request to any other server is refused here, whatever asks for it. A viewer whose build's
//     files are gone (the frame reloaded, or drop_view.html opened alone) stops with a message: it must not go on as the
//     original viewer, which looks for its raw data on another server.
//   - VisondMode.enter: the units' groups of notes are made when the player asks (a big session would need n x n numbers).
//   - VisondMode.help: Help says what this page's lanes are and which rule each one is on (the person's own words and
//     files, escaped).
//   - Traces.load: the lanes are stacked in the order of the slots in the left column (player.json "lane_order"); the
//     viewer stacks pulse lanes before drum lanes on its own.
//   - VisondPlayer.fromHash: the lanes' starting sound (instrument, drum, on or off) is what the slots say, whatever the
//     address held; the address still carries the view and every other setting across a rebuild.
// and, once the viewer is up, window.DropLive for the parent page: move a lane or the video at once, and read the sound
// settings back so that a change made in Sound settings is not lost when the page is built again.
"use strict";

const DropShim = (() => {
  const parentDrop = (() => { try { return window.parent !== window ? window.parent.__DROP : null; } catch (e) { return null; } })();
  const dir = location.pathname.replace(/[^/]*$/, "");
  const realFetch = window.fetch.bind(window);
  const asked = [];                                   // the names of data/ files the viewer asked for (a test reads it)
  const refused = [];                                 // the servers a request was refused to (a test reads it)
  const build = new URLSearchParams(location.search).get("b");       // the number of the build this document was loaded for (drop_page.js)

  const GONE = parentDrop
    ? "This view belongs to an earlier build of the drop-in page, whose files are gone. The page on the left builds the current one."
    : "This is the viewer of the drop-in page. Open drop.html, and drop your files there.";
  window.fetch = function (input, init) {
    let u;
    try { u = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, location.href); }
    catch (e) { return Promise.reject(new TypeError("the drop-in page's viewer could not read the address " + String(input).slice(0, 40))); }
    if (u.protocol === "blob:" || u.protocol === "data:") return realFetch(input, init);        // (this tab's own memory)
    if (u.origin !== location.origin) {
      refused.push(u.origin);
      console.warn("drop-in page: a request to another server was refused:", u.origin);
      return Promise.reject(new TypeError("the drop-in page asks no other server"));
    }
    if (!u.pathname.startsWith(dir + "data/")) return realFetch(input, init);
    const name = u.pathname.slice((dir + "data/").length);
    asked.push(name);
    const set = parentDrop && parentDrop.sets ? parentDrop.sets[build] : undefined;       // the files of the build this document was loaded for
    if (set === undefined) return Promise.reject(new Error(GONE));
    const body = set[name];
    if (body === undefined) return Promise.resolve(new Response("", { status: 404, statusText: "not in this session" }));
    if (typeof body === "string") return Promise.resolve(new Response(body, { status: 200, headers: { "Content-Type": "application/json" } }));
    return Promise.resolve(new Response(body, { status: 200, headers: { "Content-Type": "application/octet-stream", "Content-Length": String(body.byteLength) } }));
  };

  // ------------------------------------------------------------ the session as the viewer enters it
  const origEnter = VisondMode.enter;
  VisondMode.enter = function (json) {
    if (json && json.groups_rule === "equal_runs") json.groups = DropBuild.lazyGroups(json.n_units);
    return origEnter.call(VisondMode, json);
  };

  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const hz = (x) => String(+Number(x).toPrecision(4));
  const num = (n) => Number(n).toLocaleString("en-US");
  const DRUMS = {};            // filled from the player's own drum list when the viewer is up (see afterReady)
  const instrumentName = (p) => { const f = (VISOND.soundfont.presets || []).find((x) => x[0] === p); return f ? f[1] : `instrument ${p}`; };

  function laneHelp(l) {
    const off = l.offset ? ` Moved ${l.offset > 0 ? "later" : "earlier"} by ${hz(Math.abs(l.offset))} s.` : "";
    const gone = l.beforeZero ? ` ${num(l.beforeZero)} before time 0 ${l.beforeZero === 1 ? "is" : "are"} left out.` : "";
    const file = `<i>${esc(l.file || "")}</i>`;
    if (l.type === "drum")
      return `<b>${esc(l.label)}</b> (${file}), a drum lane: one hit of <b>${esc(drumName(l.drumNote))}</b> for each of its ${num(l.events)} events, at the time it happened.${off}${gone}`;
    if (l.type === "pulse") {
      const p = VISOND.drop.pulse;
      return `<b>${esc(l.label)}</b> (${file}), a pulse interval lane: one note for each event after the first (${num(l.notes)} notes; the first event has no gap before it, so it plays nothing) on <b>${esc(instrumentName(l.program))}</b>. The row, and so the pitch, of an event is 1 over the time since the previous event <b>in this same list</b>, one of ${p.rows} rows in equal steps of the logarithm of that rate, from ${hz(p.lo)} Hz (bottom row, lowest note) to ${hz(p.hi)} Hz (top row). Every pulse lane has the same rows, so a row is one rate whichever lane it is in (and one pitch, in the lanes whose lowest note is the same); a rate outside the range goes in the lowest or the highest row.${p.widened ? " Every gap was the same, so the range was opened to half and twice that rate." : ""}${off}${gone}`;
    }
    return `<b>${esc(l.label)}</b> (${file}), spikes as notes: one note for each of its ${num(l.notes)} spikes, at its time, on <b>${esc(instrumentName(l.program))}</b>; one row for each of its ${num(l.units)} units in the picture under the lanes.${off}${gone}`;
  }
  function drumName(n) { return DRUMS[n] || `drum note ${n}`; }

  function help() {
    const V = VISOND, D = V.drop, lanes = D.lanes;
    const listed = lanes.filter((l) => l.type !== "spikes").map(laneHelp).join("<br>");
    const sp = lanes.find((l) => l.type === "spikes");
    const cut = sp ? ` Units next to each other in the order of their numbers share a note: with K notes (<b>Notes</b> in <b>Sound settings</b>) the units are cut into K runs of nearly equal size, the lowest unit number on top and the highest note. (The Niell page's K-means on the same order sometimes stops at a cut with a run a unit too long; this is the best cut K-means could find.) Nothing is computed from the spikes themselves. Colors: each unit between its own 5th and 95th percentile firing rate, counted in whole seconds over the time the spike file covers${sp.unitsWithoutPercentiles ? `. But ${num(sp.unitsWithoutPercentiles)} of its units ${sp.unitsWithoutPercentiles === 1 ? "has" : "have"} the same 5th and 95th percentile (both are 0 for a unit that fires in fewer than 1 second in 20), and a unit cannot be scaled between two equal numbers, so no unit is: the picture uses the plain firing rate colors` : ""}.` : "";
    return `
  <b>Zoom time:</b> mouse wheel. On a trackpad: two-finger vertical scroll, or pinch.<br>
  <b>Pan:</b> drag. Arrow keys also pan; so does a sideways two-finger swipe.<br>
  <b>Box zoom:</b> Ctrl + drag, ⌘ + drag on a Mac, or right-drag.<br>
  <b>Keys:</b> R whole session, + / − zoom time, S or space play and stop, M mark.<br><br>
  ${VisondMode.helpLoop()}<br><br>
  <b>Your lanes</b>, from the top, as set in the left column. A change there builds this page again on the same view, and your marks, the loop and the open panels stay; an offset moves its lane at once.<br>
  ${listed}${listed && sp ? "<br>" : ""}${sp ? laneHelp(sp) + cut : ""}<br><br>
  <b>Play:</b> the picture scrolls under a line and each event crossing it plays its note. <b>Speed</b>, next to Play, is how fast it goes compared with real time. In <b>Sound settings</b> each lane can be switched off or given another instrument or drum; a change made there is kept when the left column changes something else.
  Nothing is filtered, smoothed or averaged: an event is a note at the time it happened.<br><br>
  <b>Video</b> (when there is one): above the lanes. It shows the frame at the time under the pointer, otherwise at the middle of the view; while playing it follows the playhead. To check an offset, point at an event's mark: the video shows the frame at that time. Drag the bar under it to change its height (double-click: back).<br>
  Your files stay in this browser tab: they are read here and are not sent anywhere. The view and the sound settings are saved in the address.`;
  }
  VisondMode.help = help;

  // ------------------------------------------------------------ lanes in the order of the slots
  const origLoad = Traces.load;
  Traces.load = async function () {
    const r = await origLoad.apply(Traces, arguments);
    const order = VISOND && VISOND.lane_order;
    if (order && order.length) {
      const list = Traces.debug.list, pos = new Map(order.map((n, i) => [n, i]));
      const at = (t) => (pos.has(t.name) ? pos.get(t.name) : order.length + list.indexOf(t));
      const sorted = list.slice().sort((a, b) => at(a) - at(b));
      list.splice(0, list.length, ...sorted);
    }
    return r;
  };

  // ------------------------------------------------------------ the lanes' starting sound
  const origFromHash = VisondPlayer.fromHash;
  VisondPlayer.fromHash = function (p) {
    const D = VISOND && VISOND.drop;
    if (D) {
      const on = new Set(D.unmuted || []);
      const rolls = VISOND.rolls || [];
      if (rolls.length) { p.set("vrollOn", rolls.map((r) => (on.has(r.key) ? "1" : "0")).join("")); p.set("vrollProg", rolls.map((r) => r.program).join(".")); }
      for (const e of VISOND.events || []) {
        if (e.grows) continue;
        p.set(`vev_${e.key}_on`, on.has(e.key) ? "1" : "0"); p.set(`vev_${e.key}_note`, String(e.drum_note));
      }
      const sp = D.lanes.find((l) => l.type === "spikes");
      if (sp && VISOND.raster !== false) { p.set("von", on.has(sp.key) ? "1" : "0"); p.set("vprog", String(VISOND.tracks[0].program)); }
    }
    return origFromHash.call(VisondPlayer, p);
  };

  // ------------------------------------------------------------ the parent's hands on the page (window.DropLive)
  const live = {
    build,                                         // the number of the build this document was loaded for (the parent trusts only its own)
    ready: false,
    get asked() { return asked.slice(); },
    // The sound settings as they are now, by lane key: { rolls: [{ key, program, on }], events: [{ key, note, on }],
    // spikes: { program, on, len } | null } (len: the spikes' note length in ms).
    readSound() {
      const cfg = Sonify.debug.cfg;
      return {
        rolls: (VISOND.rolls || []).map((r, l) => ({ key: r.key, program: cfg.rollProg[l], on: !!cfg.rollOn[l] })),
        events: (VISOND.events || []).filter((e) => !e.grows).map((e) => ({ key: e.key, note: cfg[`ev_${e.key}_note`], on: !!cfg[`ev_${e.key}_on`] })),
        spikes: VISOND.raster !== false ? { program: cfg.prog[0], on: !!cfg.on[0], len: cfg.len } : null,
      };
    },
    // What lives only in this viewer and is to survive a build: the marks (times, in recording seconds), whether the Marks lane is
    // hidden, the loop, and which of Sound settings and Help are open.
    // (marksHidden: null when there is no Marks lane now, so nothing is known of it)
    readKeep() {
      const e = (VISOND.events || []).find((x) => x.grows), tr = e && Traces.debug.list.find((t) => t.name === "events_" + e.key);
      const shown = (id) => { const el = document.getElementById(id); return el ? el.style.display : null; };
      return { marks: e ? e.times_s.slice() : [], marksHidden: tr ? !!tr.hidden : null, loop: Sonify.loop ? { a: Sonify.loop.a, b: Sonify.loop.b } : null,
               panels: { vsound: shown("vsound"), help: shown("help") } };
    },
    // Puts back what readKeep took (in this viewer or the one before): the marks inside the session, the loop cut to the session
    // (one with less than 1 ms inside it is cleared), the Marks lane hidden or not, the panels as they were. Returns what does not
    // fit, for a later session, and the loop as shown: { marks, loop, shown }.
    restore(k) {
      if (!k) return { marks: [], loop: null };
      const e = (VISOND.events || []).find((x) => x.grows), inside = [], outside = [];
      for (const t of k.marks || []) (t >= TS && t <= TE ? inside : outside).push(t);
      if (e) {
        const tr0 = Traces.debug.list.find((t) => t.name === "events_" + e.key);
        if (inside.length || tr0) {
          e.times_s.splice(0, e.times_s.length, ...inside);
          const tr = Traces.grow(e);
          if (tr && !!tr.hidden !== !!k.marksHidden) { tr.hidden = !!k.marksHidden; computeLayout(); }      // (as Traces.hideAt does)
        }
      }
      // the loop: as much of it as the session holds (at least 1 ms), cut to the session; the whole loop is returned when it did not
      // fit whole, for a session that holds more of it
      const L0 = k.loop, a = L0 ? Math.max(L0.a, TS) : 0, b = L0 ? Math.min(L0.b, TE) : 0, shown = L0 && b - a >= 0.001 ? { a, b } : null;
      if (shown) { if (!Sonify.loop || Sonify.loop.a !== a || Sonify.loop.b !== b) Sonify.setLoop(a, b); }
      else if (Sonify.loop) Sonify.clearLoop();
      for (const [id, v] of Object.entries(k.panels || {})) { const el = document.getElementById(id); if (el && v !== null && v !== undefined) el.style.display = v; }
      requestRender();
      const whole = !!shown && a === L0.a && b === L0.b;
      return { marks: outside, loop: L0 && !whole ? L0 : null, shown: Sonify.loop ? { a: Sonify.loop.a, b: Sonify.loop.b } : null };
    },
    // true while the viewer saves a clip (visond_clip.js covers the page with #vsaving): the page builds nothing then
    get saving() { return !!document.getElementById("vsaving"); },
    // Moves one lane: its events' times become `times` (as many as it has; the page is built again when that number changes).
    // `hidden` ({ ticks, rows } typed arrays), for a session of lanes alone, is the count the status line takes from. `offset`
    // is what Help says the lane was moved by.
    setLane(key, times, hidden = null, offset = null) {
      const lane = (VISOND.rolls || []).find((r) => r.key === key) || (VISOND.events || []).find((e) => e.key === key && !e.grows);
      if (!lane) throw new Error(`no lane ${key}`);
      if (times.length !== lane.times_s.length) throw new Error("the lane has a different number of events: build the page again");
      if (Sonify.playing) Sonify.stop();
      for (let i = 0; i < times.length; i++) lane.times_s[i] = times[i];
      if (hidden && VISOND.raster === false) { ticks = new Uint32Array(hidden.ticks); rows = new Uint16Array(hidden.rows); }
      if (offset !== null) {
        const l = VISOND.drop.lanes.find((x) => x.key === key);
        if (l) { l.offset = Number(offset); document.getElementById("help").innerHTML = help(); }
      }
      requestRender();
    },
    // The viewer's address as it is right now. The viewer writes its address 300 ms after a change; this is for the moment between
    // (a person changes Notes, then edits a slot): the view, the sound settings, which lanes are shown and the video's height are
    // taken from the page itself, the rest from the address as it stands.
    freshHash() {
      const p = new URLSearchParams(location.hash.slice(1));
      p.set("t0", state.t0.toFixed(6)); p.set("t1", state.t1.toFixed(6));
      p.set("n0", state.n0.toFixed(3)); p.set("n1", state.n1.toFixed(3));
      Sonify.toHash(p); Traces.toHash(p); VideoPanel.toHash(p);
      return p.toString();
    },
    // The time the video's first frame is at, in the recording's time
    setVideoOffset(seconds) {
      if (!VISOND.video) return;
      VISOND.video.offset_s = Number(seconds);
      requestRender();
    },
    // The session's end, when moving a lane or the video at once moves it (drop_build.js sessionEnd: what a fresh build would
    // give). The viewer reads the end from meta.json once, into TE (viewer.js load), and every part of it reads TE when it needs
    // it; so it is set here as viewer.js sets it, and the view is kept inside it.
    setEnd(seconds) {
      if (Sonify.playing) Sonify.stop();
      meta.t_end = Number(seconds);
      TE = Math.max(meta.t_end, (ticks[ticks.length - 1] + 1) / FS);
      clampView();
      requestRender();
    },
  };
  window.DropLive = live;

  // Once the viewer is up: the player's own list of drum names (so there is one copy of it), and plain headings in a
  // session that has both pulse lanes and units (the Sound settings would say "Pitch" twice)
  function afterReady() {
    const sel = document.querySelector('#vsound select[data-key^="ev_"]');
    if (sel) for (const o of sel.options) DRUMS[+o.value] = o.textContent;
    document.getElementById("help").innerHTML = help();           // (the drum names were not known when the viewer first wrote it)
    // In a session of lanes alone the viewer's status line counts "pulses in window" whatever the lanes are (the fish page's word);
    // here an event is an event. (A function declaration of viewer.js is a property of window, so a later call finds this one.)
    const wasStatus = window.updateStatus;
    if (typeof wasStatus === "function" && VISOND.raster === false) {
      window.updateStatus = function () {
        wasStatus.apply(this, arguments);
        const el = document.getElementById("status");
        if (el) el.textContent = el.textContent.replace(/ pulses in window$/, " events in window");
      };
      window.updateStatus();
    }
    const heads = [...document.querySelectorAll("#vsound > b")];
    if (VISOND.rolls && VISOND.raster !== false) {
      const pitch = heads.filter((b) => b.textContent === "Pitch");
      if (pitch[0]) pitch[0].textContent = "Pitch of the pulse interval lanes";
      if (pitch[1]) pitch[1].textContent = "Pitch of the spikes";
      const lanes = heads.find((b) => b.textContent === "Lanes");
      if (lanes) lanes.textContent = "Pulse interval lanes";
    }
    // a change in Sound settings: the page reads it back into the column at once (drop_page.js loadView sets onSound)
    const panel = document.getElementById("vsound");
    if (panel) panel.addEventListener("change", () => setTimeout(() => { try { if (typeof live.onSound === "function") live.onSound(); } catch (e) { /* (the page went on) */ } }, 0));
    live.ready = true;
  }
  const poll = setInterval(() => {
    const el = document.getElementById("loading"), msg = document.getElementById("loadMsg");
    if (msg && /^Error/.test(msg.textContent)) { clearInterval(poll); live.error = msg.textContent; return; }
    if (typeof VISOND !== "undefined" && VISOND && el && el.style.display === "none") { clearInterval(poll); try { afterReady(); } catch (e) { live.error = String(e); live.ready = true; } }
  }, 40);
  // A file dragged over the viewer: this document alone sees a drag that comes in straight over it, so it tells the page (which
  // shows its overlay over the viewer, to take the drop) and hands it a drop that lands here. Never opened by the browser here.
  const hooks = () => { try { return window.parent !== window ? window.parent.__dropHooks : null; } catch (e) { return null; } };
  // A viewer document opened by a reload of the frame, or by the browser's history, not by the page: it holds its build's files as
  // they were built, not the lanes moved since; the page is told, and builds again.
  const nav = performance.getEntriesByType ? performance.getEntriesByType("navigation")[0] : null;
  if (nav && (nav.type === "reload" || nav.type === "back_forward"))
    document.addEventListener("DOMContentLoaded", () => { const H = hooks(); if (H && H.viewerReloaded) H.viewerReloaded(build, location.hash.replace(/^#/, "")); });
  const hasFiles = (e) => !!e.dataTransfer && [...(e.dataTransfer.types || [])].includes("Files");
  window.addEventListener("dragenter", (e) => { if (hasFiles(e)) { const H = hooks(); if (H) H.fileDragOverViewer(); } });
  window.addEventListener("dragover", (e) => e.preventDefault());
  window.addEventListener("drop", (e) => { e.preventDefault(); if (hasFiles(e)) { const H = hooks(); if (H) H.filesDropped(e.dataTransfer); } });
  if (!parentDrop) document.addEventListener("DOMContentLoaded", () => {
    const m = document.getElementById("loadMsg");
    if (m) m.textContent = "This is the viewer of the drop-in page. Open drop.html, and drop your files there.";
  });

  return { asked: () => asked.slice(), refused: () => refused.slice(), drumName };
})();
