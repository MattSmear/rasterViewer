// browser_visond: plays the midimatrix note for note on a SoundFont instrument
// (spessasynth_lib, in vendor/) while the picture scrolls under a line. It stands in for
// sonify.js, with the same functions, when data/player.json exists.
//
//  - One spike, one note, at the spike's own time. Speed is a setting of its own (data seconds
//    per second of listening); zoom does not change it.
//  - Pitch. Units are lumped into notes by ViSoND/webview.py (K-means on the similarity axis);
//    note number i plays the i-th pitch of the chosen scale from the lowest note up, from pitch
//    tables that visond.py wrote; with the Flip note order box ticked, the i-th from the top of the
//    notes in use down.
//  - Each track plays on its own MIDI channel with its own instrument; sniffs on one more, their rows of
//    sniffing rate (in equal runs) the sniffs' Notes, 12 (Matt, 2026-12-19), of the units' Scale and Key from
//    the sniffs' lowest note (Matt, 2026-12-10).
//  - Lanes of events (player.json "events": blinks, gaze shifts) play one General MIDI drum note
//    each (a hand clap, a bass drum), all on channel 9, the drum channel; each lane can be switched
//    off and given another drum sound. A session with drum samples (player.json "drum_samples", Matt,
//    2026-12-10: the 808 samples) offers them too: each plays once, to its end, on channel 15. Some of them (the bass
//    drums) are also in the Sniffs' Instrument menu, played at each sniff note's pitch, each to its end. A session may
//    give "drum_volume" (0 to 127; Matt, 2026-12-16, "the 808 sounds are very quiet"): the MIDI volume of the drum
//    channel and of channel 15, where otherwise the synth's own 100 stands (the piano-roll lanes play at 127).
//  - A session with audio (the recording's own sound, traces.js) can play it along with the notes:
//    the Song setting. The audio is handed over half a second at a time, each piece starting at the
//    audio time the clock gives its first sample, at the Speed chosen (as on a tape: slower is lower
//    in pitch). The Spike notes setting switches the notes of the spikes off. The song and the spikes
//    have a volume each (Matt, 2026-12-06): the notes pass a gain of their own, the song another, and
//    both go through one more that only fades the sound in and out when playing starts and stops.
//  - A session of piano-roll lanes (player.json "rolls": the electric fish) plays each lane on its own
//    channel, with its own instrument, level and pan, each note with its own pitch, loudness and length.
//    A row whose pitch is -1 plays nothing. With "raster": false there are no units, and no note comes
//    from the spike files. The lanes' Scale control opens on the scale the session names (player.json
//    "default_lane_scale": the fish, Pentatonic Minor in C, Matt 2026-12-11), else on Chromatic; a scale and key
//    applies to every lane the way Ableton Live's Scale effect does: each note moved inside its octave.
//  - The scrolling follows the original transport in sonify.js: the view moves by whole
//    columns on a fixed grid with the line at its middle, and the line moves where the view
//    cannot. Notes are handed to the instrument a little ahead of the line, each with the
//    audio time at which it is to start.
//  - A loop (Shift + drag, viewer.js): Play repeats the stretch [a, b). Each pass is the same clock moved on
//    by the loop's length, and the next pass's notes are handed over ahead like any others, so there is no
//    gap; nothing at or after b sounds. A loop that fits in the view holds the picture still and the line
//    sweeps across it; a longer one scrolls as Play does. The song is cut at b and goes on from a.
//  - Marks (M while playing, Matt 2026-12-08): a mark at the line's time, on one more lane of events made by
//    the page (visond_mode.js MARKS_LANE). It first sounds the next time the line reaches it.
//  - Other sound sources on the same clock (addSource; spiral_sound.js, the rotating waves, 2026-12-11): each is told
//    when the clock is made anew (reset), every frame what is due (schedule), and when playing stops (end). One may also
//    ask the line to go on from a later time (skipTo: a stretch with nothing to hear), only when there is no loop.
//    Save clip's sound has them too (Matt, 2026-12-11: "save clip isn't saving the sound"): a source that offers a
//    copy of itself (copy) is played into the off-line render, one pass of the loop (addSources).
"use strict";

