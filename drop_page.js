// browser_visond, drop-in page: the left column (drop.html).
//
// A person drops in a video and any number of files; each file is a LANE in a slot of the left column. A slot says what kind of
// lane it is (drum, pulse interval, spikes as notes, trace as notes), which instrument or drum it plays, how long its notes are, how loud, and
// by how many seconds its events are moved. The slots, top to bottom, are the lanes of the viewer, top to bottom.
//
// The slots are the truth. Whenever one changes the page builds the session again (drop_build.js, in this tab, from the files'
// numbers) and loads it into the viewer in the frame on the right (drop_view.html, which is index.html with the scripts of
// drop_shim.js: the viewer is the one every ViSoND page uses). Which note each event plays, and how the units are sorted and
// clustered, is ViSoND's own Python (standard.py), run in a worker of this tab (drop_worker.js), so a build can take some
// seconds on a big file; a newer change replaces a build still on its way. The view and the sound settings are carried across
// in the viewer's address; a lane's own sound (instrument, drum, on or off) is read back from the viewer first, so a change
// made in its Sound settings is not lost. An offset does not build the page again: the lane's times are changed where they are
// (DropLive.setLane).
//
// Nothing is sent anywhere. A file is read with File.text(); the numbers stay in this tab; the viewer takes its five files from
// window.__DROP (this tab's memory) through drop_shim.js. The page asks its own server for the code, the scale tables
// (drop_template.json), Python (pyodide/ and py.zip) and the instrument file, and for nothing else.
"use strict";

