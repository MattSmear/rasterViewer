// browser_visond: plays the midimatrix note for note on a SoundFont instrument
// (spessasynth_lib, in vendor/) while the picture scrolls under a line. It stands in for
// sonify.js, with the same functions, when data/player.json exists.
//
//  - One spike, one note, at the spike's own time. Speed is a setting of its own (data seconds
//    per second of listening); zoom does not change it.
//  - Pitch. Units are lumped into notes by ViSoND/webview.py (K-means on the similarity axis);
//    note number i plays the i-th pitch of the chosen scale from the lowest note up, from pitch
//    tables that visond.py wrote.
//  - Each track plays on its own MIDI channel with its own instrument; sniffs on one more.
//  - Lanes of events (player.json "events": blinks, gaze shifts) play one General MIDI drum note
//    each (a hand clap, a bass drum), all on channel 9, the drum channel; each lane can be switched
//    off and given another drum sound.
//  - A session with audio (the recording's own sound, traces.js) can play it along with the notes:
//    the Song setting. The audio is handed over half a second at a time, each piece starting at the
//    audio time the clock gives its first sample, at the Speed chosen (as on a tape: slower is lower
//    in pitch). The Spike notes setting switches the notes of the spikes off. The song and the spikes
//    have a volume each (Matt, 2026-12-06): the notes pass a gain of their own, the song another, and
//    both go through one more that only fades the sound in and out when playing starts and stops.
//  - A session of piano-roll lanes (player.json "rolls": the electric fish) plays each lane on its own
//    channel, with its own instrument, level and pan, each note with its own pitch, loudness and length.
//    A row whose pitch is -1 plays nothing. With "raster": false there are no units, and no note comes
//    from the spike files. The lanes' Scale control opens on each lane's own note map; choosing a scale and key
//    applies it to every lane the way Ableton Live's Scale effect does: each note moved inside its octave.
//  - The scrolling follows the original transport in sonify.js: the view moves by whole
//    columns on a fixed grid with the line at its middle, and the line moves where the view
//    cannot. Notes are handed to the instrument a little ahead of the line, each with the
//    audio time at which it is to start.
"use strict";