const VisondPlayer = (() => {
  const LOOK_S = 0.15;       // notes are handed over this far ahead of the line
  const LEAD_S = 0.08;       // from pressing play to the first sound
  const LATE_S = 0.05;       // after a stall, notes later than this are dropped, not bunched
  const SONG_LOOK_S = 1.0;   // pieces of the song are handed over this far ahead of the line
  const PROCESSOR = "vendor/spessasynth_lib/spessasynth_processor.min.js";
  const ROOTS = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  // the Speed menu; a session may give its own (player.json "speeds", and "default_speed" for the opening one)
  let SPEEDS = [[0.1, "1/10 of real time"], [0.2, "1/5 of real time"], [1 / 3, "1/3 of real time"],
                [0.5, "1/2 of real time"], [1, "real time"], [2, "2 × real time"]];
  const noteName = (m) => ROOTS[m % 12] + (Math.floor(m / 12) - 1);
  // a track's name: the one player.json gives it (the label of a group of units), else its number
  const trackName = (i) => VISOND.tracks[i].name || `Track ${i + 1}`;

  // The opening settings. Matt, 2026-12-03: speed 1/5; sniffs on the Melodic Tom (program 117); ring 127
  // (the most a MIDI controller can say; he asked for 128); "a new note cuts the same note" off.
  // Matt, 2026-12-19: the sniffs open on 12 notes ("default to 12"; a lane of a session may open on a number of its own,
  // player.json "default_lane_notes": the fish, 12).
  const DEF = { speed: 0.2, vol: 0.7, scale: "Pentatonic Major", root: "C", notes: 15, low: 48, flip: false,
                len: 10, ring: 127, retrig: false, cap: 350, reverb: false, sniffOn: true,
                sniffProg: 117, sniffLow: 36, sniffNotes: 12, sniffVol: 0.7, songOn: false, spikesOn: true, songVol: 0.7,
                laneScale: "", laneRoot: "C" };       // piano-roll lanes of rates: setup() opens them on the session's default_lane_scale; "" is no Scale control (lanes of named pitches)
  const cfg = { ...DEF, on: [], prog: [] };
  let opening = {};          // the Notes the page opens on (an address keeps them only when they differ)

  let S = null;             // { ctx, synth, master }
  let loading = null, failed = "";
  let playing = false, A = null, raf = 0, suspendTimer = 0, flushTimer = 0, frames = 0;
  let loop = null;                  // { a, b }: the stretch Play repeats, in recording seconds, or null
  let cur = null;                   // what has been handed to the instrument: indices(), and the loop's pass
  let heardPass = 0, wasStill = null;
  let held = false;                 // a Shift drag is choosing a loop: the picture holds under the pointer
  let flash = "", flashUntil = 0, flashTimer = 0;   // a short note for the status line
  let saving = false;               // a clip is being saved (visond_clip.js): nothing starts, the loop stays
  let startToken = 0, saveToken = -1;   // each Play takes a number, and so does Save clip: a Play still waiting ends
  let posing = null;                // while a clip's frames are drawn: { view }, the view to put back
  let rollPitch = [];               // each lane's pitch for every row, under the settings
  let song = null, audioSrc = null; // the song being played (songNew), and the session's audio (Traces.audio())
  let map = null;            // pitchMap(cfg)
  let shiftCss = 0, head = null, drawn = { x: -1, shift: -1 }, rendered = "", lat = -1;
  const sources = [];        // other sound sources on this clock (addSource)
  let viewMovedAt = -Infinity;      // performance.now() when the view was last moved or zoomed while playing (no skipping just after)
  let pressed = false;              // a mouse button is down (a drag may hold the view where the hand put it): no skipping
  window.addEventListener("mousedown", () => { pressed = true; }, { capture: true });
  window.addEventListener("mouseup", () => { pressed = false; }, { capture: true });

  const nTracks = () => VISOND.tracks.length;
  // MIDI channel 9 is the drum channel, so it is skipped; past 16 channels (a session with a track for each brain area),
  // every 16th from 9 is skipped too (the library takes it for drums), and the synth is given more channels (addChannels)
  const channelOf = (i) => (i < 9 ? i : 10 + (i - 9) + Math.floor((i - 9) / 15));
  // A session with a track for each brain area (player.json "track_pitch"; Irene's psilocybin session, Matt 2026-12-13):
  // each area its own octave and number of notes, shown or hidden, sounding or not; Scale and Key shared. The drop-in page
  // uses it for its clusters of units (Matt, 2026-12-18): "noun" names the tracks, "volume" gives each a volume (its opening
  // value), "picks" plays one unit of each note, "show_unplayed" draws the units "picks" leaves silent, "flip" says that notes
  // rise down each track (the self-test reads it), "max_rate_row": false leaves the rate menu out, "merge_midi": false keeps a
  // MIDI channel for each track.
  const areas = () => VISOND.track_pitch || null;
  // the units the picture is limited to (none: every unit): those that play, unless the session draws the others too
  const drawnOnly = (map) => (areas().show_unplayed ? null : map.plays);
  const noun = () => (areas() && areas().noun) || "area";
  const Noun = () => noun()[0].toUpperCase() + noun().slice(1);
  // the areas a session opens with, shown and sounding (track_pitch.default_shown; Matt, 2026-12-13: "make it default to
  // only RT on, rest off"), else all
  const atOpening = (names) => VISOND.tracks.map((t) => !names || names.includes(t.name));
  const shownAtOpening = () => atOpening(areas().default_shown);
  // and those with sound (track_pitch.default_on; Matt, 2026-12-13: "everything showing but only V2/3 playing"), else
  // those shown
  const soundingAtOpening = () => atOpening(areas().default_on || areas().default_shown);
  // a unit left out by the Areas menu's "Max mean rate" (Matt, 2026-12-13: "a cutoff for max mean firing rate"): its
  // row is not drawn and its spikes play no note. meta.rows.r0: each row's mean rate over the recording.
  const MAX_RATES = [50, 40, 30, 20, 15, 10, 5, 2, 1];
  const overRate = (row) => !!cfg.maxRate && meta.rows.r0[row] > cfg.maxRate;
  const sniffChannel = () => channelOf(nTracks());
  // The sniffs' own volume (Matt, 2026-12-14: "give me an independent volume control for the sniff"): where a session has
  // sniffs, "Spike volume" is every other note's and "Sniff volume" the sniffs'. All notes leave the synth together, so
  // the gain after it is the louder of the two, and the quieter side is turned down on its channels by MIDI expression
  // (controller 11, amplitude going as its square; 127 = as it is). With the sniffs switched off, as without sniffs.
  const hasSniffs = () => hasUnits() && !!VISOND.sniff;
  const outGain = (c) => (hasSniffs() && c.sniffOn ? Math.max(c.vol, c.sniffVol) : c.vol);
  const expression = (v, c) => (outGain(c) > 0 ? Math.min(127, Math.round(127 * Math.sqrt(v / outGain(c)))) : 127);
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
  // Drum samples (player.json "drum_samples", webview.py write_drum_samples; Matt, 2026-12-10: the 808 samples in the
  // drop down for drums): one instrument file of their own, loaded beside the main one, each sample on a key of one
  // instrument (bank drum_samples.bank). They play on SAMPLE_CHANNEL, the last of the 16, when nothing else uses it. In
  // the Drums menus and the settings a sample is the number SAMPLE_BASE + its place in the list.
  const SAMPLE_CHANNEL = 15, SAMPLE_BASE = 128, SAMPLE_TAIL_S = 0.05;
  const lastChannelUsed = () => Math.max(hasUnits() ? sniffChannel() : -1, rolls().length ? rollChannel(rolls().length - 1) : -1);
  const samples = () => (VISOND.drum_samples && lastChannelUsed() < SAMPLE_CHANNEL ? VISOND.drum_samples.sounds : []);
  const sampleOf = (n) => (n >= SAMPLE_BASE ? samples()[n - SAMPLE_BASE] || null : null);
  const drumName = (n) => (sampleOf(n) ? sampleOf(n).name : DRUMS[n - 35] || `note ${n}`);
  // A sample that stands for General MIDI drum notes (drum_samples.sounds[].gm, the first the one a MIDI file gets; Matt, 2026-12-17: "the
  // samples of this kit replace the drums in all visonds henceforth"): a lane that opens on one of those notes opens on the sample, and a
  // saved MIDI file has the note (so a MIDI file is what it was). A note no sample stands for stays the standard kit's.
  const gmOf = (s) => (s && Array.isArray(s.gm) ? s.gm : []);
  const openingDrum = (n) => { const i = samples().findIndex((s) => gmOf(s).includes(n)); return i < 0 ? n : SAMPLE_BASE + i; };
  const gmOfKey = (key) => { const s = samples().find((x) => x.key === key); return s && gmOf(s).length ? gmOf(s)[0] : null; };
  const evOn = (e) => `ev_${e.key}_on`, evNote = (e) => `ev_${e.key}_note`;
  // What a lane of events plays under settings c at `speed`: [channel, pitch, seconds held]. A sound of the standard kit
  // is held for the lane's note length; a drum sample plays once, to its own end, at its own pitch.
  function eventVoice(e, c, speed) {
    const n = c[evNote(e)], s = sampleOf(n);
    return s ? [SAMPLE_CHANNEL, s.key, s.seconds + SAMPLE_TAIL_S] : [DRUM_CHANNEL, n, e.note_ms / 1000 / speed];
  }
  // Drum samples that are also instruments (drum_samples.instruments; Matt, 2026-12-10: "I need the 808 kick with the
  // instruments, that's what I want to assign to sniffs"): in the Sniffs' Instrument menu and the settings, number
  // SAMPLE_BASE + its place in the list; program `program` of the samples' bank, on the sniffs' own channel. Note k plays
  // the sample 2^((k - pitch)/12) times as fast, so it is held for its length at that speed, to its end.
  const sampleInstruments = () => (VISOND.drum_samples && VISOND.drum_samples.instruments) || [];
  const instOf = (p) => (p >= SAMPLE_BASE ? sampleInstruments()[p - SAMPLE_BASE] || null : null);
  // The same samples as instruments of a lane of notes (player.json rolls[].sample_instruments; Matt, 2026-12-21, of the drop-in page: "the 808
  // samples in the pulse and drum lanes"): in that lane's Instrument menu and settings, number SAMPLE_BASE + its place in the list, on the
  // lane's own channel, as the sniffs have them. A lane that does not say so has the instrument file's instruments alone, as before.
  const laneInstOf = (l, p) => (rolls()[l] && rolls()[l].sample_instruments ? instOf(p) : null);
  // The sniffs' opening kick (Matt, 2026-12-15: "Make 808 BD C as the default on all sniff pages, default it to C0"): a
  // session that has the sample "BD B 808 Decay C 04" opens its sniffs on it, unless player.json's sniff.opening_instrument
  // names another instrument, and wherever that kick is the opening instrument the Lowest note opens on C0 (MIDI 12).
  // 2026-12-16, with the bought 808 From Mars kicks gone from the web (the free 808 kit is in their place), Matt: "808_Classic_C2 at C0":
  // a session that has the sample "808_Classic_C2" opens its sniffs on it at C0 (a session with the old kick still opens on that).
  const KICK_C = "808_Classic_C2", KICK_C_OLD = "BD B 808 Decay C 04", KICK_C_LOW = 12;
  const isOpeningKick = (name) => name === KICK_C || name === KICK_C_OLD;
  const openingKick = () => (sampleInstruments().some((x) => x.name === KICK_C_OLD) ? KICK_C_OLD : KICK_C);
  const heldFor = (inst, pitch) => inst.seconds * 2 ** ((inst.pitch - pitch) / 12) + SAMPLE_TAIL_S;
  // a sniff's note under settings c at `speed`: [pitch, seconds held]
  function sniffVoice(c, bin, speed) {
    const pitch = sniffPitch(c, bin), inst = instOf(c.sniffProg);
    return [pitch, inst ? heldFor(inst, pitch) : VISOND.sniff.note_ms / 1000 / speed];
  }
  // piano-roll lanes; with units too, their channels come after the tracks' and the sniffs'
  const rolls = () => VISOND.rolls || [];
  // lanes of rates have a Scale control (player.json "scale_maps"); lanes of named pitches play them as they are
  const scaled = () => !!VISOND.scale_maps && Object.keys(VISOND.scale_maps).length > 0;
  const hasUnits = () => VISOND.raster !== false;
  // The Flip note order box (Matt, 2026-12-19: "I want the flip box in the bespoke pages"): each unit's note counted from
  // the other end of the notes in use, within its area in an area session, as the drop-in page does within each cluster.
  // Not on the drop-in page (VISOND.drop), which has its own box and sends the player its notes already turned over.
  const canFlip = () => hasUnits() && !VISOND.drop;
  // Each track (cluster) of a units picture with its own Notes and Octave, on the pages whose tracks share the notes
  // (an area page has its own octave and notes for each area, in the Areas menu)
  const perTrack = () => hasUnits() && !areas();
  const OCT_OFFSETS = [-4, -3, -2, -1, 0, 1, 2, 3, 4];
  // pitches moved k octaves, as far as they stay MIDI notes (0 to 127); -1 (a silent row) stays
  function shiftOctaves(pitches, k) {
    const p = pitches.filter((x) => x >= 0);
    if (!k || !p.length) return pitches;
    const by = 12 * Math.max(-Math.floor(Math.min(...p) / 12), Math.min(Math.floor((127 - Math.max(...p)) / 12), k));
    return pitches.map((x) => (x < 0 ? x : x + by));
  }
  // The units' axis title can say which end of the picture has which note (Niell: "99 the lowest note"; area sessions:
  // "highest note on top"), so it turns over with the box. True when a title changed.
  function turnAxisTitles() {
    let turned = false;
    for (const L of Object.values(LAY)) {
      if (!L.axis) continue;
      if (L.axisAsMade === undefined) L.axisAsMade = L.axis;
      const t = cfg.flip ? L.axisAsMade.replace(/\b(highest|lowest)(?= note)/g, (w) => (w === "highest" ? "lowest" : "highest")) : L.axisAsMade;
      if (t !== L.axis) { L.axis = t; turned = true; }
    }
    return turned;
  }
  const rollChannel = (l) => channelOf((hasUnits() ? nTracks() + 1 : 0) + l);

  // ------------------------------------------------------------ pitch
  // The pitch of every row under settings c: unit -> note group -> that step of the scale,
  // counted from the first pitch at or above the lowest note (visond.py's rule). If the scale
  // has fewer pitches than notes asked for, fewer notes are used; if they do not fit above the
  // lowest note, the lowest note moves down. Both are reported.
  function pitchMap(c) {
    if (areas()) return areaPitchMap(c);
    const ladder = VISOND.ladders[c.scale][c.root];
    const asked = Math.min(c.notes, VISOND.n_units);
    let k = asked, g = VISOND.groups[k], top = Math.max(...g) + 1;
    while (top > ladder.length) { k = Math.min(k - 1, ladder.length); g = VISOND.groups[k]; top = Math.max(...g) + 1; }
    let start = lowerBound(ladder, c.low), moved = false;
    if (start + top > ladder.length) { start = ladder.length - top; moved = true; }
    const pitch = Int16Array.from(g, (i) => ladder[start + (c.flip ? top - 1 - i : i)]);
    const per = trackPitches(c, ladder, pitch);
    return { pitch, per, notes: top, fewer: k < asked, moved, low: ladder[start], high: ladder[start + top - 1] };
  }
  // Each track's own Notes and Octave (Matt, 2026-12-19: "for all the ephys, I want independent control of the note range
  // and octave offset for all clusters"): with Notes set, the track's units are lumped into that many notes by K-means on
  // their own part of the axis (player.json "track_notes", webview.track_notes), counted up the scale from the track's
  // lowest note under the shared Notes; then the track moves by its Octave. pitch (one for each row) is changed in place;
  // returns each track's number of notes and its range.
  function trackPitches(c, ladder, pitch) {
    const per = [];
    for (let t = 0; t < nTracks(); t++) {
      const rows = [];
      for (let r = 0; r < pitch.length; r++) if (VISOND.row_track[r] === t) rows.push(r);
      if (!rows.length) { per.push({ notes: 0 }); continue; }
      const own = c.trackNotes && VISOND.track_notes ? c.trackNotes[t] : 0;
      if (own) {
        const sets = VISOND.track_notes[t], idx = sets[Math.min(own, sets.length) - 1], top = Math.max(...idx) + 1;
        const from = Math.min(lowerBound(ladder, Math.min(...rows.map((r) => pitch[r]))), ladder.length - top);
        rows.forEach((r, j) => { pitch[r] = ladder[from + (c.flip ? top - 1 - idx[j] : idx[j])]; });
      }
      const mine = shiftOctaves(rows.map((r) => pitch[r]), c.trackOct ? c.trackOct[t] || 0 : 0);
      rows.forEach((r, j) => { pitch[r] = mine[j]; });
      per.push({ notes: new Set(mine).size, low: Math.min(...mine), high: Math.max(...mine) });
    }
    return per;
  }
  // An area session: each area's units (rows, top to bottom) are lumped into at most c.nmax[a] notes (the session's
  // similarity groups for that number), and play that many steps of the Scale and Key, counted from the Key's note in
  // the area's octave c.oct[a]; a range that does not fit moves down. A session that plays one unit of each note
  // (picks[a][k - 1]: the rows, counted from the area's top, that play with k notes) gives plays: a 1 for each row
  // that plays; the others are not heard, and not drawn either unless the session says show_unplayed (drawnOnly). (A
  // track with no rows, all over a max rate, takes no notes.)
  function areaPitchMap(c) {
    const TP = areas(), ladder = VISOND.ladders[c.scale][c.root], pitch = new Int16Array(VISOND.n_units), per = [];
    const plays = TP.picks ? new Uint8Array(VISOND.n_units) : null;
    let row = 0;
    for (let a = 0; a < nTracks(); a++) {
      const sets = TP.notes[a];
      let k = Math.min(c.nmax[a], sets.length), g = sets[k - 1], top = g.length ? Math.max(...g) + 1 : 0;
      while (top > ladder.length) { k--; g = sets[k - 1]; top = Math.max(...g) + 1; }
      let start = lowerBound(ladder, 12 * (c.oct[a] + 1) + ROOTS.indexOf(c.root)), moved = false;
      if (start + top > ladder.length) { start = ladder.length - top; moved = true; }
      for (let j = 0; j < g.length; j++) pitch[row + j] = ladder[start + (c.flip ? top - 1 - g[j] : g[j])];
      if (plays) for (const j of TP.picks[a][k - 1]) plays[row + j] = 1;
      row += g.length;
      per.push({ notes: top, low: ladder[start], high: ladder[start + Math.max(0, top - 1)], moved });
    }
    return { pitch, per, plays, notes: Math.max(...per.map((x) => x.notes)), fewer: false, moved: per.some((x) => x.moved),
             low: Math.min(...per.map((x) => x.low)), high: Math.max(...per.map((x) => x.high)) };
  }

  // The pitch of every sniff-rate step under settings c: step b plays the b-th note of the units' Scale and Key, counted
  // from the first note of that scale at or above the sniffs' own lowest note (Matt, 2026-12-10: the sniffs follow the
  // spikes' tuning). If the steps do not all fit above it, the lowest note moves down, as the units' does. A session
  // with no scale tables (no units) steps by semitones from the lowest note, as before.
  function sniffMap(c) {
    const sn = VISOND.sniff, n = sniffBins();
    // the sniffs' Notes (Matt, 2026-12-19: "everything is too damn rangey"): the rate rows cut into that many runs as
    // equal as can be, run i playing the i-th note from the Lowest note (0: a note for each row)
    const m = sn && c.sniffNotes ? Math.min(c.sniffNotes, n) : n, step = (b) => Math.floor((b * m) / n);
    const ladder = VISOND.ladders && VISOND.ladders[c.scale] && VISOND.ladders[c.scale][c.root];
    if (!ladder) {
      const pitch = Int16Array.from({ length: n }, (_, b) => Math.min(127, Math.max(0, c.sniffLow + step(b))));
      return { pitch, n, notes: m, low: pitch[0], high: pitch[n - 1], moved: false };
    }
    let start = lowerBound(ladder, c.sniffLow), moved = false;
    if (start + m > ladder.length) { start = Math.max(0, ladder.length - m); moved = true; }
    const pitch = Int16Array.from({ length: n }, (_, b) => ladder[Math.min(ladder.length - 1, start + step(b))]);
    return { pitch, n, notes: m, low: pitch[0], high: pitch[n - 1], moved };
  }
  const sniffBins = () => (VISOND.sniff ? VISOND.sniff.n_bins || VISOND.sniff.bins.reduce((m, b) => Math.max(m, b + 1), 0) : 0);
  let sniffMemo = { key: null, m: null };
  const sniffPitch = (c, bin) => {
    const key = `${c.scale}|${c.root}|${c.sniffLow}|${c.sniffNotes}`;
    if (sniffMemo.key !== key) sniffMemo = { key, m: sniffMap(c) };
    return sniffMemo.m.pitch[bin];
  };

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
  // position() for a loop longer than the view: the line is where recording time t is, and the view can go back
  // (to column kmin, the session's start) after the repeat.
  function positionAt(a, t, kmin) {
    const P = a.PA + (t - a.tH) * FS / a.dT;
    let k = Math.floor(P - a.W / 2), frac = P - a.W / 2 - k;
    if (k < kmin) { k = kmin; frac = 0; }
    if (k >= a.kmax) { k = a.kmax; frac = 0; }
    return { P, k, frac, col: P - k };
  }

  // ------------------------------------------------------------ the loop, and what has been handed over
  // The clock runs on through the repeats (u, unwrapped); the recording time stays in [a, b).
  function wrapT(lp, u) {
    if (!lp) return u;
    const len = lp.b - lp.a;
    return lp.a + (((u - lp.a) % len) + len) % len;
  }
  const passOf = (lp, u) => Math.floor((u - lp.a) / (lp.b - lp.a));
  // The next index of every list at recording time t: nothing from t on has been handed over. lists:
  // { spikes (ticks, or null), sniff (or null), events, rolls, rollOn, rollPitch }.
  function indices(lists, t) {
    return { next: lists.spikes ? lowerBound(lists.spikes, Math.ceil(t * FS)) : 0,
             nextSniff: lists.sniff ? lowerBound(lists.sniff.times_s, t) : 0,
             nextEv: lists.events.map((e) => lowerBound(e.times_s, t)),
             nextRoll: lists.rolls.map((r) => lowerBound(r.times_s, t)), pos: t };
  }
  // Hands over what is due on anchor a, up to recording time `end` (Infinity: no end). A note goes to out.*
  // unless it is more than LATE_S late; cur moves on, and cur.pos says up to when everything has gone.
  function handOver(a, cur, now, end, lists, out) {
    const upto = (times, j, limit) => (end === Infinity ? j : Math.min(j, lowerBound(times, limit)));
    const onTime = (at) => at >= now - LATE_S;
    if (lists.spikes) {
      const j = upto(lists.spikes, due(a, now, lists.spikes, cur.next, 1 / FS), Math.ceil(end * FS));
      for (let q = cur.next; q < j; q++) { const at = audioTime(a, lists.spikes[q] / FS); if (onTime(at)) out.spike(q, at); }
      cur.next = Math.max(cur.next, j);
    }
    dueRolls(a, now, lists.rolls, cur.nextRoll, lists.rollOn, out.roll, lists.rollPitch, end);
    lists.events.forEach((e, l) => {
      const j = upto(e.times_s, due(a, now, e.times_s, cur.nextEv[l], 1), end);
      for (let q = cur.nextEv[l]; q < j; q++) { const at = audioTime(a, e.times_s[q]); if (onTime(at)) out.event(l, at); }
      cur.nextEv[l] = Math.max(cur.nextEv[l], j);
    });
    if (lists.sniff) {
      const t = lists.sniff.times_s, j = upto(t, due(a, now, t, cur.nextSniff, 1), end);
      for (let q = cur.nextSniff; q < j; q++) { const at = audioTime(a, t[q]); if (onTime(at)) out.sniff(q, at); }
      cur.nextSniff = Math.max(cur.nextSniff, j);
    }
    cur.pos = Math.min(a.tH + (now + LOOK_S - a.aA) * a.speed, end);
  }
  // Everything due by `now`. On a loop each pass is the same anchor moved on by the loop's length, so a note at
  // t in pass n sounds when the unwrapped time reaches t + n lengths. Pure in what it is given.
  function scheduleTo(a, lp, cur, now, lists, out) {
    if (!lp) { handOver(a, cur, now, Infinity, lists, out); return; }
    const len = lp.b - lp.a;
    const gone = Math.floor((a.tH + (now - LATE_S - a.aA) * a.speed - lp.a) / len);   // passes wholly past (a stall)
    if (gone > cur.pass) Object.assign(cur, indices(lists, lp.a), { pass: gone });
    for (;;) {
      handOver({ ...a, tH: a.tH - cur.pass * len }, cur, now, lp.b, lists, out);
      if (cur.pos < lp.b) return;
      Object.assign(cur, indices(lists, lp.a), { pass: cur.pass + 1 });
    }
  }
  // A new mark takes its place in lane l's list. One at a time already handed over sounds from the next pass.
  function insertMark(times, cur, l, t) {
    const p = lowerBound(times, t);
    times.splice(p, 0, t);
    if (cur && t < cur.pos) cur.nextEv[l]++;
    return p;
  }
  // The recording time at which a key went down: what was heard then, the clock read back to the key's own
  // time stamp (milliseconds on the clock of performance.now()).
  const keyTime = (a, lp, audioNow, latency, nowMs, stampMs) =>
    wrapT(lp, dataTime(a, audioNow - latency - (nowMs - stampMs) / 1000));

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
      const r = await getFile(u);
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

  // the drum samples' instrument file (null without one), fetched once
  let samplesFile = null;
  async function loadDrumSamples() {
    if (!samples().length && !sampleInstruments().length) return null;
    if (!samplesFile) samplesFile = (async () => {
      const r = await getFile(DATA + VISOND.drum_samples.file);
      if (!r.ok) throw new Error(`${VISOND.drum_samples.file}: HTTP ${r.status}`);
      return r.arrayBuffer();
    })().catch((err) => { samplesFile = null; throw err; });
    return (await samplesFile).slice(0);           // (a copy: the synth may take the buffer over)
  }

  async function buildSynth(ctx) {
    await ctx.audioWorklet.addModule(PROCESSOR);
    const { WorkletSynthesizer } = await import("./vendor/spessasynth_lib/index.js");
    const synth = new WorkletSynthesizer(ctx);
    await synth.soundBankManager.addSoundBank(await loadSoundFont(), "main");
    const drums = await loadDrumSamples();
    if (drums) await synth.soundBankManager.addSoundBank(drums, "samples");
    await synth.isReady;
    await addChannels(synth);
    return synth;
  }
  // the synth starts with 16 channels; a session with more tracks gets more
  async function addChannels(synth) {
    const want = lastChannelUsed() + 1;
    if (!synth.addNewChannel || want <= synth.midiChannels.length) return;
    for (let i = synth.midiChannels.length; i < want; i++) synth.addNewChannel();
    for (let tries = 0; synth.midiChannels.length < want; tries++) {
      if (tries > 1000) throw new Error(`the instrument did not add its channels (${synth.midiChannels.length} of ${want})`);
      await new Promise((r) => setTimeout(r, 5));
    }
  }

  // A lane's MIDI volume under settings c: the one on its slider (cfg.rollVol), else the session's own. (Matt, 2026-12-12:
  // "Give each fish their own small volume slider": player.json "lane_volume".)
  const laneVolume = (c, l, r) => (c.rollVol && Number.isInteger(c.rollVol[l]) ? c.rollVol[l] : r.volume_cc);

  function applySettings(synth, c) {
    synth.setSystemParameter("monophonicRetrigger", c.retrig);
    synth.setSystemParameter("voiceCap", c.cap);
    synth.setSystemParameter("effectsEnabled", c.reverb);
    for (let i = 0; i <= nTracks(); i++) {
      const sniff = i === nTracks(), ch = sniff ? sniffChannel() : channelOf(i);
      if (sniff) {                                   // the sniffs: an instrument of the main file (bank 0) or a sample's
        const inst = instOf(c.sniffProg);
        synth.controllerChange(ch, 0, inst ? (inst.bank ?? VISOND.drum_samples.bank) : 0);       // (an instrument says its bank when the file has more than one kit)
        synth.programChange(ch, inst ? inst.program : c.sniffProg);
      } else {
        synth.programChange(ch, c.prog[i]);
        if (c.trackVol) synth.controllerChange(ch, 7, c.trackVol[i]);     // each track's volume, where the session gives one
      }
      synth.controllerChange(ch, 72, c.ring);        // MIDI "release time": 64 = the instrument's own
    }
    if (!c.noRolls) rolls().forEach((r, l) => {      // each piano-roll lane: its instrument, level, pan, release
      const ch = rollChannel(l), inst = laneInstOf(l, c.rollProg[l]);
      // a lane that may use the samples says its bank each time (the samples' own, or the instrument file's 0 when it is back on one of those)
      if (r.sample_instruments) synth.controllerChange(ch, 0, inst ? (inst.bank ?? VISOND.drum_samples.bank) : 0);
      synth.programChange(ch, inst ? inst.program : c.rollProg[l]);
      synth.controllerChange(ch, 7, laneVolume(c, l, r));
      synth.controllerChange(ch, 10, r.pan_cc);
      synth.controllerChange(ch, 72, c.ring);
    });
    if (VISOND.events) {                             // the drum channel: the standard kit, the kit's own release
      synth.midiChannels[DRUM_CHANNEL].setDrums(true);     // (channel 9 is drums from the start; this says so)
      synth.programChange(DRUM_CHANNEL, 0);
      synth.controllerChange(DRUM_CHANNEL, 72, 64);
      if (VISOND.drum_volume !== undefined) synth.controllerChange(DRUM_CHANNEL, 7, VISOND.drum_volume);     // player.json "drum_volume"; else the synth's own 100
    }
    if (samples().length) {                          // the drum samples: their bank and instrument, their own release
      synth.controllerChange(SAMPLE_CHANNEL, 0, VISOND.drum_samples.bank);
      synth.programChange(SAMPLE_CHANNEL, VISOND.drum_samples.program);
      synth.controllerChange(SAMPLE_CHANNEL, 72, 64);
      if (VISOND.drum_volume !== undefined) synth.controllerChange(SAMPLE_CHANNEL, 7, VISOND.drum_volume);
    }
    if (hasSniffs()) for (let ch = 0; ch <= Math.max(lastChannelUsed(), SAMPLE_CHANNEL); ch++)     // the two volumes
      synth.controllerChange(ch, 11, expression(ch === sniffChannel() ? c.sniffVol : c.vol, c));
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
    master.gain.value = 0; spikes.gain.value = outGain(cfg);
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
    return { bus, pos: Math.max(0, Math.floor(tData * fs)), pass: 0, sources: [] };    // pass: the loop's, see songSchedule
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
  // partly past starts from where the line is. On a loop (lp) a piece ends at the loop's end, and the next
  // is the loop's start, one pass later. A loop of a few ms needs many pieces a frame, so more are allowed there,
  // and passes wholly past are skipped at once.
  function songSchedule(ctx, sg, a, src, now, lp = null) {
    const CH = Math.round(src.fs / 2);
    const end = lp ? Math.min(src.n, Math.floor(lp.b * src.fs)) : src.n;
    const first = lp ? Math.max(0, Math.floor(lp.a * src.fs)) : 0;
    if (lp) {
      const nowPass = passOf(lp, dataTime(a, now));
      if (nowPass > sg.pass) { sg.pass = nowPass; sg.pos = first; }
    }
    for (let n = 0; n < (lp ? 64 : 4); n++) {
      if (lp && sg.pos >= end && end > first) { sg.pos = first; sg.pass++; }
      if (sg.pos >= end) break;
      const lo = sg.pos, hi = Math.min(end, lo + CH);
      const at = audioTime(a, lo / src.fs + (lp ? sg.pass * (lp.b - lp.a) : 0));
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
    if (lp && sg.pos + 3 * CH > end) src.prefetch(first, first + 3 * CH);     // the repeat's first pieces
  }

  const audioOf = () => audioSrc || (audioSrc = typeof Traces !== "undefined" && Traces.audio ? Traces.audio() : null);
  const songWanted = () => !!(cfg.songOn && VISOND.audio && audioOf());
  // (re)start the song from data time tData (in the loop's pass `pass`) on the current anchor, or end it when
  // it is not wanted
  function songRestart(tData, pass = 0) {
    if (S && song) songEnd(S.ctx, song);
    song = S && A && songWanted() ? songNew(S.ctx, S.master, tData, audioOf().fs) : null;
    if (song) { song.pass = pass; song.bus.gain.value = cfg.songVol; }
  }

  // The pitches of a lane scale in a key, every octave from MIDI 0 to 127, in order: the session's ladder, else worked out from the
  // scale's map (the drop-in page offers its lanes the Chromatic scale, and its ladders are the five-note scales of the units' menu):
  // the notes Live's Scale effect moves the notes of that scale and key to are root + 12 k + each offset the map holds.
  function ladderFromMap(scale, root) {
    const map = VISOND.scale_maps[scale], r = ROOTS.indexOf(root), offsets = [...new Set(map)], out = new Set();
    for (let base = r - 12; base <= 127; base += 12) for (const d of offsets) if (base + d >= 0 && base + d <= 127) out.add(base + d);
    return [...out].sort((a, b) => a - b);
  }
  function ladderOf(scale, root) {
    const given = VISOND.ladders && VISOND.ladders[scale];
    return given && given[root] ? given[root] : ladderFromMap(scale, root);
  }
  // The pitch of every row of lane r under settings c: the chosen scale and key applied as Live's Scale effect
  // does (webview.py lane_pitches is the same rule; the self-test compares the two). A lane of named pitches has
  // no Scale control and plays the pitches the session gives it.
  function lanePitches(r, c) {
    // a lane of one voice for each area (player.json rolls[].row_area, ViSoND tools/make_mesoscope_page.py): a row whose
    // area has Sound unticked in the Areas menu is silent
    if (r.row_area) return r.pitch.map((p, row) => (c.on[r.row_area[row]] ? p : -1));
    const map = c.laneScale && VISOND.scale_maps[c.laneScale];
    if (!map) return r.pitch;
    const root = ROOTS.indexOf(c.laneRoot);
    let pitch = Array.from({ length: r.n_rows }, (_, row) => {
      const incoming = row + 1 + r.shift, above = ((incoming - root) % 12 + 12) % 12;
      return incoming - above + map[above];
    });
    // the lane's own Notes and Octave (Matt, 2026-12-19, of the fish page: "What is the note range across the scale? can I
    // set that please?"): with Notes set, the lane's rows, in rate order, are cut into that many runs as equal as can be
    // (as rate bins that much wider would), run i playing the i-th note of the Scale and Key from the lane's lowest note;
    // then the lane moves by its Octave
    const l = rolls().indexOf(r), own = c.rollNotes ? c.rollNotes[l] || 0 : 0;
    if (own) {
      const ladder = ladderOf(c.laneScale, c.laneRoot), n = Math.min(own, r.n_rows);
      const from = Math.min(lowerBound(ladder, pitch[0]), ladder.length - n);
      pitch = pitch.map((_, row) => ladder[from + Math.floor((row * n) / r.n_rows)]);
    }
    return shiftOctaves(pitch, c.rollOct ? c.rollOct[l] || 0 : 0);
  }
  // A lane of notes made at several rates (player.json rolls[].rates, and .rate, the one it opens on; Matt, 2026-12-17, on the Datta page: "give an option to
  // adjust the note resolution ... I'd like to hear em with more notes", "note rate"). The lane's own lists are the rate it opens on; another rate's are worked
  // out, the first time it is chosen, from its row of every tick (0: a silent tick; row r of the lane is r - 1 here, as the lists have it) at t0 + k / per_s.
  function listsAtRate(r, perS) {
    if (!r._base) r._base = { times_s: r.times_s, rows: r.rows, velocity: r.velocity, dur_ms: r.dur_ms };
    if (perS === r.rate) return r._base;
    const q = r.rates.find((x) => x.per_s === perS);
    if (!q) throw new Error(`${r.label}: no rate of ${perS} notes a second`);
    if (!q._lists) {
      let n = 0;
      for (const x of q.rows) if (x > 0) n++;
      const times = new Float64Array(n), rows = new Uint8Array(n), tick = 1 / q.per_s;
      for (let i = 0, k = 0; i < q.rows.length; i++) if (q.rows[i] > 0) { times[k] = q.t0 + i * tick; rows[k] = q.rows[i] - 1; k++; }
      q._lists = { times_s: times, rows, velocity: new Uint8Array(n).fill(q.velocity), dur_ms: new Float64Array(n).fill(q.dur_ms) };
    }
    return q._lists;
  }
  // Puts each lane at the rate cfg.rollRate gives it: its lists swapped, what has been handed over moved on in the new list, the lane drawn from it.
  function applyRollRates() {
    rolls().forEach((r, l) => {
      if (!r.rates || cfg.rollRate[l] === r._rateNow) return;
      Object.assign(r, listsAtRate(r, cfg.rollRate[l] ?? r.rate));
      r._rateNow = cfg.rollRate[l];
      if (cur && cur.nextRoll) cur.nextRoll[l] = lowerBound(r.times_s, cur.pos);
      if (typeof Traces !== "undefined" && Traces.setRoll) Traces.setRoll(r);
    });
  }
  // The Scale that lanes of rates open on, in the Key C: the one the session names (player.json "default_lane_scale": the
  // electric fish name Pentatonic Minor, Matt 2026-12-11: "get rid of "fish's own", default it to pentatonic minor"), else
  // Chromatic, which moves no row (each row a half step above the one under it, from the lane's shift: what the drop-in
  // page's lanes play). A lane's own note map is no longer a choice.
  const openingLaneScale = () => {
    const maps = VISOND.scale_maps, asked = VISOND.default_lane_scale;
    return Object.hasOwn(maps, asked) ? asked : Object.hasOwn(maps, "Chromatic (12-tone)") ? "Chromatic (12-tone)" : Object.keys(maps)[0];
  };

  // The notes of the piano-roll lanes that are due: pure in what it is given, so the self-test runs it
  // on a made-up clock. idx[l] is lane l's next note not handed over, and is moved on; emit(lane, pitch,
  // velocity, audio time, seconds) takes each note. A switched-off lane and a silent row hand over nothing.
  // `until` (a loop's end): nothing at or after it is handed over.
  function dueRolls(a, now, list, idx, on, emit, pitches = list.map((r) => r.pitch), until = Infinity) {
    for (let l = 0; l < list.length; l++) {
      const r = list[l], d = due(a, now, r.times_s, idx[l], 1);
      const last = until === Infinity ? d : Math.max(idx[l], Math.min(d, lowerBound(r.times_s, until)));
      for (let q = idx[l]; q < last; q++) {
        const at = audioTime(a, r.times_s[q]), pitch = pitches[l][r.rows[q]];
        if (on[l] && pitch >= 0 && at >= now - LATE_S) emit(l, pitch, r.velocity[q], at, r.dur_ms[q] / 1000 / a.speed);
      }
      idx[l] = last;
    }
  }

  // ------------------------------------------------------------ playing
  // what the session sounds, as scheduleTo wants it
  // (player.json "area_voices": each area is sounded by one voice, a lane, and its units are only seen)
  const sessionLists = () => ({ spikes: hasUnits() && !VISOND.area_voices ? ticks : null, sniff: VISOND.sniff || null, events: VISOND.events || [],
                                rolls: rolls(), rollOn: cfg.rollOn, rollPitch });
  function anchor(tH) {
    A = makeAnchor(state.t0, state.t1, layout.W, tH, S.ctx.currentTime, cfg.speed, TE * FS);
    cur = { ...indices(sessionLists(), tH), pass: 0 };
    heardPass = 0;
    songRestart(tH);
    for (const x of sources) x.reset(clock());
  }
  // What another sound source needs of the clock: the audio context and where to connect (the notes' volume, so the
  // Volume setting is theirs too), the anchor, the loop, and the clock's own rules (an unwrapped time u: a loop's
  // pass n of recording time t is u = t + n (b - a)).
  const clock = () => ({ ctx: S.ctx, dest: S.spikes, A, loop, lead: LEAD_S, look: LOOK_S, dataTime, audioTime, wrapT, passOf });
  function addSource(x) { sources.push(x); }
  const mine = () => A && state.t0 === A.own.t0 && state.t1 === A.own.t1 && layout.W === A.W;
  // a loop that fits in the view: the picture holds still and the line sweeps across it
  const stillNow = () => !!loop && loop.b - loop.a <= (state.t1 - state.t0) * (1 + 1e-9);
  const lineShown = () => playing || !!posing;      // the line is drawn: playing, or drawing a clip's frame
  const grid = () => (lineShown() && mine() && !A.fresh && !stillNow() ? { T0: A.T0a, dT: A.dT, j0: A.k } : null);
  // The columns of a new view on the same clock: what has been handed over, the loop's pass and the song stay.
  const regrid = () => { A = makeAnchor(state.t0, state.t1, layout.W, A.tH, A.aA - LEAD_S, A.speed, TE * FS); };
  // While a Shift drag chooses a loop the picture holds under the pointer (viewer.js); the sound goes on.
  function holdView(on) {
    held = !!on;
    if (!held) wasStill = null;
  }
  // the recording time the notes are being handed over from (the audio clock now, not what is heard)
  const nowRec = () => wrapT(loop, dataTime(A, S.ctx.currentTime));

  // What each kind of note sounds like on `synth` at `speed` (the units' pitches from pitches.pitch): handOver's
  // `out`, for Play and for a saved clip's sound alike.
  function voices(synth, speed, pitches) {
    const seconds = cfg.len / 1000 / speed;
    return {
      spike: (q, at) => {
        const row = rows[q], tr = VISOND.row_track[row];
        if (spikePlays(cfg, tr) && !overRate(row) && (!pitches.plays || pitches.plays[row])) { handed++; note(synth, channelOf(tr), pitches.pitch[row], VISOND.velocity, at, seconds); }
      },
      // (a lane on a sample instrument holds each note to the end of the sample at that pitch, whatever its note length and the Speed: as the sniffs')
      roll: (l, pitch, velocity, at, secs) => {
        const inst = laneInstOf(l, cfg.rollProg[l]);
        note(synth, rollChannel(l), pitch, velocity, at, inst ? heldFor(inst, pitch) : secs);
      },
      event: (l, at) => {                 // blinks, gaze shifts, marks: one drum note each, at its time
        const e = VISOND.events[l];
        if (e.silent || !cfg[evOn(e)]) return;
        const [ch, pitch, secs] = eventVoice(e, cfg, speed);
        note(synth, ch, pitch, e.velocity, at, secs);
      },
      sniff: (q, at) => {
        const sn = VISOND.sniff;
        if (!cfg.sniffOn) return;
        const [pitch, secs] = sniffVoice(cfg, sn.bins[q], speed);
        note(synth, sniffChannel(), pitch, sn.velocity, at, secs);
      },
    };
  }
  function schedule() {
    scheduleTo(A, loop, cur, S.ctx.currentTime, sessionLists(), voices(S.synth, A.speed, map));
  }
  // Too many notes (Matt, 2026-12-13: "Caution the user when too many notes are happening"; area sessions): while the
  // synth is at its limit of sounds (at 95% of "Most sounds at once" or more, when it cuts notes to make room), a notice
  // over the picture says so, with the spike notes a second being played. It stays 2 s after the last such moment.
  let handed = 0, rateMark = 0, noteRate = 0, warnUntil = 0, caution = null;
  function watchNotes(now = performance.now()) {
    if (!areas()) return;
    if (!playing || now - rateMark > 2000) { handed = 0; rateMark = now; }        // (a new start: count from here)
    else if (now - rateMark >= 500) { noteRate = handed * 1000 / (now - rateMark); handed = 0; rateMark = now; }
    if (playing && S.synth.voiceCount >= 0.95 * cfg.cap) warnUntil = now + 2000;
    const show = playing && now < warnUntil && noteRate > 0;
    if (!caution) {
      if (!show) return;
      caution = document.createElement("div"); caution.id = "vcaution";
      // at the bottom right (Matt, 2026-12-13: "put the too many notes notice at the bottom right instead of top middle")
      caution.style.cssText = "position:absolute;right:8px;bottom:8px;max-width:340px;z-index:5;background:#fff3cd;" +
        "border:1px solid #b98900;border-radius:6px;padding:6px 12px;font-size:13px;color:#5c4400";
      document.getElementById("stage").appendChild(caution);
    }
    caution.style.display = show ? "block" : "none";
    if (show) caution.textContent = `Too many notes: the synth is at its limit of ${cfg.cap} sounds and is cutting some ` +
      `(about ${Math.round(noteRate / 10) * 10} spike notes a second). Untick ${noun()}s' Sound, or slow down.`;
  }

  // ------------------------------------------------------------ the sound of a saved clip (visond_clip.js)
  // One pass of the loop [a, b) at `speed` as Play sounds it, made in memory, `seconds` long from recording time a: the
  // same instrument file, settings and volume, the same limiter, the same notes (handOver, voices) and, only when Song
  // is checked, the recording's own sound (Matt, 2026-12-08: "it should only be present if the checkbox is checked").
  // Two ways, which give the same samples (the self-test compares them):
  //  - "paused": the page's synth in an offline render that pauses every 0.1 s to take the notes of the next 0.15 s;
  //    all at once would stall it (the synth sorts its queue at every note, and a 60 s clip can hold hundreds of
  //    thousands of notes).
  //  - "engine": where a browser cannot pause an offline render (Firefox): the synth's engine (spessasynth_core) run
  //    here, block by block of 128 samples, each note given at the block where the worklet would act on it.
  // The limiter puts everything a little late (6 ms in Chrome and Firefox, measured as the page runs); that is taken
  // off, so a note sounds at its own time. The last 10 ms fade out, so that notes still ringing end without a click.
  const CLIP_RATE = 48000, CLIP_STEP = 0.1, BLOCK = 128;
  let limiterLate = {};
  // the samples the limiter's output comes after its input at `rate`: an impulse through the same chain
  async function limiterDelay(rate) {
    if (limiterLate[rate] === undefined) {
      const oc = new OfflineAudioContext(1, 8192, rate), b = oc.createBuffer(1, 8192, rate);
      b.getChannelData(0)[1000] = 0.3;
      const src = oc.createBufferSource(), mix = buildMix(oc);
      mix.spikes.gain.value = 1; mix.master.gain.value = 1;
      src.buffer = b; src.connect(mix.spikes); src.start();
      const x = (await oc.startRendering()).getChannelData(0);
      let at = 0;
      for (let i = 1; i < x.length; i++) if (Math.abs(x[i]) > Math.abs(x[at])) at = i;
      if (!(at >= 1000 && at < 1000 + 0.05 * rate)) throw new Error("the limiter's delay could not be measured");
      limiterLate[rate] = at - 1000;
    }
    return limiterLate[rate];
  }
  // The notes of one pass, given to `synth` with audio time 0 at recording time a: give(t) hands over what Play would
  // have handed over by audio time t, so calling it every CLIP_STEP hands over each note once, ahead of its time.
  function passNotes(a, b, speed, synth) {
    const lists = sessionLists(), anchor = { tH: a, aA: 0, speed }, next = indices(lists, a), out = voices(synth, speed, pitchMap(cfg));
    return (t) => handOver(anchor, next, t, b, lists, out);
  }
  const canPause = () => typeof OfflineAudioContext !== "undefined" && typeof OfflineAudioContext.prototype.suspend === "function";
  // The recording's own sound for a clip of [a, b), read before the render: its samples from the audio lane's file, or
  // null when Song is not checked (or the page has none). A file that cannot be loaded stops the clip with the reason.
  async function clipSong(a, b) {
    if (!songWanted()) return null;
    const au = audioOf(), lo = Math.max(0, Math.floor(a * au.fs)), hi = Math.max(lo, Math.min(au.n, Math.floor(b * au.fs)));
    const x = new Int16Array(hi - lo), CH = 1 << 16;
    for (let p = lo; p < hi; p += CH) {
      const q = Math.min(hi, p + CH);
      let w = au.window(p, q);
      for (let i = 0; !w; i++) {
        if (au.failed) throw new Error(`the recording's sound could not be loaded: ${au.failed}`);
        if (i >= 3000) throw new Error("the recording's sound did not arrive");
        await new Promise((r) => setTimeout(r, 10));
        w = au.window(p, q);
      }
      x.set(w, p - lo);
    }
    return { fs: au.fs, lo, hi, x };
  }
  // The song into an offline render as Play sounds it (songSchedule: half seconds of the recording at the Speed chosen)
  // at Song volume into `dest`, the limiter's input, from audio time 0 to the loop's end; 5 ms fades keep its two ends
  // from clicking.
  function addSong(ctx, dest, s, speed, volume) {
    if (!s || s.hi <= s.lo) return;
    const sg = songNew(ctx, dest, 0, s.fs), anchor = { tH: s.lo / s.fs, aA: 0, speed };
    const src = { fs: s.fs, n: s.hi, window: (p, q) => s.x.subarray(p - s.lo, q - s.lo), prefetch: () => {} };
    const end = (s.hi - s.lo) / s.fs / speed, ramp = Math.min(0.005, end / 2);
    sg.pos = s.lo;
    // as Play does every frame: all that is due by each `now` (songSchedule gives at most a few pieces a call, so it is
    // called until it gives no more; the first `now` is before 0, so that nothing is late)
    for (let now = -0.1; now < end; now += 0.5) for (let was = -1; was !== sg.pos;) { was = sg.pos; songSchedule(ctx, sg, anchor, src, now); }
    sg.bus.gain.setValueAtTime(0, 0);
    sg.bus.gain.linearRampToValueAtTime(volume, ramp);
    sg.bus.gain.setValueAtTime(volume, end - ramp);
    sg.bus.gain.linearRampToValueAtTime(0, end);
  }
  // The other sound sources (addSource: the rotating waves) into an off-line render, as Play sounds them in one pass of
  // the loop [a, b): each source's copy (a source of its own, so Play's is left as it was) is given a clock that puts
  // recording time a at 0 s, then all that is due every 1/60 s, as Play's frames give it, before the render starts. Each
  // goes into dest, the spikes' gain, as on Play (its Volume, then the limiter).
  function addSources(ctx, dest, a, b, speed, seconds) {
    const c = { ctx, dest, A: { tH: a, aA: 0, speed }, loop: { a, b }, lead: LEAD_S, look: LOOK_S, dataTime, audioTime, wrapT, passOf };
    let added = 0;
    for (const x of sources) {
      const y = x.copy ? x.copy() : null;
      if (!y) continue;
      y.reset(c, 0);
      for (let k = 0, now = 0; now < seconds; now = ++k / 60) y.schedule(c, now);
      added++;
    }
    return added;
  }
  // n samples of the clip plus the `late` the limiter takes, the synth and the limiter in one offline render, paused
  // every CLIP_STEP to take the next notes
  async function renderPaused(a, b, speed, n, late, rate, song) {
    const ctx = new OfflineAudioContext(2, n + late, rate);
    const synth = await buildSynth(ctx);
    const { spikes, master } = buildMix(ctx);
    master.gain.value = 1;
    synth.connect(spikes);
    applySettings(synth, cfg);
    addSong(ctx, master, song, speed, cfg.songVol);
    addSources(ctx, spikes, a, b, speed, (n + late) / rate);
    let notes = 0, failed = null;
    const give = passNotes(a, b, speed, { noteOn: (...x) => { notes++; synth.noteOn(...x); }, noteOff: (...x) => synth.noteOff(...x) });
    give(0);
    for (let k = 1; k * CLIP_STEP * rate < n; k++) {
      ctx.suspend(k * CLIP_STEP).then(async () => {
        try {
          give(k * CLIP_STEP);
          await synth.getSnapshot();              // what was sent has reached the instrument
        } catch (err) { failed = failed || err; }
        await ctx.resume();
      }, (err) => { failed = failed || err; });
    }
    await synth.getSnapshot();
    const buf = await ctx.startRendering();
    if (failed) throw failed;
    return { buf, notes };
  }
  // the same, with the synth's engine run here: the notes in the order of their times, each given before the first
  // block of 128 samples that starts at or after its time (the worklet's rule), then the limiter on the result
  async function renderEngine(a, b, speed, n, late, rate, song) {
    const { SpessaSynthProcessor, SoundBankLoader } = await import("spessasynth_core");
    const engine = new SpessaSynthProcessor(rate, { eventsEnabled: false });
    engine.soundBankManager.addSoundBank(SoundBankLoader.fromArrayBuffer(await loadSoundFont()), "main");
    const drums = await loadDrumSamples();
    if (drums) engine.soundBankManager.addSoundBank(SoundBankLoader.fromArrayBuffer(drums), "samples");
    await engine.ready;
    while (engine.midiChannels.length <= lastChannelUsed()) engine.createMIDIChannel();
    applySettings(engine, cfg);
    const events = [];                              // [time, 1 on or 0 off, channel, pitch, loudness]
    const give = passNotes(a, b, speed, { noteOn: (ch, p, v, o) => events.push([o.time, 1, ch, p, v]),
                                          noteOff: (ch, p, o) => events.push([o.time, 0, ch, p]) });
    for (let k = 0; ; k++) { give(k * CLIP_STEP); if (k * CLIP_STEP * rate >= n) break; }
    events.sort((x, y) => x[0] - y[0]);             // (a stable sort: notes at one time keep their order, as queued)
    const length = Math.ceil((n + late) / BLOCK) * BLOCK, left = new Float32Array(length), right = new Float32Array(length);
    for (let i = 0, j = 0; i < length; i += BLOCK) {
      for (const now = i / rate; j < events.length && events[j][0] <= now; j++) {
        const [, on, ch, p, v] = events[j];
        if (on) engine.noteOn(ch, p, v); else engine.noteOff(ch, p);
      }
      engine.process(left, right, i, BLOCK);
      if (i % rate < BLOCK) await new Promise((r) => setTimeout(r, 0));     // once a second of sound: the page breathes
    }
    const ctx = new OfflineAudioContext(2, n + late, rate), input = ctx.createBuffer(2, length, rate);
    input.copyToChannel(left, 0); input.copyToChannel(right, 1);
    const src = ctx.createBufferSource(), mix = buildMix(ctx);
    mix.master.gain.value = 1;
    src.buffer = input; src.connect(mix.spikes); src.start();
    addSong(ctx, mix.master, song, speed, cfg.songVol);
    addSources(ctx, mix.spikes, a, b, speed, (n + late) / rate);
    return { buf: await ctx.startRendering(), notes: events.length / 2 };
  }
  async function renderSound(a, b, speed, seconds, rate = CLIP_RATE, how = canPause() ? "paused" : "engine") {
    const n = Math.round(seconds * rate), late = await limiterDelay(rate), song = await clipSong(a, b);
    const { buf, notes } = await (how === "paused" ? renderPaused : renderEngine)(a, b, speed, n, late, rate, song);
    const fade = Math.min(n, Math.round(0.01 * rate));
    const channels = [0, 1].map((c) => {
      const x = buf.getChannelData(c).slice(late, late + n);
      for (let i = 0; i < fade; i++) x[n - 1 - i] *= i / fade;
      return x;
    });
    return { rate, channels, notes, song: !!song && song.hi > song.lo };
  }

  // The notes of one pass of the loop [a, b) at `speed` as a MIDI file wants them (Matt, 2026-12-12: "make it possible to
  // save out a midi file"): the very notes the off-line render is given (passNotes: the same hand-over and voices as Play
  // and a clip's sound), each as [start s, end s, channel, pitch, velocity] in seconds of the file, with recording time a
  // at 0 and the Speed applied, and for each channel that has notes its instrument and controllers (what applySettings sends
  // the instrument: volume 7, pan 10, release 72). What is not a MIDI note is left out and counted: the drum samples and
  // the sample instruments of the sniffs and of a lane of notes (they play on a channel that has no General MIDI instrument),
  // the rotating waves' own sound (addSource), and the recording's own sound (Song).
  // a channel's controller 11 for a MIDI file: only where Sniff volume and Spike volume differ
  const volumeCc = (v) => (hasSniffs() && expression(v, cfg) < 127 ? { 11: expression(v, cfg) } : {});
  function midiOf(a, b, speed, seconds) {
    const open = new Map(), notes = [];
    const give = passNotes(a, b, speed, {
      noteOn: (ch, p, v, o) => { const g = ch === SAMPLE_CHANNEL ? gmOfKey(p) : null; if (g !== null) { ch = DRUM_CHANNEL; p = g; } open.set(ch * 128 + p, [o.time, ch, p, v]); },
      noteOff: (ch, p, o) => { const g = ch === SAMPLE_CHANNEL ? gmOfKey(p) : null; if (g !== null) { ch = DRUM_CHANNEL; p = g; } const n = open.get(ch * 128 + p); open.delete(ch * 128 + p); if (n) notes.push([n[0], o.time, n[1], n[2], n[3]]); },
    });
    for (let k = 0; ; k++) { give(k * CLIP_STEP); if (k * CLIP_STEP >= seconds) break; }
    const used = new Set(notes.map((n) => n[2])), channels = [];
    const add = (ch, name, program, cc) => { if (used.has(ch) && !channels.some((c) => c.ch === ch)) channels.push({ ch, name, program, cc }); };
    if (hasUnits()) for (let i = 0; i < nTracks(); i++) add(channelOf(i), trackName(i), cfg.prog[i], { ...(cfg.trackVol ? { 7: cfg.trackVol[i] } : {}), 72: cfg.ring, ...volumeCc(cfg.vol) });
    if (hasUnits() && VISOND.sniff && !instOf(cfg.sniffProg)) add(sniffChannel(), "Sniffs", cfg.sniffProg, { 72: cfg.ring, ...volumeCc(cfg.sniffVol) });
    rolls().forEach((r, l) => { if (!laneInstOf(l, cfg.rollProg[l])) add(rollChannel(l), r.label, cfg.rollProg[l], { 7: laneVolume(cfg, l, r), 10: r.pan_cc, 72: cfg.ring }); });
    if (VISOND.events) add(DRUM_CHANNEL, "Drums", 0, { 72: 64, ...(VISOND.drum_volume !== undefined ? { 7: VISOND.drum_volume } : {}) });
    notes.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
    const unfit = areas() && areas().merge_midi !== false ? fitMidiChannels(notes, channels) : 0;
    return { notes, channels, seconds, skipped: { notes: unfit + notes.filter((n) => !channels.some((c) => c.ch === n[2])).length,
                                                  sources: sources.filter((x) => x.copy).length, song: songWanted() } };
  }

  // A MIDI file holds 16 channels: an area session's tracks go to one channel for each instrument they play (channels 0
  // to 8 and 10 to 14), sniffs to channel 15, drums stay on 9. Notes of instruments past those 14 are left out; returns
  // how many.
  function fitMidiChannels(notes, channels) {
    const free = [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14], byProgram = new Map(), to = new Map(), out = [];
    for (let i = 0; i < nTracks(); i++) {
      const program = cfg.prog[i];
      if (!byProgram.has(program) && free.length) {
        const ch = free.shift();
        byProgram.set(program, ch);
        out.push({ ch, name: `Areas on ${(VISOND.soundfont.presets.find((x) => x[0] === program) || [0, `program ${program}`])[1]}`,
                   program, cc: { 72: cfg.ring, ...volumeCc(cfg.vol) } });
      }
      if (byProgram.has(program)) to.set(channelOf(i), byProgram.get(program));
    }
    if (VISOND.sniff && !instOf(cfg.sniffProg)) { to.set(sniffChannel(), 15); out.push({ ch: 15, name: "Sniffs", program: cfg.sniffProg, cc: { 72: cfg.ring, ...volumeCc(cfg.sniffVol) } }); }
    if (VISOND.area_voices) rolls().forEach((r, l) => {        // the area voices' lane keeps a channel of its own
      if (!free.length) return;
      const ch = free.shift();
      to.set(rollChannel(l), ch);
      out.push({ ch, name: r.label, program: cfg.rollProg[l], cc: { 7: laneVolume(cfg, l, r), 10: r.pan_cc, 72: cfg.ring } });
    });
    to.set(DRUM_CHANNEL, DRUM_CHANNEL);
    const drums = channels.find((c) => c.ch === DRUM_CHANNEL);
    if (drums) out.push(drums);
    const total = notes.length;
    let k = 0;
    for (const n of notes) if (to.has(n[2])) notes[k++] = [n[0], n[1], to.get(n[2]), n[3], n[4]];
    notes.length = k;
    const used = new Set(notes.map((n) => n[2]));
    channels.splice(0, channels.length, ...out.filter((c) => used.has(c.ch)));
    return total - k;
  }

  function shiftCanvases() {
    const c = document.getElementById("gl");
    c.style.transform = shiftCss ? `translateX(${-shiftCss}px)` : "";
    c.style.clipPath = shiftCss ? `inset(0 0 0 ${shiftCss}px)` : "";
  }
  // The line, and the raster's shift, with the line at recording time t. p: where a scrolling view is (position or
  // positionAt), or null while the picture holds still, or is held by a Shift drag (its shift then stays).
  function placeLine(t, p) {
    if (!p) {
      if (!held) shiftCss = 0;
      head = { x: layout.x + (t - state.t0) / (state.t1 - state.t0) * layout.w - shiftCss, t };
      return;
    }
    shiftCss = Math.floor(p.frac * state.block) / layout.dpr;
    head = { x: layout.x + (p.col - p.frac) * (state.block / layout.dpr), t };
  }
  const firstColumn = (a) => Math.ceil((TS * FS - a.T0a) / a.dT - 1e-6);      // a scrolling view's first: the session's start
  // Moves a scrolling view to the column of p and draws it; false when there is nothing to move.
  function scrollTo(p) {
    if (!p || (p.k === A.k && !A.fresh)) return false;
    A.k = p.k; A.fresh = false;
    state.t0 = (A.T0a + p.k * A.dT) / FS; state.t1 = state.t0 + A.s;
    clampView();
    A.own = { t0: state.t0, t1: state.t1 };
    render();
    return true;
  }

  function tick() {
    if (!playing) return;
    raf = requestAnimationFrame(tick);
    frame();
  }
  // one animation frame of playing (the self-test calls it on a stand-in for the audio engine)
  function frame() {
    const ctx = S.ctx, still = stillNow();
    watchNotes();
    if (!held && still !== wasStill) {
      if (still && wasStill === false) showLoop();      // zoomed out until the loop fits: all of it into view
      wasStill = still; shiftCss = 0; shiftCanvases(); render();
    }
    // The view was moved or zoomed. Without a loop: go on from its middle. A loop goes on where it is, on the same
    // clock; a scrolling one only needs its columns laid out again (one that fits in the view does not care). Only
    // the speed changed: from here.
    if (loop) {
      if (cfg.speed !== A.speed) anchor(nowRec());
      else if (!still && !held && !mine()) regrid();
    } else if (!held && !mine()) { anchor(0.5 * (state.t0 + state.t1)); viewMovedAt = performance.now(); }
    else if (cfg.speed !== A.speed) anchor(dataTime(A, ctx.currentTime));
    const l = ctx.outputLatency || ctx.baseLatency || 0;
    lat = lat < 0 ? l : lat + 0.05 * (l - lat);
    const heard = ctx.currentTime - lat, u = dataTime(A, heard), tNow = wrapT(loop, u);
    if (!loop && tNow >= TE) { stop(); return; }
    // A source may ask to go on from later (a stretch with nothing to hear): not on a loop, not while a Shift drag holds
    // the picture, not while a mouse button is down nor in the 0.7 s after the view was moved (the line would pull the
    // view away from the hand). It is told how far past the line sound has been handed over (the output's latency and
    // LOOK_S), so as not to cut that.
    if (!loop && !held && !pressed && performance.now() - viewMovedAt > 700) {
      for (const x of sources) {
        const tj = x.skipTo ? x.skipTo(tNow, A.speed, LEAD_S, Math.max(0, lat) + LOOK_S) : null;
        if (tj !== null && tj > tNow && tj < TE) { anchor(tj); return; }     // the next frame goes on from there
      }
    }
    // the scrolling view's place; none while the picture holds still
    const p = held || still ? null : loop ? positionAt(A, tNow, firstColumn(A)) : position(A, heard);
    placeLine(tNow, p);
    const pass = loop ? passOf(loop, u) : 0;
    if (pass !== heardPass) { heardPass = pass; VideoPanel.jump(tNow, cfg.speed); }     // a loop's repeat
    VideoPanel.follow(tNow, cfg.speed);        // the video (if the session has one) plays on the playhead
    shiftCanvases();
    if (!scrollTo(p)) {
      if (rendered !== viewKey()) render();
      else if (shiftCss !== drawn.shift || Math.abs(head.x - drawn.x) > 0.3) { drawOverlay(); Traces.draw(); }
    }
    schedule();
    if (song) songSchedule(ctx, song, A, audioOf(), ctx.currentTime, loop);
    for (const x of sources) x.schedule(clock(), ctx.currentTime);
    if (frames++ % 15 === 0) { updateStatus(); showNow(); }
  }

  // ------------------------------------------------------------ a saved clip's pictures (visond_clip.js)
  // No sound and no clock. setSaving(true) stops Play and keeps it stopped. poseStart() brings the loop into view
  // and lays the columns out as Play does; pose(t) draws the page with the line at recording time t, holding still or
  // scrolling by Play's own rule; poseView() draws a given view with no line (a clip's zoom in, before its playback);
  // poseEnd() puts the view back.
  function setSaving(on) {
    saving = !!on;
    if (saving) { saveToken = ++startToken; stop(); held = false; }
  }
  function poseStart() {
    if (!loop || playing || posing) return false;
    posing = { view: [state.t0, state.t1, state.n0, state.n1] };
    pinned = null; held = false; wasStill = null; shiftCss = 0; head = null;
    showLoop();                    // as start() does
    A = makeAnchor(state.t0, state.t1, layout.W, loop.a, 0, cfg.speed, TE * FS);
    shiftCanvases(); render();
    return true;
  }
  function pose(t) {
    if (!posing) return;
    const p = stillNow() ? null : positionAt(A, t, firstColumn(A));
    placeLine(t, p);
    shiftCanvases();
    // (a redraw that is waiting, as after the canvases were reset, is done now: a frame must not catch them empty)
    if (!scrollTo(p)) { if (dirty) render(); else { drawOverlay(); Traces.draw(); } }
  }
  function poseEnd() {
    if (!posing) return;
    const [t0, t1, n0, n1] = posing.view;
    posing = null; A = null; head = null; shiftCss = 0; shiftCanvases();
    state.t0 = t0; state.t1 = t1; state.n0 = n0; state.n1 = n1; clampView(); render();
  }
  function poseView([t0, t1, n0, n1]) {
    if (!posing) return;
    head = null; shiftCss = 0; shiftCanvases();
    state.t0 = t0; state.t1 = t1; state.n0 = n0; state.n1 = n1; clampView(); render();
  }

  // ------------------------------------------------------------ the loop and the marks, from the page
  // Bring the loop into view: if it fits, the view is moved (not zoomed) to hold it; if it is longer than the view,
  // its start goes to the middle, where a scrolling line starts.
  function showLoop() {
    const s = state.t1 - state.t0;
    if (loop.b - loop.a <= s * (1 + 1e-9)) {
      if (loop.a >= state.t0 && loop.b <= state.t1) return;
      state.t0 = 0.5 * (loop.a + loop.b) - s / 2;
    } else state.t0 = loop.a - s / 2;
    state.t1 = state.t0 + s;
    clampView();
    render();
  }
  // The stretch Play repeats (Shift + drag); a loop made while playing starts at once. Under 1 ms, the viewer's own
  // shortest window, is refused: a stretch of nearly no length would need endless passes scheduled.
  function setLoop(t0, t1) {
    if (saving) return;
    const a = Math.max(TS, Math.min(t0, t1)), b = Math.min(TE, Math.max(t0, t1));
    if (!(b - a >= 0.001)) { say("a loop is at least 1 ms long"); return; }
    loop = { a, b };
    if (playing) { showLoop(); anchor(a); wasStill = null; }
    requestRender(); updateStatus();
  }
  // No loop (Shift + click): playing goes on from where it is.
  function clearLoop() {
    if (!loop || saving) return;
    const t = playing ? nowRec() : null;
    loop = null;
    if (playing) {
      if (t < state.t0 || t > state.t1) { const s = state.t1 - state.t0; state.t0 = t - s / 2; state.t1 = t + s / 2; clampView(); render(); }
      anchor(t); wasStill = null;
    }
    requestRender(); updateStatus();
  }
  function say(text, ms = 2500) {
    flash = text; flashUntil = performance.now() + ms; updateStatus();
    clearTimeout(flashTimer); flashTimer = setTimeout(updateStatus, ms + 100);     // (stopped, nothing else redraws it)
  }
  // M: a mark at the line's time on the Marks lane, only while playing. stamp: the key event's time stamp.
  // Returns the mark's time, or null.
  function mark(stamp) {
    const l = (VISOND.events || []).findIndex((e) => e.grows);
    if (l < 0) return null;
    if (!playing || !A || !S) { say("M drops a mark while playing"); return null; }
    const e = VISOND.events[l];
    const t = keyTime(A, loop, S.ctx.currentTime, Math.max(0, lat), performance.now(), stamp);
    insertMark(e.times_s, cur, l, t);
    Traces.grow(e);
    say(`mark at ${t.toFixed(3)} s (${e.times_s.length} ${e.times_s.length === 1 ? "mark" : "marks"})`);
    return t;
  }

  function afterRender() { rendered = viewKey(); }

  async function start() {
    if (playing || loading || saving) return;
    const token = ++startToken;
    // true when this Play was overtaken while it waited (by Save clip, or by Play again): it ends here, stopped
    const overtaken = () => {
      if (startToken === token) return false;
      if (startToken === saveToken) S.ctx.suspend();        // (by Save clip alone: the audio can rest)
      syncUI();
      return true;
    };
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
    if (overtaken()) return;
    applySettings(S.synth, cfg);
    map = pitchMap(cfg);
    if (loop) showLoop();          // a loop: from its start
    let tStart = loop ? loop.a : state.t0 <= TS ? state.t0 : 0.5 * (state.t0 + state.t1);
    if (songWanted()) {            // the first half second of the song has to be here when the line starts
      const au = audioOf(), lo = Math.floor(tStart * au.fs), CH = Math.round(au.fs / 2);
      for (let i = 0; i < 80 && !au.window(lo, lo + CH) && !au.failed; i++) await new Promise((r) => setTimeout(r, 25));
    }
    if (overtaken()) return;
    if (loop) { showLoop(); tStart = loop.a; }     // (a loop may have been chosen while the song was on its way)
    pinned = null;                 // a pinned readout would sit on a picture that holds still
    playing = true; lat = -1; frames = 0; wasStill = null; held = false;
    anchor(tStart);
    S.master.gain.cancelScheduledValues(S.ctx.currentTime);
    S.master.gain.setTargetAtTime(1, S.ctx.currentTime, 0.02);
    S.spikes.gain.value = outGain(cfg);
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
    for (const x of sources) x.end(S.ctx);
    warnUntil = 0; if (caution) caution.style.display = "none";
    // notes already handed over start within LOOK_S: silence them too, then rest the audio
    flushTimer = setTimeout(() => { if (!playing) S.synth.stopAll(true); }, (LOOK_S + 0.1) * 1000);
    suspendTimer = setTimeout(() => { if (!playing) S.ctx.suspend(); }, 700);
    shiftCss = 0; head = null; A = null;
    VideoPanel.unfollow();
    shiftCanvases(); syncUI(); showNow(); requestRender();
  }
  const toggle = () => (playing ? stop() : start());

  // ------------------------------------------------------------ drawing, status
  const onPlot = (x) => x >= layout.x - 1 && x <= layout.x + layout.w + 1;     // (a still view can be panned away from the loop)
  function drawHead(ctx) {
    if (!lineShown() || !head) return;
    drawn = { x: head.x, shift: shiftCss };
    if (!onPlot(head.x)) return;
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
    const noteText = flash && performance.now() < flashUntil ? ` · ${flash}` : "";      // (a message: always shown)
    if (loading) return ` · loading instruments (${VISOND.soundfont.name})` + noteText;
    if (failed) return ` · sound could not start: ${failed}` + noteText;
    const loopText = loop ? ` · loop ${loop.a.toFixed(3)} to ${loop.b.toFixed(3)} s` : "";
    if (!playing) return loopText + noteText;
    const au = cfg.songOn && VISOND.audio ? audioOf() : null;
    return ` · playing at ${speedText()} · ${S.synth.voiceCount} sounds now` + sources.map((x) => (x.status ? x.status() : "")).join("") +
      (song ? " · song" : "") + (au && au.failed ? ` · song audio could not load: ${au.failed}` : "") + loopText + noteText;
  }
  // each track's or lane's range now, as the label of its Notes and Octave line
  function showRanges() {
    const els = document.querySelectorAll("#vsound [data-range]");
    if (!els.length) return;
    const said = (lo, hi, k) => `${noteName(lo)} to ${noteName(hi)}, ${k} note${k === 1 ? "" : "s"}`;
    const m = perTrack() ? pitchMap(cfg) : null;
    for (const el of els) {
      const [, kind, i] = el.dataset.range.match(/^(track|lane)(\d+)$/);
      if (kind === "track") { const x = m.per[+i]; el.textContent = x.notes ? said(x.low, x.high, x.notes) : ""; continue; }
      const p = lanePitches(rolls()[+i], cfg).filter((q) => q >= 0);
      el.textContent = p.length ? said(Math.min(...p), Math.max(...p), new Set(p).size) : "";
    }
  }
  function showNow() {
    showRanges();
    const el = document.getElementById("vnow");
    if (!el) return;
    if (areas()) {
      el.textContent = `Each ${noun()}'s octave${areas().volume === undefined ? " and number of notes" : ", number of notes and volume"}: the ${Noun()}s menu.` +
        (playing ? ` Sounds playing now: ${S.synth.voiceCount} of at most ${cfg.cap}.` : "");
      const sn = document.getElementById("vsniffnow");
      if (sn && VISOND.sniff) { const q = sniffMap(cfg); sn.textContent = `${q.notes} notes, ${noteName(q.low)} to ${noteName(q.high)}, in the Scale and Key above`; }
      return;
    }
    const m = pitchMap(cfg);
    el.textContent = `${m.notes} notes, ${noteName(m.low)} to ${noteName(m.high)}` +
      (m.fewer ? " (this scale has no more pitches)" : "") +
      (m.moved ? " (lowest note moved down so they fit)" : "") +
      (playing ? ` · sounds playing now: ${S.synth.voiceCount} of at most ${cfg.cap}` : "");
    const sn = document.getElementById("vsniffnow");
    if (sn && VISOND.sniff) {
      const s = sniffMap(cfg);
      sn.textContent = `${s.notes} notes, ${noteName(s.low)} to ${noteName(s.high)}, in the Scale and Key above` +
        (s.moved ? " (lowest note moved down so they fit)" : "");
    }
  }

  // ------------------------------------------------------------ controls
  function changed() {
    if (S && playing && cfg.songOn !== !!song) {
      const u = dataTime(A, S.ctx.currentTime);
      songRestart(wrapT(loop, u), loop ? passOf(loop, u) : 0);
    }
    if (S) applySettings(S.synth, cfg);
    if (S) S.spikes.gain.setTargetAtTime(outGain(cfg), S.ctx.currentTime, 0.02);
    if (S && song) song.bus.gain.setTargetAtTime(cfg.songVol, S.ctx.currentTime, 0.02);
    map = pitchMap(cfg);
    if (canFlip() && turnAxisTitles()) { computeLayout(); requestRender(); }
    applyRollRates();
    rollPitch = rolls().map((r) => lanePitches(r, cfg));
    if (areas() && typeof showTracks === "function") showTracks(cfg.show, cfg.maxRate, false, drawnOnly(map));
    showNow(); scheduleHash();
  }

  function syncUI() {
    const b = document.getElementById("sonify");
    if (!b) return;
    b.textContent = loading ? "Loading…" : playing ? "Stop" : "Play";
    for (const el of document.querySelectorAll("#vsound [data-key], #vareas [data-key], #bar [data-key]")) {
      const key = el.dataset.key, i = el.dataset.i;
      const v = i === undefined ? cfg[key] : cfg[key][+i];
      if (key === "rollVol") el.title = `${rolls()[+i].label} volume ${v} of 127 (MIDI volume; 127 is full)`;
      if (key === "trackVol" && i !== undefined) el.title = `${trackName(+i)} volume ${v} of 127 (MIDI volume; 127 is full)`;
      if (el.type === "checkbox") el.checked = !!v;
      else el.value = key === "speed" ? String(SPEEDS.reduce((a, s) => Math.abs(s[0] - v) < Math.abs(a - v) ? s[0] : a, SPEEDS[0][0])) : String(v);
    }
    if (areas()) syncAll();
    showNow();
  }

  // ------------------------------------------------------------ the Areas menu (area sessions)
  // One row for each area: Show (its rows in the picture), Sound, its instrument, the octave its notes start at, and the
  // most notes its units are lumped into (1 to 36, Matt: "I want the options to go up to 36"), and its volume where the
  // session gives one. The top row sets every area at once. Opened and closed by the Areas button (named after the
  // session's noun for its tracks: "Clusters" on the drop-in page).
  const OCTAVES = [1, 2, 3, 4, 5, 6, 7];
  function areasMenu(gear, instruments, select, box, slider) {
    const button = document.createElement("button"); button.id = "vareasbtn"; button.textContent = `${Noun()}s`;
    const loud = areas().volume !== undefined;
    button.title = `Each ${areas().noun ? noun() : "brain area"}: shown or hidden, sound on or off, instrument, octave${loud ? ", number of notes and volume" : " and number of notes"}`;
    gear.after(button);
    const menu = document.createElement("div"); menu.id = "vareas";
    menu.style.cssText = "position:absolute;left:12px;top:52px;max-height:calc(100% - 90px);overflow:auto;z-index:6;" +
      "background:#fff;border:1px solid #c9ced6;border-radius:8px;padding:8px 10px;font-size:12px;color:var(--ink);" +
      "box-shadow:0 4px 16px rgba(0,0,0,.12);display:none";
    document.body.appendChild(menu);
    button.addEventListener("click", () => { button.blur(); menu.style.display = menu.style.display === "none" ? "block" : "none"; });
    if (areas().max_rate_row !== false) {
      const rateRow = document.createElement("label"); rateRow.style.cssText = "display:block;margin:0 0 6px";
      const rate = select([[0, "none"], ...MAX_RATES.map((v) => [v, `${v}`])], "maxRate", undefined, (e) => +e.value);
      rate.title = "Units whose mean rate over the recording is above this are not drawn and play no notes";
      rateRow.append("Max mean firing rate (spikes/s) ", rate);
      menu.appendChild(rateRow);
    }
    const table = document.createElement("table"); table.style.borderCollapse = "collapse"; menu.appendChild(table);
    const tr = (cells, tag = "td") => {
      const r = document.createElement("tr");
      for (const c of cells) { const d = document.createElement(tag); d.style.cssText = "padding:1px 5px;text-align:left;white-space:nowrap"; if (typeof c === "string") d.textContent = c; else d.appendChild(c); r.appendChild(d); }
      table.appendChild(r); return r;
    };
    tr([Noun(), "Units", "Show", "Sound", "Instrument", "Octave", "Notes", ...(loud ? ["Volume"] : [])], "th");
    const nums = (list) => list.map((v) => [v, String(v)]);
    const all = (key, el, read) => {
      el.dataset.all = key;
      el.addEventListener("change", () => {
        const v = read(el); el.blur();
        if (v !== null) cfg[key] = cfg[key].map(() => v);
        changed(); syncUI();
      });
      return el;
    };
    const check = () => { const c = document.createElement("input"); c.type = "checkbox"; return c; };
    const pick = (entries) => { const s = document.createElement("select"); for (const [v, t] of [["", "…"], ...entries]) { const o = document.createElement("option"); o.value = v; o.textContent = t; s.appendChild(o); } return s; };
    const every = () => { const v = slider(); v.setAttribute("aria-label", `every ${noun()}'s volume`); return all("trackVol", v, (e) => +e.value); };
    tr([`All ${noun()}s`, String(VISOND.n_units), all("show", check(), (e) => e.checked), all("on", check(), (e) => e.checked),
        all("prog", pick(instruments), (e) => (e.value === "" ? null : +e.value)),
        all("oct", pick(nums(OCTAVES)), (e) => (e.value === "" ? null : +e.value)),
        all("nmax", pick(nums(Array.from({ length: areas().max_notes }, (_, i) => i + 1))), (e) => (e.value === "" ? null : +e.value)),
        ...(loud ? [every()] : [])])
      .style.borderBottom = "1px solid #c9ced6";
    const hues = (typeof meta !== "undefined" && meta.probe_hues) || [];
    for (let i = 0; i < nTracks(); i++) {
      const name = document.createElement("span");
      const swatch = document.createElement("span");
      swatch.style.cssText = `display:inline-block;width:8px;height:8px;margin-right:5px;background:${hues[i] || "#888"}`;
      name.append(swatch, trackName(i));
      const units = document.createElement("span"); units.dataset.units = i; units.textContent = String(VISOND.tracks[i].units);
      const vol = loud ? [slider(i)] : [];
      if (loud) vol[0].setAttribute("aria-label", `${trackName(i)} volume`);
      tr([name, units, box("show", i), box("on", i), select(instruments, "prog", i, (e) => +e.value),
          select(nums(OCTAVES), "oct", i, (e) => +e.value),
          select(nums(Array.from({ length: areas().max_notes }, (_, k) => k + 1)), "nmax", i, (e) => +e.value), ...vol]);
    }
  }
  // the top row's controls show the value every area shares, else blank (a checkbox: half marked); the Units column, how
  // many of each area's units the Max mean rate leaves, over all of them
  function syncAll() {
    const left = VISOND.tracks.map(() => 0), plays = pitchMap(cfg).plays;
    for (let r = 0; r < VISOND.n_units; r++) if (!overRate(r) && (!plays || plays[r])) left[VISOND.row_track[r]]++;
    for (const el of document.querySelectorAll("#vareas [data-units]")) {
      const i = +el.dataset.units, all = VISOND.tracks[i].units;
      el.textContent = left[i] === all ? String(all) : `${left[i]}/${all}`;
    }
    for (const el of document.querySelectorAll("#vareas [data-all]")) {
      const list = cfg[el.dataset.all], same = list.every((v) => v === list[0]);
      if (el.type === "checkbox") { el.checked = same && !!list[0]; el.indeterminate = !same; }
      else if (el.type === "range") { if (same) el.value = String(list[0]); }      // (a slider has no blank)
      else el.value = same ? String(list[0]) : "";
    }
  }

  function setup() {
    cfg.on = Array(nTracks()).fill(true);
    cfg.prog = Array.from({ length: nTracks() }, (_, i) => VISOND.tracks[i].program ?? 0);     // the session may open a track on another instrument
    cfg.notes = VISOND.default_notes;
    cfg.len = VISOND.note_ms;
    if (areas()) {
      cfg.show = shownAtOpening();
      cfg.on = soundingAtOpening();
      cfg.maxRate = 0;
      cfg.oct = Array(nTracks()).fill(areas().default_octave);
      cfg.nmax = VISOND.tracks.map((t) => t.notes ?? areas().default_notes);     // (an area may open with its own number)
      cfg.trackVol = areas().volume === undefined ? null : Array(nTracks()).fill(areas().volume);     // each track's MIDI volume
    }
    if (VISOND.sniff) {   // the sniffs' instrument the session opens on: its own, else the 808 BD C where the session has it
      const o = VISOND.sniff.opening_instrument != null ? VISOND.sniff.opening_instrument : openingKick();
      const j = sampleInstruments().findIndex((x) => x.name === o);                                      // a sample's name
      if (j >= 0) cfg.sniffProg = SAMPLE_BASE + j; else if (Number.isInteger(o)) cfg.sniffProg = o;       // or a program
      const now = instOf(cfg.sniffProg);
      if (now && isOpeningKick(now.name)) cfg.sniffLow = KICK_C_LOW;
    }
    for (const e of VISOND.events || []) { cfg[evOn(e)] = !e.silent; cfg[evNote(e)] = openingDrum(e.drum_note); }     // a silent lane is marks only
    cfg.rollOn = rolls().map(() => true);
    cfg.rollProg = rolls().map((r) => r.program);
    cfg.rollVol = rolls().map((r) => r.volume_cc);       // each lane's MIDI volume (the sliders of a session with lane_volume start on these)
    cfg.rollRate = rolls().map((r) => (r.rates ? r.rate : null));      // each lane's notes a second, for a lane that has rates
    // each lane's own Notes (0: all its rows) and Octave; the sniffs' Notes, at most one for each rate row
    cfg.rollNotes = rolls().map((r) => Math.min(VISOND.default_lane_notes || 0, r.n_rows));
    cfg.sniffNotes = Math.min(DEF.sniffNotes, sniffBins());
    opening = { sniffNotes: cfg.sniffNotes, rollNotes: cfg.rollNotes.join(".") };
    cfg.rollOct = rolls().map(() => 0);
    cfg.trackNotes = Array(nTracks()).fill(0);           // each track's (0: the shared Notes, no octave)
    cfg.trackOct = Array(nTracks()).fill(0);
    if (scaled()) cfg.laneScale = openingLaneScale();    // lanes of rates play in a scale from the start
    cfg.ring = VISOND.ring ?? DEF.ring;                  // a session may open on another release
    if (Array.isArray(VISOND.speeds) && VISOND.speeds.length) SPEEDS = VISOND.speeds.map(([v, t]) => [+v, String(t)]);
    if (VISOND.default_speed > 0) cfg.speed = VISOND.default_speed;     // ... and on another speed
    readSettings(pendingHash);
    if (canFlip()) turnAxisTitles();     // (the viewer lays the page out after this)
    applyRollRates();
    rollPitch = rolls().map((r) => lanePitches(r, cfg));

    const btn = document.getElementById("sonify");
    const plays = hasUnits() ? "each spike plays a note" : rolls()[0] && rolls()[0].row_names ? "each mark plays its pitch" : "each pulse plays a note";
    btn.title = `Play the midimatrix: the picture scrolls under a line and ${plays} (S or space)`;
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
    // An instrument menu with the kits' samples beside the instrument file's instruments, each under its own heading, in the order
    // drum_samples.menu.instruments names (default: the main file first); a sample is the number SAMPLE_BASE + its place in the list.
    // The sniffs' menu and the menus of the lanes that say sample_instruments are made so.
    const withSampleInstruments = (s) => {
      const main = document.createElement("optgroup"), groups = new Map([["General MIDI", main]]);
      main.label = "General MIDI";
      main.append(...s.querySelectorAll("option"));
      sampleInstruments().forEach((x, i) => {
        const g = x.group || VISOND.drum_samples.name;
        if (!groups.has(g)) { const own = document.createElement("optgroup"); own.label = g; groups.set(g, own); }
        const o = document.createElement("option"); o.value = SAMPLE_BASE + i; o.textContent = x.name; groups.get(g).appendChild(o);
      });
      s.append(...((VISOND.drum_samples.menu && VISOND.drum_samples.menu.instruments) || [...groups.keys()]).map((g) => groups.get(g)).filter(Boolean));
      return s;
    };
    const flipRow = () => {
      if (!canFlip()) return;
      // (no noun(): the public pages' older players do not have it)
      row("Flip note order", box("flip")).title = `Ticked: ${areas() ? `within each ${areas().noun || "area"}, ` : ""}each unit's note is counted from the other end, ` +
        "so a unit that played the highest note plays the lowest. The picture does not change.";
    };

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
      row(hasSniffs() ? "Spike volume" : "Volume", range("vol", 0, 1.5, 0.05));
    }
    // a line under a track's or lane's row: its range (the label, showRanges fills it), its Notes and its Octave
    const octaves = OCT_OFFSETS.map((v) => [v, v ? `${v > 0 ? "+" : "−"}${Math.abs(v)} octave${Math.abs(v) > 1 ? "s" : ""}` : "0 octaves"]);
    const counts = (most, first) => [[0, first], ...Array.from({ length: most }, (_, k) => [k + 1, `${k + 1} note${k ? "s" : ""}`])];
    const rangeRow = (key, ...els) => { const r = row("", ...els); r.firstChild.dataset.range = key; };
    if (rolls().length) {
      if (scaled()) {
        head2("Pitch");
        row("Scale", select(Object.keys(VISOND.scale_maps).map((s) => [s, s]), "laneScale", undefined, (e) => e.value));
        row("Key", select(ROOTS.map((r) => [r, r]), "laneRoot", undefined, (e) => e.value));
      }
      // (a lane none of whose rows has a pitch plays nothing, so it has no row here: the rotating waves' Waves lane)
      const sounding = rolls().map((r) => r.pitch.some((p) => p >= 0));
      if (sounding.some(Boolean)) head2("Lanes");
      rolls().forEach((r, l) => {
        if (!sounding[l]) return;
        const inst = select(instruments, "rollProg", l, (e) => +e.value);
        if (r.sample_instruments && sampleInstruments().length) withSampleInstruments(inst);      // (the drop-in page's pulse lanes: the 808 samples too)
        const els = [box("rollOn", l), inst];
        if (VISOND.lane_volume) {        // a small volume slider for each lane, on its own level to start with
          const v = document.createElement("input"); v.type = "range"; v.min = 0; v.max = 127; v.step = 1;
          v.style.cssText = "flex:0 0 64px;width:64px"; v.setAttribute("aria-label", `${r.label} volume`);
          els.push(bind(v, "rollVol", l, (e) => +e.value));
        }
        const rw = row(r.label, ...els);
        if (VISOND.lane_volume) rw.firstChild.style.flex = "0 0 52px";       // (the lanes' names are short)
        if (r.rates) row(`${r.label} a second`, select(r.rates.map((q) => [q.per_s, `${q.per_s}`]), "rollRate", l, (e) => +e.value));
        if (scaled()) rangeRow(`lane${l}`, select(counts(r.n_rows, "all rows"), "rollNotes", l, (e) => +e.value),
                                               select(octaves, "rollOct", l, (e) => +e.value));
      });
    }
    if (hasUnits()) {
    head2("Pitch");
    row("Scale", select(Object.keys(VISOND.ladders).map((s) => [s, s]), "scale", undefined, (e) => e.value));
    row("Key", select(ROOTS.map((r) => [r, r]), "root", undefined, (e) => e.value));
    if (!areas()) {               // an area session sets these per area, in the Areas menu
    row("Notes", number("notes", 1, VISOND.n_units, 1));
    row("Lowest note", select(Array.from({ length: 85 }, (_, i) => [i + 12, noteName(i + 12)]), "low", undefined, (e) => +e.value));
    flipRow();
    const now = document.createElement("div"); now.id = "vnow"; panel.appendChild(now);
    head2("Spikes");
    for (let i = 0; i < nTracks(); i++) {
      row(`${trackName(i)} (${VISOND.tracks[i].units} units)`, box("on", i), select(instruments, "prog", i, (e) => +e.value));
      // (a session without the tracks' note tables has the Octave alone)
      const own = VISOND.track_notes ? [select(counts(VISOND.track_notes[i].length, "as above"), "trackNotes", i, (e) => +e.value)] : [];
      rangeRow(`track${i}`, ...own, select(octaves, "trackOct", i, (e) => +e.value));
    }
    } else {
      flipRow();
      const now = document.createElement("div"); now.id = "vnow"; panel.appendChild(now);
      // a track's volume slider (i undefined: the top row's, for every track)
      const slider = (i) => {
        const v = document.createElement("input"); v.type = "range"; v.min = 0; v.max = 127; v.step = 1; v.style.width = "64px";
        return i === undefined ? v : bind(v, "trackVol", i, (e) => +e.value);
      };
      areasMenu(gear, instruments, select, box, slider);
    }
    }
    if (VISOND.events) {
      head2("Drums");
      const drums = Array.from({ length: 47 }, (_, i) => [i + 35, DRUMS[i]]);
      for (const e of VISOND.events) {
        if (e.silent) continue;
        const s = select(drums, evNote(e), undefined, (x) => +x.value);
        if (samples().length) {     // the standard kit and the drum samples, each under its own heading, in the order drum_samples.menu.drums names (default: the kit first)
          const kit = document.createElement("optgroup"), own = document.createElement("optgroup");
          kit.label = "Standard kit"; own.label = VISOND.drum_samples.name;
          kit.append(...s.querySelectorAll("option"));
          samples().forEach((x, i) => { const o = document.createElement("option"); o.value = SAMPLE_BASE + i; o.textContent = x.name; own.appendChild(o); });
          const by = { [kit.label]: kit, [own.label]: own };
          s.append(...((VISOND.drum_samples.menu && VISOND.drum_samples.menu.drums) || [kit.label, own.label]).map((g) => by[g]).filter(Boolean));
        }
        row(e.label, box(evOn(e)), s);
      }
    }
    if (VISOND.sniff) {
      head2("Sniffs");
      const s = select(instruments, "sniffProg", undefined, (e) => +e.value);
      if (sampleInstruments().length) withSampleInstruments(s);
      row("Instrument", box("sniffOn"), s);
      if (hasSniffs()) row("Sniff volume", range("sniffVol", 0, 1.5, 0.05));
      row("Notes", select(counts(sniffBins(), `${sniffBins()}, one per rate`), "sniffNotes", undefined, (e) => +e.value));
      row("Lowest note", select(Array.from({ length: 85 }, (_, i) => [i + 12, noteName(i + 12)]), "sniffLow", undefined, (e) => +e.value));
      if (hasUnits()) {           // (styled as #vnow, here: index.html is left as it is)
        const now = document.createElement("div"); now.id = "vsniffnow"; now.style.cssText = "margin-top:4px;font-size:12px";
        panel.appendChild(now);
      }
    }
    head2("Notes and ringing");
    if (hasUnits()) row("Note length (ms of recording)", number("len", 1, 2000, 1));     // a lane's notes carry their own
    row("Ring (64 = instrument's own)", range("ring", 0, 127, 1));
    row("A new note cuts the same note", box("retrig"));
    row("Most sounds at once", number("cap", 16, 2000, 1));
    row("Reverb", box("reverb"));

    document.addEventListener("visibilitychange", () => { if (document.hidden) stop(); });
    map = pitchMap(cfg);
    if (areas() && typeof showTracks === "function") showTracks(cfg.show, cfg.maxRate, true, drawnOnly(map));
    syncUI();
  }

  // ------------------------------------------------------------ the address
  const KEYS = ["speed", "vol", "scale", "root", "notes", "low", "len", "ring", "retrig", "cap",
                "reverb", "sniffOn", "sniffProg", "sniffLow", "songOn", "spikesOn", "songVol", "sniffVol"];
  let pendingHash = null;
  function toHash(p) {
    for (const k of KEYS) p.set("v" + k, typeof cfg[k] === "boolean" ? +cfg[k] : cfg[k]);
    if (canFlip() && cfg.flip) p.set("vflip", 1);                  // (written only when ticked: other addresses are as before)
    // (the Notes of the sniffs and lanes when not the ones the page opens on; the others only when set)
    if (cfg.sniffNotes !== opening.sniffNotes) p.set("vsniffNotes", cfg.sniffNotes);
    if (cfg.rollNotes.join(".") !== opening.rollNotes) p.set("vrollNotes", cfg.rollNotes.join("."));
    for (const k of ["trackNotes", "trackOct", "rollOct"]) if (cfg[k] && cfg[k].some((x) => x)) p.set("v" + k, cfg[k].join("."));
    for (const e of VISOND.events || []) if (!e.silent) { p.set("v" + evOn(e), +cfg[evOn(e)]); p.set("v" + evNote(e), cfg[evNote(e)]); }
    p.set("von", cfg.on.map((x) => +x).join(""));
    p.set("vprog", cfg.prog.join("."));
    if (areas()) { p.set("vshow", cfg.show.map((x) => +x).join("")); p.set("voct", cfg.oct.join(".")); p.set("vnmax", cfg.nmax.join(".")); p.set("vmaxRate", cfg.maxRate); }
    if (areas() && cfg.trackVol) p.set("vtrackVol", cfg.trackVol.join("."));
    if (rolls().length) {
      p.set("vrollOn", cfg.rollOn.map((x) => +x).join("")); p.set("vrollProg", cfg.rollProg.join("."));
      if (VISOND.lane_volume) p.set("vrollVol", cfg.rollVol.join("."));
      if (rolls().some((r) => r.rates)) p.set("vrollRate", cfg.rollRate.map((x) => x ?? 0).join("."));
      p.set("vlaneScale", cfg.laneScale); p.set("vlaneRoot", cfg.laneRoot);
    }
    for (const x of sources) if (x.toHash) x.toHash(p);
  }
  function fromHash(p) { pendingHash = p; }     // read in setup(), once the session's defaults are set
  function readSettings(p) {
    if (!p) return;
    const num = (k, lo, hi) => { const x = parseFloat(p.get("v" + k)); if (x >= lo && x <= hi) cfg[k] = x; };
    num("speed", 0.01, 10); num("vol", 0, 1.5); num("songVol", 0, 1.5); num("notes", 1, VISOND.n_units); num("low", 12, 96);
    num("sniffVol", 0, 1.5); if (!p.has("vsniffVol")) cfg.sniffVol = cfg.vol;     // an older address had one volume for both
    num("len", 1, 2000); num("ring", 0, 127); num("cap", 16, 2000);
    num("sniffLow", 12, 96);
    const sp = parseFloat(p.get("vsniffProg"));
    if (Number.isInteger(sp) && ((sp >= 0 && sp <= 127) || instOf(sp))) cfg.sniffProg = sp;
    if (Object.hasOwn(VISOND.ladders, p.get("vscale") || "")) cfg.scale = p.get("vscale");
    if (ROOTS.includes(p.get("vroot"))) cfg.root = p.get("vroot");
    for (const k of ["retrig", "reverb", "sniffOn", "songOn", "spikesOn"]) if (p.has("v" + k)) cfg[k] = p.get("v" + k) === "1";
    if (canFlip() && p.has("vflip")) cfg.flip = p.get("vflip") === "1";
    const sniffN = p.has("vsniffNotes") ? Number(p.get("vsniffNotes")) : NaN;       // (0: one for each rate row)
    if (Number.isInteger(sniffN) && sniffN >= 0 && sniffN <= sniffBins()) cfg.sniffNotes = sniffN;
    const each = (k, lo, hi) => {       // a list with a number for each track or lane
      const a = (p.get("v" + k) || "").split(".").map(Number);
      if (p.has("v" + k) && a.length === cfg[k].length && a.every((x) => Number.isInteger(x) && x >= lo && x <= hi)) cfg[k] = a;
    };
    if (perTrack()) { each("trackNotes", 0, 36); each("trackOct", OCT_OFFSETS[0], OCT_OFFSETS[OCT_OFFSETS.length - 1]); }
    if (rolls().length) { each("rollNotes", 0, 256); each("rollOct", OCT_OFFSETS[0], OCT_OFFSETS[OCT_OFFSETS.length - 1]); }
    for (const e of VISOND.events || []) {
      if (e.silent) continue;
      if (p.has("v" + evOn(e))) cfg[evOn(e)] = p.get("v" + evOn(e)) === "1";
      const x = parseFloat(p.get("v" + evNote(e))); if (Number.isInteger(x) && ((x >= 35 && x <= 81) || sampleOf(x))) cfg[evNote(e)] = x;
    }
    const on = p.get("von") || "";
    if (on.length === cfg.on.length) cfg.on = [...on].map((c) => c === "1");
    const pr = (p.get("vprog") || "").split(".").map(Number);
    if (pr.length === cfg.prog.length && pr.every((x) => x >= 0 && x < 128)) cfg.prog = pr;
    if (areas()) {
      const sh = p.get("vshow") || "";
      if (sh.length === cfg.show.length) cfg.show = [...sh].map((c) => c === "1");
      const list = (k, lo, hi) => { const a = (p.get(k) || "").split(".").map(Number); return a.length === nTracks() && a.every((x) => Number.isInteger(x) && x >= lo && x <= hi) ? a : null; };
      cfg.oct = list("voct", OCTAVES[0], OCTAVES[OCTAVES.length - 1]) || cfg.oct;
      cfg.nmax = list("vnmax", 1, areas().max_notes) || cfg.nmax;
      if (cfg.trackVol) cfg.trackVol = list("vtrackVol", 0, 127) || cfg.trackVol;
      const mr = parseFloat(p.get("vmaxRate")); if (mr === 0 || MAX_RATES.includes(mr)) cfg.maxRate = mr;
    }
    if (rolls().length && Object.hasOwn(VISOND.scale_maps, p.get("vlaneScale") || "")) cfg.laneScale = p.get("vlaneScale");
    if (ROOTS.includes(p.get("vlaneRoot"))) cfg.laneRoot = p.get("vlaneRoot");
    const ron = p.get("vrollOn") || "";
    if (rolls().length && ron.length === cfg.rollOn.length) cfg.rollOn = [...ron].map((c) => c === "1");
    const rpr = (p.get("vrollProg") || "").split(".").map(Number);
    if (rolls().length && p.has("vrollProg") && rpr.length === cfg.rollProg.length && rpr.every((x, l) => (x >= 0 && x < 128) || !!laneInstOf(l, x))) cfg.rollProg = rpr;
    const rvl = (p.get("vrollVol") || "").split(".").map(Number);
    if (rolls().length && VISOND.lane_volume && p.has("vrollVol") && rvl.length === cfg.rollVol.length && rvl.every((x) => Number.isInteger(x) && x >= 0 && x <= 127)) cfg.rollVol = rvl;
    const rrt = (p.get("vrollRate") || "").split(".").map(Number);       // each lane's notes a second (0: a lane with no rates)
    if (rolls().length && p.has("vrollRate") && rrt.length === cfg.rollRate.length && rrt.every((x, l) => (rolls()[l].rates ? rolls()[l].rates.some((q) => q.per_s === x) : x === 0)))
      cfg.rollRate = rrt.map((x) => x || null);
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
    if (VISOND.sniff && !/[#&]vsniff(Prog|Low)=/.test(location.hash)) {      // (an address that sets them is a saved view, not the opening)
      // the sniffs open on the session's own instrument, else on the 808 BD C where it has it; the kick opens at C0 (Matt, 2026-12-15)
      const o = VISOND.sniff.opening_instrument != null ? VISOND.sniff.opening_instrument : openingKick(), inst = instOf(cfg.sniffProg);
      const has = sampleInstruments().some((x) => x.name === o), kick = has && isOpeningKick(o);
      ok(`the sniffs open on ${has ? o : Number.isInteger(o) ? "program " + o : "the Melodic Tom (this session has no " + o + ")"}${kick ? ", Lowest note C0" : ""}`,
         (has ? inst && inst.name === o : cfg.sniffProg === (Number.isInteger(o) ? o : 117)) && cfg.sniffLow === (kick ? KICK_C_LOW : 36),
         `program ${cfg.sniffProg}${inst ? " (" + inst.name + ")" : ""}, lowest note ${cfg.sniffLow}`);
    }
    if (!/[#&]v(sniffNotes|rollNotes)=/.test(location.hash))       // (an address that sets them is a saved view)
      ok("the sniffs open on 12 notes, and each lane on the session's own number (all its rows when it names none)",
         cfg.sniffNotes === Math.min(12, sniffBins()) && cfg.rollNotes.every((x, l) => x === Math.min(VISOND.default_lane_notes || 0, rolls()[l].n_rows)),
         `sniffs ${cfg.sniffNotes}, lanes ${cfg.rollNotes.join(" ")}`);

    for (const c of VISOND.checks) {
      const m = pitchMap({ ...cfg, flip: false, trackNotes: null, trackOct: null, scale: c.scale, root: c.root, notes: c.notes, low: c.low });
      ok(`pitches equal visond.py's: ${c.scale}, ${c.root}, ${c.notes} notes from ${c.low}`,
         !m.moved && !m.fewer && c.pitch_by_row.every((p, r) => m.pitch[r] === p));
    }
    {
      let bad = 0, tried = 0;
      const up = !!(areas() && areas().flip);      // (notes that rise down each track: the drop-in page's "flip note order")
      for (const scale of Object.keys(VISOND.ladders)) for (const notes of [1, 7, 15, n]) for (const low of [12, 48, 96]) {
        const m = pitchMap({ ...cfg, flip: false, trackNotes: null, trackOct: null, scale, root: "A", notes, low });
        tried++;
        if (m.pitch.length !== n || [...m.pitch].some((p) => !(p >= 0 && p <= 127))) bad++;
        for (let r = 1; r < n; r++)       // (tracks that are not bands of the similarity axis: within a track)
          if (VISOND.pitch_order !== "none" && (up ? m.pitch[r] < m.pitch[r - 1] : m.pitch[r] > m.pitch[r - 1]) && (VISOND.pitch_order !== "track" || VISOND.row_track[r] === VISOND.row_track[r - 1])) { bad++; break; }
      }
      ok(`every scale and note count: pitches 0 to 127${VISOND.pitch_order === "none" ? " (the rows are in no pitch order: units sorted by number)" : `, never ${up ? "falling" : "rising"} down the picture` + (VISOND.pitch_order === "track" ? " (within each track)" : "")}`,
         bad === 0, `${bad} of ${tried} bad`);
    }
    ok("Flip note order: a box in Sound settings where there are units, and not on the drop-in page (which has its own)",
       !!document.querySelector('#vsound [data-key="flip"]') === canFlip(), `box wanted: ${canFlip()}`);
    if (canFlip()) {
      // ticked, each row's note is the mirror of its note unticked: its step of the scale counted from the other end of
      // the notes in use (of its area's, in an area session). Unticked and ticked use the same notes
      let bad = 0, tried = 0;
      for (const scale of Object.keys(VISOND.ladders)) for (const notes of [1, 7, 15, n]) for (const low of [12, 48, 96]) {
        const c = { ...cfg, trackNotes: null, trackOct: null, scale, root: "A", notes, low }, lad = VISOND.ladders[scale].A;
        const a = pitchMap({ ...c, flip: false }).pitch, b = pitchMap({ ...c, flip: true }).pitch;
        const part = (r) => (areas() ? VISOND.row_track[r] : 0), ends = new Map();     // the lowest and highest step in use
        for (let r = 0; r < n; r++) { const s = lad.indexOf(a[r]), e = ends.get(part(r)) || [s, s]; ends.set(part(r), [Math.min(e[0], s), Math.max(e[1], s)]); }
        tried++;
        if (b.length !== n || [...b].some((p, r) => lad.indexOf(a[r]) + lad.indexOf(p) !== ends.get(part(r))[0] + ends.get(part(r))[1])) bad++;
      }
      ok(`Flip note order: in every scale and note count, each unit's note is counted from the other end of the notes in use${areas() ? ", within its area" : ""}`,
         bad === 0, `${bad} of ${tried} bad`);
      const was = cfg.flip, q = new URLSearchParams();
      cfg.flip = true; toHash(q); cfg.flip = false; readSettings(q);
      const kept = cfg.flip;
      cfg.flip = was;
      ok("Flip note order: the address keeps it (vflip=1)", q.get("vflip") === "1" && kept === true, `${q.get("vflip")}, read back ${kept}`);
      // a units' axis title that names the highest or lowest note names the other when ticked, and reads as before unticked
      const titles = () => Object.values(LAY).filter((L) => L.axis).map((L) => L.axis);
      cfg.flip = false; changed(); const off = titles();
      cfg.flip = true; changed(); const on = titles();
      cfg.flip = false; changed(); const again = titles();
      cfg.flip = was; changed();
      const names = (t) => /(highest|lowest) note/.test(t);
      ok("Flip note order: a units' axis title that names the highest or lowest note names the other when ticked, and reads as before unticked",
         on.every((t, i) => (names(off[i]) ? t !== off[i] && names(t) : t === off[i])) && again.join() === off.join(), JSON.stringify([off, on]));
    }
    // the sniffs follow the units' Scale and Key (Matt, 2026-12-10)
    if (VISOND.sniff && hasUnits()) {
      const n_ = sniffMap(cfg).n;
      let bad = 0, tried = 0;
      for (const scale of Object.keys(VISOND.ladders)) for (const root of ROOTS) for (const low of [12, 36, 61, 96]) {
        const c = { ...cfg, scale, root, sniffLow: low, sniffNotes: 0 }, m = sniffMap(c), lad = VISOND.ladders[scale][root], s0 = lad.indexOf(m.pitch[0]);
        tried++;
        if (m.pitch.length !== n_ || s0 < 0 || [...m.pitch].some((p, b) => p !== lad[s0 + b] || p !== sniffPitch(c, b)) ||
            (m.moved ? m.pitch[n_ - 1] !== lad[lad.length - 1] : m.pitch[0] !== lad[lowerBound(lad, low)])) bad++;
      }
      const chrom = VISOND.ladders["Chromatic (12-tone)"] ? sniffMap({ ...cfg, scale: "Chromatic (12-tone)", root: "C", sniffLow: 36, sniffNotes: 0 }) : null;
      ok(`sniffs: in every scale, key and lowest note, rate step b plays the b-th note of the scale and key from the first at or above the lowest note (moved down when the ${n_} steps do not fit); Chromatic from C2 is C2 + b`,
         bad === 0 && (!chrom || [...chrom.pitch].every((p, b) => p === 36 + b)), `${bad} of ${tried} bad`);
    }

    // each track's, lane's and the sniffs' own Notes and Octave (Matt, 2026-12-19: "too damn rangey")
    {
      const runs = (list, notes) => { const k = notes.map((p) => list.filter((q) => q === p).length); return Math.max(...k) - Math.min(...k) <= 1; };
      const rising = (list) => list.every((p, i) => i === 0 || p >= list[i - 1]);
      const uniq = (list) => [...new Set(list)].sort((a, b) => a - b);
      const only = (list, i, v) => list.map((_, j) => (j === i ? v : 0));
      if (perTrack()) {
        const c = { ...cfg, flip: false, scale: "Pentatonic Major", root: "C", notes: VISOND.default_notes, low: 48, trackNotes: null, trackOct: null };
        const lad = VISOND.ladders[c.scale].C, base = pitchMap(c).pitch, zero = cfg.trackOct.map(() => 0);
        const t = VISOND.tracks.reduce((b, x, i) => (x.units > VISOND.tracks[b].units ? i : b), 0);
        const mine = [], rest = [];
        for (let r = 0; r < n; r++) (VISOND.row_track[r] === t ? mine : rest).push(r);
        const up = pitchMap({ ...c, trackOct: only(zero, t, 1) }).pitch;
        ok(`a track's Octave moves its own units, an octave up, and no others (${trackName(t)})`,
           rest.every((r) => up[r] === base[r]) && mine.every((r) => up[r] === base[r] + 12), `${mine.length} units`);
        if (VISOND.track_notes) {
          const k = Math.min(3, VISOND.track_notes[t].length), idx = VISOND.track_notes[t][k - 1];
          const own = pitchMap({ ...c, trackNotes: only(zero, t, k) }).pitch, got = mine.map((r) => own[r]);
          const from = lad.indexOf(Math.min(...mine.map((r) => base[r])));
          ok(`a track's Notes lumps its own units into that many notes of the scale from its lowest, and no others (${trackName(t)}, ${k} notes)`,
             rest.every((r) => own[r] === base[r]) && got.every((p, j) => p === lad[from + idx[j]]) && uniq(got).length === new Set(idx).size &&
             (VISOND.pitch_order === "none" || rising([...got].reverse())), `notes ${uniq(got).join(", ")}`);
        }
      }
      if (scaled()) {
        const c = { ...cfg, laneScale: "Pentatonic Major", laneRoot: "C", rollNotes: null, rollOct: null }, lad = VISOND.ladders[c.laneScale].C;
        const base = rolls().map((r) => lanePitches(r, c)), zero = rolls().map(() => 0);
        const own = rolls().map((r) => lanePitches(r, { ...c, rollNotes: only(zero, 0, 5) })), up = lanePitches(rolls()[0], { ...c, rollOct: only(zero, 0, 1) });
        const want = lad.slice(lad.indexOf(base[0][0]), lad.indexOf(base[0][0]) + Math.min(5, rolls()[0].n_rows));
        ok("a lane's Notes: its rows, in rate order, play that many notes of the scale from its lowest, in equal runs; other lanes as before",
           uniq(own[0]).join() === want.join() && rising(own[0]) && runs(own[0], want) && own.slice(1).every((x, i) => x.join() === base[i + 1].join()),
           `${own[0].join(" ")}`);
        ok("a lane's Octave moves it an octave up", up.join() === base[0].map((p) => p + 12).join(), `${up.join(" ")}`);
        // a scale's ladder worked out from its map (the lanes' Chromatic scale has none in the session) is the session's own ladder where it has one
        const same = Object.keys(VISOND.scale_maps).filter((x) => VISOND.ladders && VISOND.ladders[x]).every((x) => ROOTS.every((rt) => ladderFromMap(x, rt).join() === VISOND.ladders[x][rt].join()));
        const chrom = Object.hasOwn(VISOND.scale_maps, "Chromatic (12-tone)") ? ladderFromMap("Chromatic (12-tone)", "C") : null;
        ok("a lane scale's ladder worked out from its map is the session's own where it has one; Chromatic is every note from 0 to 127",
           same && (!chrom || (chrom.length === 128 && chrom.every((x, i) => x === i))), `${chrom ? chrom.length : "no Chromatic"} notes`);
        // Notes on a lane in the Chromatic scale (which the drop-in page opens its lanes on): the rows in equal runs of semitones from the lane's lowest
        if (chrom) {
          const k = Math.min(5, rolls()[0].n_rows), got = lanePitches(rolls()[0], { ...c, laneScale: "Chromatic (12-tone)", rollNotes: only(zero, 0, k) });
          const b0 = lanePitches(rolls()[0], { ...c, laneScale: "Chromatic (12-tone)" }), from = b0[0];
          ok("a lane's Notes in the Chromatic scale: that many semitones from its lowest note, in equal runs, rising",
             uniq(got).join() === Array.from({ length: k }, (_, i) => from + i).join() && rising(got) && runs(got, uniq(got)), `${got.join(" ")}`);
        }
      }
      if (VISOND.sniff && hasUnits()) {
        const c = { ...cfg, scale: "Pentatonic Major", root: "C", sniffLow: 36, sniffNotes: 0 }, lad = VISOND.ladders[c.scale].C;
        const k = Math.min(5, sniffBins()), got = Array.from(sniffMap({ ...c, sniffNotes: k }).pitch), want = lad.slice(lad.indexOf(36), lad.indexOf(36) + k);
        ok("the sniffs' Notes: the rate rows play that many notes from the Lowest note, in equal runs, higher for faster sniffing",
           uniq(got).join() === want.join() && rising(got) && runs(got, want), `${got.join(" ")}`);
      }
      const kinds = ["sniffNotes", "trackNotes", "trackOct", "rollNotes", "rollOct"], lanes = scaled();
      const keep = kinds.map((k) => cfg[k]);
      cfg.sniffNotes = VISOND.sniff && hasUnits() ? 4 : 0;          // set only what this page has a control for
      cfg.trackNotes = only(cfg.trackNotes, 0, perTrack() && VISOND.track_notes ? 1 : 0);
      cfg.trackOct = only(cfg.trackOct, 0, perTrack() ? -1 : 0);
      cfg.rollNotes = only(cfg.rollNotes, 0, lanes ? 2 : 0);
      cfg.rollOct = only(cfg.rollOct, 0, lanes ? -1 : 0);
      const set = JSON.stringify(kinds.map((k) => cfg[k])), q = new URLSearchParams();
      toHash(q);
      cfg.sniffNotes = 0; for (const k of kinds.slice(1)) cfg[k] = cfg[k].map(() => 0);
      readSettings(q);
      const got = JSON.stringify(kinds.map((k) => cfg[k]));
      kinds.forEach((k, i) => { cfg[k] = keep[i]; });
      ok("the address keeps each track's, lane's and the sniffs' Notes and Octave", got === set, got);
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

    // the loop, and plain Play, pass after pass on a made-up clock: which note is handed over, at what time and no later
    // than it, against a plain list worked out from the session's own times; a made-up lane has times just inside and just
    // outside the loop. Frames even, then with stalls, one of them across each repeat
    {
      const len = Math.min(3, 0.5 * (TE - TS)), a0 = Math.min(TE - 4 * len, TS + 0.3 * (TE - TS)), lp = { a: a0, b: a0 + len };
      const made = { times_s: [lp.a - 0.001, lp.a, lp.a + len / 2, lp.b - 0.001, lp.b, lp.b + 0.001] };
      const base = sessionLists();
      const lists = { ...base, events: [...base.events, made], rollOn: rolls().map(() => true), rollPitch: rolls().map((r) => lanePitches(r, cfg)) };
      const run = (speed, stalls, loop_) => {
        const a = makeAnchor(lp.a, lp.b, 700, lp.a, 0, speed, TE * FS), c2 = { ...indices(lists, lp.a), pass: 0 };
        let t = 0;
        const got = [], put = (key, at) => got.push([key, at, t]);
        const out = { spike: (q, at) => put("spike " + q, at), roll: (l, pitch, v, at, secs) => put(`roll ${l} ${pitch} ${v} ${secs.toFixed(9)}`, at),
                      event: (l, at) => put("event " + l, at), sniff: (q, at) => put("sniff " + q, at) };
        const repeats = [audioTime(a, lp.a + len), audioTime(a, lp.a + 2 * len)], stopAt = audioTime(a, lp.a + 3 * len);
        for (let s = 0; t < stopAt + 0.3; s++) {
          const stall = stalls && (s % 97 === 50 || repeats.some((r) => t < r - 0.04 && t + 1 / 60 >= r - 0.04));
          t += stall ? 0.09 : 1 / 60;
          scheduleTo(a, loop_, c2, t, lists, out);
        }
        const want = [], passes = loop_ ? 3 : 1, to = loop_ ? lp.b : lp.a + 3 * len;
        const add = (key, times, unit, keep = () => true) => {
          for (let n = 0; n < passes; n++)
            for (let q = lowerBound(times, unit === 1 ? lp.a : Math.ceil(lp.a / unit)); q < times.length && times[q] * unit < to; q++)
              if (keep(q)) want.push([key(q), audioTime(a, times[q] * unit + n * len)]);
        };
        if (lists.spikes) add((q) => "spike " + q, lists.spikes, 1 / FS);
        lists.events.forEach((e, l) => add(() => "event " + l, e.times_s, 1));
        if (lists.sniff) add((q) => "sniff " + q, lists.sniff.times_s, 1);
        lists.rolls.forEach((r, l) => add((q) => `roll ${l} ${lists.rollPitch[l][r.rows[q]]} ${r.velocity[q]} ${(r.dur_ms[q] / 1000 / speed).toFixed(9)}`,
                                          r.times_s, 1, (q) => lists.rollPitch[l][r.rows[q]] >= 0));
        const order = (x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : x[1] - y[1]);
        const g = got.filter((x) => x[1] < stopAt - 1e-9).sort(order);
        want.sort(order);
        let wrong = g.length === want.length ? 0 : 1, late = 0;
        for (let i = 0; i < Math.min(g.length, want.length); i++) if (g[i][0] !== want[i][0] || Math.abs(g[i][1] - want[i][1]) > 1e-9) wrong++;
        for (const x of got) if (x[1] < x[2] - (stalls ? LATE_S : 0) - 1e-9) late++;
        ok(`${loop_ ? "loop: over 3 passes of " + len.toFixed(2) + " s" : "no loop: over " + (3 * len).toFixed(2) + " s"} at ${speed} x real time, ${stalls ? "with stalled frames" : "frames even"}, each note ${loop_ ? "inside the loop once a pass" : "once"} (which, and when), handed over ahead of its time, and nothing else`,
           wrong === 0 && late === 0 && want.length > 0, `${g.length} handed over, ${want.length} wanted, ${wrong} wrong, ${late} late`);
      };
      for (const speed of [0.2, 2]) for (const stalls of [false, true]) run(speed, stalls, lp);
      run(0.2, true, null);
      {
        // a loop much shorter than the lookahead, through long stalls: it goes on handing over, on time, on its own grid
        const short = { a: lp.a, b: lp.a + 0.004 }, a = makeAnchor(short.a, short.b, 700, short.a, 0, 1, TE * FS);
        const l2 = { spikes: null, sniff: null, events: [{ times_s: [lp.a + 0.001] }], rolls: [], rollOn: [], rollPitch: [] };
        const c2 = { ...indices(l2, short.a), pass: 0 }, heard = [], counts = [];
        let now = 0;
        const out = { spike() {}, roll() {}, sniff() {}, event: (l, at) => heard.push([now, at]) };
        for (now of [0.01, 0.03, 40, 40.02, 3600]) { const n = heard.length; scheduleTo(a, short, c2, now, l2, out); counts.push(heard.length - n); }
        const late = heard.filter(([t, at]) => at < t - LATE_S - 1e-9).length;
        // (the grid is the loop's own length, b - a: after an hour of 4 ms passes the 13th digit of 0.004 would show)
        const own = short.b - short.a;
        const off = heard.filter(([, at]) => { const k = (at - a.aA - 0.001) / own; return Math.abs(k - Math.round(k)) > 1e-6; }).length;
        ok("loop: a 4 ms loop goes on after stalls of 40 s and an hour, on its own grid, handing over nothing late",
           counts.every((n) => n > 0) && late === 0 && off === 0, `${counts.join(", ")} notes after each step, ${late} late, ${off} off the grid`);
      }
    }
    // marks made during a pass sound from the next pass, once a pass, on their own lane among others, also one pressed just
    // before the loop's end, when the next pass is already going out; frames with stalls
    {
      const lp = { a: TS, b: TS + 2 }, speed = 0.2, latency = 0.02, marks = [], got = [[], [], []];
      const a = makeAnchor(lp.a, lp.b, 700, lp.a, 0, speed, TE * FS);
      const lists = { spikes: null, sniff: null, events: [{ times_s: [TS + 0.5] }, { times_s: [TS + 1.0] }, { times_s: marks }], rolls: [], rollOn: [], rollPitch: [] };
      const c2 = { ...indices(lists, lp.a), pass: 0 }, out = { spike() {}, roll() {}, sniff() {}, event: (l, at) => got[l].push(at) };
      const press = [0.7, 1.975], made = [], passAt = [];
      for (let s = 0, t = 0; t < audioTime(a, lp.a + 6) + 0.3; s++) {
        t += s % 97 === 50 && Math.abs(dataTime(a, t) - (lp.a + 1.975)) > 0.1 ? 0.09 : 1 / 60;
        scheduleTo(a, lp, c2, t, lists, out);
        if (made.length < 2 && dataTime(a, t - latency) >= lp.a + press[made.length]) {      // the key goes down as the line passes
          const m = keyTime(a, lp, t, latency, 5000, 5000);
          passAt.push(c2.pass);
          insertMark(marks, c2, 2, m);
          made.push(m);
        }
      }
      const cut = audioTime(a, lp.a + 6) - 1e-9, near = (x, y) => x.length === y.length && x.every((v, i) => Math.abs(v - y[i]) < 1e-9);
      const wantA = [0, 1, 2].map((n) => audioTime(a, TS + 0.5 + 2 * n)), wantB = [0, 1, 2].map((n) => audioTime(a, TS + 1 + 2 * n));
      const wantM = [1, 2].flatMap((n) => made.map((m) => audioTime(a, m + 2 * n))).sort((x, y) => x - y);
      const heard = got.map((g) => g.filter((at) => at < cut).sort((x, y) => x - y));
      ok("mark: two made during a pass (one just before the loop's end) sound from the next pass on, once a pass, and the other lanes are as before",
         made.length === 2 && passAt[0] === 0 && passAt[1] === 1 && near(heard[0], wantA) && near(heard[1], wantB) && near(heard[2], wantM),
         `marks at ${made.map((m) => (m - lp.a).toFixed(4)).join(", ")} s (the notes were in pass ${passAt.join(" and ")}); heard ${heard.map((h) => h.length).join(", ")} times`);
    }
    // the mark's time: what was heard when the key went down, brought back into the loop
    {
      const a = makeAnchor(10, 20, 700, 10, 0, 0.2, TE * FS), lp = { a: 10, b: 12 };
      // audio clock 20 s, sound card delay 0.05 s, the key's stamp 100 ms old: heard 19.85 s, which is data
      // time 10 + (19.85 - 0.08) / 5 = 13.954 s, the loop's second pass: 11.954 s
      const t = keyTime(a, lp, 20, 0.05, 5000, 4900);
      ok("mark: its time is what was heard when the key went down, inside the loop", Math.abs(t - 11.954) < 1e-9, `${t}`);
      const e = new KeyboardEvent("keydown", { key: "m" }), now = performance.now();
      ok("mark: a key event's time stamp is on the page's clock (performance.now)", Math.abs(now - e.timeStamp) < 50,
         `${(now - e.timeStamp).toFixed(1)} ms apart`);
    }
    // the song on a loop, rendered into memory: no gap or overlap at the repeat, and a click in the loop once a pass
    {
      const fs = 30000, sr = 44100, lp = { a: 0.3, b: 0.9 };
      const fake = (fn) => ({ fs, n: 20 * fs, window: (lo, hi) => Int16Array.from({ length: hi - lo }, (_, i) => fn(lo + i)), prefetch: () => {} });
      const play = async (speed, fn, seconds) => {
        const oc = new OfflineAudioContext(1, Math.round(seconds * sr), sr);
        const a = makeAnchor(0, 2, 100, lp.a, 0.01337, speed, 1e9), sg = songNew(oc, oc.destination, lp.a, fs), src = fake(fn);
        for (let i = 0, now = 0; now < seconds; i++, now += i % 97 === 50 ? 0.09 : 1 / 60) songSchedule(oc, sg, a, src, now, lp);   // (frames with stalls)
        return { x: (await oc.startRendering()).getChannelData(0), a };
      };
      const gaps = [];
      for (const speed of [0.2, 1, 2]) {
        const { x, a } = await play(speed, () => 16384, 4);
        let lo = Infinity, hi = -Infinity;
        for (let i = Math.round((a.aA + 0.2) * sr); i < Math.round(3.8 * sr); i++) { lo = Math.min(lo, x[i]); hi = Math.max(hi, x[i]); }
        gaps.push({ speed, lo: +lo.toFixed(3), hi: +hi.toFixed(3) });
      }
      ok("song on a loop: the repeats join without a gap or an overlap, at 1/5, 1 and 2 times real time (a steady 0.5 stays 0.5 to 0.02)",
         gaps.every((g) => g.lo > 0.48 && g.hi < 0.52), JSON.stringify(gaps));
      const click = Math.floor(0.55 * fs), { x, a } = await play(1, (i) => (i === click ? 30000 : 0), 4);
      const want = [];
      for (let n = 0; audioTime(a, click / fs + n * 0.6) < 3.9; n++) want.push(audioTime(a, click / fs + n * 0.6));
      const near = (i) => want.some((w) => Math.abs(i / sr - w) <= 0.002);
      let outside = 0;
      for (let i = 0; i < Math.round(3.9 * sr); i++) if (Math.abs(x[i]) > 0.1 && !near(i)) outside++;   // (want stops at 3.9 s)
      const heard = want.filter((w) => { let m = 0; for (let i = Math.round((w - 0.002) * sr); i < Math.round((w + 0.002) * sr); i++) m = Math.max(m, Math.abs(x[i])); return m > 0.3; });
      ok("song on a loop: a click inside the loop is heard once a pass, within 2 ms of its time, and nothing else is",
         want.length >= 5 && heard.length === want.length && outside === 0, `${heard.length} of ${want.length} passes, ${outside} samples elsewhere`);
    }
    // a loop longer than the view: the view goes with the line, and back to the loop's start after the repeat
    {
      const lp = { a: TS + 1, b: TS + 7 }, a = makeAnchor(TS + 3, TS + 5, 700, TS + 4, 0, 1, TE * FS);   // anchored in its middle
      const kmin = Math.ceil((TS * FS - a.T0a) / a.dT - 1e-6);
      let bad = 0, n = 0;
      for (let t = lp.a; t < lp.b; t += 0.0137, n++) {
        const p = positionAt(a, t, kmin), left = (a.T0a + p.k * a.dT) / FS;
        const at = left + p.col * a.dT / FS;     // the time at the line
        if (Math.abs(at - t) > 1e-6 || left < TS - 1e-9 || (p.k > kmin && p.k < a.kmax && Math.abs(p.col - a.W / 2) > 1)) bad++;
      }
      // (times off the column edges: exactly on an edge, two equal sums may floor to neighboring columns)
      const same = [0.1013, 0.5007, 1.3031].every((h) => { const p = position(a, h), q = positionAt(a, dataTime(a, h), 0); return p.k === q.k && Math.abs(p.col - q.col) < 1e-6; });
      ok("loop longer than the view: the line is at its time, mid-view, before and after the repeat; and plain scrolling is unchanged",
         bad === 0 && same, `${bad} of ${n} bad`);
    }

    // the page's own loop and mark functions (start, frame, schedule, mark, the M key, Shift + drag), on a stand-in
    // for the audio engine: nothing is played; its clock is moved by hand, frame by frame
    {
      const wasS = S, wasLoop = loop, view = [state.t0, state.t1], wasAudioSrc = audioSrc, wasAudio = VISOND.audio;
      const wasSources = sources.splice(0);       // (other sound sources need a real audio context: not on the stand-in)
      const was = { ...cfg, on: cfg.on.slice(), rollOn: cfg.rollOn.slice(), prog: cfg.prog.slice() };
      const ml = VISOND.events.findIndex((e) => e.grows), marks = VISOND.events[ml].times_s, wasMarks = marks.slice();
      const notes = [], gain = () => ({ value: 1, cancelScheduledValues() {}, setTargetAtTime() {} });
      const node = () => ({ gain: gain(), playbackRate: { value: 1 }, connect() {}, disconnect() {}, start() {}, stop() {} });
      S = { ctx: { currentTime: 0, outputLatency: 0, baseLatency: 0, resume: async () => {}, suspend: async () => {},
                   createGain: node, createBufferSource: node, createBuffer: (c, n) => ({ duration: n / 30000, getChannelData: () => new Float32Array(n) }) },
            synth: { voiceCount: 0, setSystemParameter() {}, programChange() {}, controllerChange() {}, stopAll() {}, noteOff() {},
                     midiChannels: Array.from({ length: 16 }, () => ({ setDrums() {}, setSystemParameter() {} })),
                     noteOn: (ch, pitch, velocity, o) => notes.push({ ch, pitch, at: o.time }) },
            master: { gain: gain() }, spikes: { gain: gain() } };
      const halt = () => { stop(); clearTimeout(flushTimer); clearTimeout(suspendTimer); };
      const step = (dt = 1 / 30) => { S.ctx.currentTime += dt; frame(); };
      const run = (seconds) => { for (let i = 0; i < Math.round(seconds * 30); i++) step(); };
      const begin = async () => { await start(); cancelAnimationFrame(raf); };
      const look = async (t0, t1) => { state.t0 = t0; state.t1 = t1; clampView(); render(); };
      // how many notes the session has from recording time a to b
      const between = (times, unit, a, b, keep = () => true) => {
        let n = 0;
        for (let q = lowerBound(times, unit === 1 ? a : Math.ceil(a / unit)); q < times.length && times[q] * unit < b; q++) if (keep(q)) n++;
        return n;
      };
      const count = (a, b) => (hasUnits() ? between(ticks, 1 / FS, a, b) : 0) + (VISOND.sniff ? between(VISOND.sniff.times_s, 1, a, b) : 0) +
        VISOND.events.reduce((s, e) => s + between(e.times_s, 1, a, b), 0) +
        rolls().reduce((s, r, l) => s + between(r.times_s, 1, a, b, (q) => rollPitch[l][r.rows[q]] >= 0), 0);
      try {
        cfg.songOn = false; cfg.spikesOn = true; cfg.sniffOn = true; cfg.speed = 0.2; cfg.on.fill(true); cfg.rollOn.fill(true);
        for (const e of VISOND.events) cfg[evOn(e)] = true;
        rollPitch = rolls().map((r) => lanePitches(r, cfg));
        const none = count(TS, TE) === 0;        // no note anywhere (before the M key adds one)
        // 30% into the session; a session with few notes may have none there, so on from there to a stretch with
        // notes both in the loop of check 1 and where check 4 starts to play
        let t0 = Math.min(TE - 20, TS + 0.3 * (TE - TS));
        for (let s = t0; s < TE - 20; s += 0.5) if (count(s + 1, s + 2) > 0 && count(s + 2, s + 2.4) > 0) { t0 = s; break; }
        // 1. a loop that fits in the view: two passes, and M in the first
        loop = null; await look(t0, t0 + 4); setLoop(t0 + 1, t0 + 2); await begin();
        const aA = A.aA, held = [state.t0, state.t1], pass = 1 / 0.2;      // a pass of 1 s lasts 5 s of listening
        let moved = false, outside = 0, pressed = null;
        for (let i = 0; S.ctx.currentTime < aA + 2 * pass + 0.5; i++) {
          step();
          if (state.t0 !== held[0] || state.t1 !== held[1]) moved = true;
          if (head && (head.t < loop.a - 1e-9 || head.t >= loop.b)) outside++;
          if (pressed === null && head && head.t >= loop.a + 0.5) {
            window.dispatchEvent(new KeyboardEvent("keydown", { key: "m", bubbles: true }));
            pressed = head.t;
          }
        }
        const added = marks.filter((t) => !wasMarks.includes(t)), m = added[0];
        const inPass = (n) => notes.filter((x) => x.at >= aA + n * pass - 1e-9 && x.at < aA + (n + 1) * pass - 1e-9).length;
        const markSound = cfg[evNote(VISOND.events[ml])], markSample = sampleOf(markSound);      // (the Marks lane may open on a drum sample)
        const markNotes = notes.filter((x) => (markSample ? x.ch === SAMPLE_CHANNEL && x.pitch === markSample.key : x.ch === DRUM_CHANNEL && x.pitch === markSound));
        const wantFirst = count(loop.a, loop.b) - 1, wantSecond = count(loop.a, loop.b);
        ok("page, loop: each pass hands over exactly the notes inside the loop, the picture holds still and the line stays inside",
           !moved && outside === 0 && inPass(0) === wantFirst && inPass(1) === wantSecond && (wantSecond > 1 || none),
           `pass 1 ${inPass(0)} of ${wantFirst}, pass 2 ${inPass(1)} of ${wantSecond}, view moved ${moved}, ${outside} frames outside`);
        ok("page, M key: a mark at the line, drawn on the Marks lane, sounding once from the next pass",
           added.length === 1 && Math.abs(m - pressed) < 0.2 * (1 / 30) + 1e-6 && Traces.debug.lanes.some((l) => l.tr.key === "my_marks" && l.tr.n === marks.length) &&
           markNotes.length >= 1 && Math.abs(markNotes[0].at - (aA + pass + (m - loop.a) / 0.2)) < 1e-9,
           `mark ${added.length ? (m - loop.a).toFixed(4) : "none"} s into the loop, line was at ${pressed === null ? "?" : (pressed - loop.a).toFixed(4)}, ${markNotes.length} mark notes`);
        halt();
        // 2. a loop longer than the view, panned while it plays: the line goes on, and notes are not sent again
        loop = null; await look(t0, t0 + 2); setLoop(t0 + 1, t0 + 9); await look(t0, t0 + 2); await begin(); run(1);
        const h0 = head.t, n0 = notes.length;
        for (let i = 0; i < 45; i++) { state.t0 += 0.005; state.t1 += 0.005; render(); step(); }       // a drag: the view moves every frame
        // (notes go out LOOK_S of listening ahead of the line: 0.03 s of recording at this speed)
        const went = head.t - h0, sent = notes.length - n0, due_ = count(h0 + LOOK_S * 0.2, h0 + 0.3 + LOOK_S * 0.2);
        ok("page, long loop: panning while it plays leaves the line moving at the Speed chosen and sends no note again",
           Math.abs(went - 0.3) < 0.01 && sent <= 1.15 * due_ + 20, `line moved ${went.toFixed(3)} s (0.300 wanted), ${sent} notes sent, about ${due_} due`);
        // 3. zooming out until the loop fits brings all of it into view
        { const c = head.t; state.t0 = c - 4.25; state.t1 = c + 4.25; clampView(); render(); step(); }
        ok("page, long loop: zoomed out until it fits, the whole loop is in view", loop.a >= state.t0 - 1e-9 && loop.b <= state.t1 + 1e-9,
           `loop ${loop.a.toFixed(2)} to ${loop.b.toFixed(2)}, view ${state.t0.toFixed(2)} to ${state.t1.toFixed(2)}`);
        halt();
        // 4. plain Play, no loop: what is handed over is what the session has up to the line's lookahead
        loop = null; notes.length = 0; await look(t0, t0 + 4); await begin();
        const from = A.tH; run(2);
        const upTo = from + (60 / 30 + LOOK_S - LEAD_S) * 0.2;
        ok("page, plain Play: the notes handed over are the session's own up to just ahead of the line",
           notes.length === count(from, upTo) && (notes.length > 0 || none), `${notes.length} handed over, ${count(from, upTo)} in the session`);
        // 5. Shift + drag while the picture scrolls: the loop is the stretch inside the box
        {
          const stage = document.getElementById("stage"), r = stage.getBoundingClientRect(), y = r.top + layout.axisY - 5;
          // (whole pixels: a made mouse event keeps no fraction of one)
          const x0 = Math.round(r.left + layout.x + 0.3 * layout.w), x1 = Math.round(r.left + layout.x + 0.5 * layout.w);
          const mouse = (type, x) => new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, shiftKey: true });
          stage.dispatchEvent(mouse("mousedown", x0)); run(1); window.dispatchEvent(mouse("mousemove", x1));
          const tOf = (x) => state.t0 + (x - r.left - layout.x + shiftCss) / layout.w * (state.t1 - state.t0);
          const want = [tOf(x0), tOf(x1)];
          window.dispatchEvent(mouse("mouseup", x1));
          ok("page, Shift + drag while scrolling: the loop made is the stretch inside the box",
             loop && Math.abs(loop.a - want[0]) < 1e-9 && Math.abs(loop.b - want[1]) < 1e-9,
             loop ? `loop ${loop.a.toFixed(4)} to ${loop.b.toFixed(4)}, box ${want[0].toFixed(4)} to ${want[1].toFixed(4)}` : "no loop");
        }
        halt();
        // 6. a stretch of no length is no loop (it would never finish being scheduled)
        loop = null; setLoop(t0 + 1, t0 + 1 + 1e-12);
        ok("page, loop: a stretch under 1 ms is refused", loop === null, JSON.stringify(loop));
        // 7. a loop chosen while Play waits for the song's first samples: it starts at the loop's start
        {
          let calls = 0;
          audioSrc = { fs: 30000, n: Math.ceil(TE * 30000), failed: false, prefetch() {}, window: (lo, hi) => (calls++ < 4 ? null : new Int16Array(hi - lo)) };
          VISOND.audio = VISOND.audio || { label: "made up" };
          cfg.songOn = true; loop = null; await look(t0, t0 + 4);
          const starting = begin();
          await new Promise((r) => setTimeout(r, 30));
          setLoop(t0 + 2.5, t0 + 3);
          await starting;
          ok("page, loop chosen while Play waits for the song: it starts at the loop's start", A && Math.abs(A.tH - (t0 + 2.5)) < 1e-9,
             A ? `started at ${(A.tH - t0).toFixed(3)} s, loop starts at 2.500` : "not playing");
          halt();
          cfg.songOn = false;
        }
        // 8. Save clip pressed while Play still waits, for the audio to start or for the song: no Play afterwards
        {
          const button = () => document.getElementById("sonify").textContent;
          let release = null;
          S.ctx.resume = () => new Promise((r) => { release = r; });
          loop = null; await look(t0, t0 + 4);
          const first = start();
          setSaving(true); setSaving(false);
          release(); await first;
          const a = { playing, button: button() };
          halt();
          S.ctx.resume = async () => {};
          let calls = 0;
          audioSrc = { fs: 30000, n: Math.ceil(TE * 30000), failed: false, prefetch() {}, window: (lo, hi) => (calls++ < 4 ? null : new Int16Array(hi - lo)) };
          cfg.songOn = true;
          const second = start();
          await new Promise((r) => setTimeout(r, 30));
          setSaving(true); setSaving(false);
          await second;
          const b = { playing, button: button() };
          halt(); cfg.songOn = false;
          ok("page, Save clip pressed while Play waits, for the audio or for the song: Play stays stopped and its button says Play",
             !a.playing && a.button === "Play" && !b.playing && b.button === "Play", JSON.stringify({ audio: a, song: b }));
        }
        // 9. Play pressed while a clip is saved does not start; Save clip pressed while playing makes the clip and
        // leaves Play stopped
        {
          setSaving(true);
          await start();
          const during = playing;
          setSaving(false);
          halt();
          loop = null; await look(t0, t0 + 4); setLoop(t0 + 1, t0 + 1.2); await begin();
          const before = playing;
          let made = null, why = "";
          try { made = await Clip.make(); } catch (err) { why = err.message; }
          ok("page, Play pressed while a clip is saved does not start", during === false, String(during));
          ok("page, Save clip pressed while playing: the clip is made and Play has stopped", before && !!made && made.frames === 30 && !playing,
             `playing before ${before}, ${made ? made.frames + " frames" : "no clip: " + why}, playing after ${playing}`);
          halt();
        }
        // 10. a message (as about a clip) is in the status line also while the instruments load, and after they failed to
        {
          const wasFailed = failed, wasLoading = loading;
          failed = "made up"; loading = null; say("a message about a clip"); const s1 = status();
          failed = ""; loading = new Promise(() => {}); const s2 = status();
          failed = wasFailed; loading = wasLoading; say("", 0);
          ok("page, status line: a message is shown also while the instruments load and after they failed to",
             s1.includes("a message about a clip") && s2.includes("a message about a clip"), JSON.stringify([s1, s2]));
        }
      } catch (err) {
        ok("page, loop and marks: the checks ran", false, err.stack || err.message);
      } finally {
        halt();
        S = wasS; loop = wasLoop; audioSrc = wasAudioSrc; VISOND.audio = wasAudio; Object.assign(cfg, was); sources.push(...wasSources);
        marks.length = 0; marks.push(...wasMarks);
        const li = Traces.debug.list.findIndex((t) => t.name === "events_" + VISOND.events[ml].key);
        if (li >= 0 && !wasMarks.length) Traces.debug.list.splice(li, 1);
        rollPitch = rolls().map((r) => lanePitches(r, cfg)); map = pitchMap(cfg);
        state.t0 = view[0]; state.t1 = view[1]; clampView(); computeLayout(); requestRender(); syncUI(); updateStatus();
      }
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
        const t0 = Math.max(TS, Math.min(TE - 20, 100)), a = makeAnchor(t0, t0 + 10, 700, t0, 0, speed, TE * FS);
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
           bad === 0 && (n > 0 || (list.every((r) => r.pitch.every((p) => p < 0)) && quiet > 0 && got.every((g) => !g.length))), `${n} notes, ${quiet} silent, ${bad} wrong`);
      }
      if (!scaled()) {
        // lanes of named pitches: a tag that is a note name, as Live names them (C3 = 60), is the pitch its row plays
        const num = (s) => { const m = /^([A-G]#?)(-?\d+)$/.exec(s); return m ? (Number(m[2]) + 2) * 12 + ROOTS.indexOf(m[1]) : null; };
        let named = 0, bad = 0;
        for (const r of list) r.row_tags.forEach((t, i) => { const p = num(t); if (p !== null) { named++; if (p !== r.pitch[i]) bad++; } });
        ok("lanes: each row plays the pitch its name says (Live's names, C3 = 60), and there is no Scale control",
           (named > 0 || list.every((r) => r.pitch.every((p) => p < 0))) && bad === 0 && !document.querySelector('#vsound [data-key="laneScale"]') && list.every((r) => lanePitches(r, cfg) === r.pitch),
           `${named} rows named, ${bad} wrong`);
      } else {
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
        const open = openingLaneScale(), sel = document.querySelector('#vsound [data-key="laneScale"]'), menu = [...sel.options].map((o) => o.value);
        const chosen = pendingHash && Object.hasOwn(VISOND.scale_maps, pendingHash.get("vlaneScale") || "");     // an address that names a scale of this session wins
        ok("lanes: the Scale control opens on the session's scale (Chromatic when it names none), has no choice of each lane's own note map, and the session's pitch table is that scale in C",
           open === (Object.hasOwn(VISOND.scale_maps, VISOND.default_lane_scale) ? VISOND.default_lane_scale : "Chromatic (12-tone)") &&
           (chosen || (cfg.laneScale === open && sel.value === open)) &&
           menu.length === Object.keys(VISOND.scale_maps).length && menu.includes(open) && !menu.includes("") &&
           list.every((r) => { const got = lanePitches(r, { laneScale: open, laneRoot: "C" }); return got.length === r.pitch.length && got.every((p, i) => p === r.pitch[i]); }),
           `${open}; now ${cfg.laneScale} (menu ${sel.value}); ${menu.length} choices`);
        const c = { laneScale: "Pentatonic Major", laneRoot: "C" }, pit = list.map((r) => lanePitches(r, c)), got = [];
        const a2 = makeAnchor(100, 110, 700, 100, 0, 1, TE * FS), idx = list.map((r) => lowerBound(r.times_s, 100));
        for (let t = 0; t < 3; t += 1 / 60) dueRolls(a2, t, list, idx, list.map(() => true), (l, p) => got.push(p % 12), pit);
        ok("lanes: the notes handed over follow the chosen scale", got.length > 0 && got.every((p) => [0, 2, 4, 7, 9].includes(p)), `${got.length} notes`);
        // No session of lanes of rates has a silent row now that a lane's own note map is gone, so one is made up: every other row of
        // every lane silent (pitch -1). A silent row hands over nothing; the notes of the other rows are handed over, in order.
        const hole = list.map((r) => r.pitch.map((p, i) => (i % 2 ? -1 : p))), kept = list.map(() => []), idx3 = list.map((r) => lowerBound(r.times_s, 100));
        for (let t = 0; t < 3; t += 1 / 60) dueRolls(a2, t, list, idx3, list.map(() => true), (l, p) => kept[l].push(p), hole);
        let fine = true, handed = 0, skipped = 0;
        list.forEach((r, l) => {
          let n = 0;
          for (let q = lowerBound(r.times_s, 100); n < kept[l].length && q < r.times_s.length; q++) {
            const p = hole[l][r.rows[q]];
            if (p < 0) { skipped++; continue; }
            if (kept[l][n++] !== p) fine = false;
          }
          if (n < kept[l].length) fine = false;
          handed += n;
        });
        ok("lanes: a silent row (pitch -1) hands over nothing, and the notes of the rows with a pitch are handed over in order (a table made up with every other row silent)",
           fine && handed > 0 && skipped > 0, `${handed} handed over, ${skipped} silent notes skipped`);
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
          const r = list[l], pitch = r.pitch.find((p, i) => p >= 0 && i >= Math.floor(r.n_rows / 2));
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
      // player.json "drum_volume": the drum channel's MIDI volume; without it the synth's own 100. Volume changes loudness by 40 log10(v / v0) dB
      const clapAt = async (dv) => {
        const was = VISOND.drum_volume;
        if (dv === null) delete VISOND.drum_volume; else VISOND.drum_volume = dv;
        try { return peakOf((await render_(1.0, dry, [[DRUM_CHANNEL, 39, 0.3, 0.1]])).subarray(Math.round(0.3 * sr), Math.round(0.6 * sr))); }
        finally { if (was === undefined) delete VISOND.drum_volume; else VISOND.drum_volume = was; }
      };
      const p0 = await clapAt(null), p64 = await clapAt(64), p127 = await clapAt(127), dBof = (a, b) => 20 * Math.log10(a / b);
      ok("drums: player.json drum_volume sets the drum channel's level, 40 log10(value / 100) dB against the synth's own 100 (checked at 64 and 127)",
         Math.abs(dBof(p64, p0) - 40 * Math.log10(64 / 100)) < 1 && Math.abs(dBof(p127, p0) - 40 * Math.log10(127 / 100)) < 1 && p0 > 1e-3,
         `${dBof(p64, p0).toFixed(2)} dB (expected ${(40 * Math.log10(0.64)).toFixed(2)}) and ${dBof(p127, p0).toFixed(2)} dB (expected ${(40 * Math.log10(1.27)).toFixed(2)})`);
    } catch (err) {
      ok("drums: render", false, err.message);
    }
    // the drum samples (Matt, 2026-12-10): each, struck at its key, is heard as the sample in the file, from its time on.
    // The samples are read here from the file's own data (its smpl chunk; each sample is followed by 46 zeros), and the
    // render is made at their rate, so the synth's copy needs no resampling.
    const smplOf = (buf) => {
      const dv = new DataView(buf);
      let smpl = null;
      const walk = (from, to) => {
        for (let p = from; p + 8 <= to;) {
          const id = String.fromCharCode(...new Uint8Array(buf, p, 4)), n = dv.getUint32(p + 4, true);
          if (id === "LIST") walk(p + 12, p + 8 + n);
          else if (id === "smpl") smpl = new Int16Array(buf.slice(p + 8, p + 8 + n));
          p += 8 + n + (n & 1);
        }
      };
      walk(12, buf.byteLength);
      return smpl;
    };
    const sampleStarts = (list) => list.map((_, i) => list.slice(0, i).reduce((s, x) => s + x.n + 46, 0));
    // the samples in the file's order (player.json drum_samples.order names them, a file of two kits; without it: the keyed sounds, or a kit of
    // instruments alone, its instruments), each with its rate and length
    const fileOrder = () => {
      const d = VISOND.drum_samples, by = new Map([...(d.instruments || []), ...(d.sounds || [])].map((x) => [x.name, x]));
      return d.order ? d.order.map((nm) => by.get(nm)) : (d.sounds.length ? d.sounds : sampleInstruments());
    };
    if (samples().length) try {
      const list = samples(), rate = list[0].rate, gapS = 0.3, winS = 0.08;
      const smpl = smplOf(await loadDrumSamples()), startOf = new Map(fileOrder().map((x, i) => [x.name, sampleStarts(fileOrder())[i]])), starts = list.map((s) => startOf.get(s.name));
      const oc = new OfflineAudioContext(2, Math.round((0.4 + gapS * list.length) * rate), rate);
      const synth = await buildSynth(oc);
      synth.connect(oc.destination);
      applySettings(synth, { ...cfg, reverb: false, retrig: false, cap: 350, noRolls: true });
      list.forEach((s, i) => note(synth, SAMPLE_CHANNEL, s.key, 127, 0.2 + gapS * i, 0.12));
      await synth.getSnapshot();
      const x = (await oc.startRendering()).getChannelData(0);
      const res = [];
      list.forEach((s, i) => {
        if (s.rate !== rate) { res.push({ name: s.name, skipped: `rate ${s.rate}` }); return; }
        const m = Math.min(s.n, Math.round(winS * rate)), t0 = Math.round((0.2 + gapS * i) * rate), ref = smpl.subarray(starts[i], starts[i] + m);
        let best = { r: -2, lag: 0 };
        for (let lag = 0; lag <= Math.round(0.006 * rate); lag++) {
          let xy = 0, xx = 0, yy = 0;
          for (let k = 0; k < m; k++) { const g = x[t0 + lag + k]; xy += g * ref[k]; xx += g * g; yy += ref[k] * ref[k]; }
          const r = xy / Math.sqrt(xx * yy || 1);
          if (r > best.r) best = { r, lag };
        }
        let before = 0; for (let k = t0 - Math.round(0.05 * rate); k < t0; k++) before = Math.max(before, Math.abs(x[k]));
        res.push({ name: s.name, r: +best.r.toFixed(4), lagMs: +(1000 * best.lag / rate).toFixed(2), before: +before.toExponential(1) });
      });
      const tested = res.filter((q) => !q.skipped);
      ok(`drum samples: each of the ${tested.length} at the file's rate, struck at its key, is its own sample in the file (a match of 0.99 or more), starting within 6 ms of its time, with silence before`,
         !!smpl && tested.length > 0 && tested.every((q) => q.r >= 0.99 && q.before < 1e-4), JSON.stringify(res));
    } catch (err) {
      ok("drum samples: render", false, err.message);
    }
    // the drum samples that are also instruments (Matt, 2026-12-10: the 808 kick for the sniffs): each, on the sniffs'
    // channel with the page's settings, struck on C2, C3 and C4 and held as a sniff's note holds it, is its sample in the
    // file played 2^((note - pitch)/12) times as fast (straight lines between samples, worked out here), to its end (its
    // last quarter as loud, against the whole, as the sample's), and nothing after
    if (sampleInstruments().length && VISOND.sniff) try {
      // (a kit with nothing on a key, player.json drum_samples.sounds empty, lists its samples as the instruments, with rate and n, in file order)
      const all = fileOrder(), smpl = smplOf(await loadDrumSamples()), starts = sampleStarts(all), res = [];
      // Many instruments share a synth: each on a channel of its own (every channel but a drum channel is free in this test: no other note
      // is played), one after another in one render. (A synth of its own for each of 210 instruments is 210 copies of both instrument files and
      // 210 Vorbis decoders: the browser runs out of memory for them before the end.)
      const insts = sampleInstruments(), nCh = Math.max(16, lastChannelUsed() + 1);
      const pool = Array.from({ length: nCh }, (_, c) => c).filter((c) => c % 16 !== DRUM_CHANNEL);
      const rms = (y, from, to) => { let e = 0; for (let i = from; i < to; i++) e += y[i] * y[i]; return Math.sqrt(e / Math.max(1, to - from)); };
      for (let c0 = 0; c0 < insts.length;) {
        const plan = [], notes = [36, 48, 60];
        let end = 0.2, rate = null;
        for (; c0 < insts.length && plan.length < pool.length; c0++) {
          const inst = insts[c0], k = all.findIndex((s) => s.name === inst.name), s = all[k];
          if (rate !== null && s.rate !== rate) break;          // (one render has one rate)
          rate = s.rate;
          const held = notes.map((p) => heldFor(inst, p)), at = [];
          for (const h of held) { at.push(end); end += h + 0.2; }
          plan.push({ inst, k, s, held, at, ch: pool[plan.length], j: c0 });
        }
        const oc = new OfflineAudioContext(1, Math.ceil(end * rate), rate), synth = await buildSynth(oc);
        synth.connect(oc.destination);
        applySettings(synth, { ...cfg, reverb: false, retrig: false, cap: 350, noRolls: true, sniffProg: SAMPLE_BASE + plan[0].j });
        for (const q of plan) {       // the instrument on its channel as the sniffs' channel has it (applySettings above), then its notes
          synth.controllerChange(q.ch, 0, q.inst.bank ?? VISOND.drum_samples.bank);
          synth.programChange(q.ch, q.inst.program);
          synth.controllerChange(q.ch, 72, cfg.ring);
          if (hasSniffs()) synth.controllerChange(q.ch, 11, expression(cfg.sniffVol, cfg));
          notes.forEach((p, i) => note(synth, q.ch, p, 127, q.at[i], q.held[i]));
        }
        await synth.getSnapshot();
        const x = (await oc.startRendering()).getChannelData(0);
        try { synth.destroy(); } catch (e) { /* (free the synth's copies of both instrument files) */ }
        for (const { inst, k, s, held, at } of plan) notes.forEach((p, q) => {
          const sp = Math.pow(2, (p - inst.pitch) / 12), m = Math.floor((s.n - 1) / sp), ref = new Float64Array(m);
          for (let i = 0; i < m; i++) { const u = i * sp, i0 = Math.floor(u), f = u - i0; ref[i] = smpl[starts[k] + i0] * (1 - f) + smpl[starts[k] + i0 + 1] * f; }
          const t0 = Math.round(at[q] * rate);
          let best = { r: -2, lag: 0 };
          for (let lag = 0; lag <= Math.round(0.006 * rate); lag++) {
            let xy = 0, xx = 0, yy = 0;
            for (let i = 0; i < m; i++) { const g = x[t0 + lag + i]; xy += g * ref[i]; xx += g * g; yy += ref[i] * ref[i]; }
            const r = xy / Math.sqrt(xx * yy || 1);
            if (r > best.r) best = { r, lag };
          }
          const from = t0 + best.lag, last = Math.floor(0.75 * m);
          // the last quarter's level against the whole's, the page's against the sample's; a sample whose last quarter is silent (the free 808s
          // fade out before their end) has no such ratio: the page's must be silent there too (1 for that, 0 if not)
          const refTail = rms(ref, last, m) / rms(ref, 0, m), outTail = rms(x, from + last, from + m) / rms(x, from, from + m);
          const tail = refTail > 1e-3 ? outTail / refTail : (outTail < 1e-2 ? 1 : 0);
          let after = 0;
          for (let i = from + m + Math.round(0.01 * rate); i < Math.min(x.length, Math.round((at[q] + held[q] + 0.15) * rate)); i++) after = Math.max(after, Math.abs(x[i]));
          res.push({ name: inst.name, note: noteName(p), r: +best.r.toFixed(4), lagMs: +(1000 * best.lag / rate).toFixed(2), s: +(m / rate).toFixed(2),
                     tail: +tail.toFixed(3), after: +after.toExponential(1) });
        });
      }
      ok(`sample instruments: each of the ${sampleInstruments().length}, on C2, C3 and C4, is its sample played that many semitones from its own pitch ` +
         "(a match of 0.99 or more), within 6 ms of its time, to its end, then silence",
         res.length > 0 && res.every((q) => q.r >= 0.99 && q.tail > 0.8 && q.tail < 1.25 && q.after < 1e-4), JSON.stringify(res));
    } catch (err) {
      ok("sample instruments: render", false, err.message);
    }
    // the drum samples as instruments of a lane of notes (player.json rolls[].sample_instruments; Matt, 2026-12-21, of the drop-in page: "the 808 samples in the
    // pulse and drum lanes"): the lane's Instrument menu lists the kit's samples under their own heading, and a lane that does not say so has the instrument file's
    // alone; the address keeps a sample and refuses one the lane cannot have; the lane plays it as the sniffs do, each note held to the end of the sample at its
    // pitch whatever its note length and the Speed; a saved MIDI file leaves its notes out and counts them; and it is heard as its sample, played that many
    // semitones from its own pitch, to its end
    if (rolls().some((r) => r.sample_instruments) && sampleInstruments().length) {
      const yes = rolls().map((_, l) => l).filter((l) => rolls()[l].sample_instruments), no = rolls().map((_, l) => l).filter((l) => !rolls()[l].sample_instruments);
      const l0 = yes[0], insts = sampleInstruments(), count = insts.length, wasProg = cfg.rollProg.slice(), wasOn = cfg.rollOn.slice(), wasEv = {};
      for (const e of VISOND.events || []) wasEv[evOn(e)] = cfg[evOn(e)];
      const restore = () => { cfg.rollProg = wasProg.slice(); cfg.rollOn = wasOn.slice(); Object.assign(cfg, wasEv); };
      try {
        // the menus
        const menu = (l) => document.querySelector(`#vsound select[data-key="rollProg"][data-i="${l}"]`);
        const heads = (l) => (menu(l) ? [...menu(l).querySelectorAll("optgroup")].map((g) => `${g.label}:${g.children.length}`).join() : null);
        const per = new Map(), sampleName = (x) => x.group || VISOND.drum_samples.name;
        insts.forEach((x) => per.set(sampleName(x), (per.get(sampleName(x)) || 0) + 1));
        per.set("General MIDI", VISOND.soundfont.presets.length);
        const wantHeads = ((VISOND.drum_samples.menu && VISOND.drum_samples.menu.instruments) || [...per.keys()]).filter((g) => per.has(g)).map((g) => `${g}:${per.get(g)}`).join();
        const named = (l) => { const o = [...menu(l).querySelectorAll("option")].filter((x) => +x.value >= SAMPLE_BASE); return o.length === count && o.every((x) => insts[+x.value - SAMPLE_BASE] && insts[+x.value - SAMPLE_BASE].name === x.textContent); };
        ok(`lane samples: each of the ${yes.length} lanes that may use the ${count} samples lists them in its Instrument menu, each under its heading (${wantHeads}), numbered ${SAMPLE_BASE} on${no.length ? `; the ${no.length} others have the instrument file's alone` : ""}`,
           yes.every((l) => heads(l) === wantHeads && named(l)) && no.every((l) => heads(l) === ""), JSON.stringify({ wantHeads, lanes: yes.map((l) => heads(l)), others: no.map((l) => heads(l)) }));
        // the address
        const pick = SAMPLE_BASE + Math.min(5, count - 1), q = new URLSearchParams();
        cfg.rollProg = wasProg.map((p, l) => (l === l0 ? pick : p)); toHash(q);
        cfg.rollProg = wasProg.slice(); readSettings(q);
        const kept = cfg.rollProg[l0] === pick;
        cfg.rollProg = wasProg.slice();
        const past = new URLSearchParams(q); past.set("vrollProg", wasProg.map((p, l) => (l === l0 ? SAMPLE_BASE + count : p)).join(".")); readSettings(past);
        const refusedPast = cfg.rollProg.join() === wasProg.join();
        let refusedLane = true;
        if (no.length) { const o = new URLSearchParams(q); o.set("vrollProg", wasProg.map((p, l) => (l === no[0] ? SAMPLE_BASE : p)).join(".")); readSettings(o); refusedLane = cfg.rollProg.join() === wasProg.join(); }
        cfg.rollProg = wasProg.slice();
        ok("lane samples: the address keeps a sample for a lane that may use them (vrollProg), and refuses one past the list and one for a lane that may not", q.get("vrollProg").split(".")[l0] === String(pick) && kept && refusedPast && refusedLane,
           JSON.stringify({ written: q.get("vrollProg"), kept, refusedPast, refusedLane }));
        // the notes handed over: this lane alone, three consecutive notes of it
        const r0 = rolls()[l0], from = Math.max(0, Math.min(r0.times_s.length >> 1, r0.times_s.length - 3));
        const a0 = Math.max(0, r0.times_s[from] - 0.01), b0 = r0.times_s[Math.min(from + 2, r0.times_s.length - 1)] + 0.01;
        cfg.rollOn = wasOn.map((_, l) => l === l0);
        for (const e of VISOND.events || []) cfg[evOn(e)] = false;
        const holds = (speed) => {
          const open = new Map(), got = [];
          const give = passNotes(a0, b0, speed, { noteOn: (ch, p, v, o) => open.set(ch * 128 + p, o.time),
                                                  noteOff: (ch, p, o) => { const t = open.get(ch * 128 + p); open.delete(ch * 128 + p); if (t !== undefined) got.push({ ch, p, len: o.time - t }); } });
          for (let k = 0; ; k++) { give(k * CLIP_STEP); if (k * CLIP_STEP >= (b0 - a0) / speed + 0.5) break; }
          return got.filter((g) => g.ch === rollChannel(l0));
        };
        const j0 = count >> 1, gm = wasProg[l0] < SAMPLE_BASE ? wasProg[l0] : VISOND.soundfont.presets[0][0];     // (its own instrument: the one it was on, unless that is a sample)
        cfg.rollProg[l0] = SAMPLE_BASE + j0;
        const s1 = holds(1), s2 = holds(0.5);
        cfg.rollProg[l0] = gm;
        const g1 = holds(1), g2 = holds(0.5), dur = r0.dur_ms[from] / 1000, constant = r0.dur_ms.every((d) => d === r0.dur_ms[from]);
        const near_ = (a, b) => Math.abs(a - b) < 1e-6;
        ok(`lane samples: on ${insts[j0].name} the lane's ${s1.length} notes of the window are each held to the end of the sample at the note's pitch (${s1.slice(0, 3).map((g) => `${noteName(g.p)} ${g.len.toFixed(2)} s`).join(", ")}), the same at 1/2 speed; on its own instrument each is its note length over the Speed`,
           s1.length > 0 && s1.length === s2.length && s1.every((g, i) => near_(g.len, heldFor(insts[j0], g.p)) && near_(s2[i].len, g.len)) &&
           g1.length === s1.length && (!constant || (g1.every((g) => near_(g.len, dur)) && g2.every((g) => near_(g.len, dur * 2)))), JSON.stringify({ s1, s2: s2.slice(0, 2), g1: g1.slice(0, 2), g2: g2.slice(0, 2), dur }));
        // the MIDI file: a lane on a sample has no channel in it and its notes are counted as left out; on its own instrument it has its channel
        const seconds = b0 - a0 + 0.5;
        cfg.rollProg[l0] = SAMPLE_BASE + j0;
        const mS = midiOf(a0, b0, 1, seconds);
        cfg.rollProg[l0] = gm;
        const mG = midiOf(a0, b0, 1, seconds);
        ok("lane samples: a saved MIDI file has no channel for a lane on a sample and counts its notes as left out; on a General MIDI instrument the lane has its channel and nothing is left out",
           mS.channels.every((c) => c.ch !== rollChannel(l0)) && mS.skipped.notes === s1.length && mG.channels.some((c) => c.ch === rollChannel(l0)) && mG.skipped.notes === 0,
           JSON.stringify({ sample: [mS.channels.map((c) => c.name), mS.skipped.notes], general: [mG.channels.map((c) => c.name), mG.skipped.notes] }));
        // the sound: an instrument of the first, middle and last of the list, on the lane, at its own pitch and an octave either side, as the lane hands it over
        const smpl = smplOf(await loadDrumSamples()), all = fileOrder(), starts = sampleStarts(all), res = [];
        const rms = (y, lo, hi) => { let e = 0; for (let i = lo; i < hi; i++) e += y[i] * y[i]; return Math.sqrt(e / Math.max(1, hi - lo)); };
        for (const j of [...new Set([0, j0, count - 1])]) {
          const inst = insts[j], k = all.findIndex((x) => x.name === inst.name), sm = all[k], rate = sm.rate;
          const notes = [-12, 0, 12].map((d) => Math.max(0, Math.min(127, Math.round(inst.pitch) + d))), held = notes.map((p) => heldFor(inst, p)), at = [];
          let end = 0.2;
          for (const h of held) { at.push(end); end += h + 0.2; }
          cfg.rollProg[l0] = SAMPLE_BASE + j;
          const oc = new OfflineAudioContext(1, Math.ceil(end * rate), rate), synth = await buildSynth(oc);
          synth.connect(oc.destination);
          applySettings(synth, { ...cfg, reverb: false, retrig: false, cap: 350 });
          const out = voices(synth, 1, pitchMap(cfg));
          notes.forEach((p, i) => out.roll(l0, p, 127, at[i], 0.01));
          await synth.getSnapshot();
          const x = (await oc.startRendering()).getChannelData(0);
          try { synth.destroy(); } catch (e) { /* (free the synth's copies of both instrument files) */ }
          notes.forEach((p, q2) => {
            const sp = Math.pow(2, (p - inst.pitch) / 12), m = Math.floor((sm.n - 1) / sp), ref = new Float64Array(m);
            for (let i = 0; i < m; i++) { const u = i * sp, i0 = Math.floor(u), f = u - i0; ref[i] = smpl[starts[k] + i0] * (1 - f) + smpl[starts[k] + i0 + 1] * f; }
            const t0 = Math.round(at[q2] * rate);
            let best = { r: -2, lag: 0 };
            for (let lag = 0; lag <= Math.round(0.006 * rate); lag++) {
              let xy = 0, xx = 0, yy = 0;
              for (let i = 0; i < m; i++) { const g = x[t0 + lag + i]; xy += g * ref[i]; xx += g * g; yy += ref[i] * ref[i]; }
              const r = xy / Math.sqrt(xx * yy || 1);
              if (r > best.r) best = { r, lag };
            }
            const start = t0 + best.lag, last = Math.floor(0.75 * m);
            const refTail = rms(ref, last, m) / rms(ref, 0, m), outTail = rms(x, start + last, start + m) / rms(x, start, start + m);
            const tail = refTail > 1e-3 ? outTail / refTail : (outTail < 1e-2 ? 1 : 0);
            let after = 0;
            for (let i = start + m + Math.round(0.01 * rate); i < Math.min(x.length, Math.round((at[q2] + held[q2] + 0.15) * rate)); i++) after = Math.max(after, Math.abs(x[i]));
            res.push({ name: inst.name, note: noteName(p), r: +best.r.toFixed(4), lagMs: +(1000 * best.lag / rate).toFixed(2), tail: +tail.toFixed(3), after: +after.toExponential(1) });
          });
        }
        ok(`lane samples: the lane on the first, middle and last sample, struck at the sample's own pitch and an octave either side as the lane hands the note over, is heard as the sample played that many semitones from its own pitch (a match of 0.99 or more), within 6 ms of its time, to its end, then silence`,
           res.length > 0 && res.every((y) => y.r >= 0.99 && y.lagMs <= 6 && y.tail > 0.8 && y.tail < 1.25 && y.after < 1e-4), JSON.stringify(res));
      } catch (err) {
        ok("lane samples: render", false, err.message);
      } finally {
        restore();
      }
    }
    // a lane of notes at several rates (player.json rolls[].rates; Matt, 2026-12-17: "note rate"): the rate the lane opens on is its own lists; each rate's lists are the
    // notes of its ticks, in order, and are what the lane draws and what is handed over to the instrument; the address keeps the rate
    if (rolls().some((r) => r.rates)) try {
      const l = rolls().findIndex((r) => r.rates), r = rolls()[l], wasRate = cfg.rollRate[l], wasOn = cfg.rollOn.slice(), res = [];
      cfg.rollOn = cfg.rollOn.map((x, i) => i === l);                  // (this lane alone)
      const base = listsAtRate(r, r.rate), open = r.rates.find((q) => q.per_s === r.rate), status = [];
      let kOpen = 0, worstOpen = 0, rowsOpen = true;                    // the entry for the opening rate against the lane's own lists
      open.rows.forEach((x, i) => { if (x > 0) { worstOpen = Math.max(worstOpen, Math.abs(open.t0 + i * (1 / open.per_s) - base.times_s[kOpen])); rowsOpen = rowsOpen && base.rows[kOpen] === x - 1; kOpen++; } });
      const a0 = Math.round(base.times_s[base.times_s.length >> 1] * 1000) / 1000 + 0.00137, b0 = a0 + 1.00029;
      for (const q of r.rates) {
        cfg.rollRate[l] = q.per_s; changed();
        const tr = Traces.debug.list.find((t) => t.roll && t.key === r.key);
        let sounding = 0, want = 0;
        q.rows.forEach((x, i) => { if (x > 0) { sounding++; const t = q.t0 + i * (1 / q.per_s); if (t >= a0 && t < b0) want++; } });
        const got = new Map(), give = passNotes(a0, b0, 1, { noteOn: (ch) => got.set(ch, (got.get(ch) || 0) + 1), noteOff: () => {} });
        for (let t = 0; t <= b0 - a0 + CLIP_STEP; t += CLIP_STEP) give(t);
        let ordered = true, top = 0;
        for (let i = 1; i < r.times_s.length; i++) if (!(r.times_s[i] > r.times_s[i - 1])) ordered = false;
        for (let i = 0; i < r.rows.length; i++) top = Math.max(top, r.rows[i]);
        updateStatus();           // (the pulses the status line counts in the window are the lane's lists)
        const inView = rolls().reduce((s, x) => s + lowerBound(x.times_s, state.t1) - lowerBound(x.times_s, state.t0), 0);
        status.push(document.getElementById("status").textContent.includes(`${inView.toLocaleString("en-US")} ${r.noun || "pulse"}s in window`));
        res.push({ rate: q.per_s, notes: r.times_s.length, sounding, lane: tr && tr.n, laneSame: !!tr && tr.t === r.times_s && tr.bins === r.rows, want, handed: got.get(rollChannel(l)) || 0,
                   ordered, top, durMs: r.dur_ms[0], pitchedRows: rollPitch[l].every((p) => p >= 0) });
      }
      ok(`lane rates: the ${r.label} lane's ${r.rates.length} rates (${r.rates.map((q) => q.per_s).join(", ")} notes a second): the one it opens on is its own notes (within 1 microsecond), and at each rate the lane draws the lists, they are in order with rows inside the lane, and the notes handed over for a second are those of its ticks`,
         worstOpen < 2e-6 && rowsOpen && kOpen === base.times_s.length && res.every((x) => x.notes === x.sounding && x.lane === x.notes && x.laneSame && x.ordered && x.top < r.n_rows && x.handed === x.want && x.pitchedRows) && status.every(Boolean),
         JSON.stringify({ worstOpen, rowsOpen, status, res }));
      const last = r.rates[r.rates.length - 1].per_s, p = new URLSearchParams();
      cfg.rollRate[l] = last; changed(); toHash(p);
      const kept = p.get("vrollRate");
      cfg.rollRate[l] = r.rate; changed();
      readSettings(p); applyRollRates();
      const back = cfg.rollRate[l] === last && r.times_s.length === listsAtRate(r, last).times_s.length;
      const bad = new URLSearchParams(p); bad.set("vrollRate", "7.77");
      cfg.rollRate[l] = r.rate; changed(); readSettings(bad); applyRollRates();
      ok("lane rates: the address keeps the rate (vrollRate) and reads it back; a rate the lane does not have is left out", kept === cfg.rollRate.map((x, i) => (i === l ? last : x ?? 0)).join(".") && back && cfg.rollRate[l] === r.rate, `${kept}, back ${back}`);
      cfg.rollRate[l] = wasRate; cfg.rollOn = wasOn; changed();
      ok("lane rates: back on the rate it opens on, the lane has its own lists again", r.times_s === base.times_s && r.rows === base.rows && cfg.rollRate[l] === r.rate);
    } catch (err) {
      ok("lane rates", false, err.stack || err.message);
    }
    // a saved clip's sound (visond_clip.js): its notes against a list made here from the data, then rendered
    {
      const wasCfg = { ...cfg, on: cfg.on.slice(), rollOn: cfg.rollOn.slice() };
      const ml = VISOND.events.findIndex((e) => e.grows), marks = VISOND.events[ml].times_s, wasMarks = marks.slice();
      const evKeys = VISOND.events.map((e) => cfg[evOn(e)]);
      // a stretch 30% into the session with notes (a session with few may have none there)
      const count = (a, b) => (hasUnits() ? lowerBound(ticks, Math.ceil(b * FS)) - lowerBound(ticks, Math.ceil(a * FS)) : 0) +
        rolls().reduce((s, r) => s + lowerBound(r.times_s, b) - lowerBound(r.times_s, a), 0);
      let c0 = Math.min(TE - 20, TS + 0.3 * (TE - TS));
      for (let s = c0; s < TE - 20; s += 0.5) if (count(s, s + 1) > 0) { c0 = s; break; }
      // the notes of [a, b) at speed, from the data alone: [channel, pitch, loudness, seconds into the clip, length]
      const fromData = (a, b, speed) => {
        const want = [], add = (ch, pitch, vel, t, secs) => want.push([ch, pitch, vel, (t - a) / speed, secs]);
        if (hasUnits()) for (let q = lowerBound(ticks, Math.ceil(a * FS)); q < ticks.length && ticks[q] < Math.ceil(b * FS); q++) {
          const row = rows[q], tr = VISOND.row_track[row];
          if (cfg.spikesOn && cfg.on[tr]) add(channelOf(tr), pitchMap(cfg).pitch[row], VISOND.velocity, ticks[q] / FS, cfg.len / 1000 / speed);
        }
        const within = (times, fn) => times.forEach((t, q) => { if (t >= a && t < b) fn(t, q); });
        rolls().forEach((r, l) => within(r.times_s, (t, q) => {
          const pitch = lanePitches(r, cfg)[r.rows[q]];
          if (cfg.rollOn[l] && pitch >= 0) add(rollChannel(l), pitch, r.velocity[q], t, r.dur_ms[q] / 1000 / speed);
        }));
        VISOND.events.forEach((e) => within(e.times_s, (t) => {
          if (!cfg[evOn(e)]) return;
          const s = sampleOf(cfg[evNote(e)]);        // (worked out here, not by eventVoice)
          if (s) add(SAMPLE_CHANNEL, s.key, e.velocity, t, s.seconds + SAMPLE_TAIL_S);
          else add(DRUM_CHANNEL, cfg[evNote(e)], e.velocity, t, e.note_ms / 1000 / speed);
        }));
        const sn = VISOND.sniff, inst = sampleInstruments()[cfg.sniffProg - SAMPLE_BASE];     // (worked out here, not by sniffVoice)
        if (sn) within(sn.times_s, (t, q) => {
          const pitch = sniffPitch(cfg, sn.bins[q]);
          if (cfg.sniffOn) add(sniffChannel(), pitch, sn.velocity, t, inst ? inst.seconds * Math.pow(2, (inst.pitch - pitch) / 12) + SAMPLE_TAIL_S : sn.note_ms / 1000 / speed);
        });
        return want;
      };
      const handed = (a, b, speed) => {
        const got = [], give = passNotes(a, b, speed, { noteOn: (ch, p, v, o) => got.push([ch, p, v, o.time, NaN]),
                                                        noteOff: (ch, p, o) => { got[got.length - 1][4] = o.time - got[got.length - 1][3]; } });
        for (let k = 0; k * CLIP_STEP < (b - a) / speed + CLIP_STEP; k++) give(k * CLIP_STEP);
        return got;
      };
      const key = (n) => [n[3].toFixed(7), n[0], n[1], n[2], n[4].toFixed(7)].join(" ");
      const same = (x, y) => x.length === y.length && x.map(key).sort().join() === y.map(key).sort().join();
      // (these checks are of the notes and the song: other sound sources, the rotating waves', are set aside while they
      // run; their part of a clip is checked by their own self-test, ?wavesoundtest=1)
      const otherSources = sources.splice(0);
      try {
        cfg.songOn = false; cfg.spikesOn = true; cfg.sniffOn = true; cfg.on.fill(true); cfg.rollOn.fill(true);
        for (const e of VISOND.events) cfg[evOn(e)] = true;
        rollPitch = rolls().map((r) => lanePitches(r, cfg)); map = pitchMap(cfg);
        // (0.4 s at speed 0.25 is audio time 1.6 s, exactly render block 600: which block the note falls in then depends on the
        // last digits of c0, so the mark is 0.4 ms of audio time, 0.1 ms of recording, off the block's edge)
        marks.splice(lowerBound(marks, c0 + 0.4001), 0, c0 + 0.4001);
        const runs = [[c0, c0 + 1, 0.2], [c0 + 0.1, c0 + 7, 1], [c0, c0 + 12, 2]];
        const all = runs.map(([a, b, speed]) => [handed(a, b, speed), fromData(a, b, speed)]);
        ok("clip sound: for 3 loops and speeds, the notes handed over are the loop's own, once each, at their times, with their pitches, loudness and lengths",
           all.every(([g, w]) => same(g, w)) && all.every(([g]) => g.length > 0), all.map(([g, w]) => `${g.length} of ${w.length}`).join(", "));
        cfg.on[0] = false; if (cfg.rollOn.length) cfg.rollOn[0] = false; cfg[evOn(VISOND.events[ml])] = false;
        const [g2, w2] = [handed(c0, c0 + 3, 1), fromData(c0, c0 + 3, 1)];
        ok("clip sound: what is switched off in Sound settings is left out", same(g2, w2), `${g2.length} of ${w2.length}`);
        cfg.on[0] = true; if (cfg.rollOn.length) cfg.rollOn[0] = true; cfg[evOn(VISOND.events[ml])] = true;
        {
          // each way of rendering this browser has (paused, and the engine run here: asked of the browser, not of
          // canPause) gives the samples of the page's synth given every note first, as the pictures of Play are made
          const a = c0, b = c0 + 0.5, speed = 0.25, secs = (b - a) / speed;
          const late = await limiterDelay(CLIP_RATE), n = Math.round(secs * CLIP_RATE);
          const oc = new OfflineAudioContext(2, n + late, CLIP_RATE), synth = await buildSynth(oc), mix = buildMix(oc);
          mix.master.gain.value = 1; synth.connect(mix.spikes); applySettings(synth, cfg);
          const give = passNotes(a, b, speed, synth);
          for (let k = 0; k * CLIP_STEP < secs + CLIP_STEP; k++) give(k * CLIP_STEP);
          await synth.getSnapshot();
          const rendered = await oc.startRendering();
          const whole = [0, 1].map((c) => rendered.getChannelData(c).slice(late, late + n));
          const ways = "suspend" in OfflineAudioContext.prototype ? ["paused", "engine"] : ["engine"];
          for (const how of ways) {
            const got = await renderSound(a, b, speed, secs, CLIP_RATE, how);
            let worst = 0, loudest = 0;
            for (let c = 0; c < 2; c++) for (let i = 0; i < n - 481; i++) { worst = Math.max(worst, Math.abs(whole[c][i] - got.channels[c][i])); loudest = Math.max(loudest, Math.abs(whole[c][i])); }
            ok(`clip sound, ${how === "paused" ? "the offline render paused to take notes" : "the engine run in the page"}: the samples are those of the synth given every note first`,
               got.channels.every((x) => x.length === n) && loudest > 1e-3 && worst < 1e-6,
               `${got.notes} notes, loudest ${loudest.toFixed(3)}, largest difference ${worst.toExponential(1)}`);
          }
          // the marks alone (Claves), at known times: each is heard where it belongs, nothing before it. The third
          // is 30 ms before the end, still ringing there: the fade brings it to 0 at the last sample.
          cfg.spikesOn = false; cfg.sniffOn = false; cfg.rollOn.fill(false);
          for (const e of VISOND.events) cfg[evOn(e)] = !!e.grows;
          rollPitch = rolls().map((r) => lanePitches(r, cfg));
          marks.splice(0, marks.length, c0 + 0.1, c0 + 0.45, c0 + 0.585);
          cfg.vol = 0.2;
          const m = await renderSound(c0, c0 + 0.6, 0.5, 1.2), x = m.channels[0], R = m.rate;
          const peak = (s, t) => { let q = 0; for (let i = Math.max(0, Math.round(s * R)); i < Math.min(x.length, Math.round(t * R)); i++) q = Math.max(q, Math.abs(x[i])); return q; };
          const onset = (from) => { for (let i = Math.round(from * R); i < x.length; i++) if (Math.abs(x[i]) > 0.1 * peak(from, from + 0.1)) return i / R; return Infinity; };
          const heard = [onset(0.19), onset(0.85)];
          ok("clip sound: marks 0.2 and 0.9 s into a clip are heard from there, within 5 ms, with silence before; the clip's length is the picture's",
             x.length === Math.round(1.2 * R) && m.notes === 3 && peak(0, 0.198) < 1e-5 && heard[0] >= 0.199 && heard[0] <= 0.205 && heard[1] >= 0.899 && heard[1] <= 0.905,
             `onsets ${heard.map((t) => t.toFixed(4)).join(" and ")} s, peak before ${peak(0, 0.198).toExponential(1)}`);
          ok("clip sound: a note still ringing at the end fades out: loud just before the last 10 ms, 0 at the last sample",
             peak(1.18, 1.19) > 0.1 * peak(0.19, 0.3) && x[x.length - 1] === 0 && m.channels[1][x.length - 1] === 0 && peak(1.1999, 1.2) < 0.02 * peak(0.19, 0.3),
             `before ${(peak(1.18, 1.19) / peak(0.19, 0.3)).toFixed(2)} of a mark's peak, last 0.1 ms ${(peak(1.1999, 1.2) / peak(0.19, 0.3)).toExponential(1)}`);
          cfg.vol = 0.1;
          const half = await renderSound(c0, c0 + 0.6, 0.5, 1.2);
          cfg.vol = 0;
          const none = await renderSound(c0, c0 + 0.6, 0.5, 1.2);
          const rms = (y) => Math.sqrt(y.reduce((s, v) => s + v * v, 0) / y.length);
          ok("clip sound: Volume sets it as it sets Play: half the volume is half as loud, 0 is silence",
             Math.abs(rms(half.channels[0]) / rms(x) - 0.5) < 0.02 && none.channels[0].every((v) => v === 0) && none.channels[1].every((v) => v === 0),
             `${(rms(half.channels[0]) / rms(x)).toFixed(3)} at half`);
          // the Marks lane on a drum sample: heard from the first mark on, and the same in each way of rendering
          if (samples().length) {
            cfg[evNote(VISOND.events[ml])] = SAMPLE_BASE; cfg.vol = 0.2;
            const ways = "suspend" in OfflineAudioContext.prototype ? ["paused", "engine"] : ["engine"], r = [];
            for (const how of ways) r.push(await renderSound(c0, c0 + 0.6, 0.5, 1.2, CLIP_RATE, how));
            let worst = 0;
            if (r.length === 2) for (let c = 0; c < 2; c++) for (let i = 0; i < r[0].channels[c].length; i++) worst = Math.max(worst, Math.abs(r[0].channels[c][i] - r[1].channels[c][i]));
            const y = r[0].channels[0], pk = (s, t) => { let q = 0; for (let i = Math.round(s * CLIP_RATE); i < Math.round(t * CLIP_RATE); i++) q = Math.max(q, Math.abs(y[i])); return q; };
            ok(`clip sound: a lane on a drum sample (${samples()[0].name}) is heard from its first mark on${r.length === 2 ? ", the same in both ways of rendering" : ""}`,
               r.every((q) => q.notes === 3) && pk(0, 0.198) < 1e-5 && pk(0.2, 0.3) > 1e-3 && worst < 1e-6,
               `peak before ${pk(0, 0.198).toExponential(1)}, after ${pk(0.2, 0.3).toExponential(1)}, ways differ ${worst.toExponential(1)}`);
          }
          // the sniffs on a sample instrument (the 808 kick): the notes handed over are the sniffs', each held to the
          // sample's end at its pitch, and both ways of rendering give the same samples
          if (sampleInstruments().length && VISOND.sniff) {
            const st = VISOND.sniff.times_s, i0 = lowerBound(st, c0), a = i0 < st.length ? Math.max(TS, st[i0] - 0.05) : c0, b = a + 1;
            cfg.sniffOn = true; cfg.sniffProg = SAMPLE_BASE; cfg.vol = 0.2;
            for (const e of VISOND.events) cfg[evOn(e)] = false;
            const [g, w] = [handed(a, b, 0.5), fromData(a, b, 0.5)];
            const ways = "suspend" in OfflineAudioContext.prototype ? ["paused", "engine"] : ["engine"], r = [];
            for (const how of ways) r.push(await renderSound(a, b, 0.5, 2, CLIP_RATE, how));
            let worst = 0, loudest = 0;
            for (let c = 0; c < 2; c++) for (let i = 0; i < r[0].channels[c].length; i++) {
              loudest = Math.max(loudest, Math.abs(r[0].channels[c][i]));
              if (r.length === 2) worst = Math.max(worst, Math.abs(r[0].channels[c][i] - r[1].channels[c][i]));
            }
            ok(`clip sound: sniffs on ${sampleInstruments()[0].name}: the notes handed over are the sniffs', each held to the sample's end at its pitch${r.length === 2 ? "; the same in both ways of rendering" : ""}`,
               same(g, w) && g.length > 0 && r.every((q) => q.notes === g.length) && loudest > 1e-3 && worst < 1e-6,
               `${g.length} of ${w.length} notes, held ${g.map((n) => n[4].toFixed(2)).join(", ")} s, loudest ${loudest.toFixed(3)}, ways differ ${worst.toExponential(1)}`);
          }
        }
        // the recording's own sound (Song), on a page that has it: at the loudest moment of the recording
        const au = VISOND.audio && audioOf(), lane = au && Traces.debug.list.find((t) => t.blocks);
        if (au && lane) {
          let j = 0;
          for (let i = 1; i < lane.blocks.n; i++) if (lane.blocks.mx[i] > lane.blocks.mx[j]) j = i;
          const fs = au.fs, a = Math.max(TS, Math.min(TE - 2, j * lane.B / fs - 0.2)), R = CLIP_RATE;
          const rms = (y, from = 0, to = y.length) => { let s = 0; for (let i = from; i < to; i++) s += y[i] * y[i]; return Math.sqrt(s / Math.max(1, to - from)); };
          cfg.spikesOn = false; cfg.sniffOn = false; cfg.rollOn.fill(false); for (const e of VISOND.events) cfg[evOn(e)] = false;
          rollPitch = rolls().map((r) => lanePitches(r, cfg));
          cfg.songVol = 0.1; cfg.songOn = false;
          const off = await renderSound(a, a + 0.4, 1, 0.4);
          cfg.songOn = true;
          const on = await renderSound(a, a + 0.4, 1, 0.4);
          ok("clip sound: the recording's own sound is in it only when Song is checked",
             !off.song && off.channels.every((x) => x.every((v) => v === 0)) && on.song && rms(on.channels[0]) > 1e-4 &&
             on.channels[0].every((v, i) => v === on.channels[1][i]), `unchecked rms ${rms(off.channels[0])}, checked ${rms(on.channels[0]).toExponential(2)}`);
          // against the recording itself, read here and brought to 48 kHz by straight lines between samples, at real
          // time and slowed (as a tape: slower is lower), fades at the ends left out
          const lo = Math.floor(a * fs), hi = Math.floor((a + 0.4) * fs);
          let raw = null;
          for (let i = 0; i < 800 && !(raw = au.window(lo, hi)); i++) await new Promise((r) => setTimeout(r, 25));
          const matches = [];
          for (const speed of [1, 0.2]) {
            const got = (speed === 1 ? on : await renderSound(a, a + 0.4, speed, 0.4 / speed)).channels[0];
            const ref = new Float64Array(got.length);
            for (let k = 0; k < got.length; k++) {
              const p = k * speed * fs / R, i = Math.floor(p);
              if (i + 1 < raw.length) ref[k] = (raw[i] * (1 - (p - i)) + raw[i + 1] * (p - i)) / 32768;
            }
            const from = 480, to = got.length - 960;
            let best = { r: -1, lag: 0 };
            for (let lag = -48; lag <= 48; lag++) {
              let xy = 0, xx = 0, yy = 0;
              for (let k = from; k < to; k++) { const g = got[k + lag] || 0; xy += g * ref[k]; xx += g * g; yy += ref[k] * ref[k]; }
              const r = xy / Math.sqrt(xx * yy || 1);
              if (r > best.r) best = { r, lag };
            }
            matches.push({ speed, r: +best.r.toFixed(4), lagSamples: best.lag });
          }
          ok("clip sound: it is the recording's, in place at real time and slowed to 1/5 (a match of 0.95 or more, within 0.5 ms)",
             matches.every((m) => m.r >= 0.95 && Math.abs(m.lagSamples) <= 24), JSON.stringify(matches));
          const longer = await renderSound(a, a + 0.4, 1, 0.6), after = longer.channels[0];
          const mid = rms(after, Math.round(0.05 * R), Math.round(0.35 * R)), tail = rms(after, Math.round(0.3999 * R), Math.round(0.4 * R));
          ok("clip sound: the recording stops at the loop's end, faded so that the cut does not click",
             rms(after, 0, Math.round(0.39 * R)) > 1e-4 && after.subarray(Math.round(0.401 * R)).every((v) => v === 0) && tail < 0.1 * mid,
             `after the end: rms ${rms(after, Math.round(0.401 * R))}; last 0.1 ms ${(tail / mid).toFixed(3)} of the middle`);
          cfg.songVol = 0.05;
          const quieter = await renderSound(a, a + 0.4, 1, 0.4);
          ok("clip sound: Song volume sets it: half is half as loud", Math.abs(rms(quieter.channels[0]) / rms(on.channels[0]) - 0.5) < 0.02,
             `${(rms(quieter.channels[0]) / rms(on.channels[0])).toFixed(3)} at half`);
          cfg.songVol = 0.1;
          const fast = (await renderSound(Math.min(a, TE - 10), Math.min(a, TE - 10) + 8, 10, 0.8)).channels[0];
          let quiet = 0;
          for (let i = 0; i + 2400 <= fast.length - 960; i += 2400) if (rms(fast, i, i + 2400) === 0) quiet++;
          ok("clip sound: at 10 x real time (a speed only the page's address can set) the recording has no gaps",
             quiet === 0 && rms(fast) > 1e-5, `${quiet} silent 50 ms pieces`);
          const notesVol = cfg.vol;
          cfg.songVol = 0.1; cfg.vol = 0;
          const muted = await renderSound(a, a + 0.4, 1, 0.4);
          cfg.vol = notesVol;
          ok("clip sound: the notes' Volume does not change the recording's loudness (it has its own)",
             muted.channels[0].every((v, i) => v === on.channels[0][i]), `at volume 0: ${(rms(muted.channels[0]) / rms(on.channels[0])).toFixed(3)} of before`);
          cfg.songVol = 0.7; cfg.spikesOn = true; cfg.sniffOn = true; cfg.rollOn.fill(true); for (const e of VISOND.events) cfg[evOn(e)] = true;
          rollPitch = rolls().map((r) => lanePitches(r, cfg));
          const mixed = await renderSound(a, a + 0.4, 0.5, 0.8), engine = await renderSound(a, a + 0.4, 0.5, 0.8, CLIP_RATE, "engine");
          cfg.songOn = false;
          const notesOnly = await renderSound(a, a + 0.4, 0.5, 0.8);
          let ways = 0, add = 0;
          for (let c = 0; c < 2; c++) for (let i = 0; i < mixed.channels[c].length; i++) {
            ways = Math.max(ways, Math.abs(mixed.channels[c][i] - engine.channels[c][i])); add = Math.max(add, Math.abs(mixed.channels[c][i] - notesOnly.channels[c][i]));
          }
          ok("clip sound: with notes and the recording together, both are heard and the two ways of rendering agree",
             mixed.song && !notesOnly.song && mixed.notes === notesOnly.notes && add > 1e-3 && ways < 1e-6,
             `${mixed.notes} notes; ways differ ${ways.toExponential(1)}, song changes ${add.toExponential(1)}`);
        }
      } catch (err) {
        ok("clip sound: renders", false, err.stack || err.message);
      } finally {
        sources.push(...otherSources);
        Object.assign(cfg, wasCfg);
        VISOND.events.forEach((e, i) => { cfg[evOn(e)] = evKeys[i]; });
        marks.splice(0, marks.length, ...wasMarks);
        rollPitch = rolls().map((r) => lanePitches(r, cfg)); map = pitchMap(cfg);
      }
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

  // ------------------------------------------------------------ self-test of an area session (?areatest=1)
  // Plays nothing aloud; every setting it changes is put back.
  async function areaTest() {
    const checks = [], ok = (name, pass, detail = "") => checks.push({ name, pass: !!pass, detail: typeof detail === "string" ? detail : JSON.stringify(detail) });
    const TP = areas();
    if (!TP) return { passed: 0, total: 0, checks, error: "not an area session" };
    const keep = JSON.parse(JSON.stringify(cfg)), n = VISOND.n_units, nA = nTracks();
    const rowsOf = []; { let r = 0; for (let a = 0; a < nA; a++) { const m = TP.notes[a][0].length; rowsOf.push([r, r + m]); r += m; } }
    // (these checks are of the notes unflipped; test() checks the Flip note order box. It is put back at the end)
    const restore = () => { for (const k of Object.keys(cfg)) delete cfg[k]; Object.assign(cfg, JSON.parse(JSON.stringify(keep)), { flip: false }); };
    cfg.flip = false;
    try {
      {   // the page's pitches against visond.py's own rule, for the session's settings
        const bad = [];
        for (const q of TP.checks) {
          cfg.scale = q.scale; cfg.root = q.root; cfg.nmax = cfg.nmax.map(() => q.notes); cfg.oct = cfg.oct.map(() => q.octave);
          const m = areaPitchMap(cfg);
          q.pitch_by_area.forEach((want, a) => { const [r0, r1] = rowsOf[a]; if (!want.every((p, j) => m.pitch[r0 + j] === p) || want.length !== r1 - r0) bad.push([a, q.scale]); });
        }
        ok(`pitches: every area's, for ${TP.checks.length} settings, those visond.py's rule gives`, !bad.length, { bad: bad.slice(0, 6) });
        restore();
      }
      {   // one area's octave and notes move its pitches only; a unit higher in its area is never lower in pitch
        const base = areaPitchMap(cfg).pitch, a = TP.notes.findIndex((x) => x[0].length > 5);
        cfg.oct[a] = 5; cfg.nmax[a] = 4;
        const moved = areaPitchMap(cfg), other = [], mine = [];
        for (let i = 0; i < n; i++) (i >= rowsOf[a][0] && i < rowsOf[a][1] ? mine : other).push(i);
        const up = rowsOf.every(([r0, r1]) => { for (let i = r0 + 1; i < r1; i++) if (moved.pitch[i] > moved.pitch[i - 1]) return false; return true; });
        ok("changing an area's octave and notes moves only its own pitches; within each area a row higher up is never lower",
           other.every((i) => moved.pitch[i] === base[i]) && mine.some((i) => moved.pitch[i] !== base[i]) && moved.per[a].notes === 4 && moved.per[a].low >= 72 && up,
           { area: trackName(a), per: moved.per[a] });
        restore();
      }
      const mid = ticks[ticks.length >> 1] / FS;        // where the spikes are (the middle one)
      {   // hiding areas: their rows leave the picture, the rest stay in order; ticking brings them back
        cfg.show = cfg.show.map(() => true); cfg.maxRate = 0;
        const hide = [0, 6].filter((a) => a < nA);        // areas 0 and 6 where the session has them; one area always stays
        if (hide.length >= nA) hide.pop();
        for (const a of hide) cfg.show[a] = false;
        showTracks(cfg.show, 0);
        const L = LAY.visond, want = [];
        for (let a = 0; a < nA; a++) if (cfg.show[a]) for (let r = rowsOf[a][0]; r < rowsOf[a][1]; r++) want.push(r);
        const hidden = L.order.length === want.length && want.every((r, k) => L.order[k] === r) && L.Y === want.length && L.areaSegs.length === nA - hide.length;
        cfg.show = cfg.show.map(() => true); showTracks(cfg.show, 0);
        ok(`hiding ${hide.length} of the ${nA} areas leaves the rows of the hidden areas out of the picture, the others in order; ticking them brings every row back`,
           hidden && LAY.visond.order.length === n && LAY.visond.areaSegs.length === nA, { rowsHidden: n - want.length });
        restore(); showTracks(cfg.show, cfg.maxRate);
      }
      {   // Max mean rate: units above it leave the picture and play no notes, the rest as before
        cfg.show = cfg.show.map(() => true); cfg.on = cfg.on.map(() => true); cfg.sniffOn = false; for (const e of VISOND.events || []) cfg[evOn(e)] = false;
        const limit = 10, a0 = mid - 0.5, b0 = mid + 0.5;
        const count = () => { let k = 0; const give = passNotes(a0, b0, 1, { noteOn: () => k++, noteOff: () => {} }); for (let t = 0; t <= b0 - a0 + CLIP_STEP; t += CLIP_STEP) give(t); return k; };
        const i0 = lowerBound(ticks, Math.ceil(a0 * FS)), i1 = lowerBound(ticks, Math.ceil(b0 * FS));
        let want = 0; for (let q = i0; q < i1; q++) if (meta.rows.r0[rows[q]] <= limit) want++;
        cfg.maxRate = 0; const all = count();
        cfg.maxRate = limit; const got = count(); showTracks(cfg.show, limit);
        const kept = meta.rows.r0.filter((r) => r <= limit).length;
        ok(`Max mean rate ${limit}: only units at or under it are drawn and heard`,
           all === i1 - i0 && got === want && got < all && LAY.visond.order.length === kept && LAY.visond.order.every((r) => meta.rows.r0[r] <= limit),
           { notesAll: all, notesAtMost: got, unitsKept: kept });
        restore(); showTracks(cfg.show, cfg.maxRate);
      }
      {   // the whole session at full zoom: the picture's counts add up to every spike (Firefox drew none of them when
          // they went to the GPU in one call)
        cfg.show = cfg.show.map(() => true); showTracks(cfg.show, 0);
        const view = { T0: ticks[0], dT: (ticks[ticks.length - 1] + 1 - ticks[0]) / layout.W, n0: 0, n1: lay().Y };
        const r = computeValues(view, layout.W, layout.H, state.mode, state.eps, "points");
        const px = new Float32Array(4 * layout.W * r.R);
        gl.bindFramebuffer(gl.FRAMEBUFFER, res.counts.fbo); gl.readPixels(0, 0, layout.W, r.R, gl.RGBA, gl.FLOAT, px);
        let counted = 0; for (let i = 0; i < px.length; i += 4) counted += px[i];
        ok("at full zoom every spike of the session is counted in the picture", counted === ticks.length, { counted, spikes: ticks.length });
        restore(); showTracks(cfg.show, cfg.maxRate); requestRender();
      }
      if (TP.default_shown || TP.default_on) {
        const names = (set) => set.map((x, i) => (x ? trackName(i) : null)).filter(Boolean);
        const all = VISOND.tracks.map((t) => t.name), shown = TP.default_shown || all, on = TP.default_on || shown;
        const same = (got, want) => got.length === want.length && want.every((n) => got.includes(n));
        ok(`the page opens with ${TP.default_shown ? shown.join(", ") : "every area"} shown and ${on.join(", ")} sounding`,
           same(names(shownAtOpening()), shown) && same(names(soundingAtOpening()), on),
           { shown: names(shownAtOpening()).length, sounding: names(soundingAtOpening()) });
      }
      if (VISOND.tracks.some((t) => t.program || t.notes) || (VISOND.sniff && VISOND.sniff.opening_instrument != null)) {
        const want = VISOND.sniff && VISOND.sniff.opening_instrument, inst = instOf(keep.sniffProg);
        const own = VISOND.tracks.map((t, i) => [t, i]).filter(([t]) => t.program || t.notes);
        ok(`the page opens with ${own.map(([t]) => `${t.name} on program ${t.program} with ${t.notes ?? TP.default_notes} notes`).join(", ")}` +
           `${want != null ? `, sniffs on ${want}` : ""}`,
           own.every(([t, i]) => keep.prog[i] === t.program && keep.nmax[i] === (t.notes ?? TP.default_notes)) &&
           (want == null || (inst ? inst.name === want : keep.sniffProg === want)),
           { prog: own.map(([, i]) => keep.prog[i]), notes: own.map(([, i]) => keep.nmax[i]), sniff: inst ? inst.name : keep.sniffProg });
      }
      {   // sound: an area switched off gives no notes on its channel, the others the same
        const a0 = mid - 0.5, b0 = mid + 0.5;
        const count = () => { const c = new Map(); const give = passNotes(a0, b0, 1, { noteOn: (ch) => c.set(ch, (c.get(ch) || 0) + 1), noteOff: () => {} }); for (let t = 0; t <= b0 - a0 + CLIP_STEP; t += CLIP_STEP) give(t); return c; };
        cfg.on = cfg.on.map(() => true);
        const all = count(), busy = [...all.entries()].filter(([ch]) => ch !== DRUM_CHANNEL && ch !== sniffChannel()).sort((x, y) => y[1] - x[1])[0][0];
        const a = Array.from({ length: nA }, (_, i) => i).find((i) => channelOf(i) === busy);
        cfg.on[a] = false;
        const off = count(), same = [...all.entries()].every(([ch, k]) => ch === busy || off.get(ch) === k);
        ok("an area with Sound unticked plays no notes; every other area's notes stay the same", !off.get(busy) && same, { area: trackName(a), notesOff: all.get(busy) });
        restore();
      }
      if (sampleInstruments().length && VISOND.sniff) {   // a sample instrument on the sniffs' channel (past 16 here): it
        cfg.on = cfg.on.map(() => false); cfg.sniffOn = true; for (const e of VISOND.events || []) cfg[evOn(e)] = false;   // sounds, and is not the tom
        const heard = async (prog) => { cfg.sniffProg = prog; const r = await renderSound(mid, mid + 2, 1, 2); return r.channels[0]; };
        const rmsOf = (x) => Math.sqrt(x.reduce((q, v) => q + v * v, 0) / x.length);
        const tom = await heard(117), kicks = [];
        // (each is a synth of its own with its own copy of both instrument files and Vorbis decoder: past about 60 of them the browser is out of memory;
        // the first, the middle and the last of each kit's instruments are heard here, and every instrument is checked by the sample-instruments test above)
        const groups = new Map();
        sampleInstruments().forEach((q, i) => { const g = q.group || ""; groups.set(g, [...(groups.get(g) || []), i]); });
        const some = [...groups.values()].flatMap((ix) => [...new Set([ix[0], ix[ix.length >> 1], ix[ix.length - 1]])]);
        for (const i of some) {
          const x = await heard(SAMPLE_BASE + i);
          let diff = 0; for (let k = 0; k < x.length; k++) diff += Math.abs(x[k] - tom[k]);
          kicks.push({ name: sampleInstruments()[i].name, rms: +rmsOf(x).toFixed(4), differsFromTom: diff > 1 });
        }
        ok(`sniffs on the first, middle and last instrument of each kit (${some.length} of ${sampleInstruments().length}) are heard, on channel ${sniffChannel()}`,
           sniffChannel() > 15 && kicks.every((k) => k.rms > 0.005 && k.differsFromTom), { kicks, tom: +rmsOf(tom).toFixed(4) });
        restore();
      }
      if (Array.from({ length: nA }, (_, i) => channelOf(i)).some((c) => c > 15)) {   // channels past 16: an area on one of them is heard, from the synth the page builds (only a session with 16 or more areas has one)
        const late = Array.from({ length: nA }, (_, i) => i).filter((i) => channelOf(i) > 15).sort((x, y) => TP.notes[y][0].length - TP.notes[x][0].length)[0];
        const channels = lastChannelUsed() + 1;
        cfg.on = cfg.on.map((_, i) => i === late); cfg.sniffOn = false; for (const e of VISOND.events || []) cfg[evOn(e)] = false;
        const r = await renderSound(mid, mid + 2, 1, 2), x = r.channels[0];
        const rms = Math.sqrt(x.reduce((q, v) => q + v * v, 0) / x.length);
        const off = new OfflineAudioContext(2, 4800, 48000), synth = await buildSynth(off), have = synth.midiChannels.length;
        ok(`channels past 16: the synth has ${channels} channels, and an area on channel ${channelOf(late)} is heard alone`,
           have >= channels && r.notes > 0 && rms > 1e-3, { area: trackName(late), channel: channelOf(late), synthChannels: have, notes: r.notes, rms: +rms.toFixed(4) });
        restore();
      }
      {   // the address keeps Show, Octave and Notes
        const [s, o, m] = [2, 3, 4].map((a) => a % nA);       // areas 2, 3 and 4 where the session has them
        cfg.show[s] = false; cfg.oct[o] = 6; cfg.nmax[m] = 36;
        const q = new URLSearchParams(); toHash(q); restore(); readSettings(q);
        const got = [cfg.show[s], cfg.oct[o], cfg.nmax[m]];
        restore();
        ok("the address keeps each area's Show, Octave and Notes", got[0] === false && got[1] === 6 && got[2] === 36, { got });
      }
      {   // MIDI file: at most 16 channels, one per instrument, every note kept when they fit
        cfg.on = cfg.on.map(() => true); cfg.maxRate = 0; cfg.sniffProg = 117;
        const one = midiOf(mid, mid + 1, 1, 1), count = one.notes.length;
        // area 0 is given an instrument no area and not the sniffs play; if another area played its old one, that is a channel more
        const shared = cfg.prog.some((p, i) => i !== 0 && p === cfg.prog[0]);
        let fresh = 12; while (cfg.prog.includes(fresh) || fresh === cfg.sniffProg) fresh++;
        cfg.prog[0] = fresh;
        const two = midiOf(mid, mid + 1, 1, 1);
        const ok16 = [one, two].every((m) => m.channels.length <= 16 && m.channels.every((c) => c.ch >= 0 && c.ch < 16) && m.notes.every((x) => m.channels.some((c) => c.ch === x[2])));
        ok("MIDI file: channels 0 to 15 only, one for each instrument the areas play, and every note on one of them",
           ok16 && one.skipped.notes === 0 && two.channels.length === one.channels.length + (shared ? 1 : 0) && two.notes.length === count,
           { notes: count, channels: two.channels.map((c) => [c.ch, c.name]) });
        restore();
      }
      {   // the warning shows while the synth is at its limit, and goes 2 s later
        const real = S, wasPlaying = playing;
        let voices = cfg.cap;
        S = { synth: { get voiceCount() { return voices; } } }; playing = true; handed = 1000; rateMark = performance.now() - 1000;
        const t = performance.now();
        watchNotes(t);
        const on = caution && caution.style.display === "block" && /Too many notes/.test(caution.textContent);
        voices = 10; watchNotes(t + 2500);
        const off = caution.style.display === "none";
        S = real; playing = wasPlaying; warnUntil = 0; caution.style.display = "none";
        ok("the warning shows while the synth is at its limit of sounds, with the notes a second, and goes once it has been under it for 2 s",
           on && off && /about 1000 spike notes/.test(caution.textContent), { text: caution.textContent });
      }
    } catch (err) {
      ok("the area self-test ran", false, String(err && err.stack || err));
    } finally {
      restore(); cfg.flip = keep.flip; showTracks(cfg.show, cfg.maxRate); map = pitchMap(cfg); syncUI(); requestRender(); scheduleHash();     // (the address too)
    }
    return { passed: checks.filter((c) => c.pass).length, total: checks.length, checks };
  }

  return { setup, toggle, start, stop, afterRender, grid, drawHead, status, toHash, fromHash, test, areaTest, sniffNote, eventNote, rollNote,
           setLoop, clearLoop, mark, holdView, say, setSaving, poseStart, pose, poseView, poseEnd, renderSound, midiOf, addSource,
           loadSoundFont,                                // the instrument file, checked (spiral_sound.js reads its samples)
           get loop() { return loop; },
           get loopShown() { return posing ? null : loop; },      // the loop's lines: not in a saved clip
           get posing() { return !!posing; }, get speed() { return cfg.speed; },
           get playing() { return playing; }, get shiftCss() { return shiftCss; },
           get headX() { return lineShown() && head && onPlot(head.x) ? head.x : null; },
           get headT() { return playing && head ? head.t : null; },      // the playhead's recording time, as last computed
           // the playhead's recording time right now, from the audio clock (not the last frame's); for tests
           get nowT() { return playing && A && S ? wrapT(loop, dataTime(A, S.ctx.currentTime - Math.max(0, lat))) : null; },
           get debug() { return { cfg, A, cur, S, map, song, songNew, songSchedule, songEnd, spikePlays, buildMix, dueRolls, lanePitches, rollPitch,
                                  scheduleTo, indices, keyTime, insertMark, wrapT, positionAt, passNotes, renderSound,
                                  dataTime, audioTime, passOf, makeAnchor, sources, LEAD_S, LOOK_S }; } };
})();
