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
    // the drum samples are the server's (the Fischer TR-808, as on every page), not the person's: asked of the server
    if (name === "drum_samples.sf2") return realFetch(dir + "drum_samples.sf2", init);
    const set = parentDrop && parentDrop.sets ? parentDrop.sets[build] : undefined;       // the files of the build this document was loaded for
    if (set === undefined) return Promise.reject(new Error(GONE));
    const body = set[name];
    if (body === undefined) return Promise.resolve(new Response("", { status: 404, statusText: "not in this session" }));
    if (typeof body === "string") return Promise.resolve(new Response(body, { status: 200, headers: { "Content-Type": "application/json" } }));
    return Promise.resolve(new Response(body, { status: 200, headers: { "Content-Type": "application/octet-stream", "Content-Length": String(body.byteLength) } }));
  };

  // ------------------------------------------------------------ Help
  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const hz = (x) => String(+Number(x).toPrecision(4));
  const num = (n) => Number(n).toLocaleString("en-US");
  const DRUMS = {};            // filled from the player's own drum list when the viewer is up (see afterReady)
  // (a number from 128 up is one of the server's drum samples used as an instrument, as the viewer numbers them: 128 + its place in the list)
  const instrumentName = (p) => {
    const f = (VISOND.soundfont.presets || []).find((x) => x[0] === p), q = p >= 128 && VISOND.drum_samples ? (VISOND.drum_samples.instruments || [])[p - 128] : null;
    return f ? f[1] : q ? q.name : `instrument ${p}`;
  };

  function laneHelp(l) {
    const off = l.offset ? ` Moved ${l.offset > 0 ? "later" : "earlier"} by ${hz(Math.abs(l.offset))} s.` : "";
    const gone = l.beforeZero ? ` ${num(l.beforeZero)} before time 0 ${l.beforeZero === 1 ? "is" : "are"} left out.` : "";
    const file = `<i>${esc(l.file || "")}</i>`;
    if (l.type === "drum")
      return `<b>${esc(l.label)}</b> (${file}), a drum lane: one hit of <b>${esc(drumName(l.drumNote))}</b> for each of its ${num(l.events)} events, at the time it happened.${off}${gone}`;
    if (l.type === "ethogram") {
      const rate = `${hz(l.fps)} frames a second${l.fpsFrom === "video" ? `, the video's${l.shift ? `, the first at the video's offset (${hz(l.shift)} s)` : ""}` : ""}`;
      return `<b>${esc(l.label)}</b> (${file}), an ethogram: ${num(l.events)} frames, one number for each (${rate}). The strip shows the behavioral syllable at each moment, one color for each of its ${num(l.syllables)} different numbers, the same in every ethogram lane${l.noSyllable ? `, gray for the ${num(l.noSyllable)} frames with none (a negative number or NaN)` : ""}; point at it to read the number, and when it starts and ends. Under it is one hit of <b>${esc(drumName(l.drumNote))}</b>, the same for all, at each of the ${num(l.notes)} moments the number changes, its mark in the color of the syllable that begins.${off}${l.beforeZero ? ` ${num(l.beforeZero)} frames before time 0 are left out.` : ""}`;
    }
    if (l.type === "pulse") {
      const p = VISOND.drop.pulse;
      return `<b>${esc(l.label)}</b> (${file}), a pulse interval lane: one note for each event after the first (${num(l.notes)} notes; the first event has no gap before it, so it plays nothing) on <b>${esc(instrumentName(l.program))}</b>. The row, and so the pitch, of an event is 1 over the time since the previous event <b>in this same list</b>, one of ${p.rows} rows in equal steps of the logarithm of that rate, from ${hz(p.lo)} Hz (bottom row, lowest note) to ${hz(p.hi)} Hz (top row). Every pulse lane has the same rows, so a row is one rate whichever lane it is in (and one pitch, in the lanes whose lowest note is the same); a rate outside the range goes in the lowest or the highest row.${p.widened ? " Every gap was the same, so the range was opened to half and twice that rate." : ""}${off}${gone}`;
    }
    if (l.type === "trace")
      return `<b>${esc(l.label)}</b> (${file}${l.valueName ? `, column <i>${esc(l.valueName)}</i>` : ""}), a trace: the line is the file's ${num(l.samples)} samples, ${hz(l.rate)} a second; the notes are ${num(l.notes)}, one every 1 / ${l.perS} s on <b>${esc(instrumentName(l.program))}</b>: the trace smoothed by a Gaussian of 0.1 s, its value in 36 equal steps (semitones, which the Scale and Key of Sound settings then move) from ${l.silent === false ? "its lowest value" : "its 5th percentile"} (${hz(l.lo)}, the lowest row) to its 99th percentile (${hz(l.hi)}, the highest)${l.silent === false ? "; no note is silent (<b>silent under the 5th percentile</b> is not ticked)" : `, and none where it is under its 5th percentile (${num(l.silentTicks)} of ${num(l.ticks)} ticks are silent)`}.${off}${gone}`;
    const same = !VISOND.tracks.some((t) => t.program !== VISOND.tracks[0].program);
    return `<b>${esc(l.label)}</b> (${file}), spikes as notes: one note for each of its ${num(l.notes)} spikes, at its time, on <b>${same ? esc(instrumentName(VISOND.tracks[0].program)) : "the instruments of its tracks"}</b>; one row for each of its ${num(l.units)} units in the picture under the lanes.${off}${gone}`;
  }
  function drumName(n) { return DRUMS[n] || `drum note ${n}`; }

  // What the spikes lane does with its units, in words: how they are sorted, cut into clusters (tracks) and into notes, which of
  // them play, what is left out, and how they are colored (sp: the lane's entry of player.drop.lanes)
  const DISTANCE = {
    correlation: "1 minus the correlation of their counts (the cosine after each unit's own average is subtracted, so that two busy units that fire at random are not alike)",
    cosine: "the cosine distance of their counts (each unit's counts divided by their length)",
    emd: "the earth mover's distance between their spikes over the whole file (each unit's spikes taken as shares of its own total)",
  };
  function spikesHelp(sp) {
    const sorted = sp.sort !== "number";
    const note = sp.flip ? "lowest" : "highest";                   // (the note of the top row: “flip note order”)
    const flipped = sp.flip ? " (<b>flip note order</b> is ticked)" : " (<b>flip note order</b> is not ticked)";
    const tooBig = sp.tooBig ? (sp.tooBig.tooMany ? ` (This page sorts at most ${num(sp.tooBig.maxUnits)} units by similarity.)` : ` (Sorting by similarity would take about ${(sp.tooBig.work / 1e9).toFixed(1)} billion steps, past this page's limit of ${(sp.tooBig.limit / 1e9).toFixed(0)} billion.)`) : "";
    const order = sorted
      ? ` <b>Sorted by similarity</b>: each unit's spikes are counted in 0.1 s bins from the first spike of the file to the last, the distance between every two units is ${DISTANCE[sp.sort]}, and the units are put in order along the first axis of a classical multidimensional scaling of that distance, turned so that the lowest unit number is on top. <b>Clusters</b>: K-means (scikit-learn, 10 starts, as the other pages) on that axis cuts the units into at most ${sp.clustersAsked} clusters${sp.clusters < sp.clustersAsked ? ` (${sp.clusters} here: the units have no more different places)` : ""}, each a band of rows and a track (from the top, ${sp.clusterSizes.join(", ")} units). With K notes, K-means cuts a cluster's units into K groups along the same axis, the highest place with the ${note} note${flipped}, and the units of a group share its note.`
      : ` <b>Sorted by unit number</b>, the lowest on top, in one track. With K notes the units are cut into K runs of nearly equal size, the lowest unit number on top with the ${note} note${flipped}, and the units of a run share its note.${tooBig}`;
    const own = ` Each cluster has its own color, instrument, sound switch, volume, octave and number of notes (the <b>Clusters</b> menu); all share the <b>Scale</b> and <b>Key</b> of <b>Sound settings</b>.`;
    const one = sp.oneUnit ? ` <b>One unit plays each note</b>: the most typical of the units sharing it (the smallest summed distance to the others, ${sorted ? "by the distance above" : "by 1 minus the correlation of their counts in 0.1 s bins"}; a tie goes to the lowest unit number). The others are ${sp.showUnplayed ? "drawn all the same (<b>show unplayed notes</b>) and not heard" : "neither drawn nor heard"}.` : "";
    const left = sp.unitsLeftOut ? ` ${num(sp.unitsLeftOut)} of the ${num(sp.unitsInFile)} units ${sp.unitsLeftOut === 1 ? "is" : "are"} left out of the picture and the sound: ${sp.unitsLeftOut === 1 ? "its" : "their"} 95th percentile firing rate is 0 (a unit that fires in fewer than 1 second in 20).` : "";
    const over = sp.unitsOverRate ? ` The <b>max mean firing rate</b> of ${sp.maxRate} spikes/s leaves out ${num(sp.unitsOverRate)} ${sp.unitsOverRate === 1 ? "unit" : "units"} whose mean rate over the file is above it; the notes of the others do not change.` : "";
    return `${order}${own}${one} <b>Colors</b>: each unit between its own 5th and 95th percentile firing rate, counted in whole seconds over the time the spike file covers, as on every other page.${left}${over}`;
  }

  // how many drum samples a pulse interval lane of this page may play as instruments (0: none)
  const sampleLanes = (V) => ((V.rolls || []).some((r) => r.sample_instruments) && V.drum_samples ? (V.drum_samples.instruments || []).length : 0);
  function help() {
    const V = VISOND, D = V.drop, lanes = D.lanes;
    const listed = lanes.filter((l) => l.type !== "spikes").map(laneHelp).join("<br>");
    const sp = lanes.find((l) => l.type === "spikes");
    const cut = sp ? spikesHelp(sp) : "";
    return `
  <b>Zoom time:</b> mouse wheel. On a trackpad: two-finger vertical scroll, or pinch.<br>
  <b>Pan:</b> drag. Arrow keys also pan; so does a sideways two-finger swipe.<br>
  <b>Box zoom:</b> Ctrl + drag, ⌘ + drag on a Mac, or right-drag.<br>
  <b>Keys:</b> R whole session, + / − zoom time, S or space play and stop, M mark.<br><br>
  ${VisondMode.helpLoop()}<br><br>
  <b>Your lanes</b>, from the top, as set in the left column. A change there builds this page again on the same view, and your marks, the loop and the open panels stay; an offset moves its lane at once.<br>
  ${listed}${listed && sp ? "<br>" : ""}${sp ? laneHelp(sp) + cut : ""}<br><br>
  <b>Play:</b> the picture scrolls under a line and each event crossing it plays its note. <b>Speed</b>, next to Play, is how fast it goes compared with real time. In <b>Sound settings</b> each lane can be switched off or given another instrument or drum${sampleLanes(V) ? `; a pulse interval lane's instruments also include the ${sampleLanes(V)} samples of <b>${esc(V.drum_samples.name)}</b>, each played at the pitch of the note (faster for a higher note), once, to its end` : ""}, and each pulse interval and trace lane has its own <b>Notes</b> (how many notes its rows are lumped into, in equal runs, from its lowest note: all its rows when it says so) and <b>Octave</b>; a change made there is kept when the left column changes something else. The <b>Black background</b> box puts the page on black.
  Events and spikes are not filtered, smoothed or averaged: each is a note at the time it happened.${lanes.some((l) => l.type === "trace") ? " A trace is smoothed before its notes are made (a Gaussian of 0.1 s); its line is not smoothed." : ""}<br><br>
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
      const on = new Set(D.unmuted || []), byKey = new Map(D.lanes.map((l) => [l.key, l]));
      const rolls = VISOND.rolls || [];
      if (rolls.length) {
        p.set("vrollOn", rolls.map((r) => (on.has(r.key) ? "1" : "0")).join("")); p.set("vrollProg", rolls.map((r) => r.program).join("."));
        p.set("vrollVol", rolls.map((r) => r.volume_cc).join("."));
        // each lane's own Notes (0: all its rows) and Octave, as the person set them in Sound settings (the slots keep them from one build to the next)
        p.set("vrollNotes", rolls.map((r) => r.notes || 0).join(".")); p.set("vrollOct", rolls.map((r) => r.octave || 0).join("."));
      }
      for (const e of VISOND.events || []) {
        if (e.grows) continue;
        // a drum chosen in Sound settings; with none chosen the viewer opens the lane on the drum sample for its note, as on every page
        const pick = byKey.get(e.key) && byKey.get(e.key).drumPick;
        p.set(`vev_${e.key}_on`, on.has(e.key) ? "1" : "0");
        if (pick === null || pick === undefined) p.delete(`vev_${e.key}_note`); else p.set(`vev_${e.key}_note`, String(pick));
      }
      // the spikes' tracks (the clusters of the units): each opens on its own instrument and sound switch (the lane's, unless the
      // person gave the tracks their own in Sound settings: player.json tracks[].program, drop.trackOn)
      const sp = D.lanes.find((l) => l.type === "spikes");
      if (sp && VISOND.raster !== false) {
        const tOn = D.trackOn && D.trackOn.length === VISOND.tracks.length ? D.trackOn : VISOND.tracks.map(() => on.has(sp.key));
        p.set("von", tOn.map((x) => (x ? "1" : "0")).join("")); p.set("vprog", VISOND.tracks.map((t) => t.program).join("."));
      }
    }
    return origFromHash.call(VisondPlayer, p);
  };

  // ------------------------------------------------------------ the parent's hands on the page (window.DropLive)
  const live = {
    build,                                         // the number of the build this document was loaded for (the parent trusts only its own)
    ready: false,
    get asked() { return asked.slice(); },
    // The sound settings as they are now, by lane key: { rolls: [{ key, program, on, volume, notes, octave }], events: [{ key, note, on }],
    // spikes: { program, on, len, progs, ons } | null } (len: the spikes' note length in ms; progs and ons: the instrument and the
    // switch of each track, the clusters of the units; program and on are the first track's).
    readSound() {
      const cfg = Sonify.debug.cfg;
      return {
        rolls: (VISOND.rolls || []).map((r, l) => ({ key: r.key, program: cfg.rollProg[l], on: !!cfg.rollOn[l], volume: cfg.rollVol ? cfg.rollVol[l] : null,
                                                    notes: cfg.rollNotes[l], octave: cfg.rollOct[l] })),
        events: (VISOND.events || []).filter((e) => !e.grows).map((e) => ({ key: e.key, note: cfg[`ev_${e.key}_note`], on: !!cfg[`ev_${e.key}_on`] })),
        spikes: VISOND.raster !== false ? { program: cfg.prog[0], on: !!cfg.on[0], len: cfg.len, progs: cfg.prog.slice(), ons: cfg.on.map(Boolean) } : null,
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
    // Sound settings open when the page opens, as on the other pages (Matt, 2026-12-03), closed in a narrow window: here the window is
    // the whole page, and the viewer is only the part of it beside the column, which the viewer alone would take for a narrow window
    const panel = document.getElementById("vsound");
    if (panel && compactView() && window.parent !== window && window.parent.innerWidth >= COMPACT_PX) panel.style.display = "block";
    // a change in Sound settings or the Clusters menu: the page reads it back at once (drop_page.js loadView sets onSound)
    for (const el of [panel, document.getElementById("vareas")])
      if (el) el.addEventListener("change", () => setTimeout(() => { try { if (typeof live.onSound === "function") live.onSound(); } catch (e) { /* (the page went on) */ } }, 0));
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
