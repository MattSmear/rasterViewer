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
  // a ViSoND page switched to a black background (VisondMode.blackSwitch): paper and frame replace a lane's own white
  // and its edge, veil the white behind a lane's name in a narrow window; rollInk: the marks of a lane of notes that has no color of its
  // own (near-black on white) are drawn in it (the drop-in page's pulse and trace lanes)
  black: { ink: "#e6e9ed", ink2: "#b8c0c8", ink3: "#8a939c", pop: "#2f3842", strong: "#ffffff",
           hoverLine: "rgba(255,255,255,0.45)", head: "rgba(255,255,255,0.9)",
           burst: "#e05ad0", tonic: "#5ad05a", chip: "#3a424b", loop: "#4ea8ff",
           paper: "#000000", frame: "#3a424b", veil: "rgba(0,0,0,0.78)", rollInk: "#e6e9ed" },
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
    // the header names the session at once: a big one takes a while to load, under the original viewer's own name
    document.title = VISOND.title;
    document.getElementById("title").textContent = VISOND.title;
    THEME = THEMES.light;
    document.body.classList.add("visond");
    TOP = 12;      // no overview strip above the plot (viewer.js)
  },

  // the view the page opens on, unless the address says otherwise
  defaults(state) {
    state.ymode = VISOND.default_order || "visond";      // a windows view may offer several orders of the units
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
    // a session with each unit's phase and amplitude opens on them (viewer.js drawPhase)
    if (VISOND.phase_raster) {
      state.phase = { vmin: 0, vmax: 1, cmap };
      state.mode = "phase";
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
    if (state.phase) {
      const sel = document.getElementById("mode"), o = document.createElement("option");
      o.value = "phase"; o.textContent = "Phase and amplitude";
      sel.insertBefore(o, sel.firstChild);
    }
    for (const o of [...document.querySelectorAll("#ymode option")]) if (!o.value.startsWith("visond")) o.remove();
    // (the menu's name, where a session gives one: "Units" on the windows views with the orders by HF, FM and both)
    if (VISOND.ymode_label) document.getElementById("ymode").closest("label").firstChild.textContent = `${VISOND.ymode_label} `;
    if (VISOND.song_bouts) VisondMode.viewMenu();
    if (VISOND.cuts) VisondMode.recordingReadout();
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
    if (VISOND.black_switch) VisondMode.blackSwitch();
    // The menu bar wraps (see index.html): whenever its height changes, the plot area starts under it.
    const bar = document.getElementById("bar");
    new ResizeObserver(() => {
      document.documentElement.style.setProperty("--barh", bar.offsetHeight + "px");
      computeLayout(); requestRender();
    }).observe(bar);
  },

  // "Black background" in the menu bar, for a session whose player.json says "black_switch": true (Matt, 2026-12-14:
  // "a toggle that can change the gnathonemus page between black and white background"). The page opens white unless
  // the address says vblack=1; a saved video has the background that is on screen.
  // Whether the page opens on black: what the address says (vblack=1 black, vblack=0 white), else what the session says
  // (player.json "black_default", Matt, 2026-12-16: "make the page default to the black background"), else white.
  initialBlack(params, json) {
    const v = params.get("vblack");
    return v === null ? !!json.black_default : v === "1";
  },
  blackSwitch() {
    const label = document.createElement("label"), box = document.createElement("input");
    box.type = "checkbox"; box.id = "vblack"; box.style.margin = "0";
    label.title = "Show the page, and the videos saved from it, on black instead of white";
    label.append(box, document.createTextNode("Black background"));
    document.getElementById("helpBtn").before(label);
    // (a units picture's color map runs the other way on black: viewer.js lutOf, so the LUT is uploaded again)
    const set = (on) => {
      box.checked = on; document.body.classList.toggle("vblack", on); THEME = on ? THEMES.black : THEMES.light;
      if (typeof res !== "undefined" && res && res.lut && typeof syncControls === "function") syncControls();
    };
    set(VisondMode.initialBlack(new URLSearchParams(location.hash.slice(1)), VISOND));
    box.addEventListener("change", () => { box.blur(); set(box.checked); requestRender(); });
    Sonify.addSource({ reset() {}, schedule() {}, end() {}, toHash: (p) => p.set("vblack", box.checked ? 1 : 0) });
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
    const r = VISOND.rolls, open = Object.hasOwn(VISOND.scale_maps || {}, VISOND.default_lane_scale) ? VISOND.default_lane_scale : "Chromatic (12-tone)",
      dotted = r.some((x) => x.color && x.dot_x);
    let vLo = Infinity, vHi = -Infinity;       // the loudness range of this session's notes (MIDI velocity), read from its data
    for (const x of r) for (const v of x.velocity) { if (v < vLo) vLo = v; if (v > vHi) vHi = v; }
    const velRange = vLo <= vHi ? ` onto MIDI velocity ${vLo} to ${vHi}` : "";
    return `
  <b>Zoom time:</b> mouse wheel. On a trackpad: two-finger vertical scroll, or pinch.<br>
  <b>Pan:</b> drag. Arrow keys also pan; so does a sideways two-finger swipe.<br>
  <b>Box zoom:</b> Ctrl + drag, ⌘ + drag on a Mac, or right-drag.<br>
  <b>Keys:</b> R whole session, + / − zoom time, S or space play and stop, M mark.<br><br>
  ${VisondMode.helpLoop()}<br><br>
  <b>Lanes</b>, one for each fish (${r.map((x) => x.label).join(", ")}): one mark for each pulse in the data table
  except each fish's first (it has no earlier pulse of its own), at its time, as long as its note, in one of ${r[0].n_rows}
  rows. The row is 1 over the time since the previous pulse of <b>the same</b> fish, in log steps from ${(+r[0].edges_hz[0].toPrecision(3))} Hz (bottom) to
  ${(+r[0].edges_hz[r[0].n_rows].toPrecision(4))} Hz (top), over the whole session. A mark means at least one pulse in
  that row in that screen column. Point at it to read the rates of its row, the note it plays, its loudness and its time.
  Nothing is filtered: a pulse the table gives to the wrong fish is drawn in that fish's lane.
  ${VISOND.left_out ? `${VISOND.left_out} pulses before time 0, before the video starts, are left out. ` : ""}Right-click a lane to hide it; its room goes to the video, until the video fills the window's width.<br><br>
  ${dotted ? `<b>Colors and dots:</b> each fish has one color. Its lane's marks are drawn in it, and each of its pulses that has a
  place in the table puts a dot of it on the video, at the fish's head. The dot is opaque when its pulse plays and fades away
  over the <b>Fade</b> of <b>Sound settings</b>, <b>Dots</b> (seconds of the recording, so a slower Speed keeps it longer),
  staying where it was put. Playing, the dots are those of the playhead's time; otherwise those of the time the video shows (the
  pointer's, else the middle of the view). <b>Show</b> turns the dots off and <b>Size</b> sets how big they are. The dots of a
  lane you hide go with it. A saved clip has them while Show is on.<br><br>` : ""}
  <b>Play:</b> the picture scrolls under a line and each mark crossing it plays its note, with its own loudness (the
  smaller of the pulse's two phases divided by the larger, ranked within that fish${velRange}) and length (from the width of its waveform). <b>Speed</b>, next to Play,
  is how fast it goes compared with real time. In <b>Sound settings</b> each fish can be switched off, given another
  instrument${VISOND.lane_volume ? ` or turned up or down with its own small slider (its MIDI volume, 0 to 127)` : ""}.<br><br>
  <b>Scale</b> and <b>Key</b> (in <b>Sound settings</b>) open on ${open} in C: each fish's rows are shifted up by
  its own number of semitones, then each note moves to a note of the scale and key inside its own octave, the way
  Ableton Live's Scale effect does it, so with a scale of fewer than twelve notes neighboring rows often play the same note,
  and each fish keeps its range. No row is silent. Under each fish in <b>Sound settings</b> are its range now, <b>Notes</b> (its rows,
  in rate order, cut into that many equal runs, each a note of the scale from its lowest${VISOND.default_lane_notes ? `; ${VISOND.default_lane_notes} when the page opens` : ""}) and <b>Octave</b>. The picture does not change.<br><br>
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
  <b>Save menu</b> (next to Play) opens a menu at the upper left with a box for each thing it can save from the loop, at the
  Speed chosen, to the browser's downloads. <b>ViSoND (video + sound)</b> is a video file of the plot as Play shows it, with the
  notes Play plays (as set in <b>Sound settings</b>)${VISOND.audio ? ` and, only when <b>Song</b> is checked, the recording's own sound` : ""},
  at most 30 minutes long (the loop divided by the Speed); the sound in it is AAC, or Opus where the browser cannot make AAC
  (Firefox). <b>Video only</b> is the same picture without the sound. <b>Sound only</b> is the sound alone, a WAV file (16 bits,
  48 kHz, stereo). <b>MIDI file</b> is the notes, one track for each instrument with its volume, pan and release, in a Standard
  MIDI File; what is not a MIDI note (a drum sample${VISOND.audio ? `, the recording's own sound` : ""}, the rotating waves' sound) is not in it.
  <b>Zoom in first</b> starts the video with 1 s on the whole recording and all units, zooms in over the seconds you
  give to the view you have, then plays the loop; there is no sound until it plays, and a sound or MIDI file saved with
  the video starts with the same silence. Tick what you want, then press <b>Save</b>. With several things ticked the browser may ask once to allow several downloads:
  choose Allow.`;
  },

  // The sound of the rotating waves (spiral_sound.js).
  helpWaveSound() {
    const ss = VISOND.spiral_sound, lo = ss && Number.isFinite(ss.amp_lo) ? ss.amp_lo : null;
    const sep = ss && ss.ears_px ? Math.hypot(ss.ears_px[1][0] - ss.ears_px[0][0], ss.ears_px[1][1] - ss.ears_px[0][1]) * ss.pix_mm : null;
    return `
  <b>Play:</b> the picture scrolls under a line and each wave sounds, from its first frame to its last. <b>Speed</b>,
  next to Play, is how fast it goes compared with real time; it opens at 1/20. Below 1/16 the movie steps from frame to
  frame instead of playing.<br>
  <b>Sound:</b> two ears sit on the cortex, fixed and not drawn: level with each other${sep ? `, ${sep.toFixed(1)} mm apart` : ""},
  either side of the middle of the waves' centres. Each wave has an emitter on its rim where the phase is zero (the
  radius is the detected one, frame by frame), drawn as a dot on the movie. Eight bars, 45° apart, are fixed around the
  wave's centre; crossing a bar starts that bar's note (bar 0 at 0°, along +x, the others going toward +y, down the image: eight steps
  of the scale chosen under Waves, <b>Scale</b>, in C, from its first note at or above C4; at first Pentatonic Minor, C4,
  D#4, F4, G4, A#4, C5, D#5, F5), held until the next bar is crossed, on the instrument chosen (<b>Instrument</b>, below; the
  marimba at first). Between frames the centre, radius
  and rim angle go in a straight line. Each ear hears the emitter softer with distance (0.3 / (1 + d / 2 mm)) and later
  with distance (distance / ear separation × 0.66 ms), and, if <b>Doppler</b> is above 0 (it starts at 0), higher when it comes toward that ear
  (<b>Doppler</b> semitones for 32 mm/s). Waves that overlap in time each sound.${lo !== null ? ` A wave is silent while
  the amplitude at its emitter, averaged over 3 frames (its own and the one before and after), is under
  ${lo.toFixed(3)} % (the lanes' white: the 1st percentile of every block and frame).` : ""}<br>
  <b>The dot</b> on each sounding wave's emitter is the negative of the lanes' color for the phase and amplitude there
  (255 minus each of red, green and blue). The wheel at the top right of the movie holds the lanes' colors, phase
  around it (0 at the right, rising counterclockwise) and amplitude from the white centre out${ss && ss.amp_scale === "log" ? ", on the lanes' log scale" : ""}
  (the circle beside it names them: r = amplitude, θ = phase); the same dot moves in it,
  at the emitter's phase and amplitude.<br>
  <b>Instrument</b>, under Waves in <b>Sound settings</b>: the marimba at first; the organ (synthesized: it glides from note
  to note with no new attack) or any of the page's ${VISOND.soundfont && VISOND.soundfont.presets ? VISOND.soundfont.presets.length : 128} instruments, the ones the other lanes play (each crossing of a bar starts a new note
  with the instrument's own attack, and the note before ends with its own release; each ear keeps its own delay, level
  and Doppler). The first instrument chosen takes a moment: the instrument file is read then.<br>
  In <b>Sound settings</b>, under Waves: Doppler, the instrument, the scale, the time difference between the ears, pitch glide while a note holds,
  skipping stretches with no wave (after 0.6 s of silence the line goes on from the next wave; not while a loop is
  set), looping the wave on the screen, and the drawing (the dots and the wheel); then, at the bottom, the drum the
  Marks lane plays. <b>Volume</b> is the waves' volume.
  The settings are saved in the address.<br>
  <b>Save menu</b> puts the waves' sound in the video and the sound file; the MIDI file has only the notes.<br>`;
  },

  // The help of a session of image lanes (ViSoND/spirals/make_page.py: the rotating waves of a widefield session).
  helpImages() {
    const a = VISOND.image_lanes, img = Traces.debug.list.find((t) => t.image && t.value === "dff"), lim = img && img.limit ? img.limit : null;
    const pa = Traces.debug.list.find((t) => t.image && t.value === "phase_amp"), vc = VISOND.video && VISOND.video.colors;
    const fmt = (v, d) => (+v).toLocaleString("en-US", { maximumFractionDigits: d });
    return `
  <b>Zoom time:</b> mouse wheel. On a trackpad: two-finger vertical scroll, or pinch.<br>
  <b>Pan:</b> drag. Arrow keys also pan; so does a sideways two-finger swipe.<br>
  <b>Keys:</b> R whole session, + / − zoom time, S or space play and stop, M mark.<br><br>
  ${VisondMode.helpLoop()}<br><br>
  <b>Lanes:</b> ${fmt(a.window_s[1] - a.window_s[0], 0)} s of widefield imaging, session ${a.session}, ${fmt(a.window_s[0], 0)}
  to ${fmt(a.window_s[1], 0)} s, ${a.hemisphere} hemisphere (Ye et al., Steinmetz lab). The cortex is cut into
  ${fmt(a.n_blocks, 0)} blocks of ${a.bin_px} × ${a.bin_px} camera pixels (${fmt(1000 * a.mm_per_block, 0)} µm); each column of
  a picture is a frame (35 a second). ${a.rows_are === "lines" ? `In <b>x-t</b> each row is one column of the camera
  image (${fmt(a.n_columns, 0)} of them, left to right from the top of the lane down), all its blocks taken together; in
  <b>y-t</b> each row is one row of the camera image (${fmt(a.n_rows, 0)}, top to bottom). A column's or row's blocks
  are combined as amplitude and phase together, so where they disagree in phase it comes out paler.` : `Each row of a
  picture is a block. <b>x-t</b> orders the rows by x (left to right on the camera image), and blocks of the same x by y
  (top to bottom); <b>y-t</b> by y, then x. A screen pixel holds several blocks.`}<br>
  ${pa ? `<b>Phase and amplitude</b> in one color: the hue is the phase of the 2 to 8 Hz band of the frame-to-frame
  change of the signal (the authors' method, ${a.components} components), red at 0 and going on to yellow, green, cyan,
  blue and magenta as the phase rises; the amplitude (the size of that band-passed change over the mean image, in %)
  takes it from white, at ${fmt(pa.ampLo, 3)} % and below (the 1st percentile of every block and frame), to full color,
  at ${fmt(pa.ampHi, 2)} % and above (the 99th)${pa.ampLog ? `, on a log scale: each doubling of the amplitude is the
  same step toward full color, and ${fmt(Math.sqrt(pa.ampLo * pa.ampHi), 2)} % is halfway` : ""}. A screen pixel that holds several blocks shows the mean of their
  phases and amplitudes taken together, so blocks that disagree in phase come out paler.${a.smoothing ? ` The lanes are
  drawn smoothed along time, the way Matt smooths a place map but in one dimension: each frame becomes
  ${a.smoothing.upsample} columns, then a Gaussian of ${a.smoothing.sigma_frames} frame (cut at twice that, mirrored at the
  ends), on the amplitude and phase taken together. Pointing at a lane reads the frame's own values; the movie is not
  smoothed.` : ""} The wheel at the top right of
  the movie shows the colors: phase around it, amplitude from its white centre out.<br>` : `
  <b>Phase</b>, around the color circle: the phase of the 2 to 8 Hz band of the frame-to-frame change of the signal
  (the authors' method, ${a.components} components). Where the blocks of a screen pixel disagree, the color fades to
  gray.<br>
  <b>dF/F</b>: that band-passed change over the mean image, in %, white at 0${lim ? `, from −${fmt(lim, 2)} % to
  +${fmt(lim, 2)} %` : ""}.<br>`}
  <b>Waves</b>: each of the ${fmt(a.n_waves, 0)} rotating waves the authors detected here (radius 0.69 mm and up, 2
  frames and up, centre in this hemisphere), a bar from half a frame before its first frame to half a frame after its
  last.${VISOND.spiral_sound ? " The waves sound when playing (below)." : " It makes no sound."}<br>
  Point at a picture to read the value and where its blocks are. Right-click a lane to hide it.<br><br>
  ${VISOND.video ? `<b>Video:</b> above the lanes, ${vc === "phase_amp" ? "the phase and amplitude of every camera pixel (the whole image, both hemispheres, nothing masked), in the lanes' colors" : vc && vc.startsWith("phase_amp_") ? `the phase and amplitude of every camera pixel (the whole image, both hemispheres, nothing masked), a movie whose amplitude is on a ${vc.slice(10)} scale, where the lanes' is on a ${pa && pa.ampLog ? "log" : "linear"} scale` : vc === "rbcircle" ? "the phase of every camera pixel (the whole image, both hemispheres, nothing masked) in rbcircle, an older movie than the lanes: its colors are not theirs" : "a movie whose colors this page does not know"},
  one picture per frame. It shows the frame at the time under the pointer, otherwise at the middle of the view; while
  playing it follows the playhead. Drag the bar under it to change its height (double-click: back).<br><br>` : ""}
  ${VISOND.spiral_sound ? VisondMode.helpWaveSound() : `<b>Play:</b> the picture scrolls under a line. Nothing sounds yet.
  <b>Speed</b>, next to Play, is how fast it goes compared with real time.<br>`}
  Method: ${a.method}.<br>
  The view is saved in the address, so it can be bookmarked.`;
  },

  // "Show": the whole recording, or only its song bouts (Matt, 2026-12-13: "a dropdown that lets you truncate down to
  // only the song bouts +/- 2 s"). The other view is another session (data/bouts/, ViSoND/tools/make_song_bouts.py), so
  // the page loads again: the settings and the units in view go along, the time window does not (other seconds).
  viewMenu() {
    const label = document.createElement("label"), sel = document.createElement("select");
    sel.id = "vbouts";
    for (const [v, t] of [["", VISOND.song_bouts.full], ["1", VISOND.song_bouts.label]]) {
      const o = document.createElement("option"); o.value = v; o.textContent = t; sel.appendChild(o);
    }
    sel.value = VISOND.cuts ? "1" : "";
    sel.addEventListener("change", () => {
      const q = new URLSearchParams(location.search), p = new URLSearchParams(location.hash.slice(1));
      if (sel.value) q.set("bouts", "1"); else q.delete("bouts");
      p.delete("t0"); p.delete("t1");
      location.href = `${location.pathname}${q.toString() ? `?${q}` : ""}#${p}`;
    });
    label.append("Show ", sel);
    document.getElementById("sonify").before(label);
    // the windows in another order (Matt, 2026-12-14: "make an option to sort the sniffs by instantaneous rate, high to
    // low"): each order is a session of its own (data/bouts_<name>/), so the page loads again
    if (!VISOND.cuts) return;
    if (VISOND.window_sorts) {
      const l2 = document.createElement("label"), by = document.createElement("select");
      by.id = "vsort";
      for (const [v, t] of VISOND.window_sorts) {
        const o = document.createElement("option"); o.value = v; o.textContent = t; by.appendChild(o);
      }
      by.value = BOUTS;
      by.addEventListener("change", () => {
        const q = new URLSearchParams(location.search), p = new URLSearchParams(location.hash.slice(1));
        q.set("bouts", by.value); p.delete("t0"); p.delete("t1");
        location.href = `${location.pathname}?${q}#${p}`;
      });
      l2.append("Sort sniffs ", by);
      document.getElementById("sonify").before(l2);
    }
    // windows in groups (Matt, 2026-12-14: "keep head fixed and freely moving separated when sorted this way"): a button
    // for each goes to its first windows; more than 8 groups (the Datta page's 58 syllables, 2026-12-17) are a menu, not buttons
    const blocks = VISOND.window_blocks || [], goTo = (first) => { state.t0 = VISOND.cuts[first][0]; state.t1 = VISOND.view_s > 0 ? state.t0 + VISOND.view_s : state.t0 + 10; clampView(); requestRender(); };
    if (blocks.length > 8) {
      const l3 = document.createElement("label"), go = document.createElement("select");
      go.id = "vgoto"; go.title = `Go to the first ${cutNoun()} of a group`;
      const none = document.createElement("option"); none.value = ""; none.textContent = "..."; go.appendChild(none);
      blocks.forEach(([name], i) => { const o = document.createElement("option"); o.value = String(i); o.textContent = name; go.appendChild(o); });
      go.addEventListener("change", () => { if (go.value !== "") goTo(blocks[+go.value][1]); go.blur(); go.value = ""; });
      l3.append("Go to ", go);
      document.getElementById("sonify").before(l3);
    } else for (const [name, first] of blocks) {
      const b = document.createElement("button");
      b.className = "vblock"; b.textContent = name; b.title = `Go to the start of the ${name.toLowerCase()} ${cutNoun()}s`;
      b.addEventListener("click", () => { b.blur(); goTo(first); });
      document.getElementById("sonify").before(b);
    }
  },

  // the recording's own time under the pointer, in the corner (a cut-down session counts its own seconds)
  recordingReadout() {
    const stage = document.getElementById("stage"), box = document.createElement("div");
    box.id = "vrectime";
    box.style.cssText = "position:absolute;right:8px;bottom:4px;z-index:5;pointer-events:none;font-size:13px;display:none;" +
      "background:rgba(255,255,255,0.92);border:1px solid #c4cad1;border-radius:4px;padding:2px 8px";
    stage.appendChild(box);
    stage.addEventListener("mousemove", (e) => {
      const x = e.clientX - stage.getBoundingClientRect().left;
      const inside = x >= layout.x && x <= layout.x + layout.w;
      const t = state.t0 + (x - layout.x + Sonify.shiftCss) / layout.w * (state.t1 - state.t0), k = inside ? boutAt(t) : -1;
      const g = k >= 0 ? blockOf(k) : null;
      if (k >= 0) box.textContent = `Under the pointer: ${g.name ? `${g.name.toLowerCase()}, ` : ""}${cutNoun()} ` +
        `${(g.i + 1).toLocaleString("en-US")} of ${g.n.toLocaleString("en-US")}, ${boutTime(t, k).toFixed(3)} s · ` +
        `${recordingTime(t, k).toFixed(3)} s in the recording`;
      box.style.display = k >= 0 ? "block" : "none";
    });
    stage.addEventListener("mouseleave", () => { box.style.display = "none"; });
  },

  // The help of a session of lanes whose words the builder wrote (player.json "about": "help_paragraphs", a list of
  // [bold words, text] pairs, shown between the controls and the paragraphs on Play and Scale; the Datta lab session,
  // ViSoND/tools/make_datta_page.py): the lanes are as that builder says, the controls are the same as on every page.
  helpCustom() {
    const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const paras = (VISOND.about.help_paragraphs || []).map(([b, t]) => `<b>${esc(b)}</b> ${esc(t)}`).join("<br><br>");
    const open = Object.hasOwn(VISOND.scale_maps || {}, VISOND.default_lane_scale) ? VISOND.default_lane_scale : "Chromatic (12-tone)";
    return `
  <b>Zoom time:</b> mouse wheel. On a trackpad: two-finger vertical scroll, or pinch.<br>
  <b>Pan:</b> drag. Arrow keys also pan; so does a sideways two-finger swipe.<br>
  <b>Box zoom:</b> Ctrl + drag, ⌘ + drag on a Mac, or right-drag.<br>
  <b>Keys:</b> R whole session, + / − zoom time, S or space play and stop, M mark.<br><br>
  ${VisondMode.helpLoop()}<br><br>
  ${paras}<br><br>
  <b>Play:</b> the picture scrolls under a line and each mark crossing it plays its note, with its own loudness and length.
  <b>Speed</b>, next to Play, is how fast it goes compared with real time. In <b>Sound settings</b> each sounding lane can
  be switched off, given another instrument${VISOND.lane_volume ? ` or turned up or down with its own small slider` : ""}.<br><br>
  <b>Scale</b> and <b>Key</b> (in <b>Sound settings</b>) open on ${esc(open)} in C: each lane's rows are shifted up by its own
  number of semitones, then each note moves to a note of the scale and key inside its own octave, the way Ableton Live's Scale
  effect does it, so with a scale of fewer than twelve notes neighboring rows often play the same note. Under each sounding lane are its range now, <b>Notes</b> (its rows cut into that many equal
  runs, each a note of the scale from its lowest) and <b>Octave</b>. The picture does not change.<br><br>
  <b>Video:</b> above the lanes. It shows the frame at the time under the pointer, otherwise at the middle of the view;
  while playing it follows the playhead. Drag the bar under it to change its height (double-click: back).<br>
  Right-click a lane to hide it; its room goes to the video, until the video fills the window's width.<br>
  The view and the sound settings are saved in the address, so they can be bookmarked.`;
  },

  help() {
    if (VISOND.raster === false && VISOND.about && VISOND.about.help_paragraphs) return VisondMode.helpCustom();
    if (VISOND.raster === false && VISOND.image_lanes) return VisondMode.helpImages();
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
  ${VISOND.song_bouts ? `<b>Show</b>, in the bar: ${VISOND.song_bouts.help}<br><br>` : ""}
  ${VisondMode.helpLoop()}<br><br>
  <b>Play:</b> the picture scrolls under a line, and each spike crossing the line plays one note.
  <b>Speed</b>, next to Play, is how fast it goes compared with real time, and does not change
  with zoom. ${VISOND.track_pitch ? `Each brain area is a track. The <b>Areas</b> menu gives each one its own
  <b>Show</b> (its units in the picture), <b>Sound</b>, instrument, <b>Octave</b> (where its notes start) and <b>Notes</b> (how many
  notes, up to ${VISOND.track_pitch.max_notes}, its units are shared among; units that fire alike share a note); its top row sets all areas
  at once. <b>Scale</b> and <b>Key</b> (in <b>Sound settings</b>) are shared by all areas. A notice over the picture warns when
  there are more notes than the synth can hold. Hiding an area does not silence it.` : `${VISOND.pitch_by === "order" ? "Units next to each other in the order of the picture share a note" : "Units that fire alike share a note"}; <b>Notes</b> (in <b>Sound settings</b>) sets how
  many notes the units are shared among${VISOND.cuts ? "; in this view the units' order can come from its windows alone while their notes come from the whole recording, so a unit higher up can be lower in pitch" : VISOND.pitch_order === "none" ? "; units are put on the picture in the order of their numbers, not by how alike they fire, so a unit higher up can be lower in pitch" : ", and a unit higher on the picture is never lower in pitch" + (VISOND.pitch_order === "track" ? " (within its track: each track runs through the notes from its own bottom unit)" : "")}.`}
  <b>Flip note order</b> (in <b>Sound settings</b>) turns the notes over${VISOND.track_pitch ? " within each area" : ""}: a unit that played
  the highest note plays the lowest. The picture does not change.${VISOND.track_pitch ? "" : " Under each track there are its range now, its own <b>Notes</b> and its <b>Octave</b>."}
  Each track has its own instrument.${sn ? " Each inhalation plays one note, higher for faster sniffing: the rows of sniffing rate, in equal runs, take the sniffs' <b>Notes</b> (12 when the page opens), counted up the units' <b>Scale</b> and <b>Key</b> from the sniffs' own <b>Lowest note</b> (<b>Sniffs</b> in <b>Sound settings</b>)." : ""}${evs.length ? " " +
    evs.map((e) => e.silent ? `Each ${e.noun} is marked on its lane (${e.label}), with no sound.<br>` : `Each ${e.noun} plays one drum sound (${e.label}: note ${e.drum_note} of the standard drum kit${VISOND.drum_samples && (VISOND.drum_samples.sounds || []).some((s) => (s.gm || []).includes(e.drum_note)) ? `, played by the sample <b>${VISOND.drum_samples.sounds.find((s) => (s.gm || []).includes(e.drum_note)).name}</b>, which stands for it` : ""}; <b>Drums</b> in <b>Sound settings</b> switches it off or changes it).`).join(" ") : ""}${evs.length && VISOND.drum_samples ? ` The <b>Drums</b> menus also offer the drum samples <b>${VISOND.drum_samples.name}</b>: a sample plays once, to its own end, at its own pitch.` : ""}${sn && VISOND.drum_samples && (VISOND.drum_samples.instruments || []).length ? ` The sniffs' <b>Instrument</b> menu also offers the ${VISOND.drum_samples.instruments.length} samples of ${[...new Set(VISOND.drum_samples.instruments.map((q) => q.group || VISOND.drum_samples.name))].map((g) => `<b>${g}</b>`).join(" and ")}: each sniff plays the sample at its note's pitch (faster for a higher note), once, to its end.` : ""}
  All spikes sound, whichever the picture shows.${audio ? ` In <b>Sound settings</b>, <b>Song</b> (off when the page opens) plays
  the recording's own sound along with the picture, at the Speed you chose, as a tape does: slower is also lower in pitch.
  <b>Spike notes</b> switches the notes of the spikes off, so that the song plays alone. The song and the spikes each have a volume.` : ""}<br><br>
  <b>Video</b> (when the session has one): above the lanes, across the window, at its own shape. It
  shows the frame at the time under the pointer when the pointer is over the lanes or the units,
  otherwise at the middle of the view; while playing it follows the playhead at the Speed you chose.
  Drag the bar under it to change its height (double-click: back).<br><br>
  <b>Colors:</b> <b>Color by</b> chooses how a cell is colored. <i>Per unit, 5th to 95th
  percentile</i> (the opening choice) scales each unit's own firing rate, so that its 5th
  percentile is 0 (the lightest color) and its 95th is 1 (the darkest); the percentiles are
  taken over the whole session in 1 s bins, empty bins included. A cell that covers several units
  shows the mean of their scaled rates, none counted below 0, and that mean is cut at 1. Cells
  wider than 1 s average the rate, so they rarely reach 0 or 1; in narrow cells a single spike is
  far above the 95th percentile, so zoomed in far enough in time it has the darkest color even
  where several units share a cell. The other choices show the firing rate itself (the mean of the units and the time the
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
