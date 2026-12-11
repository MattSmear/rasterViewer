// browser_visond: how the page changes when data/player.json exists (written by
// ViSoND/webview.py): white background, labels and help for ViSoND data, one unit order,
// breathing drawn as a plain line, and visond_player.js in place of sonify.js. Without that
// file the page is the original viewer, unchanged.
"use strict";

let VISOND = null;   // the contents of data/player.json, or null

const THEMES = {
  dark: { ink: "#e6e9ed", ink2: "#a9b0b8", ink3: "#6c747d", pop: "#2f3842", strong: "#ffffff",
          hoverLine: "rgba(255,255,255,0.45)", head: "rgba(255,255,255,0.9)",
          burst: "#e05ad0", tonic: "#5ad05a", chip: "#3a424b" },
  light: { ink: "#16191d", ink2: "#3f4650", ink3: "#7a828b", pop: "#c9d2da", strong: "#000000",
           hoverLine: "rgba(0,0,0,0.35)", head: "rgba(0,0,0,0.85)",
           burst: "#b000a0", tonic: "#00802a", chip: "#c4cad1", loop: "#1f6fd0" },
};
let THEME = THEMES.dark;

// The lane the page makes itself (Matt, 2026-12-08): marks dropped with M while playing. It is one more lane of
// events, drawn and sounded as the lab's are (visond_player.js mark), shown from the first mark on (traces.js grow).
// It opens on Claves; Sound settings, Drums, changes the sound. Marks are not saved: a reload clears them.
const MARKS_LANE = { key: "my_marks", label: "Marks", noun: "mark", drum_note: 75, note_ms: 100, velocity: 100,
                     color: "#d9480f", grows: true };