const DropPage = (() => {
  const B = DropBuild;
  const $ = (id) => document.getElementById(id);
  const h = (tag, props = {}, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === "class") e.className = v; else if (k === "text") e.textContent = v;
      else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
      else if (v === true) e.setAttribute(k, ""); else e.setAttribute(k, v);
    }
    for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) e.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    return e;
  };
  const num = (n) => Number(n).toLocaleString("en-US");
  const fmt = (x) => String(+Number(x).toFixed(4));
  const VIDEO_EXT = /\.(mp4|m4v|mov|webm|mkv|ogv|ogg|avi)$/i;

  const TYPES = {
    drum: { label: "Drum", rule: "One hit of one drum sound for every event, at the time it happened." },
    pulse: { label: "Pulse interval", rule: "One note for every event after the first. Its pitch is how fast the events came: 1 over the time since the event before it in this same list (a short gap is a high note)." },
    spikes: { label: "Spikes as notes", rule: "One note for every spike and one row for every unit. The file has two columns: the unit number and the time. The units are sorted by how alike they fire and cut into clusters, each its own track, as on the 4131/3 page." },
    trace: { label: "Trace as notes", rule: "A signal over time (photometry, a speed, a coordinate): its line, and a note every 1 / (notes a second) s, in 36 equal steps from the trace's 5th to its 99th percentile, silent under the 5th (as on the Datta page); with that box unticked, the steps start at the trace's lowest value and nothing is silent. The file has the time in one column and the values in another, or the values alone with a rate." },
    ethogram: { label: "Ethogram", rule: "Behavioral syllables: the file is a whole number for each frame. They are a strip of colors, one for each syllable, and one drum, the same for all, on every change (as on the Datta page)." },
  };
  // A lane's sound is set in the viewer's Sound settings, as on the other pages; the slot keeps what is chosen there (drumPick: a drum
  // chosen there, else the viewer's own opening; volume: a pulse lane's slider), so that a build gives the lane its own sound again.
  const soundDefaults = (type) => {
    const d = B.DEFAULTS[type];
    return type === "drum" || type === "ethogram" ? { drumNote: d.note, drumPick: null, noteMs: d.noteMs, velocity: d.velocity }
      : type === "pulse" ? { program: d.program, noteMs: d.noteMs, velocity: d.velocity, low: d.low, volume: 127, laneNotes: 0, laneOct: 0 }
      : type === "trace" ? { program: d.program, noteMs: d.noteMs, velocity: d.velocity, low: d.low, volume: d.volume, perS: d.perS, silent: d.silent, laneNotes: 0, laneOct: 0 }
      : { program: d.program, noteMs: d.noteMs, velocity: d.velocity, sortBy: d.sortBy, clusters: d.clusters, maxRate: d.maxRate, oneUnit: d.oneUnit,
          showUnplayed: d.showUnplayed, flip: d.flip, trackProg: null, trackOn: null };
  };

  // ------------------------------------------------------------ state
  // loadHash, loadKeep: what the viewer that is loading (or loaded) was given: its address, and the marks, loop and open panels
  // carried into it. marksAside: marks outside the session the viewer holds now, kept for a later one. dragDepth: how many
  // elements a file drag is over (the overlay is shown while it is above 0).
  // parked: the build whose viewer was taken down because no lane could be made for a moment (carriedHash judges against it).
  // loopAside, marksHidden: a loop that does not fit the session now, and whether the Marks lane was hidden, kept for later.
  // buildToken: the number of the newest build begun; building: how many are on their way (Python works them out).
  const S = { slots: [], video: null, nextId: 1, template: null, built: null, version: 0, viewerReady: false, viewToken: 0,
              buildTimer: 0, buildToken: 0, building: 0, busy: 0, query: "", drag: null, pickTarget: null, loadHash: "", loadKeep: null,
              marksAside: [], dragDepth: 0, parked: null, loopAside: null, loopShown: null, marksHidden: false, unitsAside: null, oldVideoUrls: [] };
  const slotById = (id) => S.slots.find((s) => s.id === id) || null;
  const view = $("view");

  function newSlot(type) {
    // dirty: the sound fields the column changed since the last build (the viewer does not have them yet: absorbFromViewer leaves them)
    return { id: S.nextId++, type, name: "", nameEdited: false, file: null, fileName: "", dataFile: "", data: null, dataVersion: 0, parseError: "",
             warnings: [], notes: [], reading: false, parseToken: 0, kilosort: null, unit: "s", rate: 30000, col: "", fps: "", unitCol: "", timeCol: "", valueCol: "", offset: 0, sound: true,
             problem: "", summary: "", dirty: new Set(), ui: null, matVar: "", matInfo: null, autoUnit: false, arrayNote: "", ...soundDefaults(type) };
  }
  const baseName = (f) => f.replace(/\.[^.]*$/, "");

  // ------------------------------------------------------------ ViSoND's Python, in a worker of this tab (drop_worker.js)
  // The rules buildSession asks for (drop_build.js "the note rules"). The worker gets one request at a time; a request of a
  // build that a newer build has replaced is not sent. A spike file's arrays are big: they are sent once for each file read
  // ("load"), and let go of when its lane is gone ("forget").
  const Rules = (() => {
    let worker = null, ready = false, current = null, newest = 0, nextId = 1;
    const queue = [], held = new Map();                  // held: slot -> the version of the file the worker has
    // this worker cannot go on (Python did not start, or the worker failed): what waits for it fails, and the next request
    // starts a new one
    function fail(error) {
      if (worker) worker.terminate();
      worker = null; ready = false; held.clear();
      const waiting = (current ? [current] : []).concat(queue.splice(0));
      current = null;
      for (const job of waiting) job.reject(error);
    }
    function open() {
      worker = new Worker("drop_worker.js", { type: "module" });
      worker.onmessage = (e) => {
        if (!current || e.data.id !== current.msg.id) return;
        const job = current; current = null;
        if (e.data.ok) job.resolve(e.data.out); else job.reject(new Error(e.data.error));
        pump();
      };
      worker.onerror = (e) => fail(new Error(e.message || "Python could not start"));
      // the first thing a new worker is asked, ahead of what waits: whether Python started
      queue.unshift({ msg: { id: nextId++, type: "hello" }, build: null, transfer: [], resolve: () => { ready = true; }, reject: fail });
    }
    function pump() {
      if (!current && queue.length && !worker) open();
      while (!current && queue.length) {
        const job = queue.shift();
        if (job.build !== null && job.build < newest) { job.reject(Object.assign(new Error("replaced by a newer build"), { stale: true })); continue; }
        current = job;
        worker.postMessage(job.msg, job.transfer);
      }
    }
    const send = (msg, build = null, transfer = []) => new Promise((resolve, reject) => {
      queue.push({ msg: { id: nextId++, ...msg }, build, transfer, resolve, reject });
      pump();
    });
    return {
      start() { if (!worker) open(); pump(); },
      ready: () => ready,
      newBuild: (n) => { newest = n; },
      // the lanes of spikes there are now: the files of the others are let go of
      keep(slots) {
        const gone = [...held.keys()].filter((k) => !slots.includes(k));
        if (!gone.length) return;
        for (const k of gone) held.delete(k);
        send({ type: "forget", keep: [...held.keys()] }).catch(() => {});
      },
      forBuild: (build) => ({
        pulse: (times, rows, rateLo, rateHi) => send({ type: "pulse", times, rows, rateLo, rateHi }, build),
        session: (json) => send({ type: "session", json }, build),
        spikes(l, settings) {
          if (held.get(l.id) !== l.dataVersion) {        // (kept even if a newer build replaces this one)
            held.set(l.id, l.dataVersion);
            const times = l.times.slice(), unitIdx = l.unitIdx.slice();
            send({ type: "load", slot: l.id, version: l.dataVersion, times, unitIdx, unitIds: l.unitIds }, null, [times.buffer, unitIdx.buffer])
              .catch(() => held.delete(l.id));
          }
          return send({ type: "spikes", slot: l.id, version: l.dataVersion, offset: l.offset, i0: l.i0, settings }, build);
        },
        ethogram(labels, fps, offset) {                   // (small: sent for each build)
          const copy = Float64Array.from(labels);
          return send({ type: "ethogram", labels: copy, fps, offset }, build, [copy.buffer]);
        },
        trace(l, settings) {                              // (a trace's samples are kept in Python's memory too, once for each file read)
          if (held.get(l.id) !== l.dataVersion) {
            held.set(l.id, l.dataVersion);
            const values = l.values.slice();
            send({ type: "load_trace", slot: l.id, version: l.dataVersion, values, t0: l.t0, dt: l.dt }, null, [values.buffer])
              .catch(() => held.delete(l.id));
          }
          return send({ type: "trace", slot: l.id, version: l.dataVersion, offset: l.offset, settings }, build);
        },
      }),
    };
  })();

  // ------------------------------------------------------------ the status line, the placeholder
  function setStatus(text, kind = "") { const s = $("status"); s.textContent = text; s.className = kind; }
  function showPlaceholder(text) { const p = $("placeholder"); p.firstElementChild.textContent = text; p.style.display = "flex"; }
  function hidePlaceholder() { $("placeholder").style.display = "none"; }
  function showBusy(text) { $("busyText").textContent = text; $("busy").style.display = "flex"; }
  function hideBusy() { $("busy").style.display = "none"; }
  const DEFAULT_PLACEHOLDER = "Drop a file of event times (or of unit numbers and spike times) on the left.\nEach file becomes a lane, and the lanes play together.";

  // ------------------------------------------------------------ the viewer in the frame
  // The viewer's hands (drop_shim.js DropLive), when the viewer in the frame is the one for the current build and has opened. While a
  // new build loads, the frame still holds the old document for a moment: its DropLive says another build number and is not trusted.
  const liveOf = () => { try { const L = view.contentWindow && view.contentWindow.DropLive; return L && L.build === String(S.viewerVersion) ? L : null; } catch (e) { return null; } };
  const live = () => { const L = liveOf(); return L && L.ready ? L : null; };
  // The viewer's address now: from the viewer itself once it is up (it writes its address only 300 ms after a change). While a
  // viewer is still loading, the frame may still show the one before it: then it is the address the loading viewer was given
  // (S.loadHash), the address carriedHash() must judge against S.built, the build that viewer is for.
  const viewHash = () => {
    const L = live();
    if (L && S.viewerReady) { try { return L.freshHash(); } catch (e) { /* (the viewer went away) */ } }
    return S.loadHash;
  };
  // What lives only in the viewer and is to survive a build (drop_shim.js readKeep): the marks, the loop, which panels are open.
  // A viewer still loading holds what it was given.
  function viewerKeep() {
    const L = live();
    if (L && S.viewerReady) {
      try {
        const k = L.readKeep();
        k.marks = k.marks.concat(S.marksAside).sort((a, b) => a - b);
        // a loop the session's end cut, or took out: while the viewer shows what restore() left of it (S.loopShown), the whole loop
        // (S.loopAside) is the person's; one they have changed since is theirs instead
        const same = (x, y) => (!x && !y) || (!!x && !!y && x.a === y.a && x.b === y.b);
        if (S.loopAside) k.loop = same(k.loop, S.loopShown) ? S.loopAside : k.loop;
        if (k.marksHidden === null) k.marksHidden = S.marksHidden; else S.marksHidden = k.marksHidden;   // (null: no Marks lane now)
        return k;
      } catch (e) { /* (as below) */ }
    }
    return S.loadKeep;
  }
  // Puts back what viewerKeep took, in viewer L: what fits the session is shown, the rest kept aside for a later one
  function restoreKeep(L, keep) {
    try {
      const back = (keep && L.restore(keep)) || { marks: [], loop: null, shown: null };
      S.marksAside = back.marks; S.loopAside = back.loop; S.loopShown = back.shown;
    } catch (e) { console.error(e); }
  }

  // What the viewer's Sound settings say now, written back into the slots (a slot's own edit follows this, in edit()). Only from a
  // viewer of the current build that has opened (a viewer on its way still holds the last build's sound), and only into a slot that
  // is still the lane the viewer shows (the same kind of lane: a slot whose kind was just changed has the new kind's sound, which the
  // viewer does not have yet). A field the column changed since that build is the column's until the next build (slot.dirty): the
  // viewer's value is not taken over it. Everything else the viewer says is taken, also while a build waits and while the lane's file
  // is read again: a change made in Sound settings then is not lost.
  function absorbFromViewer() {
    const L = live();
    if (!L || !S.viewerReady || !S.built || S.built.version !== S.viewerVersion) return;
    let snd;
    try { snd = L.readSound(); } catch (e) { return; }
    const set = (key, f) => {
      const s = slotById(+String(key).slice(1)), bl = s && S.built.built.find((l) => l.id === s.id);
      if (s && bl && bl.type === s.type) f(s, (field, v) => { if (!s.dirty.has(field)) s[field] = v; });
    };
    // (laneNotes: the lane's own Notes, 0 for all its rows; laneOct: its Octave, in octaves up or down)
    for (const r of snd.rolls) set(r.key, (s, take) => {
      if (Number.isInteger(r.program)) take("program", r.program); if (Number.isInteger(r.volume)) take("volume", r.volume);
      if (Number.isInteger(r.notes)) take("laneNotes", r.notes); if (Number.isInteger(r.octave)) take("laneOct", r.octave);
      take("sound", r.on);
    });
    for (const e of snd.events) set(e.key, (s, take) => { if (Number.isInteger(e.note)) take("drumPick", e.note); take("sound", e.on); });
    const sp = snd.spikes && S.built.built.find((l) => l.type === "spikes");
    if (sp) set(sp.key, (s, take) => {
      // each cluster of the units is a track with an instrument and a sound switch of its own in Sound settings (as many as this build
      // has tracks); the lane's own menu and box stand for all of them, and say so when the tracks differ
      const nT = S.built.player.tracks.length, progs = snd.spikes.progs, ons = snd.spikes.ons;
      // the viewer's tracks are clusters of the sort it was built with: after a change of sort or of the number of clusters
      // (a build still on its way), their instruments and switches are not the new clusters'
      if (sp.sortBy !== s.sortBy || Number(sp.clusters) !== Number(s.clusters)) { /* (only the note length, below) */ }
      else if (Array.isArray(progs) && progs.length === nT && Array.isArray(ons) && ons.length === nT) {
        if (!s.dirty.has("program") && progs.every((p) => Number.isInteger(p))) { s.trackProg = progs.every((p) => p === progs[0]) ? null : progs.slice(); take("program", progs[0]); }
        if (!s.dirty.has("sound")) { s.trackOn = ons.every((x) => x === ons[0]) ? null : ons.slice(); take("sound", ons.some(Boolean)); }
      } else {
        if (Number.isInteger(snd.spikes.program)) take("program", snd.spikes.program);
        take("sound", snd.spikes.on);
      }
      if (Number(snd.spikes.len) >= 1 && Number(snd.spikes.len) <= 5000) take("noteMs", Number(snd.spikes.len));    // (Note length in Sound settings)
    });
  }       // (state only: the controls are brought in line by whoever called, after their own change, never before it)

  // The address the viewer is built again with: the view and every global setting stay; which lanes are hidden stays for the lanes that
  // are still there; a lane's own sound (instrument, volume, Notes, Octave, on or off) comes from the slots (drop_shim.js), so the keys that hold it are dropped here, and so is the
  // spikes' note length (vlen: the slot's Note length, which the session's note_ms carries; the viewer reads vlen after note_ms, so a
  // carried vlen would win). The Marks lane's own sound (vev_my_marks_...) is the viewer's, and stays.
  // What belongs to the units: how they are drawn and sounded (RASTER_KEYS: layout, colors, scale, key, lowest note) goes from one
  // session with a units raster to the next; which units are in view and how many notes they share (UNIT_KEYS) only to the same
  // units (unitsKey: the spikes slot and its unit numbers), not to another file's (1 to 8 of 8 in view would be 1 to 8 of 100).
  // Neither goes into or out of a session of lanes alone: there the viewer's hidden row of "units" would give the spikes one note
  // (Notes = 1) and the colors of a raster that was not there.
  const RASTER_KEYS = ["ymode", "spikes", "bS", "bM", "bK", "mode", "eps", "block", "vmin", "vmax", "cmap", "vlow", "vscale", "vroot"];
  const ROW_KEYS = ["n0", "n1"];            // the rows in view: only to the same units in the same number of rows (the max mean firing rate changes it)
  const UNIT_KEYS = ["vnotes"];
  // each cluster's octave, number of notes, volume and whether it is shown (the Clusters menu): only to the same clusters (clustersKey:
  // the same units, sorted the same way into as many), not to another cut of them
  const CLUSTER_KEYS = ["voct", "vnmax", "vshow", "vtrackVol"];
  function carriedHash(prev, next) {
    const p = new URLSearchParams(viewHash());
    for (const k of [...p.keys()]) if (/^v(rollOn|rollProg|rollVol|rollNotes|rollOct|on|prog|len)$/.test(k) || (/^vev_/.test(k) && !k.startsWith("vev_my_marks_"))) p.delete(k);
    const raster = (r) => !!r && r.player.raster !== false;
    const all = [...RASTER_KEYS, ...ROW_KEYS, ...UNIT_KEYS, ...CLUSTER_KEYS];
    // The color mode and its range were a choice only where the per-unit mode could be chosen: a session whose units have no
    // percentiles opens in the plain rate colors, and that is not carried to one that has them
    const hadPct = (r) => !!(r && r.meta && r.meta.rows && r.meta.rows.rate_p05), COLOR_KEYS = ["mode", "vmin", "vmax"];
    if (raster(prev) && raster(next)) {
      if (prev.unitsKey !== next.unitsKey) for (const k of UNIT_KEYS) p.delete(k);
      if (prev.clustersKey !== next.clustersKey) for (const k of CLUSTER_KEYS) p.delete(k);
      if (prev.rowsKey !== next.rowsKey) for (const k of ROW_KEYS) p.delete(k);
      if (!hadPct(prev)) for (const k of COLOR_KEYS) p.delete(k);
    } else {
      // into a session without units: what belonged to the units is kept aside for the next session that has them (a spikes
      // lane given a column its file does not have, or made a drum lane for a moment, comes back with its settings)
      if (raster(prev)) S.unitsAside = { key: prev.unitsKey, rows: prev.rowsKey, clusters: prev.clustersKey, pct: hadPct(prev), params: all.filter((k) => p.has(k)).map((k) => [k, p.get(k)]) };
      for (const k of all) p.delete(k);
      if (raster(next) && S.unitsAside) {
        const A = S.unitsAside, same = (k) => (ROW_KEYS.includes(k) ? A.rows === next.rowsKey : CLUSTER_KEYS.includes(k) ? A.clusters === next.clustersKey : A.key === next.unitsKey);
        for (const [k, v] of A.params) if ((RASTER_KEYS.includes(k) || same(k)) && (A.pct || !COLOR_KEYS.includes(k))) p.set(k, v);
        S.unitsAside = null;
      }
    }
    if (p.has("tshow")) {
      const shown = new Set(p.get("tshow").split(",")), before = new Set(prev ? prev.laneNames : []);
      const hidden = next.laneNames.filter((n) => before.has(n) && !shown.has(n));
      if (hidden.length) p.set("tshow", next.laneNames.filter((n) => !hidden.includes(n)).join(",")); else p.delete("tshow");
    }
    return p.toString();
  }
  const laneNamesOf = (res) => res.laneOrder.slice();

  // The frame is sent to the new build's viewer with location.replace, which adds no entry to the browser's history: a page built
  // again a hundred times is still one Back press from where it came from, and Back never shows an old build. rawbase=off: the
  // viewer never looks for raw voltage data (raw_underlay.js would ask its hosted copy on another server for a session it has no
  // files of).
  function loadView(hash, keep) {
    S.viewerReady = false;
    const token = ++S.viewToken;
    showBusy("Building the page…");
    S.viewerVersion = S.built.version;
    S.loadHash = hash; S.loadKeep = keep;
    const url = `drop_view.html?b=${S.built.version}&rawbase=off${S.query}${hash ? "#" + hash : ""}`;
    try { view.contentWindow.location.replace(url); } catch (e) { view.src = url; }
    const t0 = performance.now();
    const iv = setInterval(() => {
      if (token !== S.viewToken) return clearInterval(iv);
      const L = liveOf();                       // (null until the document of this build is there)
      if (L && L.error) { clearInterval(iv); hideBusy(); showPlaceholder("The viewer could not open this: " + L.error); setStatus(L.error, "err"); }
      else if (L && L.ready) {
        clearInterval(iv); S.viewerReady = true; hidePlaceholder();
        if (!S.building) hideBusy();             // (a newer build on its way keeps the cover: this viewer is to be replaced)
        restoreKeep(L, keep);
        // the viewer's Black background box (visond_mode.js blackSwitch; the address keeps it from one build to the next): this column follows it
        try {
          const doc = view.contentDocument, follow = () => document.body.classList.toggle("vblack", doc.body.classList.contains("vblack"));
          follow();
          new MutationObserver(follow).observe(doc.body, { attributes: true, attributeFilter: ["class"] });
        } catch (e) { /* (the frame went away) */ }
        // a change in Sound settings shows in the column at once; one made while a build is on its way builds again after it
        L.onSound = () => { absorbFromViewer(); syncAll(); if (S.building) scheduleBuild(); };
        for (const u of S.oldVideoUrls.splice(0)) if (!S.video || u !== S.video.url) URL.revokeObjectURL(u);
        const n = S.built.info.lanes.length;
        setStatus(`${n === 1 ? "1 lane" : n + " lanes"}, ${num(S.built.info.lanes.reduce((a, l) => a + l.notes, 0))} notes.`);
      } else if (performance.now() - t0 > 90000) { clearInterval(iv); hideBusy(); setStatus("The viewer did not start within 90 s.", "err"); }
    }, 50);
  }
  // No lane can be made just now. While the page still has a file (a value out of range, a file that cannot be read as the kind
  // chosen, every event before 0; or the video alone), what the viewer holds is parked for the next viewer: its view and settings (S.loadHash), its
  // marks, loop and open panels (S.loadKeep), and its build (S.parked, for carriedHash). With no file left, the next viewer starts
  // afresh.
  function parkViewer() {
    if (S.slots.some((s) => s.file) || S.video) {
      if (live() && S.viewerReady) { S.loadHash = viewHash(); S.loadKeep = viewerKeep(); S.marksAside = []; S.loopAside = null; }
      if (S.built) S.parked = S.built;
    } else { S.loadHash = ""; S.loadKeep = null; S.marksAside = []; S.loopAside = null; S.parked = null; S.marksHidden = false; }
  }
  function unloadView() {
    parkViewer();
    for (const u of S.oldVideoUrls.splice(0)) URL.revokeObjectURL(u);       // (no viewer is left to read an old video)
    S.viewToken++; S.viewerReady = false; S.viewerVersion = -1;
    try { view.contentWindow.location.replace("about:blank"); } catch (e) { view.src = "about:blank"; }
    hideBusy();
  }

  // ------------------------------------------------------------ reading a file into a slot
  async function readText(file) {
    let text;
    try { text = await file.text(); }
    catch (e) { throw new B.DropError(e instanceof RangeError ? `This file is too big to read in a browser tab (${(file.size / 1e6).toFixed(0)} MB).` : `This file could not be read: ${String(e.message || e).replace(/\.+$/, "")}.`); }
    // Chrome gives a file too big for one string (about 536 MB) as empty text, with no error
    if (text.length === 0 && file.size > 3)                         // (3 bytes: a byte order mark alone, which File.text() drops)
      throw new B.DropError(`This file is too big for this browser to read as text (${(file.size / 1e6).toFixed(0)} MB; Chrome reads up to about 500 MB). Split it into smaller files, or open the page in Firefox.`);
    return text;
  }
  async function readBuffer(file) {
    try { return await file.arrayBuffer(); }
    catch (e) { throw new B.DropError(e instanceof RangeError ? `${file.name} is too big to read in a browser tab (${(file.size / 1e6).toFixed(0)} MB).` : `${file.name} could not be read: ${String(e.message || e).replace(/\.+$/, "")}.`); }
  }
  // .npy and .mat files are arrays of numbers: the lane reads one as the numbers of a text file (drop_build.js, "arrays"). A file's arrays
  // are read once for as long as the File lasts (the guess of the lane's kind and the lane itself ask).
  const ARRAY_FILE = /\.(npy|mat)$/i;
  const isArrayFile = (f) => !!f && ARRAY_FILE.test(f.name);
  const ARRAYS = new WeakMap();
  function arraysOf(file) {
    if (!ARRAYS.has(file)) {
      const p = readBuffer(file).then((buf) => (/\.npy$/i.test(file.name) ? { npy: B.readNpyArray(buf, file.name) } : B.readMat(buf, file.name).then((mat) => ({ mat }))));
      p.catch(() => ARRAYS.delete(file));                    // (a file that could not be read is read again)
      ARRAYS.set(file, p);
    }
    return ARRAYS.get(file);
  }
  // The text a lane's reader reads: a text file's own, or the numbers of an array as a text file of numbers has them. The first time an
  // array is read, its unit is chosen from its type (whole numbers: samples; decimals: seconds), and the lane says so.
  async function textOf(slot) {
    slot.arrayNote = "";
    if (!isArrayFile(slot.file)) { slot.matInfo = null; return readText(slot.file); }
    const parsed = await arraysOf(slot.file);
    let a = parsed.npy, variable = null, others = [], skipped = [];
    slot.matInfo = null;
    if (parsed.mat) {
      const v = B.matPick(parsed.mat, slot.matVar, slot.file.name);
      a = v.array; variable = v.name; slot.matVar = v.name;
      others = parsed.mat.vars.filter((x) => x !== v).map((x) => x.name);
      skipped = parsed.mat.skipped;
      slot.matInfo = { vars: parsed.mat.vars.map((x) => ({ name: x.name, label: `${x.name} (${num(x.array.rows)} x ${num(x.array.cols)}, ${x.cls})` })) };
    }
    let unit = null;
    if (slot.autoUnit && slot.type !== "ethogram") { unit = B.arrayUnit(a); slot.unit = unit.unit; slot.rate = unit.rate; slot.autoUnit = false; }
    slot.arrayNote = B.arrayNote(slot.file.name, a, { variable, others, skipped, unit });
    return B.tableText(a);
  }
  // The first lines of a file as text (what its kind is guessed from): a text file's first 64 KB, or an array's first rows
  async function headOf(file) {
    if (!isArrayFile(file)) return file.slice(0, 65536).text();
    setStatus(`Reading ${file.name}…`);                  // (an array is read whole to say what it is: the lane's card comes after)
    const parsed = await arraysOf(file);
    return B.tableText(parsed.npy || B.matPick(parsed.mat, "", file.name).array, 2000);
  }
  const tick = () => new Promise((r) => setTimeout(r, 0));
  async function parseSlot(slot) {
    if (!slot.file) { slot.data = null; syncSlot(slot); return; }
    const token = ++slot.parseToken;
    slot.reading = true; S.busy++;
    syncSlot(slot);
    await tick();
    try {
      let r;
      if (slot.kilosort) {          // Kilosort's spike_times.npy and spike_clusters.npy (and params.py): one spikes lane
        const k = slot.kilosort;
        const [times, clusters, params] = await Promise.all([readBuffer(k.times), readBuffer(k.clusters), k.params ? readText(k.params) : null]);
        if (token !== slot.parseToken) return;
        await tick();
        // (the two lists: Kilosort's .npy files, or .npy and .mat files named for spike times and for unit numbers)
        const [timesList, clustersList] = await Promise.all([B.readList(times, k.times.name, "times"), B.readList(clusters, k.clusters.name, "units")]);
        if (token !== slot.parseToken) return;
        r = B.readKilosort({ timesList, clustersList, params, timesName: k.times.name, clustersName: k.clusters.name, labels: k.labels, others: k.others }, k.auto ? { unit: "auto" } : { unit: slot.unit, rate: slot.rate });
        if (token !== slot.parseToken) return;
        if (k.auto) { slot.unit = r.unit; if (r.rate) slot.rate = r.rate; k.auto = false; }       // (the lane opens on what the files say; a person's change after that is kept)
      } else {
        const text = await textOf(slot);
        if (token !== slot.parseToken) return;
        await tick();
        r = slot.type === "spikes"
          ? B.readSpikes(text, { unit: slot.unit, rate: slot.rate, unitCol: slot.unitCol, timeCol: slot.timeCol })
          : slot.type === "trace"
            ? B.readTrace(text, { unit: slot.unit, rate: slot.rate, col: slot.col, valueCol: slot.valueCol })
            : slot.type === "ethogram" ? B.readEthogram(text, { valueCol: slot.valueCol })
            : B.readEvents(text, { unit: slot.unit, rate: slot.rate, col: slot.col });
        if (token !== slot.parseToken) return;
        if (slot.arrayNote) r.warnings = [slot.arrayNote, ...r.warnings];          // (a .npy or .mat file: where its numbers came from)
      }
      slot.data = r; slot.dataFile = slot.fileName; slot.dataVersion++; slot.parseError = ""; slot.askTime = false; slot.warnings = r.warnings;
      if (slot.nameFromFile && !slot.nameEdited) slot.name = slot.nameFromFile;
      slot.nameFromFile = "";
    } catch (e) {
      if (token !== slot.parseToken) return;
      if (!(e instanceof B.DropError)) { console.error(e); slot.parseError = `Something went wrong reading this file (${e.message || e}).`; }
      else slot.parseError = e.message;
      slot.askTime = !!e.askTime;
      slot.data = null; slot.dataVersion++; slot.warnings = slot.arrayNote ? [slot.arrayNote] : [];          // (an array that could not be read as this kind still says what was read)
    } finally {
      if (token === slot.parseToken) { slot.reading = false; }
      S.busy--;
    }
    absorbFromViewer();          // (a change made in the viewer's Sound settings while the file was read is kept)
    syncAll(); scheduleBuild();
  }

  // The kind of lane a file starts as (Matt, 2026-12-20: "a dropped file should start as spikes as notes"): spikes, but for a file of one column (or one
  // row), which has no unit to give a spike: a list of events, a drum lane; and a file whose "unit" numbers would have decimals, which a spikes lane
  // can only refuse: a trace lane (Matt, 2026-12-22, "Fix and build"; drop_build.js looksLikeTrace); and one whole number for each frame, an ethogram
  // (looksLikeEthogram, 2026-12-23). A person can change the kind.
  async function guessType(file) {
    try {
      const head = await headOf(file);
      const p = B.probeTable(head.replace(/^﻿/, ""));
      if (B.looksLikeEthogram(head)) return "ethogram";
      if (p.nCols === 1 || p.singleRow) return "drum";
      if (B.looksLikeTrace(head)) return "trace";
    } catch (e) { /* the real reading will say what is wrong (the same words, as a spikes lane or a drum lane) */ }
    return "spikes";
  }

  // ------------------------------------------------------------ the slots
  function makeSlotEl(slot) {
    const u = {};
    slot.ui = u;
    u.name = h("input", { class: "name", type: "text", "aria-label": "Lane name", maxlength: "60", title: "The lane's name (at most 16 characters are drawn)" });
    u.type = h("select", { class: "type", "aria-label": "Kind of lane" }, Object.entries(TYPES).map(([k, t]) => h("option", { value: k, text: t.label })));
    u.up = h("button", { type: "button", class: "icon", "aria-label": "Move this lane up", title: "Move up", text: "▲" });
    u.down = h("button", { type: "button", class: "icon", "aria-label": "Move this lane down", title: "Move down", text: "▼" });
    u.remove = h("button", { type: "button", class: "icon", "aria-label": "Remove this lane", title: "Remove this lane", text: "×" });
    u.handle = h("span", { class: "handle", title: "Drag to move this lane up or down", draggable: "true", text: "⋮⋮", "aria-hidden": "true" });
    u.rule = h("div", { class: "rule" });
    u.fname = h("span", { class: "fname" });
    u.choose = h("button", { type: "button", text: "Choose…" });
    u.filebox = h("div", { class: "filebox" }, u.fname, u.choose);
    u.unit = h("select", { "aria-label": "Time unit of the file" }, [["s", "seconds"], ["ms", "milliseconds"], ["samples", "samples"]].map(([v, t]) => h("option", { value: v, text: t })));
    u.rate = h("input", { type: "number", min: "1", step: "any", "aria-label": "Samples a second", title: "Samples in a second" });
    u.rateBox = h("span", {}, u.rate, " per s");
    u.offset = h("input", { type: "number", step: "0.01", "aria-label": "Offset in seconds", title: "Seconds added to every time in this file (arrow keys: 0.01 s). A minus moves the lane earlier." });
    u.col = h("input", { type: "number", min: "1", step: "1", placeholder: "auto", "aria-label": "Column of times", title: "Which column holds the times, when the file has several (1 is the first)" });
    u.unitCol = h("input", { type: "number", min: "1", step: "1", placeholder: "auto", "aria-label": "Column of unit numbers" });
    u.timeCol = h("input", { type: "number", min: "1", step: "1", placeholder: "auto", "aria-label": "Column of times" });
    // a trace lane's own: which column holds the values (the time column is the "Time column" box), and the notes a second
    u.valueCol = h("input", { type: "number", min: "1", step: "1", placeholder: "auto", "aria-label": "Column of values", title: "Which column holds the values of the trace, when the file has several (1 is the first)" });
    u.perS = h("select", { "aria-label": "Notes a second", title: "A note every 1 / this many seconds: the trace, smoothed by a Gaussian of 0.1 s, in 36 equal steps from its 5th to its 99th percentile, none under the 5th (or, with the box below unticked, from its lowest value, none silent). A note is as long as the lane's note length, at most 0.8 of its tick." },
      B.TRACE_NOTES_PER_S.map((v) => h("option", { value: String(v), text: String(v) })));
    u.silent = h("input", { type: "checkbox", "aria-label": "Silent under the 5th percentile", title: "Ticked: the trace plays no note while it is under its 5th percentile. Unticked: the lowest step is the trace's lowest value, so it always plays." });
    // an ethogram lane's own: the frame rate (empty: the video's)
    u.fps = h("input", { type: "number", min: "0", step: "any", "aria-label": "Frames a second of the ethogram", title: "Left empty, the numbers are the video's frames: its frame rate, and its offset. A number typed here is this lane's own rate, its first frame at time 0 (plus this lane's offset)." });
    // a spikes lane's own: how its units are sorted, how many clusters (tracks) at most, and the mean rate above which a unit is left out
    u.sortBy = h("select", { "aria-label": "How the units are sorted", title: "Units that fire alike next to each other, on the first axis of a classical multidimensional scaling of a distance between their 0.1 s spike counts: correlation (cosine with each unit's average subtracted), cosine, or earth mover's (how far in time the spikes of one would have to move to become the other's). Or by unit number, the lowest on top." },
      [["correlation", "by correlation"], ["cosine", "by cosine"], ["emd", "by earth mover's"], ["number", "by unit number"]].map(([v, t]) => h("option", { value: v, text: t })));
    u.clusters = h("select", { "aria-label": "Most clusters", title: "K-means on the similarity axis cuts the units into this many clusters at most; each is a track with its own color, and, in the Clusters menu, its own instrument, sound switch, volume, octave and number of notes." },
      Array.from({ length: B.MAX_CLUSTERS }, (_, i) => h("option", { value: String(i + 1), text: String(i + 1) })));
    u.oneUnit = h("select", { "aria-label": "Units playing each note", title: "All: every unit that shares a note plays it. One: only the most typical of them (the one most like the others, by the sort's distance; by correlation when sorted by unit number); the others are not heard, and are drawn only with “show unplayed notes”." },
      [["all", "all units"], ["one", "one unit (the most typical)"]].map(([v, t]) => h("option", { value: v, text: t })));
    u.showUnplayed = h("input", { type: "checkbox", "aria-label": "Show unplayed notes", title: "With one unit playing each note: draw the other units too. They stay silent." });
    u.flip = h("input", { type: "checkbox", "aria-label": "Flip note order", title: "Ticked: in each cluster the top row plays the lowest note. Unticked: the highest. The rows and clusters stay where they are; the sound and a saved MIDI file follow." });
    u.maxRate = h("select", { "aria-label": "Max mean firing rate in spikes a second", title: "Units whose mean rate over the file is above this are left out of the picture and play no notes; the notes of the others do not change." },
      [[0, "none"], ...B.MAX_RATES.map((v) => [v, String(v)])].map(([v, t]) => h("option", { value: String(v), text: t })));
    const lab = (text, ...els) => h("label", {}, text, ...els);
    u.rowTime = lab("Time unit ", u.unit, u.rateBox);
    u.rowOffset = lab("Offset (s) ", u.offset);
    u.rowCol = lab("Time column ", u.col);
    u.rowCols = lab("Unit column ", u.unitCol, " time column ", u.timeCol);
    u.valueColName = h("span", { text: "Value column " });
    u.rowValueCol = h("label", {}, u.valueColName, u.valueCol);
    u.rowFps = lab("Frames a second ", u.fps);
    u.rowPerS = lab("Notes a second ", u.perS);
    u.rowSilent = h("label", { class: "wide" }, u.silent, "silent under the 5th percentile");
    u.rowSort = lab("Sort units ", u.sortBy);
    u.rowClusters = lab("Clusters, at most ", u.clusters);
    u.rowOne = lab("Each note played by ", u.oneUnit);
    u.rowOne.className = "wide";
    u.rowSort.className = "wide";                              // (so that the flip box sits right under it)
    u.rowFlip = h("label", { class: "wide" }, u.flip, "flip note order");
    u.rowUnplayed = h("label", { class: "wide" }, u.showUnplayed, "show unplayed notes");
    u.rowMaxRate = lab("Max mean firing rate (spikes/s) ", u.maxRate);
    u.rowMaxRate.className = "wide";
    // a .mat file's own: which of its variables the lane reads (shown when the file has more than one)
    u.matVar = h("select", { "aria-label": "Variable of the file", title: "Which variable of the .mat file this lane reads" });
    u.rowVar = lab("Variable ", u.matVar);
    u.rowVar.className = "wide";
    u.msgs = h("div", {});
    u.el = h("div", { class: "card slot", "data-id": String(slot.id) },
      h("div", { class: "head" }, u.handle, u.name, u.type, u.up, u.down, u.remove), u.rule, u.filebox,
      h("div", { class: "grid" }, u.rowTime, u.rowOffset, u.rowCol, u.rowCols, u.rowFps, u.rowValueCol, u.rowPerS, u.rowSilent, u.rowSort, u.rowFlip, u.rowClusters, u.rowOne, u.rowUnplayed, u.rowMaxRate), u.msgs);

    // --- what a person does
    u.name.addEventListener("change", () => edit(slot, () => { slot.name = u.name.value; slot.nameEdited = true; }));
    u.type.addEventListener("change", () => edit(slot, () => { slot.type = u.type.value; Object.assign(slot, soundDefaults(slot.type)); }, { reparse: true, dirty: ["program", "drumNote", "drumPick", "noteMs", "volume", "sound"] }));
    u.up.addEventListener("click", () => edit(slot, () => moveSlot(slot, -1)));
    u.down.addEventListener("click", () => edit(slot, () => moveSlot(slot, +1)));
    u.remove.addEventListener("click", () => edit(slot, () => { S.slots = S.slots.filter((s) => s !== slot); u.el.remove(); }));
    u.choose.addEventListener("click", () => { S.pickTarget = slot.id; $("picker").click(); });
    u.unit.addEventListener("change", () => edit(slot, () => { slot.unit = u.unit.value; }, { reparse: true }));
    u.rate.addEventListener("change", () => edit(slot, () => { slot.rate = Number(u.rate.value); }, { reparse: true }));
    u.col.addEventListener("change", () => edit(slot, () => { slot.col = u.col.value; }, { reparse: true }));
    u.unitCol.addEventListener("change", () => edit(slot, () => { slot.unitCol = u.unitCol.value; }, { reparse: true }));
    u.timeCol.addEventListener("change", () => edit(slot, () => { slot.timeCol = u.timeCol.value; }, { reparse: true }));
    u.valueCol.addEventListener("change", () => edit(slot, () => { slot.valueCol = u.valueCol.value; }, { reparse: true }));
    u.fps.addEventListener("change", () => edit(slot, () => { slot.fps = u.fps.value; }));
    u.perS.addEventListener("change", () => edit(slot, () => { slot.perS = Number(u.perS.value); }));
    u.silent.addEventListener("change", () => edit(slot, () => { slot.silent = u.silent.checked; }));
    // a spikes lane's units: new clusters are new tracks, so a track's own instrument and switch (Sound settings) go back to the lane's
    u.sortBy.addEventListener("change", () => edit(slot, () => { slot.sortBy = u.sortBy.value; slot.trackProg = null; slot.trackOn = null; }));
    u.clusters.addEventListener("change", () => edit(slot, () => { slot.clusters = Number(u.clusters.value); slot.trackProg = null; slot.trackOn = null; }));
    u.maxRate.addEventListener("change", () => edit(slot, () => { slot.maxRate = Number(u.maxRate.value); }));
    u.oneUnit.addEventListener("change", () => edit(slot, () => { slot.oneUnit = u.oneUnit.value === "one"; }));
    u.showUnplayed.addEventListener("change", () => edit(slot, () => { slot.showUnplayed = u.showUnplayed.checked; }));
    u.flip.addEventListener("change", () => edit(slot, () => { slot.flip = u.flip.checked; }));
    u.matVar.addEventListener("change", () => edit(slot, () => { slot.matVar = u.matVar.value; }, { reparse: true }));
    u.el.querySelector(".grid").prepend(u.rowVar);
    let offTimer = 0;
    const offsetNow = () => { clearTimeout(offTimer); offsetChanged(slot); };
    u.offset.addEventListener("input", () => { clearTimeout(offTimer); offTimer = setTimeout(offsetNow, 120); });
    u.offset.addEventListener("change", offsetNow);

    // --- a file dropped on this slot fills it; a slot dragged by its handle moves, above this card or below it, as the line shows
    // (the half of the card the pointer is over)
    const below = (e) => { const r = u.el.getBoundingClientRect(); return e.clientY > r.top + r.height / 2; };
    u.el.addEventListener("dragover", (e) => {
      if (isFileDrag(e)) { e.preventDefault(); e.stopPropagation(); u.el.classList.add("dropping"); }
      else if (S.drag && S.drag !== slot) { e.preventDefault(); const b = below(e); u.el.classList.toggle("dropline", !b); u.el.classList.toggle("dropline-below", b); }
    });
    u.el.addEventListener("dragleave", () => { u.el.classList.remove("dropping", "dropline", "dropline-below"); });
    u.el.addEventListener("drop", (e) => {
      u.el.classList.remove("dropping", "dropline", "dropline-below");
      if (isFileDrag(e)) { e.preventDefault(); e.stopPropagation(); endFileDrag(); dropped(e.dataTransfer, { into: slot }); }
      else if (S.drag && S.drag !== slot) { e.preventDefault(); const d = S.drag, b = below(e); S.drag = null; edit(d, () => placeSlotBy(d, slot, b)); }
    });
    u.handle.addEventListener("dragstart", (e) => { S.drag = slot; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", "lane " + slot.id); u.el.classList.add("dragging"); });
    u.handle.addEventListener("dragend", () => { S.drag = null; u.el.classList.remove("dragging"); for (const c of document.querySelectorAll(".dropline, .dropline-below")) c.classList.remove("dropline", "dropline-below"); });
    return u.el;
  }
  const isFileDrag = (e) => !!e.dataTransfer && [...(e.dataTransfer.types || [])].includes("Files");

  function placeSlot(slot, index) {
    const from = S.slots.indexOf(slot);
    if (from < 0) return;
    S.slots.splice(from, 1);
    S.slots.splice(Math.max(0, Math.min(S.slots.length, index)), 0, slot);
    renderSlots();
  }
  const moveSlot = (slot, d) => placeSlot(slot, S.slots.indexOf(slot) + d);
  // a slot put just above or just below another
  function placeSlotBy(slot, target, after) {
    const rest = S.slots.filter((s) => s !== slot), at = rest.indexOf(target);
    if (at < 0) return;
    rest.splice(at + (after ? 1 : 0), 0, slot);
    S.slots = rest;
    renderSlots();
  }

  // The slots' cards in the order of S.slots. Only a card that is not where it belongs is moved; a moved element loses the keyboard
  // (the ▲ just pressed, a field being typed in), so the element that had it gets it back.
  function renderSlots() {
    const box = $("slots"), had = document.activeElement;
    S.slots.forEach((s, i) => {
      if (!s.ui) makeSlotEl(s);
      if (box.children[i] !== s.ui.el) box.insertBefore(s.ui.el, box.children[i] || null);
    });
    while (box.children.length > S.slots.length) box.lastElementChild.remove();      // (a removed slot's card)
    syncAll();
    if (had && had.isConnected && box.contains(had) && (had !== document.activeElement || had.disabled)) {
      const card = had.closest(".slot"), other = card && [card.querySelector('button[aria-label="Move this lane up"]'), card.querySelector('button[aria-label="Move this lane down"]')].find((b) => b && b !== had && !b.disabled);
      (had.disabled ? other : had)?.focus({ preventScroll: true });      // (an arrow that took its lane to the top or bottom is off: the keyboard goes to the other)
    }
  }

  const setVal = (el, v) => { const s = String(v); if (el.value !== s && document.activeElement !== el) el.value = s; };

  // Brings a slot's element in line with its state (never while a field is being typed in)
  function syncSlot(slot) {
    if (!slot.ui) return;
    const u = slot.ui, T = TYPES[slot.type], multi = slot.askTime || (slot.data && slot.data.nCols > 1 && !slot.data.singleRow);     // (askTime: the lane asks which column is the time)
    setVal(u.name, slot.name); setVal(u.type, slot.type); setVal(u.unit, slot.unit); setVal(u.rate, slot.rate);
    setVal(u.offset, slot.offset); setVal(u.col, slot.col); setVal(u.unitCol, slot.unitCol); setVal(u.timeCol, slot.timeCol);
    setVal(u.valueCol, slot.valueCol); setVal(u.perS, slot.perS); setVal(u.fps, slot.fps);
    u.silent.checked = slot.silent !== false;
    setVal(u.sortBy, slot.sortBy); setVal(u.clusters, slot.clusters); setVal(u.maxRate, slot.maxRate); setVal(u.oneUnit, slot.oneUnit ? "one" : "all");
    u.flip.checked = !!slot.flip; u.showUnplayed.checked = !!slot.showUnplayed;
    u.clusters.disabled = slot.sortBy === "number";
    u.showUnplayed.disabled = !slot.oneUnit;                    // (with every unit playing there is none to show)
    for (const row of [u.rowSort, u.rowFlip, u.rowClusters, u.rowOne, u.rowUnplayed, u.rowMaxRate]) row.style.display = slot.type === "spikes" ? "" : "none";
    const vars = slot.matInfo && !slot.kilosort ? slot.matInfo.vars : [];                 // (a .mat file with more than one variable of numbers)
    u.rowVar.style.display = vars.length > 1 ? "" : "none";
    if (vars.length > 1 && document.activeElement !== u.matVar) {
      const sig = vars.map((v) => v.name + v.label).join("\0");
      if (u.matVar.dataset.sig !== sig) { u.matVar.replaceChildren(...vars.map((v) => h("option", { value: v.name, text: v.label }))); u.matVar.dataset.sig = sig; }
      u.matVar.value = slot.matVar;
    }
    u.rule.textContent = T.rule;
    u.rateBox.style.display = slot.unit === "samples" || (slot.type === "trace" && slot.data && slot.data.nCols === 1) ? "" : "none";     // (a trace of one column: the rate is its samples a second)
    const etho = slot.type === "ethogram", timing = etho ? frameTiming(slot) : null;
    u.rowTime.style.display = etho ? "none" : "";                  // (its times are its frames)
    u.rowFps.style.display = etho ? "" : "none";
    if (etho) u.fps.placeholder = fmt(timing.fps);
    u.valueColName.textContent = etho ? "Syllable column " : "Value column ";
    u.rowValueCol.style.display = (slot.type === "trace" || etho) && (multi || slot.valueCol !== "") ? "" : "none";
    u.rowPerS.style.display = slot.type === "trace" ? "" : "none";
    u.rowSilent.style.display = slot.type === "trace" ? "" : "none";
    u.rowCol.style.display = slot.type !== "spikes" && !etho && (multi || slot.col !== "") ? "" : "none";
    u.rowCols.style.display = slot.type === "spikes" && !slot.kilosort ? "" : "none";          // (Kilosort's files are not columns)
    u.type.disabled = !!slot.kilosort;                                                          // (and are a spikes lane)
    u.el.classList.toggle("has", !!slot.file);
    u.filebox.classList.toggle("has", !!slot.file);
    u.fname.textContent = slot.reading ? `Reading ${slot.fileName}…` : slot.file ? slot.fileName : "Drop a file here, or choose one.";
    u.choose.textContent = slot.file ? "Choose another…" : "Choose…";
    const msgs = [];
    if (slot.parseError) msgs.push(h("div", { class: "msg err", text: slot.parseError }));
    if (slot.problem) msgs.push(h("div", { class: "msg err", text: slot.problem }));
    if (!slot.parseError && !slot.problem && slot.summary) msgs.push(h("div", { class: "msg ok", text: slot.summary }));
    for (const w of [...(slot.warnings || []), ...(slot.notes || [])]) msgs.push(h("div", { class: "msg warn", text: w }));
    u.msgs.replaceChildren(...msgs);
    u.up.disabled = S.slots.indexOf(slot) === 0;
    u.down.disabled = S.slots.indexOf(slot) === S.slots.length - 1;
  }
  // An ethogram's frames in time: { fps, shift (s: where its first frame is, before the lane's own offset), from }. With no rate typed on the lane they
  // are the video's frames, at its rate and its offset; with no video (or one whose rate could not be read), 30 a second from time 0
  function frameTiming(s) {
    if (s.fps !== "" && s.fps !== null) return { fps: Number(s.fps), shift: 0, from: "typed" };
    const v = videoSpec();
    return v && v.fps > 0 ? { fps: v.fps, shift: v.offset_s, from: "video" } : { fps: B.DEFAULTS.ethogram.fps, shift: 0, from: "default" };
  }
  const onVideoFrames = () => S.slots.some((s) => s.type === "ethogram" && s.data && frameTiming(s).from === "video");
  const syncAll = () => { for (const s of S.slots) syncSlot(s); syncVideo(); };

  // edit(slot, fn, { reparse }): what a person's change does: first take what the viewer's Sound settings say into the slots (so that
  // it is not lost), then the change, then read the file again if it needs that, then build the page again. A slot with no numbers
  // (no file yet, or one that could not be read) is not in the session: a change to it alone builds nothing, so the viewer, its
  // marks and its loop stay as they are.
  function edit(slot, fn, o = {}) {
    absorbFromViewer();
    const inSession = !slot || !!slot.data;
    fn();
    if (slot) for (const f of o.dirty || []) slot.dirty.add(f);
    renderSlots();
    if (o.reparse && slot && S.slots.includes(slot)) { slot.problem = ""; parseSlot(slot); }
    else if (inSession) scheduleBuild();
  }

  // ------------------------------------------------------------ files in
  const isVideo = (f) => (f.type && f.type.startsWith("video/")) || VIDEO_EXT.test(f.name);
  function endFileDrag() {
    S.dragDepth = 0;
    document.body.classList.remove("dragging-files");
    for (const el of document.querySelectorAll(".dropping")) el.classList.remove("dropping");
  }
  // What a drop holds: files, and folders. A folder is read one level down for what the page needs (a Kilosort output: spike_times.npy
  // with spike_clusters.npy or spike_templates.npy, and params.py), and says what it holds when that is not there. The drop's items are
  // asked for now, before this handler returns: they are gone after it.
  function dropped(dt, opts = {}) {
    const folders = [];
    for (const it of (dt && dt.items) || []) {
      if (it.kind !== "file" || typeof it.webkitGetAsEntry !== "function") continue;
      const en = it.webkitGetAsEntry();
      if (en && en.isDirectory) folders.push(en);
    }
    const names = new Set(folders.map((en) => en.name));
    // (a folder arrives among the drop's files as a File that cannot be read: it is left out, and read as an entry)
    const files = [...((dt && dt.files) || [])].filter((f) => !names.has(f.name));
    return takeDrop([...folders.map((entry) => ({ entry, file: null })), ...files.map((file) => ({ entry: null, file }))], opts);
  }
  // A folder's top level: { name, files (a File for each file the page reads), names (every file's name), folders (the names of its folders) }
  const KILOSORT_FILES = new Set(["spike_times.npy", "spike_clusters.npy", "spike_templates.npy", "params.py"]);
  const LABEL_FILES = ["cluster_group.tsv", "cluster_KSLabel.tsv"];
  // A .npy or .mat file named for spike times (spike_times.mat) or for unit numbers (cluster_ids.mat, clusters.npy): the two are one spikes lane
  const stemOf = (name) => name.replace(/\.(npy|mat)$/i, "");
  const isPairFile = (name) => ARRAY_FILE.test(name) && (B.TIMES_NAME.test(stemOf(name)) || B.UNITS_NAME.test(stemOf(name)));
  const wantedFile = (name) => KILOSORT_FILES.has(name) || isPairFile(name);
  async function listFolder(entry) {
    const out = { name: entry.name, files: [], names: new Set(), folders: [] };
    const reader = entry.createReader();
    for (;;) {
      const batch = await new Promise((ok, no) => reader.readEntries(ok, no));          // (up to 100 at a time, then an empty batch)
      if (!batch.length) break;
      for (const e of batch) {
        if (e.isDirectory) out.folders.push(e.name);
        else { out.names.add(e.name); if (wantedFile(e.name)) out.files.push(await new Promise((ok, no) => e.file(ok, no))); }
      }
    }
    return out;
  }
  // The files that are one Kilosort output, or null when there is no spike_times.npy: { times, clusters (null when neither
  // spike_clusters.npy nor spike_templates.npy came), params (or null), labels (a cluster_group.tsv or cluster_KSLabel.tsv came too), from, used }
  function kilosortOf(files, from = "", names = null) {
    const by = new Map(files.map((f) => [f.name, f]));
    // Kilosort's own names first; then any .npy or .mat file named for spike times, with one named for unit numbers
    const pair = files.filter((f) => isPairFile(f.name));
    const times = by.get("spike_times.npy") || pair.find((f) => B.TIMES_NAME.test(stemOf(f.name))) || null;
    if (!times) return null;
    const clusters = by.get("spike_clusters.npy") || by.get("spike_templates.npy") || pair.find((f) => f !== times && B.UNITS_NAME.test(stemOf(f.name))) || null;
    if (!clusters && times.name !== "spike_times.npy") return null;            // (a list of times with no units is a lane like any other; Kilosort's is refused: noClusters)
    const params = by.get("params.py") || null;
    const all = names || new Set(by.keys()), used = [times, clusters, params].filter(Boolean), usedNames = new Set(used.map((f) => f.name));
    // others: the names of the other files of the folder (they are not read)
    return { times, clusters, params, labels: LABEL_FILES.some((n) => all.has(n)), from, auto: true, used, others: from ? [...all].filter((n) => !usedNames.has(n) && !LABEL_FILES.includes(n) && !n.startsWith(".")) : [] };
  }
  const noClusters = (what) => `${what} has spike_times.npy but neither spike_clusters.npy nor spike_templates.npy: the page needs the unit of each spike.`;
  async function takeDrop(items, opts = {}) {
    const files = [], found = [], notes = [];
    for (const { entry, file } of items) {
      if (file) { files.push(file); continue; }
      try {
        const f = await listFolder(entry), ks = kilosortOf(f.files, f.name, f.names);
        if (ks && ks.clusters) found.push(ks);
        else if (ks) notes.push(noClusters(`The folder "${f.name}"`));
        else if (f.folders.length) notes.push(`"${f.name}" is a folder of ${f.folders.length} ${f.folders.length === 1 ? "folder" : "folders"} (${f.folders.slice(0, 4).join(", ")}${f.folders.length > 4 ? ", ..." : ""}): drop the one that has spike_times.npy in it.`);
        else notes.push(`"${f.name}" is a folder with no spike_times.npy in it (nor a spike_times.mat with a cluster_ids.mat): the page reads a Kilosort folder (spike_times.npy with spike_clusters.npy), and files.`);
      } catch (e) { notes.push(`The folder "${entry.name}" could not be read (${String(e.message || e)}).`); }
    }
    const note = $("dropNote");
    if (notes.length) { note.textContent = notes.join(" "); note.style.display = ""; setStatus(note.textContent, "err"); }
    else note.style.display = "none";                // (a drop with no problem in it clears the note)
    let into = opts.into || null;
    for (const ks of found) { addKilosort(ks, into); into = null; }
    if (files.length) await addFiles(files, { ...opts, into });
  }
  // A Kilosort output becomes a spikes lane (the slot it was dropped on, or a new one at the end)
  function addKilosort(ks, into = null) {
    absorbFromViewer();
    let slot = into;
    if (!slot) { slot = newSlot("spikes"); S.slots.push(slot); }
    else if (slot.type !== "spikes") { slot.type = "spikes"; Object.assign(slot, soundDefaults("spikes")); }
    slot.kilosort = ks; slot.file = ks.times;
    slot.fileName = `${ks.from ? ks.from + "/" : ""}${ks.used.map((f) => f.name).join(", ")}`;
    const label = ks.from || "spikes";
    if (!slot.nameEdited) { if (slot.data) slot.nameFromFile = label; else slot.name = label; }
    slot.matVar = ""; slot.matInfo = null; slot.autoUnit = false; slot.arrayNote = "";
    slot.problem = ""; slot.parseError = ""; slot.warnings = []; slot.summary = "";
    renderSlots();
    parseSlot(slot);
    return slot;
  }
  // Files dropped or chosen. A video goes to the video slot. The first other file goes into the slot it was dropped on (filling it,
  // or replacing its file: the slot keeps its kind and its settings); every other file is a new lane, below that slot, or at the
  // end when they were dropped anywhere else. A new lane's kind is guessed from the file (guessType) and can be changed.
  async function addFiles(files, { into = null } = {}) {
    files = files.filter((f) => f && f.name !== undefined);
    // Kilosort's files among them (dropped or chosen together) are one spikes lane, and no other lane
    const ks = kilosortOf(files.filter((f) => wantedFile(f.name) || LABEL_FILES.includes(f.name)), "", new Set(files.map((f) => f.name)));
    if (ks) {
      // (a person who chooses a whole Phy folder's files gets one lane, not one that cannot be read for every .npy file: the other .npy files, the
      // cluster_*.tsv labels and phy.log are not read, and the lane says so)
      // (only for Kilosort's own files: with spike_times.mat and cluster_ids.mat, another .npy or .mat file is a lane of its own)
      const phy = (f) => (ks.times.name === "spike_times.npy" && /\.npy$/i.test(f.name)) || /^cluster_.*\.tsv$/i.test(f.name) || f.name === "phy.log" || f.name.startsWith(".");     // (.DS_Store and the like)
      const skipped = files.filter((f) => !ks.used.includes(f) && phy(f) && !LABEL_FILES.includes(f.name));
      files = files.filter((f) => !ks.used.includes(f) && !phy(f));
      ks.others = skipped.map((f) => f.name).filter((n) => !n.startsWith("."));
      if (ks.clusters) { addKilosort(ks, into); into = null; }
      else { const note = $("dropNote"); note.textContent = noClusters("The files"); note.style.display = ""; setStatus(note.textContent, "err"); }
    }
    const vids = files.filter(isVideo), rest = files.filter((f) => !isVideo(f));
    absorbFromViewer();                                         // before any change of the slots
    if (vids.length > 1) setStatus("There is room for one video: the first one was used.");
    if (vids.length) await setVideo(vids[0]);
    let target = into;                                          // the slot the next file goes into: only the first, and only when dropped on a slot
    let after = into;                                           // a new lane goes below this slot (at the end when it is null)
    for (const f of rest) {
      let slot = target;
      target = null;
      if (!slot) {
        slot = newSlot(await guessType(f));
        S.slots.splice(after ? S.slots.indexOf(after) + 1 : S.slots.length, 0, slot);
      }
      after = slot;
      slot.file = f; slot.fileName = f.name; slot.kilosort = null;
      slot.matVar = ""; slot.matInfo = null; slot.autoUnit = isArrayFile(f);          // (a .npy or .mat file opens on the unit its numbers' type says)
      // (a slot given another file keeps its name, as its numbers, until the new file is read: parseSlot)
      if (!slot.nameEdited) { if (slot.data) slot.nameFromFile = baseName(f.name); else slot.name = baseName(f.name); }
      // (a slot given another file keeps the numbers of its last one until the new file is read: a build meanwhile keeps its lane)
      slot.problem = ""; slot.parseError = ""; slot.warnings = []; slot.summary = "";
      renderSlots();
      parseSlot(slot);
    }
    renderSlots();
    if (rest.length === 0) scheduleBuild();
  }

  // ------------------------------------------------------------ the video
  const mb = (n) => (n >= 1e9 ? (n / 1e9).toFixed(2) + " GB" : (n / 1e6).toFixed(1) + " MB");
  let mediabunny = null;
  async function readVideoTrack(file) {
    try {
      mediabunny = mediabunny || (await import("./vendor/mediabunny/mediabunny.min.mjs"));
      const MB = mediabunny, input = new MB.Input({ formats: MB.ALL_FORMATS, source: new MB.BlobSource(file) });
      try {
        const track = await input.getPrimaryVideoTrack();
        if (!track) return null;
        const stats = await track.computePacketStats(300);
        return { codec: track.codec || null, fps: stats && stats.averagePacketRate > 0 ? Math.round(stats.averagePacketRate * 1000) / 1000 : null };
      } finally { input.dispose(); }
    } catch (e) { return null; }
  }
  async function setVideo(file) {
    clearVideo(false);
    const v = { file, name: file.name, bytes: file.size, url: URL.createObjectURL(file), offset: 0, duration_s: 0, width: 0, height: 0, fps: null, codec: null, error: "", reading: true };
    S.video = v; syncVideo();
    const probe = document.createElement("video");
    probe.muted = true; probe.preload = "metadata";
    const meta = new Promise((resolve) => {
      probe.addEventListener("loadedmetadata", () => resolve(true), { once: true });
      probe.addEventListener("error", () => resolve(false), { once: true });
    });
    probe.src = v.url;
    const [ok, track] = await Promise.all([meta, readVideoTrack(file)]);
    if (S.video !== v) return;
    v.reading = false;
    if (!ok || !(probe.duration > 0) || !probe.videoWidth) {
      v.error = `This browser cannot play ${file.name}: it shows video in MP4, M4V or WebM files made with H.264, VP9 or AV1. (The ffmpeg commands in ViSoND/VIDEO_RECIPES.md make such a copy.)`;
    } else if (!Number.isFinite(probe.duration)) {
      v.error = `${file.name} does not say how long it is (a WebM written by a screen recorder can be like that), so the page cannot place it in time. An MP4 copy made with ffmpeg says it (ViSoND/VIDEO_RECIPES.md).`;
    } else { v.duration_s = probe.duration; v.width = probe.videoWidth; v.height = probe.videoHeight; }
    if (track) { v.codec = track.codec; v.fps = track.fps; }
    probe.removeAttribute("src"); probe.load();
    absorbFromViewer();          // (a change made in the viewer's Sound settings while the video was read is kept)
    syncAll(); scheduleBuild();
  }
  // (the old video's address is given up when a viewer without it has opened: the viewer before may still read it, saving a clip)
  function clearVideo(rebuild = true) {
    if (S.video) { S.oldVideoUrls.push(S.video.url); S.video = null; }
    syncVideo();
    if (rebuild) scheduleBuild();
  }
  const videoSpec = () => (S.video && !S.video.error && !S.video.reading
    ? { url: S.video.url, name: S.video.name, bytes: S.video.bytes, duration_s: S.video.duration_s, width: S.video.width, height: S.video.height,
        fps: S.video.fps, codec: S.video.codec, offset_s: Number(S.video.offset) || 0 } : null);
  // The video slot: its elements are made once and brought in line with S.video, as a lane's are (never while one is being typed in)
  const V = {};
  function makeVideoEl() {
    const box = $("videoSlot");
    V.fname = h("span", { class: "fname" });
    V.choose = h("button", { type: "button", text: "Choose…" });
    V.remove = h("button", { type: "button", class: "icon", title: "Remove the video", "aria-label": "Remove the video", text: "×" });
    V.filebox = h("div", { class: "filebox" }, V.fname, V.choose, V.remove);
    V.offset = h("input", { type: "number", step: "0.01", "aria-label": "Video offset in seconds",
      title: "The recording time the video's first frame is at, in seconds (arrow keys: 0.01 s). A minus: the video starts before the recording does." });
    V.fps = h("input", { type: "number", min: "1", step: "any", placeholder: "?", "aria-label": "Frames a second" });
    V.grid = h("div", { class: "grid" }, h("label", {}, "Offset (s) ", V.offset), h("label", {}, "Frames a second ", V.fps));
    V.msgs = h("div", {});
    box.replaceChildren(V.filebox, V.grid, V.msgs);
    V.choose.addEventListener("click", () => { S.pickTarget = "video"; $("picker").click(); });
    V.remove.addEventListener("click", () => { absorbFromViewer(); clearVideo(); });
    let timer = 0;
    const apply = () => {
      clearTimeout(timer);
      const x = V.offset.value === "" ? 0 : Number(V.offset.value);
      if (!S.video || !Number.isFinite(x)) return;
      absorbFromViewer(); S.video.offset = x; videoOffsetChanged(); syncAll();
    };
    V.offset.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(apply, 120); });
    V.offset.addEventListener("change", apply);
    V.fps.addEventListener("change", () => { if (!S.video) return; absorbFromViewer(); const x = Number(V.fps.value); S.video.fps = x > 0 ? x : null; scheduleBuild(); });
    box.addEventListener("dragover", (e) => { if (isFileDrag(e)) { e.preventDefault(); e.stopPropagation(); box.classList.add("dropping"); } });
    box.addEventListener("dragleave", () => box.classList.remove("dropping"));
    box.addEventListener("drop", (e) => {
      if (!isFileDrag(e)) return;
      e.preventDefault(); e.stopPropagation(); endFileDrag();
      dropped(e.dataTransfer);
    });
  }
  function syncVideo() {
    if (!V.filebox) makeVideoEl();
    const v = S.video, busy = (el) => document.activeElement === el;
    V.fname.textContent = !v ? "Drop a video here, or choose one." : v.reading ? `Reading ${v.name}…` : v.name;
    V.filebox.classList.toggle("has", !!v);
    V.choose.textContent = v ? "Choose another…" : "Choose…";
    V.remove.style.display = v ? "" : "none";
    V.grid.style.display = v ? "" : "none";
    if (v && !busy(V.offset)) V.offset.value = String(v.offset);
    if (v && !busy(V.fps)) V.fps.value = v.fps ? String(v.fps) : "";
    const lines = [];
    if (v && v.reading) lines.push(h("div", { class: "msg info", text: "Reading the video…" }));
    else if (v && v.error) lines.push(h("div", { class: "msg err", text: v.error }));
    else if (v) {
      if (v.problem) lines.push(h("div", { class: "msg err", text: v.problem }));
      lines.push(h("div", { class: "msg ok", text: `${mb(v.bytes)} · ${v.width} × ${v.height} · ${fmt(v.duration_s)} s${v.fps ? ` · ${fmt(v.fps)} frames a second` : ""}${v.codec ? ` · ${v.codec}` : ""}` }));
      if (!v.fps) lines.push(h("div", { class: "msg warn", text: "The frame rate could not be read. The page shows the right picture anyway; the Save menu's video files need it (type it in the box)." }));
    }
    V.msgs.replaceChildren(...lines);
  }
  // The video's offset: moved at once in the viewer, and the session's end with it when it moves (the video is the longest thing,
  // or was): the session is what a fresh build of the slots gives (drop_build.js sessionEnd), without building again.
  function videoOffsetChanged() {
    const L = live(), b = S.built;
    if (onVideoFrames()) { scheduleBuild(); return; }              // (an ethogram on the video's frames moves with it: its strip is made again)
    if (L && S.viewerReady && !S.buildTimer && !S.building && !L.saving && b && b.version === S.viewerVersion && b.player.video) {
      const end = B.sessionEnd(b.built, { ...b.player.video, offset_s: S.video.offset });
      if (!(end * B.FS < B.TIME_LIMIT)) { scheduleBuild(); return; }             // (the build says what is wrong with it)
      L.setVideoOffset(S.video.offset);
      b.player.video.offset_s = S.video.offset;
      if (end !== b.meta.t_end) { L.setEnd(end); b.meta.t_end = end; restoreKeep(L, viewerKeep()); }    // (marks and a loop that left or came back)
    } else scheduleBuild();
  }

  // ------------------------------------------------------------ building the page
  function scheduleBuild(ms = 250) {
    clearTimeout(S.buildTimer);
    S.buildTimer = setTimeout(() => { S.buildTimer = 0; rebuild(); }, ms);
  }
  function laneSpec(s) {
    const base = { id: s.id, type: s.type, name: s.name, file: s.dataFile || s.fileName, offset: s.offset === "" ? 0 : Number(s.offset), sound: s.sound,
                   noteMs: Number(s.noteMs), velocity: Number(s.velocity), times: s.data.times, dataVersion: s.dataVersion };
    if (s.type === "ethogram") {
      const t = frameTiming(s);
      return { ...base, drumNote: Number(s.drumNote), drumPick: s.drumPick, labels: s.data.labels, fps: t.fps, shift: t.shift, fpsFrom: t.from };
    }
    if (s.type === "drum") return { ...base, drumNote: Number(s.drumNote), drumPick: s.drumPick };
    if (s.type === "pulse") return { ...base, program: Number(s.program), low: Number(s.low), volume: s.volume, laneNotes: Number(s.laneNotes) || 0, laneOct: Number(s.laneOct) || 0 };
    if (s.type === "trace") return { ...base, program: Number(s.program), low: Number(s.low), volume: s.volume, laneNotes: Number(s.laneNotes) || 0, laneOct: Number(s.laneOct) || 0,
                                     perS: Number(s.perS), silent: s.silent !== false, values: s.data.values, t0: s.data.t0, dt: s.data.dt,
                                     valueName: s.data.valueName, resampled: s.data.resampled };
    return { ...base, program: Number(s.program), unitIds: s.data.unitIds, unitIdx: s.data.unitIdx,
             sortBy: s.sortBy, clusters: Number(s.clusters), maxRate: Number(s.maxRate), oneUnit: !!s.oneUnit, showUnplayed: !!s.showUnplayed, flip: !!s.flip,
             trackPrograms: s.trackProg, trackOn: s.trackOn };
  }
  const pulseSettings = () => ({ rows: $("rows").value, rateLo: $("rateLo").value, rateHi: $("rateHi").value, maxUnits: gpuMaxUnits() });
  // The most units the viewer can draw in this browser: it draws the units in view as the rows of one GPU texture (viewer.js
  // ensureTarget), and a texture is at most MAX_TEXTURE_SIZE high (16,384 on this Mac). Asked once, of a canvas of this page.
  let maxUnits = null;
  function gpuMaxUnits() {
    if (maxUnits !== null) return maxUnits;
    try {
      const gl = document.createElement("canvas").getContext("webgl2");
      maxUnits = gl ? gl.getParameter(gl.MAX_TEXTURE_SIZE) : 65535;
      const lose = gl && gl.getExtension("WEBGL_lose_context");
      if (lose) lose.loseContext();
    } catch (e) { maxUnits = 65535; }
    return maxUnits;
  }

  // which units a build shows: the slot and its units' numbers (a hash of them), so the same file read again is the same units
  function unitsKeyOf(id, ids) {
    let h = 2166136261;
    for (const u of ids) { h = Math.imul(h ^ (u & 0xffff), 16777619); h = Math.imul(h ^ ((u / 65536) & 0xffff), 16777619); }
    return `${id}:${ids.length}:${h >>> 0}`;
  }

  async function rebuild() {
    const Lsave = live();
    if (Lsave && Lsave.saving) {         // a clip is being saved from this viewer: building now would take it away; build after
      setStatus("A clip is being saved: the page is built again when it is done.");
      scheduleBuild(500);
      return;
    }
    // a slot's numbers count when they are of its kind (a kind just changed is read again first)
    const kindOf = (t) => (t === "spikes" ? "spikes" : t === "trace" || t === "ethogram" ? t : "events");
    const ready = S.slots.filter((s) => s.data && !s.parseError && s.data.kind === kindOf(s.type));
    if (!S.template) { setStatus("Waiting for the scale tables from the server…"); return; }
    const build = ++S.buildToken;
    Rules.newBuild(build);
    Rules.keep(S.slots.filter((s) => (s.type === "spikes" || s.type === "trace") && s.data).map((s) => s.id));
    if (!ready.length) {
      for (const s of S.slots) { s.problem = ""; s.notes = []; }
      if (S.video) S.video.problem = "";
      unloadView(); S.built = null;
      showPlaceholder(DEFAULT_PLACEHOLDER);
      syncAll(); setStatus(S.slots.some((s) => s.parseError) ? "Nothing to show yet: see the messages on the lanes." : "");
      return;
    }
    const lanes = ready.map(laneSpec), video = videoSpec(), settings = pulseSettings();
    // Python works out the notes: on a big file it takes seconds, so the viewer is covered and says so
    const wait = ready.some((s) => s.type !== "drum") ? setTimeout(() => {
      const L = live();                       // (a clip being saved shows its own progress in the viewer)
      if (build === S.buildToken && !(L && L.saving)) showBusy(Rules.ready() ? "Working out the notes…" : "Starting Python (a few seconds, the first time)…");
    }, 150) : 0;
    let res, failed = null;
    S.building++;
    try { res = await B.buildSession({ title: "ViSoND, your data", lanes, video, settings, template: S.template, rules: Rules.forBuild(build) }); }
    catch (e) { failed = e; }
    finally { S.building--; clearTimeout(wait); }
    // a newer change, or one still waiting to be built: its build is what the page shows
    if (build !== S.buildToken || S.buildTimer) return;
    hideBusy();
    const Lnow = live();
    if (Lnow && Lnow.saving) {                // a clip begun while Python worked: the page is built again after it
      setStatus("A clip is being saved: the page is built again when it is done.");
      scheduleBuild(500);
      return;
    }
    for (const s of S.slots) { s.problem = ""; s.notes = []; }
    if (S.video) S.video.problem = "";
    if (failed) {
      // (buildSession names every problem of a lane or the video; a throw is a fault of the page. No viewer is left showing an
      // older build than the column: the next change builds again from the slots.)
      console.error(failed);
      unloadView(); S.built = null;
      showPlaceholder(`The page could not be built: ${failed.message || failed}`);
      syncAll(); setStatus(`Could not build the page (${failed.message || failed}).`, "err");
      return;
    }
    for (const p of res.problems) {
      if (p.id === "video") { if (S.video) S.video.problem = p.text; continue; }
      const s = slotById(p.id); if (s) s.problem = p.text;
    }
    if (!res.ok) {
      unloadView(); S.built = null;
      showPlaceholder("None of the lanes could be made: see the messages on the lanes on the left.");
      syncAll(); setStatus("Nothing to show: see the messages on the lanes.", "err");
      return;
    }
    const prev = S.built || S.parked;
    S.parked = null;
    res.version = ++S.version;
    res.laneNames = laneNamesOf(res);
    for (const x of S.slots) x.dirty.clear();          // (the build has the column's values: the viewer will show them)
    // the units' identity (carriedHash): the spikes slot and the numbers of the units it shows
    const sp = res.built.find((l) => l.type === "spikes");
    res.unitsKey = sp ? unitsKeyOf(sp.id, sp.unitIdsKept || sp.unitIds) : null;
    res.rowsKey = sp ? `${res.unitsKey}:${sp.an.n}:${sp.an.picks && !sp.an.showUnplayed ? "one" : "all"}` : null;     // (the rows drawn)
    res.clustersKey = sp ? `${res.unitsKey}:${sp.an.sortUsed}:${sp.an.K}` : null;
    for (const l of res.info.lanes) {
      const s = slotById(l.id);
      if (!s) continue;
      s.summary = summaryOf(l, s);
      if (l.type === "ethogram") {
        const v = videoSpec(), frames = v ? Math.round(v.duration_s * l.fps) : 0;
        if (l.fpsFrom === "default") s.notes.push(`${v ? "The video's frame rate could not be read: the" : "There is no video: the"} numbers are read as ${l.fps} frames a second. Type the right rate in the Frames a second box.`);
        else if (l.fpsFrom === "video" && Math.abs(frames - l.events) > 2) s.notes.push(`This file has ${num(l.events)} numbers, and the video about ${num(frames)} frames (${fmt(v.duration_s)} s at ${fmt(l.fps)} a second). If the numbers are not one for each frame of this video, type their rate in the Frames a second box.`);
      }
      if (l.type !== "spikes") continue;
      if (l.unitsLeftOut) {
        const ids = l.leftOutIds.slice(0, 8).join(", ") + (l.unitsLeftOut > 8 ? ", …" : "");
        s.notes.push(`${num(l.unitsLeftOut)} of the ${num(l.unitsInFile)} units ${l.unitsLeftOut === 1 ? "is" : "are"} left out of the picture and the sound: ${l.unitsLeftOut === 1 ? "its" : "their"} 95th percentile firing rate in 1 s bins is 0 (it fires in fewer than 1 second in 20). Unit ${ids}.`);
      }
      if (l.unitsOverRate) s.notes.push(`${num(l.unitsOverRate)} ${l.unitsOverRate === 1 ? "unit fires" : "units fire"} faster than ${l.maxRate} spikes/s on average and ${l.unitsOverRate === 1 ? "is" : "are"} left out of the picture and the sound; the notes of the others do not change.`);
      if (l.rateIgnored) s.notes.push(`Every unit fires faster than ${l.maxRate} spikes/s on average, so that setting is not used.`);
      const plays = l.oneUnitAsked && !l.oneUnit ? " Every unit plays: which one is most typical cannot be worked out." : "";
      if (l.tooBig) s.notes.push((l.tooBig.tooMany
        ? `This file has ${num(l.tooBig.units)} units, and this page sorts at most ${num(l.tooBig.maxUnits)} by similarity: the units stay in the order of their numbers.`
        : `Sorting these ${num(l.tooBig.units)} units by similarity takes about ${(l.tooBig.work / 1e9).toFixed(1)} billion steps, and this page stops at ${(l.tooBig.limit / 1e9).toFixed(0)} billion: the units stay in the order of their numbers.`) + plays);
    }
    const hash = carriedHash(prev, res), keep = viewerKeep();        // (read from the viewer before it is replaced)
    S.built = res;
    const sets = (window.__DROP && window.__DROP.sets) || {};
    sets[res.version] = res.files;
    for (const k of Object.keys(sets)) if (+k < res.version - 2) delete sets[k];         // (a viewer is given its build's files by number: drop_shim.js)
    window.__DROP = { sets, version: res.version };
    updateRangeNote(res);
    syncAll();
    loadView(hash, keep);
  }
  function summaryOf(l, s) {
    const d = s.data;
    if (l.type === "ethogram")
      return `${num(l.events)} frames, ${fmt(l.fps)} a second${l.fpsFrom === "video" ? " (the video's)" : ""} · ${num(l.syllables)} ${l.syllables === 1 ? "syllable" : "syllables"}, ${num(l.notes)} ${l.notes === 1 ? "change" : "changes"} · ${fmt(l.first)} to ${fmt(l.last)} s${l.beforeZero ? ` · ${num(l.beforeZero)} frames before time 0 left out` : ""}`;
    const span = `${fmt(d.first + l.offset)} to ${fmt(d.last + l.offset)} s`;
    if (l.type === "spikes") {
      const shown = l.units < l.unitsInFile ? `${num(l.notes)} of ${num(l.events)} spikes, ${num(l.units)} of ${num(l.unitsInFile)} units shown` : `${num(l.events)} spikes of ${num(l.units)} units`;
      return `${shown}${l.clusters > 1 ? ` · ${l.clusters} clusters of ${l.clusterSizes.join(", ")} units` : ""}${l.oneUnit ? " · one unit plays each note" : ""} · ${span}${l.beforeZero ? ` · ${num(l.beforeZero)} before time 0 left out` : ""}`;
    }
    if (l.type === "trace") {
      const cut = l.beforeZero ? ` · ${num(l.beforeZero)} samples before time 0 left out` : "";
      return `${num(l.samplesRead)} samples, ${fmt(l.rate)} a second${l.resampled ? " (put on an even grid)" : ""} · ${num(l.notes)} notes, ${l.perS} a second${l.silentTicks ? `, ${num(l.silentTicks)} of ${num(l.ticks)} ticks silent` : ""} · ${span}${cut}`;
    }
    const left = l.beforeZero ? ` · ${num(l.beforeZero)} before time 0 left out` : "";
    return l.type === "pulse" ? `${num(l.events)} events, ${num(l.notes)} notes · ${span}${left}` : `${num(l.events)} events · ${span}${left}`;
  }
  function updateRangeNote(res) {
    const p = res.info.pulse, note = $("rangeNote");
    $("rateLo").placeholder = p ? `auto (${fmt(p.lo)})` : "auto";
    $("rateHi").placeholder = p ? `auto (${fmt(p.hi)})` : "auto";
    note.textContent = p
      ? `Rows in use: ${p.rows}, from ${fmt(p.lo)} Hz (lowest row) to ${fmt(p.hi)} Hz (highest), the same in every pulse interval lane, so a row is the same rate in every lane (and the same pitch, in lanes with the same lowest note). ${p.widened ? "Every gap was the same, so the range was opened to half and twice that rate. " : ""}A rate outside the range goes in the lowest or highest row.`
      : "All pulse interval lanes share these rows, so a row is the same rate in every lane (and the same pitch, in lanes with the same lowest note). Left empty, the range is the lowest to the highest rate in all of them.";
  }

  // An offset: the lane's times change where they are, and the session's end with them when it moves (the lane is the last thing
  // in it, or becomes it), so that the session is what a fresh build of the slots gives; unless that changes which events are
  // shown (some cross time 0): then the page is built again.
  function offsetChanged(slot) {
    const raw = slot.ui.offset.value, x = raw === "" ? 0 : Number(raw);
    slot.ui.offset.classList.toggle("field-invalid", !Number.isFinite(x));
    if (!Number.isFinite(x)) return;
    absorbFromViewer();
    slot.offset = x;
    if (!tryLive(slot)) scheduleBuild();
    syncAll();
  }
  function tryLive(slot) {
    const L = live(), b = S.built;
    // (a viewer still loading will not have this change, nor will a build on its way; one saving a clip waits)
    if (!L || !b || !S.viewerReady || b.version !== S.viewerVersion || !slot.data || S.buildTimer || S.building || L.saving) return false;
    const bl = b.built.find((l) => l.id === slot.id);
    if (!bl || bl.type === "spikes" || bl.type === "trace" || bl.type === "ethogram") return false;           // (a trace's notes and an ethogram's strip are worked out in Python again)
    const { i0, t } = B.laneEvents(slot.data.times, slot.offset, bl.type);
    if (i0 !== bl.i0 || t.length !== bl.t.length) return false;
    const end = B.sessionEnd(b.built.map((l) => (l === bl ? { ...l, t } : l)), b.player.video);
    if (!(t[t.length - 1] * B.FS < B.TIME_LIMIT)) return false;                     // (the build says what is wrong with it)
    const old = bl.t;
    bl.t = t; bl.offset = slot.offset;
    const hr = b.player.raster === false ? B.hiddenRows(b.built) : null;
    try {
      L.setLane(bl.key, t, hr && { ticks: hr.ticks, rows: hr.rows }, slot.offset);
      if (end !== b.meta.t_end) { L.setEnd(end); b.meta.t_end = end; restoreKeep(L, viewerKeep()); }
    } catch (e) { bl.t = old; return false; }
    const info = b.info.lanes.find((l) => l.id === slot.id);
    if (info) { info.offset = slot.offset; slot.summary = summaryOf(info, slot); }
    syncSlot(slot);
    return true;
  }

  // ------------------------------------------------------------ the page's own wiring
  function wire() {
    for (const b of document.querySelectorAll("#adders button")) b.addEventListener("click", () => {
      absorbFromViewer();
      const s = newSlot(b.dataset.add);
      S.slots.push(s); renderSlots();
    });   // (an empty slot builds nothing, so the page stays as it is)
    $("chooseAll").addEventListener("click", () => { S.pickTarget = null; $("picker").click(); });
    $("picker").addEventListener("change", (e) => {
      const files = [...e.target.files], target = S.pickTarget;
      e.target.value = "";
      if (target === "video") { absorbFromViewer(); const v = files.find((f) => (f.type || "").startsWith("video/") || VIDEO_EXT.test(f.name)) || files[0]; if (v) setVideo(v).then(() => {}); return; }
      const slot = typeof target === "number" ? slotById(target) : null;
      addFiles(files, slot ? { into: slot } : {});
    });
    for (const id of ["rows", "rateLo", "rateHi"]) $(id).addEventListener("change", () => { absorbFromViewer(); scheduleBuild(); });
    // Files dropped anywhere: onto the column background they make new lanes; onto the viewer, the overlay takes them. The overlay
    // is shown while a file drag is over the page (dragDepth counts the elements it has entered and not left); a drop on a slot or
    // the video box ends the drag there (endFileDrag), and so does any mouse move (the browser sends none during a drag), so that a
    // drag that left the window can never leave the overlay over the viewer.
    window.addEventListener("dragenter", (e) => { if (isFileDrag(e)) { S.dragDepth++; document.body.classList.add("dragging-files"); } });
    window.addEventListener("dragleave", (e) => { if (isFileDrag(e) && --S.dragDepth <= 0) endFileDrag(); });
    window.addEventListener("dragover", (e) => { if (isFileDrag(e)) e.preventDefault(); });
    window.addEventListener("drop", (e) => {
      if (!isFileDrag(e)) return;
      e.preventDefault(); endFileDrag();
      dropped(e.dataTransfer);
    });
    window.addEventListener("mousemove", () => { if (document.body.classList.contains("dragging-files")) endFileDrag(); });
    // A drag that comes in straight over the viewer is seen only by the viewer's document: drop_shim.js tells this page (the overlay
    // then covers the viewer and takes the drop), and hands over a drop that lands on the viewer itself.
    window.__dropHooks = {
      fileDragOverViewer() { document.body.classList.add("dragging-files"); },
      filesDropped(dt) { endFileDrag(); dropped(dt); },
      // the viewer's document was reloaded by itself (not by this page): it holds its build's files as they were built, not the
      // lanes moved since, so the page builds again
      viewerReloaded(build, hash) {
        if (String(build) !== String(S.viewerVersion)) return;
        if (typeof hash === "string" && hash) S.loadHash = hash;      // (the viewer's own address: the view and settings it had)
        S.viewerReady = false; scheduleBuild(0);
      },
    };
    $("dropAll").addEventListener("dragover", () => $("dropAll").classList.add("dropping"));
    $("dropAll").addEventListener("dragleave", () => $("dropAll").classList.remove("dropping"));
    // a slot dragged over the gaps between slots and below them
    for (const id of ["slots", "adders", "dropAll"]) {
      $(id).addEventListener("dragover", (e) => { if (S.drag) e.preventDefault(); });
      $(id).addEventListener("drop", (e) => { if (S.drag && !isFileDrag(e) && e.target.closest(".slot") === null) { e.preventDefault(); const d = S.drag; S.drag = null; edit(d, () => placeSlot(d, S.slots.length)); } });
    }
    syncVideo();
  }

  async function start() {
    wire();
    Rules.start();                       // (Python starts while the person finds their files)
    try {
      const r = await fetch("drop_template.json");
      if (!r.ok) throw new Error("HTTP " + r.status);
      S.template = await r.json();
    } catch (e) {
      setStatus(`The page could not load its scale tables (${e.message}). Load the page again.`, "err");
      showPlaceholder("The page could not load one of its own files. Load the page again. (On a computer that serves this page itself, ViSoND/tools/serve_drop.py has to be running.)");
      return;
    }
    showPlaceholder(DEFAULT_PLACEHOLDER);
    syncAll();
    if (S.slots.length || S.video) scheduleBuild(0);
  }

  // Resolves when nothing is being read or built and the viewer, if there is one, has opened (the self-test waits on this)
  function whenIdle(timeoutMs = 120000) {
    return new Promise((resolve, reject) => {
      const t0 = performance.now();
      const iv = setInterval(() => {
        const L = liveOf();
        const settled = !S.busy && !S.buildTimer && !S.building && !(S.video && S.video.reading) && (S.built ? (S.viewerReady || (L && L.error)) : true);
        if (settled) { clearInterval(iv); resolve(); }
        else if (performance.now() - t0 > timeoutMs) { clearInterval(iv); reject(new Error("the page did not settle")); }
      }, 40);
    });
  }

  start();
  return { S, edit, view, addFiles, addKilosort, kilosortOf, listFolder, takeDrop, newSlot, renderSlots, rebuild, scheduleBuild, whenIdle, parseSlot, setVideo, clearVideo, tryLive, slotById, live,
           setQuery: (q) => { S.query = q; }, absorbFromViewer, syncAll, laneSpec, makeSlotEl, TYPES, rules: Rules };
})();