const VisondPlayer = (() => {
  const LOOK_S = 0.15;       // notes are handed over this far ahead of the line
  const LEAD_S = 0.08;       // from pressing play to the first sound
  const LATE_S = 0.05;       // after a stall, notes later than this are dropped, not bunched
  const SONG_LOOK_S = 1.0;   // pieces of the song are handed over this far ahead of the line
  const PROCESSOR = "vendor/spessasynth_lib/spessasynth_processor.min.js";
  const ROOTS = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  const SPEEDS = [[0.1, "1/10 of real time"], [0.2, "1/5 of real time"], [1 / 3, "1/3 of real time"],
                  [0.5, "1/2 of real time"], [1, "real time"], [2, "2 × real time"]];
  const noteName = (m) => ROOTS[m % 12] + (Math.floor(m / 12) - 1);
  // a track's name: the one player.json gives it (the label of a group of units), else its number
  const trackName = (i) => VISOND.tracks[i].name || `Track ${i + 1}`;

  // The opening settings. Matt, 2026-12-03: speed 1/5; sniffs on the Melodic Tom (program 117); ring 127
  // (the most a MIDI controller can say; he asked for 128); "a new note cuts the same note" off.
  const DEF = { speed: 0.2, vol: 0.7, scale: "Pentatonic Major", root: "C", notes: 15, low: 48,
                len: 10, ring: 127, retrig: false, cap: 350, reverb: false, sniffOn: true,
                sniffProg: 117, sniffLow: 36, songOn: false, spikesOn: true, songVol: 0.7,
                laneScale: "", laneRoot: "C" };       // piano-roll lanes: "" is each lane's own note map
  const cfg = { ...DEF, on: [], prog: [] };

  let S = null;              // { ctx, synth, master }
  let loading = null, failed = "";
  let playing = false, A = null, raf = 0, suspendTimer = 0, flushTimer = 0, frames = 0;
  let next = 0, nextSniff = 0;      // the next spike and sniff not yet handed to the instrument
  let nextEv = [];                  // the same for each lane of events
  let nextRoll = [];                // the same for each piano-roll lane
  let rollPitch = [];               // each lane's pitch for every row, under the settings
  let song = null, audioSrc = null; // the song being played (songNew), and the session's audio (Traces.audio())
  let map = null;            // pitchMap(cfg)
  let shiftCss = 0, head = null, drawn = { x: -1, shift: -1 }, rendered = "", lat = -1;

  const nTracks = () => VISOND.tracks.length;
  // MIDI channel 9 is the drum channel, so it is skipped
  const channelOf = (i) => (i < 9 ? i : i + 1);
  const sniffChannel = () => channelOf(nTracks());
  // Events (VISOND.events) play drums on the General MIDI drum channel, program 0 (the standard kit).
  const DRUM_CHANNEL = 9;
  const DRUMS = ["Acoustic Bass Drum", "Bass Drum 1", "Side Stick", "Acoustic Snare", "Hand Clap", "Electric Snare",
                 "Low Floor Tom", "Closed Hi-Hat", "High Floor Tom", "Pedal Hi-Hat", "Low Tom", "Open Hi-Hat",
                 "Low-Mid Tom", "Hi-Mid Tom", "Crash Cymbal 1", "High Tom", "Ride Cymbal 1", "Chinese Cymbal",
                 "Ride Bell", "Tambourine", "Splash Cymbal", "Cowbell", "Crash Cymbal 2", "Vibraslap",
                 "Ride Cymbal 2", "Hi Bongo", "Low Bongo", "Mute Hi Conga", "Open Hi Conga", "Low Conga",
                 "High Timbale", "Low Timbale", "High Agogo", "Low Agogo", "Cabasa", "Maracas", "Short Whistle",
                 "Long Whistle", "Short Guiro", "Long Guiro", "Claves", "Hi Wood Block", "Low Wood Block",
                 "Mute Cuica", "Open Cuica", "Mute Triangle", "Open Triangle"];      // notes 35 to 81
  const drumName = (n) => DRUMS[n - 35] || `note ${n}`;
  const evOn = (e) => `ev_${e.key}_on`, evNote = (e) => `ev_${e.key}_note`;
  // piano-roll lanes; with units too, their channels come after the tracks' and the sniffs'
  const rolls = () => VISOND.rolls || [];
  const hasUnits = () => VISOND.raster !== false;
  const rollChannel = (l) => channelOf((hasUnits() ? nTracks() + 1 : 0) + l);

  // ------------------------------------------------------------ pitch
  // The pitch of every row under settings c: unit -> note group -> that step of the scale,
  // counted from the first pitch at or above the lowest note (visond.py's rule). If the scale
  // has fewer pitches than notes asked for, fewer notes are used; if they do not fit above the
  // lowest note, the lowest note moves down. Both are reported.
  function pitchMap(c) {
    const ladder = VISOND.ladders[c.scale][c.root];
    const asked = Math.min(c.notes, VISOND.n_units);
    let k = asked, g = VISOND.groups[k], top = Math.max(...g) + 1;
    while (top > ladder.length) { k = Math.min(k - 1, ladder.length); g = VISOND.groups[k]; top = Math.max(...g) + 1; }
    let start = lowerBound(ladder, c.low), moved = false;
    if (start + top > ladder.length) { start = ladder.length - top; moved = true; }
    return { pitch: Int16Array.from(g, (i) => ladder[start + i]), notes: top, fewer: k < asked,
             moved, low: ladder[start], high: ladder[start + top - 1] };
  }
  const sniffPitch = (c, bin) => Math.min(127, Math.max(0, c.sniffLow + bin));

  // ------------------------------------------------------------ transport
  // Pure functions of an anchor and a time; the self-test runs them on a made-up clock.
  // An anchor fixes the grid of columns (column g covers ticks T0a + g dT to T0a + (g+1) dT)
  // and the clock: data time tH sounds at audio time aA, then `speed` data seconds per second.
  function makeAnchor(t0, t1, W, tH, now, speed, endTick) {
    const s = t1 - t0, dT = s * FS / W, T0a = t0 * FS, PA = (tH - t0) * FS / dT;
    return { W, s, dT, T0a, PA, tH, aA: now + LEAD_S, speed, rate: W * speed / s, k: 0,
             fresh: true, own: { t0, t1 },
             kmax: Math.max(0, Math.floor((endTick - T0a) / dT - W + 1e-6)) };
  }
  const dataTime = (a, audio) => a.tH + Math.max(0, audio - a.aA) * a.speed;
  const audioTime = (a, t) => a.aA + (t - a.tH) / a.speed;
  function position(a, heard) {
    const P = a.PA + Math.max(0, heard - a.aA) * a.rate;
    let k = Math.floor(P - a.W / 2), frac = P - a.W / 2 - k;
    if (k < 0) { k = 0; frac = 0; }
    if (k >= a.kmax) { k = a.kmax; frac = 0; }
    return { P, k, frac, col: P - k };
  }
  // Events [i, j) of a time-sorted list (times[q] * unit seconds) that start sounding within
  // LOOK_S of audio time `now` and have not been handed over.
  function due(a, now, times, i, unit) {
    const horizon = a.tH + (now + LOOK_S - a.aA) * a.speed;
    let j = i;
    while (j < times.length && times[j] * unit < horizon) j++;
    return j;
  }

  // ------------------------------------------------------------ the instrument
  // The instrument file (a SoundFont). player.json names it as one file (soundfont.url), or, for a
  // web host that limits the size of a file, as parts (soundfont.parts, a list of addresses) that
  // joined in order are the file. A page that lists parts also gives the whole file's length
  // (soundfont.bytes) and its SHA-256 (soundfont.sha256, in hex); both are checked after joining,
  // so a missing, cut or swapped part is an error and never a wrong sound. (The SHA-256 check
  // needs a secure page: https, or localhost. Without one the length check is all there is.)
  async function loadSoundFont(sf = VISOND.soundfont) {
    const urls = sf.parts || [sf.url];
    const bufs = await Promise.all(urls.map(async (u) => {
      const r = await fetch(u);
      if (!r.ok) throw new Error(`${u}: HTTP ${r.status}`);
      return r.arrayBuffer();
    }));
    let whole = bufs[0];
    if (bufs.length > 1) {
      const out = new Uint8Array(bufs.reduce((n, b) => n + b.byteLength, 0));
      let at = 0;
      for (const b of bufs) { out.set(new Uint8Array(b), at); at += b.byteLength; }
      whole = out.buffer;
    }
    if (sf.bytes && whole.byteLength !== sf.bytes)
      throw new Error(`${sf.name}: ${whole.byteLength} bytes arrived, ${sf.bytes} expected`);
    if (sf.sha256 && globalThis.crypto && crypto.subtle) {
      const hex = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", whole)),
                             (x) => x.toString(16).padStart(2, "0")).join("");
      if (hex !== sf.sha256) throw new Error(`${sf.name}: the parts do not join to the original file (SHA-256 differs)`);
    }
    return whole;
  }

  async function buildSynth(ctx) {
    await ctx.audioWorklet.addModule(PROCESSOR);
    const { WorkletSynthesizer } = await import("./vendor/spessasynth_lib/index.js");
    const synth = new WorkletSynthesizer(ctx);
    await synth.soundBankManager.addSoundBank(await loadSoundFont(), "main");
    await synth.isReady;
    return synth;
  }

  function applySettings(synth, c) {
    synth.setSystemParameter("monophonicRetrigger", c.retrig);
    synth.setSystemParameter("voiceCap", c.cap);
    synth.setSystemParameter("effectsEnabled", c.reverb);
    for (let i = 0; i <= nTracks(); i++) {
      const sniff = i === nTracks(), ch = sniff ? sniffChannel() : channelOf(i);
      synth.programChange(ch, sniff ? c.sniffProg : c.prog[i]);
      synth.controllerChange(ch, 72, c.ring);        // MIDI "release time": 64 = the instrument's own
    }
    if (!c.noRolls) rolls().forEach((r, l) => {      // each piano-roll lane: its instrument, level, pan, release
      const ch = rollChannel(l);
      synth.programChange(ch, c.rollProg[l]);
      synth.controllerChange(ch, 7, r.volume_cc);
      synth.controllerChange(ch, 10, r.pan_cc);
      synth.controllerChange(ch, 72, c.ring);
    });
    if (VISOND.events) {                             // the drum channel: the standard kit, the kit's own release
      synth.midiChannels[DRUM_CHANNEL].setDrums(true);     // (channel 9 is drums from the start; this says so)
      synth.programChange(DRUM_CHANNEL, 0);
      synth.controllerChange(DRUM_CHANNEL, 72, 64);
    }
  }

  function note(synth, ch, pitch, velocity, at, seconds) {
    synth.noteOn(ch, pitch, velocity, { time: at });
    synth.noteOff(ch, pitch, { time: at + seconds });
  }

  async function initLive() {
    // made while handling the key press or click, as browsers require for sound
    const ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: "interactive" });
    const synth = await buildSynth(ctx);
    const { spikes, master } = buildMix(ctx);
    synth.connect(spikes);
    return { ctx, synth, master, spikes };
  }

  // The gains between the sources and the speakers: spikes (the notes' volume) and master (fades in and
  // out) lead to a limiter that catches peaks when many notes coincide; the song joins at master.
  function buildMix(ctx) {
    const master = ctx.createGain(), spikes = ctx.createGain(), lim = ctx.createDynamicsCompressor();
    master.gain.value = 0; spikes.gain.value = cfg.vol;
    lim.threshold.value = -6; lim.knee.value = 6; lim.ratio.value = 20;
    lim.attack.value = 0.002; lim.release.value = 0.1;
    spikes.connect(master); master.connect(lim); lim.connect(ctx.destination);
    return { spikes, master, lim };
  }

  // ------------------------------------------------------------ the song
  // The session's audio, played along with the notes. Pure in what it is given (a context, the anchor,
  // a source of samples), so the self-test runs it on an offline context.
  const spikePlays = (c, track) => c.spikesOn && c.on[track];

  function songNew(ctx, dest, tData, fs) {
    const bus = ctx.createGain();
    bus.connect(dest);
    return { bus, pos: Math.max(0, Math.floor(tData * fs)), sources: [] };
  }
  function songEnd(ctx, sg) {            // a quick fade, then everything of it stops
    if (!sg) return;
    sg.bus.gain.cancelScheduledValues(ctx.currentTime);
    sg.bus.gain.setTargetAtTime(0, ctx.currentTime, 0.004);
    setTimeout(() => { for (const s of sg.sources) { try { s.stop(); } catch (e) { /* already ended */ } } sg.bus.disconnect(); }, 80);
  }
  // Hands over the half seconds of the song that start within SONG_LOOK_S of audio time `now`, each to
  // start at the audio time the anchor a gives its first sample, at playback rate a.speed. src is
  // { fs, n, window(lo, hi), prefetch(lo, hi) }; a half second whose samples have not arrived is tried
  // again at the next call, one that is wholly in the past (after a stall) is left out, one that is
  // partly past starts from where the line is.
  function songSchedule(ctx, sg, a, src, now) {
    const CH = Math.round(src.fs / 2);
    for (let n = 0; n < 4 && sg.pos < src.n; n++) {
      const lo = sg.pos, hi = Math.min(src.n, lo + CH), at = audioTime(a, lo / src.fs);
      if (at > now + SONG_LOOK_S) break;
      if (at + (hi - lo) / src.fs / a.speed < now) { sg.pos = hi; continue; }
      const w = src.window(lo, hi);
      if (!w) break;
      const buf = ctx.createBuffer(1, hi - lo, src.fs), ch = buf.getChannelData(0);
      for (let i = 0; i < w.length; i++) ch[i] = w[i] / 32768;
      const s = ctx.createBufferSource();
      s.buffer = buf; s.playbackRate.value = a.speed; s.connect(sg.bus);
      let when = at, offset = 0;
      if (at < now + 0.01) { when = now + 0.01; offset = (when - at) * a.speed; }
      if (offset < buf.duration) {
        s.start(when, offset);
        sg.sources.push(s);
        s.onended = () => { const i = sg.sources.indexOf(s); if (i >= 0) sg.sources.splice(i, 1); };
      }
      sg.pos = hi;
    }
    src.prefetch(sg.pos, sg.pos + 3 * CH);
  }

  const audioOf = () => audioSrc || (audioSrc = typeof Traces !== "undefined" && Traces.audio ? Traces.audio() : null);
  const songWanted = () => !!(cfg.songOn && VISOND.audio && audioOf());
  // (re)start the song from data time tData on the current anchor, or end it when it is not wanted
  function songRestart(tData) {
    if (S && song) songEnd(S.ctx, song);
    song = S && A && songWanted() ? songNew(S.ctx, S.master, tData, audioOf().fs) : null;
    if (song) song.bus.gain.value = cfg.songVol;
  }

  // The pitch of every row of lane r under settings c: its own note map's, or the chosen scale and key applied
  // as Live's Scale effect does (webview.py lane_pitches is the same rule; the self-test compares the two).
  function lanePitches(r, c) {
    const map = c.laneScale && VISOND.scale_maps[c.laneScale];
    if (!map) return r.pitch;
    const root = ROOTS.indexOf(c.laneRoot);
    return Array.from({ length: r.n_rows }, (_, row) => {
      const incoming = row + 1 + r.shift, above = ((incoming - root) % 12 + 12) % 12;
      return incoming - above + map[above];
    });
  }

  // The notes of the piano-roll lanes that are due: pure in what it is given, so the self-test runs it
  // on a made-up clock. idx[l] is lane l's next note not handed over, and is moved on; emit(lane, pitch,
  // velocity, audio time, seconds) takes each note. A switched-off lane and a silent row hand over nothing.
  function dueRolls(a, now, list, idx, on, emit, pitches = list.map((r) => r.pitch)) {
    for (let l = 0; l < list.length; l++) {
      const r = list[l], last = due(a, now, r.times_s, idx[l], 1);
      for (let q = idx[l]; q < last; q++) {
        const at = audioTime(a, r.times_s[q]), pitch = pitches[l][r.rows[q]];
        if (on[l] && pitch >= 0 && at >= now - LATE_S) emit(l, pitch, r.velocity[q], at, r.dur_ms[q] / 1000 / a.speed);
      }
      idx[l] = last;
    }
  }

  // ------------------------------------------------------------ playing
  function anchor(tH) {
    A = makeAnchor(state.t0, state.t1, layout.W, tH, S.ctx.currentTime, cfg.speed, TE * FS);
    next = lowerBound(ticks, Math.ceil(tH * FS));
    nextSniff = VISOND.sniff ? lowerBound(VISOND.sniff.times_s, tH) : 0;
    nextEv = (VISOND.events || []).map((e) => lowerBound(e.times_s, tH));
    nextRoll = rolls().map((r) => lowerBound(r.times_s, tH));
    songRestart(tH);
  }
  const mine = () => A && state.t0 === A.own.t0 && state.t1 === A.own.t1 && layout.W === A.W;
  const grid = () => (playing && mine() && !A.fresh ? { T0: A.T0a, dT: A.dT, j0: A.k } : null);

  function schedule() {
    const { ctx, synth } = S, now = ctx.currentTime;
    const end = due(A, now, ticks, next, 1 / FS), seconds = cfg.len / 1000 / A.speed;
    for (let q = hasUnits() ? next : end; q < end; q++) {
      const row = rows[q], tr = VISOND.row_track[row], at = audioTime(A, ticks[q] / FS);
      if (spikePlays(cfg, tr) && at >= now - LATE_S) note(synth, channelOf(tr), map.pitch[row], VISOND.velocity, at, seconds);
    }
    next = end;
    dueRolls(A, now, rolls(), nextRoll, cfg.rollOn, (l, pitch, velocity, at, secs) => note(synth, rollChannel(l), pitch, velocity, at, secs), rollPitch);
    const evs = VISOND.events || [];
    for (let l = 0; l < evs.length; l++) {          // blinks, gaze shifts: one drum note each, at its time
      const e = evs[l], last = due(A, now, e.times_s, nextEv[l], 1);
      for (let q = nextEv[l]; q < last; q++) {
        const at = audioTime(A, e.times_s[q]);
        if (cfg[evOn(e)] && at >= now - LATE_S) note(synth, DRUM_CHANNEL, cfg[evNote(e)], e.velocity, at, e.note_ms / 1000 / A.speed);
      }
      nextEv[l] = last;
    }
    const sn = VISOND.sniff;
    if (!sn) return;
    const send = due(A, now, sn.times_s, nextSniff, 1);
    for (let q = nextSniff; q < send; q++) {
      const at = audioTime(A, sn.times_s[q]);
      if (cfg.sniffOn && at >= now - LATE_S)
        note(synth, sniffChannel(), sniffPitch(cfg, sn.bins[q]), sn.velocity, at, sn.note_ms / 1000 / A.speed);
    }
    nextSniff = send;
  }

  function shiftCanvases() {
    const c = document.getElementById("gl");
    c.style.transform = shiftCss ? `translateX(${-shiftCss}px)` : "";
    c.style.clipPath = shiftCss ? `inset(0 0 0 ${shiftCss}px)` : "";
  }

  function tick() {
    if (!playing) return;
    raf = requestAnimationFrame(tick);
    const ctx = S.ctx;
    // the view was moved or zoomed: go on from its middle. Only the speed changed: from here.
    if (!mine()) anchor(0.5 * (state.t0 + state.t1));
    else if (cfg.speed !== A.speed) anchor(dataTime(A, ctx.currentTime));
    const l = ctx.outputLatency || ctx.baseLatency || 0;
    lat = lat < 0 ? l : lat + 0.05 * (l - lat);
    const heard = ctx.currentTime - lat, tNow = dataTime(A, heard), p = position(A, heard);
    if (tNow >= TE) { stop(); return; }
    const cellCss = state.block / layout.dpr;
    shiftCss = Math.floor(p.frac * state.block) / layout.dpr;
    head = { x: layout.x + (p.col - p.frac) * cellCss, t: tNow };
    VideoPanel.follow(tNow, cfg.speed);        // the video (if the session has one) plays on the playhead
    shiftCanvases();
    if (p.k !== A.k || A.fresh) {
      A.k = p.k; A.fresh = false;
      state.t0 = (A.T0a + p.k * A.dT) / FS; state.t1 = state.t0 + A.s;
      clampView();
      A.own = { t0: state.t0, t1: state.t1 };
      render();
    } else if (rendered !== viewKey()) render();
    else if (shiftCss !== drawn.shift || Math.abs(head.x - drawn.x) > 0.3) { drawOverlay(); Traces.draw(); }
    schedule();
    if (song) songSchedule(ctx, song, A, audioOf(), ctx.currentTime);
    if (frames++ % 15 === 0) { updateStatus(); showNow(); }
  }

  function afterRender() { rendered = viewKey(); }

  async function start() {
    if (playing || loading) return;
    failed = "";
    try {
      if (!S) {
        loading = initLive(); syncUI(); updateStatus();
        S = await loading; loading = null;
      }
      clearTimeout(suspendTimer); clearTimeout(flushTimer);
      await S.ctx.resume();
    } catch (err) {
      loading = null; failed = err.message; console.error("sound:", err); syncUI(); updateStatus();
      return;
    }
    applySettings(S.synth, cfg);
    map = pitchMap(cfg);
    const tStart = state.t0 <= TS ? state.t0 : 0.5 * (state.t0 + state.t1);
    if (songWanted()) {            // the first half second of the song has to be here when the line starts
      const au = audioOf(), lo = Math.floor(tStart * au.fs), CH = Math.round(au.fs / 2);
      for (let i = 0; i < 80 && !au.window(lo, lo + CH) && !au.failed; i++) await new Promise((r) => setTimeout(r, 25));
    }
    playing = true; lat = -1; frames = 0;
    anchor(tStart);
    S.master.gain.cancelScheduledValues(S.ctx.currentTime);
    S.master.gain.setTargetAtTime(1, S.ctx.currentTime, 0.02);
    S.spikes.gain.value = cfg.vol;
    syncUI();
    raf = requestAnimationFrame(tick);
  }

  function stop() {
    if (!playing) return;
    playing = false; cancelAnimationFrame(raf);
    const now = S.ctx.currentTime;
    S.master.gain.cancelScheduledValues(now); S.master.gain.setTargetAtTime(0, now, 0.03);
    S.synth.stopAll(true);
    songEnd(S.ctx, song); song = null;
    // notes already handed over start within LOOK_S: silence them too, then rest the audio
    flushTimer = setTimeout(() => { if (!playing) S.synth.stopAll(true); }, (LOOK_S + 0.1) * 1000);
    suspendTimer = setTimeout(() => { if (!playing) S.ctx.suspend(); }, 700);
    shiftCss = 0; head = null; A = null;
    VideoPanel.unfollow();
    shiftCanvases(); syncUI(); showNow(); requestRender();
  }
  const toggle = () => (playing ? stop() : start());

  // ------------------------------------------------------------ drawing, status
  function drawHead(ctx) {
    if (!playing || !head) return;
    drawn = { x: head.x, shift: shiftCss };
    const { y: py, h: ph, x: px, w: pw } = layout;
    ctx.save();
    ctx.strokeStyle = THEME.head; ctx.fillStyle = THEME.strong; ctx.lineWidth = 1.5;
    // the line runs from the top of the lanes (they are above the units) to under the units
    ctx.beginPath(); ctx.moveTo(head.x, layout.traceH ? layout.traceY : py - 5); ctx.lineTo(head.x, py + ph + 5); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(head.x - 5, py - 9); ctx.lineTo(head.x + 5, py - 9); ctx.lineTo(head.x, py - 2);
    ctx.closePath(); ctx.fill();
    ctx.restore();       // (no mark on the overview strip: a ViSoND session has none)
  }

  const speedText = () => (SPEEDS.find(([v]) => Math.abs(v - cfg.speed) < 1e-3) || [0, `${cfg.speed} × real time`])[1];
  function status() {
    if (loading) return ` · loading instruments (${VISOND.soundfont.name})`;
    if (failed) return ` · sound could not start: ${failed}`;
    if (!playing) return "";
    const au = cfg.songOn && VISOND.audio ? audioOf() : null;
    return ` · playing at ${speedText()} · ${S.synth.voiceCount} sounds now` +
      (song ? " · song" : "") + (au && au.failed ? ` · song audio could not load: ${au.failed}` : "");
  }
  function showNow() {
    const el = document.getElementById("vnow");
    if (!el) return;
    const m = pitchMap(cfg);
    el.textContent = `${m.notes} notes, ${noteName(m.low)} to ${noteName(m.high)}` +
      (m.fewer ? " (this scale has no more pitches)" : "") +
      (m.moved ? " (lowest note moved down so they fit)" : "") +
      (playing ? ` · sounds playing now: ${S.synth.voiceCount} of at most ${cfg.cap}` : "");
  }

  // ------------------------------------------------------------ controls
  function changed() {
    if (S && playing && cfg.songOn !== !!song) songRestart(dataTime(A, S.ctx.currentTime));
    if (S) applySettings(S.synth, cfg);
    if (S) S.spikes.gain.setTargetAtTime(cfg.vol, S.ctx.currentTime, 0.02);
    if (S && song) song.bus.gain.setTargetAtTime(cfg.songVol, S.ctx.currentTime, 0.02);
    map = pitchMap(cfg);
    rollPitch = rolls().map((r) => lanePitches(r, cfg));
    showNow(); scheduleHash();
  }

  function syncUI() {
    const key = document.querySelector('#vsound [data-key="laneRoot"]');
    if (key) key.disabled = !cfg.laneScale;          // each lane's own map has no one key
    const b = document.getElementById("sonify");
    if (!b) return;
    b.textContent = loading ? "Loading…" : playing ? "Stop" : "Play";
    for (const el of document.querySelectorAll("#vsound [data-key], #bar [data-key]")) {
      const key = el.dataset.key, i = el.dataset.i;
      const v = i === undefined ? cfg[key] : cfg[key][+i];
      if (el.type === "checkbox") el.checked = !!v;
      else el.value = key === "speed" ? String(SPEEDS.reduce((a, s) => Math.abs(s[0] - v) < Math.abs(a - v) ? s[0] : a, SPEEDS[0][0])) : String(v);
    }
    showNow();
  }

  function setup() {
    cfg.on = Array(nTracks()).fill(true);
    cfg.prog = Array.from({ length: nTracks() }, (_, i) => VISOND.tracks[i].program ?? 0);     // the session may open a track on another instrument
    cfg.notes = VISOND.default_notes;
    cfg.len = VISOND.note_ms;
    for (const e of VISOND.events || []) { cfg[evOn(e)] = true; cfg[evNote(e)] = e.drum_note; }
    cfg.rollOn = rolls().map(() => true);
    cfg.rollProg = rolls().map((r) => r.program);
    cfg.ring = VISOND.ring ?? DEF.ring;                  // a session may open on another release
    readSettings(pendingHash);
    rollPitch = rolls().map((r) => lanePitches(r, cfg));

    const btn = document.getElementById("sonify");
    btn.title = `Play the midimatrix: the picture scrolls under a line and each ${hasUnits() ? "spike" : "pulse"} plays a note (S or space)`;
    btn.addEventListener("click", () => { btn.blur(); toggle(); });
    const gear = document.createElement("button");
    gear.textContent = "Sound settings";
    btn.after(gear);
    const panel = document.createElement("div");
    panel.id = "vsound";
    document.body.appendChild(panel);
    gear.addEventListener("click", () => {
      gear.blur();
      panel.style.display = panel.style.display === "block" ? "none" : "block";
    });
    // open when the page opens (Matt, 2026-12-03); the button closes and opens it. In a narrow window it
    // would cover the picture, so there it starts closed.
    panel.style.display = compactView() ? "none" : "block";

    const row = (label, ...els) => {
      const r = document.createElement("div"); r.className = "vrow";
      const l = document.createElement("span"); l.textContent = label; r.appendChild(l);
      els.forEach((e) => r.appendChild(e)); panel.appendChild(r); return r;
    };
    const head2 = (text) => { const h = document.createElement("b"); h.textContent = text; panel.appendChild(h); };
    const bind = (el, key, i, read) => {
      el.dataset.key = key; if (i !== undefined) el.dataset.i = i;
      el.addEventListener(el.type === "range" ? "input" : "change", () => {
        const v = read(el);
        if (v !== null) { if (i === undefined) cfg[key] = v; else cfg[key][i] = v; }
        if (el.type !== "range") el.blur();
        changed(); syncUI();
      });
      return el;
    };
    const select = (entries, key, i, read) => {
      const s = document.createElement("select");
      for (const [v, t] of entries) { const o = document.createElement("option"); o.value = v; o.textContent = t; s.appendChild(o); }
      return bind(s, key, i, read);
    };
    const number = (key, lo, hi, step) => {
      const n = document.createElement("input"); n.type = "number"; n.min = lo; n.max = hi; n.step = step;
      return bind(n, key, undefined, (e) => { const x = parseFloat(e.value); return Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : null; });
    };
    const range = (key, lo, hi, step) => {
      const n = document.createElement("input"); n.type = "range"; n.min = lo; n.max = hi; n.step = step;
      return bind(n, key, undefined, (e) => +e.value);
    };
    const box = (key, i) => {
      const c = document.createElement("input"); c.type = "checkbox";
      return bind(c, key, i, (e) => e.checked);
    };
    const instruments = VISOND.soundfont.presets.map(([p, n]) => [p, n]);

    // Speed: in the bar next to Play, where it is in reach while playing. It takes effect at once.
    const speed = document.createElement("label");
    speed.title = "How fast the picture scrolls and the notes play, compared with real time. Changes at once, while playing.";
    speed.append("Speed ", select(SPEEDS, "speed", undefined, (e) => +e.value));
    gear.after(speed);

    head2("Playing");
    if (VISOND.audio) {              // a session with audio: its own sound can play, and the spikes' notes can be switched off; each has a volume
      row("Song (the recording's own sound)", box("songOn"));
      row("Song volume", range("songVol", 0, 1.5, 0.05));
      row("Spike notes", box("spikesOn"));
      row("Spike volume", range("vol", 0, 1.5, 0.05));
    } else {
      row("Volume", range("vol", 0, 1.5, 0.05));
    }
    if (rolls().length) {
      head2("Pitch");
      row("Scale", select([["", "Each lane's own note map"], ...Object.keys(VISOND.scale_maps).map((s) => [s, s])], "laneScale", undefined, (e) => e.value));
      row("Key", select(ROOTS.map((r) => [r, r]), "laneRoot", undefined, (e) => e.value));
      head2("Lanes");
      rolls().forEach((r, l) => row(r.label, box("rollOn", l), select(instruments, "rollProg", l, (e) => +e.value)));
    }
    if (hasUnits()) {
    head2("Pitch");
    row("Scale", select(Object.keys(VISOND.ladders).map((s) => [s, s]), "scale", undefined, (e) => e.value));
    row("Key", select(ROOTS.map((r) => [r, r]), "root", undefined, (e) => e.value));
    row("Notes", number("notes", 1, VISOND.n_units, 1));
    row("Lowest note", select(Array.from({ length: 85 }, (_, i) => [i + 12, noteName(i + 12)]), "low", undefined, (e) => +e.value));
    const now = document.createElement("div"); now.id = "vnow"; panel.appendChild(now);
    head2("Spikes");
    for (let i = 0; i < nTracks(); i++)
      row(`${trackName(i)} (${VISOND.tracks[i].units} units)`, box("on", i), select(instruments, "prog", i, (e) => +e.value));
    }
    if (VISOND.events) {
      head2("Drums");
      const drums = Array.from({ length: 47 }, (_, i) => [i + 35, DRUMS[i]]);
      for (const e of VISOND.events) row(e.label, box(evOn(e)), select(drums, evNote(e), undefined, (x) => +x.value));
    }
    if (VISOND.sniff) {
      head2("Sniffs");
      row("Instrument", box("sniffOn"), select(instruments, "sniffProg", undefined, (e) => +e.value));
      row("Lowest note", select(Array.from({ length: 85 }, (_, i) => [i + 12, noteName(i + 12)]), "sniffLow", undefined, (e) => +e.value));
    }
    head2("Notes and ringing");
    if (hasUnits()) row("Note length (ms of recording)", number("len", 1, 2000, 1));     // a lane's notes carry their own
    row("Ring (64 = instrument's own)", range("ring", 0, 127, 1));
    row("A new note cuts the same note", box("retrig"));
    row("Most sounds at once", number("cap", 16, 2000, 1));
    row("Reverb", box("reverb"));

    document.addEventListener("visibilitychange", () => { if (document.hidden) stop(); });
    map = pitchMap(cfg);
    syncUI();
  }

  // ------------------------------------------------------------ the address
  const KEYS = ["speed", "vol", "scale", "root", "notes", "low", "len", "ring", "retrig", "cap",
                "reverb", "sniffOn", "sniffProg", "sniffLow", "songOn", "spikesOn", "songVol"];
  let pendingHash = null;
  function toHash(p) {
    for (const k of KEYS) p.set("v" + k, typeof cfg[k] === "boolean" ? +cfg[k] : cfg[k]);
    for (const e of VISOND.events || []) { p.set("v" + evOn(e), +cfg[evOn(e)]); p.set("v" + evNote(e), cfg[evNote(e)]); }
    p.set("von", cfg.on.map((x) => +x).join(""));
    p.set("vprog", cfg.prog.join("."));
    if (rolls().length) {
      p.set("vrollOn", cfg.rollOn.map((x) => +x).join("")); p.set("vrollProg", cfg.rollProg.join("."));
      p.set("vlaneScale", cfg.laneScale); p.set("vlaneRoot", cfg.laneRoot);
    }
  }
  function fromHash(p) { pendingHash = p; }     // read in setup(), once the session's defaults are set
  function readSettings(p) {
    if (!p) return;
    const num = (k, lo, hi) => { const x = parseFloat(p.get("v" + k)); if (x >= lo && x <= hi) cfg[k] = x; };
    num("speed", 0.01, 10); num("vol", 0, 1.5); num("songVol", 0, 1.5); num("notes", 1, VISOND.n_units); num("low", 12, 96);
    num("len", 1, 2000); num("ring", 0, 127); num("cap", 16, 2000); num("sniffProg", 0, 127);
    num("sniffLow", 12, 96);
    if (Object.hasOwn(VISOND.ladders, p.get("vscale") || "")) cfg.scale = p.get("vscale");
    if (ROOTS.includes(p.get("vroot"))) cfg.root = p.get("vroot");
    for (const k of ["retrig", "reverb", "sniffOn", "songOn", "spikesOn"]) if (p.has("v" + k)) cfg[k] = p.get("v" + k) === "1";
    for (const e of VISOND.events || []) {
      if (p.has("v" + evOn(e))) cfg[evOn(e)] = p.get("v" + evOn(e)) === "1";
      const x = parseFloat(p.get("v" + evNote(e))); if (Number.isInteger(x) && x >= 35 && x <= 81) cfg[evNote(e)] = x;
    }
    const on = p.get("von") || "";
    if (on.length === cfg.on.length) cfg.on = [...on].map((c) => c === "1");
    const pr = (p.get("vprog") || "").split(".").map(Number);
    if (pr.length === cfg.prog.length && pr.every((x) => x >= 0 && x < 128)) cfg.prog = pr;
    if (rolls().length && Object.hasOwn(VISOND.scale_maps, p.get("vlaneScale") || "")) cfg.laneScale = p.get("vlaneScale");
    if (ROOTS.includes(p.get("vlaneRoot"))) cfg.laneRoot = p.get("vlaneRoot");
    const ron = p.get("vrollOn") || "";
    if (rolls().length && ron.length === cfg.rollOn.length) cfg.rollOn = [...ron].map((c) => c === "1");
    const rpr = (p.get("vrollProg") || "").split(".").map(Number);
    if (rolls().length && p.has("vrollProg") && rpr.length === cfg.rollProg.length && rpr.every((x) => x >= 0 && x < 128)) cfg.rollProg = rpr;
  }

  // ------------------------------------------------------------ self-test (?sonifytest=1)
  // Plays nothing aloud: audio is rendered into memory.
  async function test() {
    const checks = [], ok = (name, pass, detail = "") => checks.push({ name, pass: !!pass, detail: String(detail) });
    const n = VISOND.n_units;
    let sorted = true;
    for (let i = 1; i < ticks.length; i++) if (ticks[i] < ticks[i - 1]) sorted = false;
    ok("spikes are in time order", sorted, ticks.length);
    ok("a track for every row", VISOND.row_track.length === n && N === n, `${N} rows`);

    for (const c of VISOND.checks) {
      const m = pitchMap({ ...cfg, scale: c.scale, root: c.root, notes: c.notes, low: c.low });
      ok(`pitches equal visond.py's: ${c.scale}, ${c.root}, ${c.notes} notes from ${c.low}`,
         !m.moved && !m.fewer && c.pitch_by_row.every((p, r) => m.pitch[r] === p));
    }
    {
      let bad = 0, tried = 0;
      for (const scale of Object.keys(VISOND.ladders)) for (const notes of [1, 7, 15, n]) for (const low of [12, 48, 96]) {
        const m = pitchMap({ ...cfg, scale, root: "A", notes, low });
        tried++;
        if (m.pitch.length !== n || [...m.pitch].some((p) => !(p >= 0 && p <= 127))) bad++;
        for (let r = 1; r < n; r++)       // (tracks that are not bands of the similarity axis: within a track)
          if (VISOND.pitch_order !== "none" && m.pitch[r] > m.pitch[r - 1] && (VISOND.pitch_order !== "track" || VISOND.row_track[r] === VISOND.row_track[r - 1])) { bad++; break; }
      }
      ok(`every scale and note count: pitches 0 to 127${VISOND.pitch_order === "none" ? " (the rows are in no pitch order: units sorted by number)" : ", never rising down the picture" + (VISOND.pitch_order === "track" ? " (within each track)" : "")}`,
         bad === 0, `${bad} of ${tried} bad`);
    }

    const sim = (name, t0, span, W, speed, stalls) => {
      const a = makeAnchor(t0, t0 + span, W, t0 + span / 2, 0, speed, TE * FS);
      const seen = new Map(), bad = [];
      let i = lowerBound(ticks, Math.ceil(a.tH * FS)), first = i, t = 0;
      const until = Math.min(a.tH + 4, TE - 0.5), stopAt = audioTime(a, until);
      for (let s = 0; t < stopAt; s++) {
        t += stalls && s % 97 === 50 ? 0.1 : 1 / 60;
        const j = due(a, t, ticks, i, 1 / FS);
        for (let q = i; q < j; q++) {
          const at = audioTime(a, ticks[q] / FS);
          if (seen.has(q)) bad.push("twice");
          if (at < t - 1e-9 && q !== first) bad.push(`late by ${t - at}`);
          const p = position(a, at);
          if (Math.abs(Math.floor(p.P + 1e-6) - Math.floor((ticks[q] - a.T0a) / a.dT + 1e-6)) > 0) bad.push("line elsewhere");
          seen.set(q, at);
        }
        i = j;
      }
      const last = lowerBound(ticks, Math.ceil(until * FS));
      let missing = 0;
      for (let q = first; q < last; q++) if (!seen.has(q)) missing++;
      ok(`timing: ${name}`, !bad.length && !missing && seen.size >= last - first && last > first,
         `${seen.size} notes, ${missing} missing` + (bad.length ? "; " + bad.slice(0, 3).join(", ") : ""));
    };
    sim("3 s window at 1/3 speed", TS + 20, 3, 700, 1 / 3, false);
    sim("the same with stalled frames", TS + 20, 3, 700, 1 / 3, true);
    sim("whole session at real time", TS, TE - TS, 700, 1, false);

    // the song (the session's audio), on an offline context: nothing is played aloud
    {
      ok("spike notes: sounded only when both the Spike notes box and the track's box are on",
         spikePlays({ spikesOn: true, on: [true, false] }, 0) && !spikePlays({ spikesOn: true, on: [true, false] }, 1) &&
         !spikePlays({ spikesOn: false, on: [true, true] }, 0), "");
      const fs = 30000, sr = 44100;
      const fake = (fn, nSamples) => ({ fs, n: nSamples, window: (lo, hi) => Int16Array.from({ length: hi - lo }, (_, i) => fn(lo + i)), prefetch: () => {} });
      const play = async (speed, fn, seconds) => {            // the song under an anchor at data time 0, rendered
        const oc = new OfflineAudioContext(1, Math.round(seconds * sr), sr);
        const a = makeAnchor(0, 1, 100, 0, 0.01337, speed, 1e9), sg = songNew(oc, oc.destination, 0, fs);    // (the clock at 0.01337 s: the pieces then meet between output samples, as they do live)
        const src = fake(fn, 20 * fs);
        for (let now = 0; now < seconds; now += 1 / 60) songSchedule(oc, sg, a, src, now);
        return { x: (await oc.startRendering()).getChannelData(0), a };
      };
      // 1. no gap or overlap where one half second ends and the next begins: a steady value stays steady
      const gaps = [];
      for (const speed of [0.2, 1, 2]) {
        const { x, a } = await play(speed, () => 16384, 3);
        let lo = Infinity, hi = -Infinity;
        for (let i = Math.round((a.aA + 0.2) * sr); i < Math.round(2.8 * sr); i++) { lo = Math.min(lo, x[i]); hi = Math.max(hi, x[i]); }
        gaps.push({ speed, lo: +lo.toFixed(3), hi: +hi.toFixed(3) });
      }
      ok("song: half seconds of the audio join without a gap or an overlap, at 1/5, 1 and 2 times real time (a steady 0.5 stays 0.5 to 0.02)",
         gaps.every((g) => g.lo > 0.48 && g.hi < 0.52), JSON.stringify(gaps));
      // 2. a click in the audio is heard at the audio time the anchor gives it, and nothing sounds before the line starts
      const clicks = [];
      for (const [speed, kClick] of [[0.2, 12000], [1, 45000], [2, 90000]]) {
        const { x, a } = await play(speed, (i) => (i === kClick ? 30000 : 0), 4);
        let pk = 0, at = 0, early = 0;
        for (let i = 0; i < x.length; i++) { if (Math.abs(x[i]) > pk) { pk = Math.abs(x[i]); at = i / sr; } if (i / sr < a.aA - 0.002) early = Math.max(early, Math.abs(x[i])); }
        const want = audioTime(a, kClick / fs);
        clicks.push({ speed, heardAt: +at.toFixed(4), wantAt: +want.toFixed(4), msOff: +(1000 * (at - want)).toFixed(2), early: +early.toFixed(4) });
      }
      ok("song: a click in the audio is heard within 2 ms of the audio time the anchor gives it, at three speeds, and nothing before the line starts",
         clicks.every((c) => Math.abs(c.msOff) <= 2 && c.early < 1e-3), JSON.stringify(clicks));
      // 3. a piece of the audio that is late is started from where the line is, and one that is wholly past is left out
      {
        const oc = new OfflineAudioContext(1, sr * 2, sr), a = makeAnchor(0, 1, 100, 0, 0, 1, 1e9), sg = songNew(oc, oc.destination, 0, fs);
        const src = fake(() => 16384, 20 * fs);
        songSchedule(oc, sg, a, src, 0.9);        // the clock is at 0.9 s, the audio should have been going since 0.08: 0.5 s of it is wholly past
        const firstPos = sg.pos;
        const x = (await oc.startRendering()).getChannelData(0);
        const pre = Math.max(...Array.from(x.slice(0, Math.round(0.89 * sr)), Math.abs));
        let during = 0; for (let i = Math.round(0.95 * sr); i < Math.round(1.4 * sr); i++) during = Math.max(during, Math.abs(x[i]));
        ok("song: after a stall, what is wholly in the past is left out and nothing starts before the clock", firstPos > 0 && pre < 1e-3 && during > 0.4,
           `next sample ${firstPos}, before the clock ${pre.toFixed(4)}, after ${during.toFixed(3)}`);
      }
    }

    // the two volumes: the notes' gain and the song's gain do not touch each other
    {
      const sr = 44100, secs = 2.5;
      const level = async (spikeGain, songGain) => {
        const oc = new OfflineAudioContext(1, Math.round(secs * sr), sr), mix = buildMix(oc);
        const k = oc.createConstantSource(); k.offset.value = 0.1; k.connect(mix.spikes); k.start();   // stands in for the notes
        mix.master.gain.value = 1; mix.spikes.gain.value = spikeGain;
        const a = makeAnchor(0, 1, 100, 0, 0, 1, 1e9), sg = songNew(oc, mix.master, 0, 30000);
        sg.bus.gain.value = songGain;
        const src = { fs: 30000, n: 20 * 30000, window: (lo, hi) => new Int16Array(hi - lo).fill(3277), prefetch: () => {} };   // 0.1
        for (let now = 0; now < secs; now += 1 / 60) songSchedule(oc, sg, a, src, now);
        const x = (await oc.startRendering()).getChannelData(0);
        let m = 0; for (let i = Math.round(1.0 * sr); i < Math.round(2.0 * sr); i++) m += x[i];
        return m / sr;
      };
      const both = await level(1, 1), spikesOnly = await level(1, 0), songOnly = await level(0, 1);
      const half = await level(0.5, 1), halfSong = await level(1, 0.5), none = await level(0, 0);
      const near = (a, b) => Math.abs(a - b) <= 0.02 * Math.abs(b) + 1e-5;
      ok("volumes: the notes' and the song's volume are separate: each alone, both, half of either, and neither",
         spikesOnly > 0.01 && songOnly > 0.01 && near(both, spikesOnly + songOnly) && near(half, 0.5 * spikesOnly + songOnly) &&
         near(halfSong, spikesOnly + 0.5 * songOnly) && Math.abs(none) < 1e-4,
         JSON.stringify({ spikesOnly, songOnly, both, half, halfSong, none }));
    }

    // an instrument file given in parts: joined in order it is the file, and a wrong part is refused
    {
      const bytes = Uint8Array.from({ length: 100003 }, (_, i) => (i * 7919 + (i >> 5)) & 255);
      const hex = async (u8) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", u8)), (x) => x.toString(16).padStart(2, "0")).join("");
      const cuts = [0, 40000, 70001, 100003], urls = [];
      for (let i = 0; i < 3; i++) urls.push(URL.createObjectURL(new Blob([bytes.slice(cuts[i], cuts[i + 1])])));
      const sf = { name: "made-up", parts: urls, bytes: bytes.length, sha256: await hex(bytes) };
      const fails = async (s) => { try { await loadSoundFont(s); return false; } catch (e) { return true; } };
      let same = false;
      try { same = (await hex(new Uint8Array(await loadSoundFont(sf)))) === sf.sha256; } catch (e) { same = false; }
      ok("instrument in parts: the parts join to the original bytes", same);
      const wrong = await fails({ ...sf, sha256: "0".repeat(64) }), short = await fails({ ...sf, bytes: bytes.length + 1 });
      const swapped = await fails({ ...sf, parts: [urls[1], urls[0], urls[2]] }), gone = await fails({ ...sf, parts: [urls[0], "no-such-part"] });
      ok("instrument in parts: a wrong fingerprint, wrong length, swapped parts or a missing part is refused", wrong && short && swapped && gone,
         `fingerprint ${wrong}, length ${short}, swapped ${swapped}, missing ${gone}`);
      urls.forEach((u) => URL.revokeObjectURL(u));
    }

    // the instrument, rendered into memory
    const sr = 44100;
    const render_ = async (seconds, c, notes, after) => {
      const oc = new OfflineAudioContext(2, Math.round(seconds * sr), sr);
      const synth = await buildSynth(oc);
      synth.connect(oc.destination);
      applySettings(synth, c);
      if (after) after(synth);
      for (const [ch, pitch, at, len] of notes) note(synth, ch, pitch, 100, at, len);
      await synth.getSnapshot();                  // everything sent has reached the instrument
      return (await oc.startRendering()).getChannelData(0);
    };
    try {
      // one render: three timed notes; then the same note struck 30 times, 40 ms apart, on a
      // channel that does not cut it (3.0 s on) and on one that does (6.0 s on)
      const dry = { ...cfg, reverb: false, retrig: false, ring: 64, cap: 350, prog: cfg.prog.map(() => 0), sniffProg: 118, noRolls: true };
      const at = [0.5, 1.3, 2.1];
      const struck = (ch, t0) => Array.from({ length: 30 }, (_, i) => [ch, 64, t0 + 0.04 * i, 0.01]);
      const x = await render_(7.6, dry,
        [[0, 60, at[0], 0.01], [0, 72, at[1], 0.01], [sniffChannel(), 48, at[2], 0.01], ...struck(0, 3.0), ...struck(1, 6.0)],
        (synth) => { synth.programChange(1, 0); synth.midiChannels[1].setSystemParameter("monophonicRetrigger", true); });   // (channel 1: the same piano, whatever the session has there)
      const peak = (a, b) => { let m = 0; for (let i = Math.round(a * sr); i < Math.round(b * sr); i++) m = Math.max(m, Math.abs(x[i])); return m; };
      ok("instrument: silent before the first note", peak(0, 0.499) < 1e-4, peak(0, 0.499).toExponential(1));
      const onset = (t, thr) => { for (let i = Math.round((t - 0.001) * sr); i < x.length; i++) if (Math.abs(x[i]) > thr) return i / sr; return Infinity; };
      const d0 = onset(at[0], 1e-3) - at[0];
      ok("instrument: the first piano note starts on time", d0 > -0.001 && d0 < 0.02, `${(1000 * d0).toFixed(1)} ms after`);
      for (const [name, t] of [["second piano note", at[1]], ["drum note", at[2]]]) {
        const before = peak(t - 0.03, t - 0.001), after = peak(t, t + 0.03);
        ok(`instrument: the ${name} is heard from its time on`, after > 2 * before && after > 1e-3,
           `${before.toExponential(1)} before, ${after.toExponential(1)} after`);
      }
      const rms = (a, b) => { let s = 0, m = 0; for (let i = Math.round(a * sr); i < Math.round(b * sr); i++, m++) s += x[i] * x[i]; return Math.sqrt(s / m); };
      const off = rms(3.6, 4.1), on = rms(6.6, 7.1);
      ok("instrument: a new note cutting the same note makes repeated notes quieter", on < 0.9 * off && on > 0,
         `${on.toExponential(2)} with, ${off.toExponential(2)} without`);
    } catch (err) {
      ok("instrument: renders", false, err.message);
    }
    // the drum channel (a session with events): General MIDI note 36 (bass drum) and 39 (hand clap) of the
    // standard kit, each heard from its time on; the clap is noise (many sign changes a second), the drum a low thump
    // piano-roll lanes: what is handed over, and each lane's instrument, level and pan, rendered into memory
    if (rolls().length) {
      const list = rolls();
      for (const [speed, stalls] of [[0.2, false], [1, true]]) {
        const t0 = Math.min(TE - 20, 100), a = makeAnchor(t0, t0 + 10, 700, t0, 0, speed, TE * FS);
        const until = t0 + 6, idx = list.map((r) => lowerBound(r.times_s, t0)), got = list.map(() => []);
        let t = 0;
        for (let s = 0; t < audioTime(a, until); s++) {
          t += stalls && s % 97 === 50 ? 0.04 : 1 / 60;
          dueRolls(a, t, list, idx, list.map(() => true), (l, pitch, velocity, at, secs) => got[l].push([at, pitch, velocity, secs]));
        }
        let bad = 0, n = 0, quiet = 0;
        list.forEach((r, l) => {
          const want = [];
          for (let q = lowerBound(r.times_s, t0); q < r.times_s.length && r.times_s[q] < until; q++) {
            if (r.pitch[r.rows[q]] < 0) { quiet++; continue; }
            want.push([audioTime(a, r.times_s[q]), r.pitch[r.rows[q]], r.velocity[q], r.dur_ms[q] / 1000 / speed]);
          }
          n += want.length;
          want.forEach((w, i) => { if (!got[l][i] || got[l][i].some((v, k) => Math.abs(v - w[k]) > 1e-9)) bad++; });
          if (got[l].length < want.length) bad++;
        });
        ok(`lanes: every note due is handed over once, at its audio time, with its own pitch, loudness and length, and silent rows hand over nothing (${speed} x real time${stalls ? ", with stalled frames" : ""})`,
           bad === 0 && n > 0, `${n} notes, ${quiet} silent, ${bad} wrong`);
      }
      {
        // the Scale control: the page's pitches against webview.py's, and what is handed over under a chosen scale
        let bad = 0;
        for (const c of VISOND.lane_checks)
          list.forEach((r, l) => { const got = lanePitches(r, { laneScale: c.scale, laneRoot: c.root }); if (got.length !== c.pitch[l].length || got.some((p, i) => p !== c.pitch[l][i])) bad++; });
        ok(`lanes: under ${VISOND.lane_checks.length} choices of scale and key, every row's pitch equals webview.py's`, bad === 0, `${bad} lane tables differ`);
        let outside = 0;
        for (const [scale, map] of Object.entries(VISOND.scale_maps)) for (let root = 0; root < 12; root++) list.forEach((r) => {
          const got = lanePitches(r, { laneScale: scale, laneRoot: ROOTS[root] }), inside = new Set(map.map((m) => (m + root) % 12));
          if (got.some((p, i) => !(p >= 0 && p <= 127) || !inside.has(p % 12) || Math.abs(p - (i + 1 + r.shift)) > 11)) outside++;
        });
        ok("lanes: every scale in every key keeps each note in the scale and within an octave of where it was, with no silent row",
           outside === 0, `${outside} lane tables wrong`);
        ok("lanes: with no scale chosen, each lane plays its own note map",
           list.every((r) => lanePitches(r, { laneScale: "", laneRoot: "D" }) === r.pitch), "");
        const c = { laneScale: "Pentatonic Major", laneRoot: "C" }, pit = list.map((r) => lanePitches(r, c)), got = [];
        const a2 = makeAnchor(100, 110, 700, 100, 0, 1, TE * FS), idx = list.map((r) => lowerBound(r.times_s, 100));
        for (let t = 0; t < 3; t += 1 / 60) dueRolls(a2, t, list, idx, list.map(() => true), (l, p) => got.push(p % 12), pit);
        ok("lanes: the notes handed over follow the chosen scale", got.length > 0 && got.every((p) => [0, 2, 4, 7, 9].includes(p)), `${got.length} notes`);
      }
      {
        const none = [];
        const a = makeAnchor(100, 110, 700, 100, 0, 1, TE * FS);
        dueRolls(a, 3, list, list.map((r) => lowerBound(r.times_s, 100)), list.map(() => false), () => none.push(1));
        ok("lanes: a switched-off lane hands over nothing", none.length === 0, none.length);
      }
      try {
        const sr_ = 44100;
        const renderLane = async (l, program, volume, pan) => {
          const oc = new OfflineAudioContext(2, Math.round(1.2 * sr_), sr_), synth = await buildSynth(oc);
          synth.connect(oc.destination);
          const c = { ...cfg, reverb: false, retrig: false, cap: 350 };
          applySettings(synth, c);
          const ch = rollChannel(l);
          synth.programChange(ch, program); synth.controllerChange(ch, 7, volume); synth.controllerChange(ch, 10, pan);
          const r = list[l], pitch = r.pitch.find((p, i) => p >= 0 && i >= r.n_rows / 2);
          note(synth, ch, pitch, 100, 0.2, 0.015 / 0.2);      // a 15 ms note as it sounds at 1/5 speed
          await synth.getSnapshot();
          const buf = await oc.startRendering();
          const rms = (x) => { let s = 0; for (let i = Math.round(0.2 * sr_); i < Math.round(0.7 * sr_); i++) s += x[i] * x[i]; return Math.sqrt(s / (0.5 * sr_)); };
          return { left: rms(buf.getChannelData(0)), right: rms(buf.getChannelData(1)) };
        };
        // (An instrument's own stereo can lean to one side, so the pan is judged against the same note at center. A
        // small pan may move nothing: FluidR3's bassoon keeps its balance for MIDI pan values from about 44 to 84,
        // measured 2026-12-08. So a small pan is only required not to move the note to the wrong side.)
        const heard = [];
        for (let l = 0; l < list.length; l++) {
          const r = list[l], x = await renderLane(l, r.program, r.volume_cc, r.pan_cc), c = await renderLane(l, r.program, r.volume_cc, 64);
          heard.push({ lane: r.label, peak: +Math.max(x.left, x.right).toExponential(2), pan: r.pan,
                       rightOverLeft: +(x.right / x.left).toFixed(2), atCenter: +(c.right / c.left).toFixed(2) });
        }
        ok("lanes: each lane's instrument is heard on a 15 ms note; a pan of 0.5 or more moves it to its side of where it sits at center, a smaller one never to the other side",
           heard.every((h) => { const moved = h.rightOverLeft - h.atCenter;
             return h.peak > 1e-4 && (h.pan === 0 ? Math.abs(moved) < 0.02 : Math.abs(h.pan) >= 0.5 ? Math.sign(h.pan) * moved > 0.1 : Math.sign(h.pan) * moved > -0.02); }),
           JSON.stringify(heard));
        const full = await renderLane(0, list[0].program, 127, 64), half = await renderLane(0, list[0].program, 64, 64);
        const dB = 20 * Math.log10((half.left + half.right) / (full.left + full.right)), want = 40 * Math.log10(64 / 127);
        ok("lanes: the level setting changes loudness by 40 log10(value / 127) dB (checked at 64), as the export assumes",
           Math.abs(dB - want) < 0.5, `${dB.toFixed(2)} dB, expected ${want.toFixed(2)}`);
      } catch (err) {
        ok("lanes: instruments render", false, err.message);
      }
    }
    if (VISOND.events) try {
      const dry = { ...cfg, reverb: false, retrig: false, ring: 64, cap: 350, prog: cfg.prog.map(() => 0), sniffProg: 118, noRolls: true };
      const x = await render_(2.4, dry, [[DRUM_CHANNEL, 36, 0.5, 0.1], [DRUM_CHANNEL, 39, 1.5, 0.1]]);
      const win = (t, len) => x.subarray(Math.round(t * sr), Math.round((t + len) * sr));
      const peakOf = (a) => a.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
      const cross = (a) => { let c = 0; for (let i = 1; i < a.length; i++) if ((a[i] >= 0) !== (a[i - 1] >= 0)) c++; return c / (a.length / sr); };
      const kick = win(0.5, 0.1), clap = win(1.5, 0.1);
      ok("drums: silent before, then a bass drum (note 36) and a hand clap (note 39) heard from their times on",
         peakOf(win(0.2, 0.28)) < 1e-4 && peakOf(kick) > 1e-3 && peakOf(clap) > 1e-3 && peakOf(win(0.9, 0.5)) < peakOf(kick),
         `peaks ${peakOf(kick).toExponential(1)} and ${peakOf(clap).toExponential(1)}`);
      ok("drums: the hand clap has more sign changes a second than the bass drum (noise against a thump)", cross(clap) > 3 * cross(kick),
         `${Math.round(cross(kick))} and ${Math.round(cross(clap))} a second`);
    } catch (err) {
      ok("drums: render", false, err.message);
    }
    const out = { passed: checks.filter((c) => c.pass).length, total: checks.length, checks };
    window.__sonifyTest = out;
    console.log(JSON.stringify(out, null, 1));
    return out;
  }

  // The note a sniff in rate bin `bin` plays under the current settings, for the lane's readout;
  // null when sniffs are switched off.
  const sniffNote = (bin) => (cfg.sniffOn ? noteName(sniffPitch(cfg, bin)) : null);
  // The drum sound a mark of the lane of events `key` plays under the current settings, for the lane's
  // readout; null when that lane is switched off.
  const eventNote = (key) => { const e = (VISOND.events || []).find((x) => x.key === key); return e && cfg[evOn(e)] ? drumName(cfg[evNote(e)]) : null; };
  // What a mark in row `row` of the piano-roll lane `key` plays, for the lane's readout: a note name,
  // "no sound" for a silent row, or null when the lane is switched off.
  const rollNote = (key, row) => {
    const l = rolls().findIndex((r) => r.key === key);
    if (l < 0 || !cfg.rollOn[l]) return null;
    const pitch = lanePitches(rolls()[l], cfg)[row];
    return pitch < 0 ? "no sound" : noteName(pitch);
  };

  return { setup, toggle, start, stop, afterRender, grid, drawHead, status, toHash, fromHash, test, sniffNote, eventNote, rollNote,
           get playing() { return playing; }, get shiftCss() { return shiftCss; },
           get headX() { return playing && head ? head.x : null; },
           get headT() { return playing && head ? head.t : null; },      // the playhead's recording time, as last computed
           // the playhead's recording time right now, from the audio clock (not the last frame's); for tests
           get nowT() { return playing && A && S ? dataTime(A, S.ctx.currentTime - Math.max(0, lat)) : null; },
           get debug() { return { cfg, A, next, nextSniff, nextEv, nextRoll, S, map, song, songNew, songSchedule, songEnd, spikePlays, buildMix, dueRolls, lanePitches, rollPitch }; } };
})();