const VisondMode = {
  // the breathing signal: a line in ViSoND's sniff color, no shading, no zero line
  TRACE_STYLE: { bg: "#ffffff", line: "#7C3AED", zero: null, band: "rgba(124,58,237,0.25)",
                 border: "#d5d9de" },

  enter(json) {
    if (json.format !== "browser_visond-1") throw new Error("unknown player.json format " + json.format);
    VISOND = json;
    VISOND.events = [...(VISOND.events || []), { ...MARKS_LANE, times_s: [] }];
    THEME = THEMES.light;
    document.body.classList.add("visond");
    TOP = 12;      // no overview strip above the plot (viewer.js)
  },

  // the view the page opens on, unless the address says otherwise
  defaults(state) {
    state.ymode = "visond";
    // The color map: Matt's "peacock" (2026-12-02: "use attached colormap instead of grayscale"),
    // white at the lowest value to black at the highest. A session exported before it was added
    // has the earlier "grayscale", or "ropa".
    const cmap = ["peacock", "grayscale", "ropa"].find((n) => meta.colormaps[n]);
    state.abs.cmap = cmap;
    state.norm.cmap = cmap;
    // Each row scaled between its own 5th and 95th percentile of firing rate, 0 to 1 on a linear
    // scale (Matt, 2026-12-02), when the session carries the percentiles.
    if (meta.rows.rate_p05) {
      state.pct = { vmin: 0, vmax: 1, cmap };
      state.mode = "pct";
    }
  },

  // after the original controls are set up
  // A session of piano-roll lanes only (no units): what chooses how units are drawn is taken out of the bar.
  applyLanesOnly() {
    for (const id of ["mode", "ymode", "spikes", "block", "vmin", "cmap", "epsWrap", "burstWrap", "allN", "vviewbtn"]) {
      const el = document.getElementById(id);
      if (!el) continue;
      const box = el.id.endsWith("Wrap") || el.tagName === "BUTTON" ? el : el.closest("label");
      if (box) box.style.setProperty("display", "none", "important");
    }
  },

  apply() {
    document.title = VISOND.title;
    document.getElementById("title").textContent = VISOND.title;
    if (state.pct) {
      const sel = document.getElementById("mode"), o = document.createElement("option");
      o.value = "pct"; o.textContent = "Per unit, 5th to 95th percentile";
      sel.insertBefore(o, sel.firstChild);
    }
    for (const o of [...document.querySelectorAll("#ymode option")]) if (o.value !== "visond") o.remove();
    const all = document.getElementById("allN");
    all.textContent = "All units"; all.title = "Show all units, keep time window (A)";
    document.getElementById("reset").title = "Whole session, all units (R)";
    document.getElementById("help").innerHTML = VisondMode.help();
    // In a narrow window (index.html, viewer.js compactView) the options that choose how the picture is drawn
    // sit behind a View button; Play, Sound settings, Speed and the zoom buttons stay.
    for (const id of ["mode", "ymode", "spikes", "block", "vmin", "cmap", "epsWrap", "burstWrap"]) {
      const el = document.getElementById(id), box = el && (el.id.endsWith("Wrap") ? el : el.closest("label"));
      if (box) box.classList.add("vmore");
    }
    const more = document.createElement("button");
    more.id = "vviewbtn"; more.textContent = "View"; more.title = "Show or hide the options that choose how the picture is drawn";
    more.addEventListener("click", () => { more.blur(); document.body.classList.toggle("vopen"); });
    document.getElementById("reset").before(more);
    if (VISOND.raster === false) VisondMode.applyLanesOnly();
    // The menu bar wraps (see index.html): whenever its height changes, the plot area starts under it.
    const bar = document.getElementById("bar");
    new ResizeObserver(() => {
      document.documentElement.style.setProperty("--barh", bar.offsetHeight + "px");
      computeLayout(); requestRender();
    }).observe(bar);
  },

  // The help of a session of lanes whose rows are named pitches (behavior marked by hand in Ableton Live,
  // ViSoND/builders/ableton.py): each lane's rows with the marker's own words, and player.json "about".
  helpMarked() {
    const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const r = VISOND.rolls, a = VISOND.about || {};
    const rows = r.map((x) => `<b>${esc(x.label)}</b>: ` + x.row_tags.map((t, i) => `<b>${esc(t)}</b> ${esc(x.row_words[i])}`).reverse().join(" ")).join("<br>");
    return `
  <b>Zoom time:</b> mouse wheel. On a trackpad: two-finger vertical scroll, or pinch.<br>
  <b>Pan:</b> drag. Arrow keys also pan; so does a sideways two-finger swipe.<br>
  <b>Box zoom:</b> Ctrl + drag, ⌘ + drag on a Mac, or right-drag.<br>
  <b>Keys:</b> R whole session, + / − zoom time, S or space play and stop, M mark.<br><br>
  ${VisondMode.helpLoop()}<br><br>
  <b>Lanes</b>, one for each kind of behavior, marked by hand as notes in Ableton Live while watching this video: a
  mark for each note, from its start to its end. A row is one pitch (higher pitches higher), named at the left as Live
  names it (C3 = MIDI 60). Zoomed out, a mark is at least one note in that screen column. Point at a mark to read a few
  of the marker's words and the note's start and end. Right-click a lane to hide it; its room goes to the video, until the video fills the window's width.<br>
  ${rows}<br><br>
  ${a.time ? esc(a.time) + " " : ""}${a.past_loop ? `${a.past_loop} notes drawn past the end of a loop set on their clip are shown where they were drawn; Live would not have played them. ` : ""}${a.replays ? `The ${a.replays} repeats Live would have played there are not shown. ` : ""}${(a.left_out || []).length ? `Left out: ${a.left_out.map(esc).join("; ")}.` : ""}<br><br>
  <b>Play:</b> the picture scrolls under a line and each mark crossing it plays its pitch, as long as the mark.
  <b>Speed</b>, next to Play, is how fast it goes compared with real time. In <b>Sound settings</b> each lane can be
  switched off or given another instrument.<br><br>
  <b>Video:</b> above the lanes. It shows the frame at the time under the pointer, otherwise at the middle of the view;
  while playing it follows the playhead. Drag the bar under it to change its height (double-click: back).<br>
  The view and the sound settings are saved in the address, so they can be bookmarked.`;
  },

  // The help text. Its lane paragraph names the lanes this session has (player.json: sniff, breathing, audio).
  // The help of a session of piano-roll lanes only (the electric fish).
  helpLanes() {
    const r = VISOND.rolls, silent = r.filter((x) => x.silent).map((x) =>
      `${x.label}: ${x.silent.toLocaleString("en-US")} of its ${x.times_s.length.toLocaleString("en-US")} marks play nothing, their rows have no note in its note map.`);
    return `
  <b>Zoom time:</b> mouse wheel. On a trackpad: two-finger vertical scroll, or pinch.<br>
  <b>Pan:</b> drag. Arrow keys also pan; so does a sideways two-finger swipe.<br>
  <b>Box zoom:</b> Ctrl + drag, ⌘ + drag on a Mac, or right-drag.<br>
  <b>Keys:</b> R whole session, + / − zoom time, S or space play and stop, M mark.<br><br>
  ${VisondMode.helpLoop()}<br><br>
  <b>Lanes</b>, one for each fish (${r.map((x) => x.label).join(", ")}): one mark for each pulse in the data table,
  at its time, as long as its note, in one of ${r[0].n_rows} rows. The row is 1 over the time since the previous pulse
  of <b>any</b> fish, in log steps from ${(+r[0].edges_hz[0].toPrecision(3))} Hz (bottom) to
  ${(+r[0].edges_hz[r[0].n_rows].toPrecision(4))} Hz (top), over the whole session. A mark means at least one pulse in
  that row in that screen column. Point at it to read the rates of its row, the note it plays, its loudness and its time.
  Nothing is filtered: a pulse the table gives to the wrong fish is drawn in that fish's lane.
  ${VISOND.left_out ? `${VISOND.left_out} pulses before time 0, before the video starts, are left out. ` : ""}Right-click a lane to hide it; its room goes to the video, until the video fills the window's width.<br><br>
  <b>Play:</b> the picture scrolls under a line and each mark crossing it plays its note, with its own loudness (the
  pulse's peak size, scaled within that fish) and length (from the width of its waveform). <b>Speed</b>, next to Play,
  is how fast it goes compared with real time. In <b>Sound settings</b> each fish can be switched off or given another
  instrument.<br><br>
  <b>Scale</b> (in <b>Sound settings</b>) opens on each fish's own note map: the fish's rows are shifted up by its own
  number of semitones, then each note is moved to a note of its map. ${silent.join(" ")} Choosing a scale and key
  replaces every fish's map with that scale, the way Ableton Live's Scale effect does it: each note moves to a note of
  the scale inside its own octave, so neighboring rows often play the same note and each fish keeps its range. Then no
  row is silent. The picture does not change.<br><br>
  <b>Video:</b> above the lanes. It shows the frame at the time under the pointer, otherwise at the middle of the view;
  while playing it follows the playhead. Drag the bar under it to change its height (double-click: back).<br>
  The view and the sound settings are saved in the address, so they can be bookmarked.`;
  },

  // the loop and the marks, the same words on every page
  helpLoop() {
    return `<b>Loop:</b> Shift + drag across the lanes or units chooses a stretch, and Play repeats it. A stretch that
  fits in the window holds still while the line sweeps across it; a longer one scrolls. Shift + click removes it.<br>
  <b>Mark:</b> while playing, <b>M</b> drops a mark where the line is, on the <b>Marks</b> lane. From the next time the
  line reaches it, it plays a drum sound (<b>Marks</b> under <b>Drums</b> in <b>Sound settings</b>). Marks are not saved
  yet: reloading the page clears them.<br>
  <b>Save clip</b> (next to Play) saves the loop as a video file at the Speed chosen, to the browser's downloads: the
  plot as Play shows it, with the notes Play plays (as set in <b>Sound settings</b>)${VISOND.audio ? ` and, only when
  <b>Song</b> is checked, the recording's own sound` : ""}, at most 60 s long. The sound in the file is AAC, or Opus
  where the browser cannot make AAC (Firefox).`;
  },

  help() {
    if (VISOND.raster === false) return VISOND.rolls && VISOND.rolls[0].row_names ? VisondMode.helpMarked() : VisondMode.helpLanes();
    const sn = VISOND.sniff, breathing = VISOND.breathing !== false, audio = VISOND.audio, sp = VISOND.spectrogram;
    const evs = (VISOND.events || []).filter((e) => !e.grows);       // the lab's lanes (the Marks lane has its own words)
    const ms = (n) => +(1000 * n / sp.fs).toPrecision(2);
    const ord = (p) => p + (Number.isInteger(p) && !(p % 100 >= 11 && p % 100 <= 13) ? ({ 1: "st", 2: "nd", 3: "rd" }[p % 10] || "th") : "th");
    return `
  <b>Zoom time:</b> mouse wheel over the raster or the time axis. On a trackpad: two-finger
  vertical scroll, or pinch.<br>
  <b>Zoom units:</b> Shift + wheel, or wheel over the axis on the left.<br>
  <b>Pan:</b> drag. Arrow keys also pan; so does a sideways two-finger swipe.<br>
  <b>Box zoom:</b> Ctrl + drag, ⌘ + drag on a Mac, or right-drag.<br>
  <b>Click a spot</b> to see the time, the unit's number, its track, its average firing rate and
  its 5th and 95th percentile rates (Esc clears), or hold Option to have it follow the pointer.<br>
  <b>Keys:</b> R reset, A all units, W whole session, + / − zoom time, S or space play and stop, M mark.<br><br>
  ${VisondMode.helpLoop()}<br><br>
  <b>Play:</b> the picture scrolls under a line, and each spike crossing the line plays one note.
  <b>Speed</b>, next to Play, is how fast it goes compared with real time, and does not change
  with zoom. ${VISOND.pitch_by === "order" ? "Units next to each other in the order of the picture share a note" : "Units that fire alike share a note"}; <b>Notes</b> (in <b>Sound settings</b>) sets how
  many notes the units are shared among${VISOND.pitch_order === "none" ? "; units are put on the picture in the order of their numbers, not by how alike they fire, so a unit higher up can be lower in pitch" : ", and a unit higher on the picture is never lower in pitch" + (VISOND.pitch_order === "track" ? " (within its track: each track runs through the notes from its own bottom unit)" : "")}.
  Each track has its own instrument.${sn ? " Each inhalation plays one note, higher for faster sniffing: each step of sniffing rate is the next note of the units' <b>Scale</b> and <b>Key</b>, from the sniffs' own <b>Lowest note</b> up (<b>Sniffs</b> in <b>Sound settings</b>)." : ""}${evs.length ? " " +
    evs.map((e) => `Each ${e.noun} plays one drum note (${e.label}: note ${e.drum_note} of the standard drum kit; <b>Drums</b> in <b>Sound settings</b> switches it off or changes it).`).join(" ") : ""}${evs.length && VISOND.drum_samples ? ` The <b>Drums</b> menus also offer the drum samples <b>${VISOND.drum_samples.name}</b>: a sample plays once, to its own end, at its own pitch.` : ""}${sn && VISOND.drum_samples && (VISOND.drum_samples.instruments || []).length ? ` The sniffs' <b>Instrument</b> menu also offers ${VISOND.drum_samples.instruments.map((q) => `<b>${q.name}</b>`).join(", ")}: each sniff plays the sample at its note's pitch (faster for a higher note), once, to its end.` : ""}
  All spikes sound, whichever the picture shows.${audio ? ` In <b>Sound settings</b>, <b>Song</b> (off when the page opens) plays
  the recording's own sound along with the picture, at the Speed you chose, as a tape does: slower is also lower in pitch.
  <b>Spike notes</b> switches the notes of the spikes off, so that the song plays alone. The song and the spikes each have a volume.` : ""}<br><br>
  <b>Video</b> (when the session has one): above the lanes, across the window, at its own shape. It
  shows the frame at the time under the pointer when the pointer is over the lanes or the units,
  otherwise at the middle of the view; while playing it follows the playhead at the Speed you chose.
  Drag the bar under it to change its height (double-click: back).<br><br>
  <b>Colors:</b> <b>Color by</b> chooses how a cell is colored. <i>Per unit, 5th to 95th
  percentile</i> (the opening choice) scales each unit's own firing rate, so that its 5th
  percentile is 0 (the lightest color) and its 95th is 1 (the darkest), cut to 0 and 1; the
  percentiles are taken over the whole session in 1 s bins, empty bins included. A cell that
  covers several units shows the mean of their scaled rates. Cells wider than 1 s average the
  rate, so they rarely reach 0 or 1; cells narrower than 1 s often pass the 95th percentile and
  show 1. The other choices show the firing rate itself (the mean of the units and the time the
  cell covers, on a log scale). The color range changes the picture only, and the <b>Map</b> menu
  has other colors. <b>Spikes</b> chooses all spikes, tonic or burst
  spikes, burst onsets, or burst and tonic together; a burst is a run of at least K spikes of one
  unit with every interval at most M ms, after at least S ms without a spike.<br><br>
  <b>Lanes</b> above the units, from the top.${breathing ? ` <b>Sniff signal (au)</b> is the recorded signal as a
  line, its lowest value at the bottom and its highest at the top, in arbitrary units; it makes
  no sound.` : ""}${audio ? ` <b>${audio.label}</b> is the recording's sound, in arbitrary units, its lowest
  sample at the bottom and its highest at the top; it makes no sound. Zoomed out, each screen
  column shows the mean of the samples in it as a line and their lowest to highest as a pale
  band (the mean of a sound is near zero, so the band is what you see); zoomed in far enough to
  show single samples, the line is the waveform. Point at it to read the lowest and the highest
  sample in that column.` : ""}${sp ? ` <b>${sp.label}</b> is the sound's strength at each frequency, 0 up to ${sp.fs / 2000} kHz
  from the bottom of the lane to the top, over time, in the colors of ropa: white is quiet, yellow loud.
  Each frame is ${sp.window} samples (${ms(sp.window)} ms) under a Hann window with its mean taken off, one every
  ${sp.hop} samples (${ms(sp.hop)} ms); strength is in dB (squared sample units). The colors run from
  ${sp.db[0].toFixed(1)} dB, the ${ord(sp.percentiles[0])} percentile of every frame and frequency of the whole
  recording (so the quiet between songs is white), to ${sp.db[1].toFixed(1)} dB, the ${ord(sp.percentiles[1])}, and are cut there. Zoomed out, each screen column
  shows at each frequency the average power of its frames, so a loud note stands out from the quiet around it. Point at it to read
  the frequency and the level.` : ""}${sn ? ` <b>Sniffs per s</b> is the sniff track of the midimatrix: one mark for each inhalation, at
  its time, in the row of its sniff rate (24 rows, each a range of rates from 1.75 to 14 Hz, the
  fastest sniffing on top; the lowest and highest rows also take rates below and above that
  range). A mark means at least one inhalation in that row in that screen column; zoomed in, each
  mark is one inhalation. Point at it to read the rate range, the note it plays and its time.
  The Spikes menu does not change the lanes.` : " The Spikes menu does not change the lanes."}${(VISOND.signals || []).map((s) => ` <b>${s.label}</b> (${s.unit}) is a recorded signal as a line, its lowest value at the bottom and its highest at the top; it makes no sound. Point at it to read its value.`).join("")}${evs.length ? ` ${evs.map((e) => `<b>${e.label}</b> is a lane with one mark for each ${e.noun}, at its time (${e.times_s.length} in all); zoomed out, a mark is at least one ${e.noun} in that screen column. Point at it to read the time and the drum it plays.`).join(" ")}` : ""} Drag the bar under the lanes to resize them;
  right-click a lane to hide it (its room goes to the video, until the video fills the window's width).<br>
  In a narrow window (a phone held upright) the page is drawn with less text: the options that choose how the picture
  is drawn (Color by, Neurons, Spikes, Cell, Color range, Map) are behind the <b>View</b> button, each lane's name is
  inside the lane, at its top left, what is under the pointer is inside the lane, at its right, the units have no axis title
  or track names, and the color bar is titled <b>rate</b> (the firing rate that <b>Color by</b> chooses).<br>
  The view and the sound settings are saved in the address, so they can be bookmarked.`;
  },
};
