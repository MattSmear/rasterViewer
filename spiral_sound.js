// browser_visond: the sound of rotating waves (Ye et al. widefield data, Steinmetz lab), and a dot and a color wheel over
// their movie. Stage 4 of ViSoND/HANDOFF_2026-12-10_spirals.md; Matt, 2026-12-11: "add sound now please", then the
// gate, the fixed ears, the dot and the wheel the same day (below).
// Only on a session whose player.json has "spiral_sound" (ViSoND/spirals/sound_data.py writes it, and waves.json).
//
// The sound is the toy built in the chat (the handoff, "His rulings on the sound" and "The toy, as numbers"):
//  - Two ears, fixed on the cortex (Matt: "why not two microphones, one per ear?"; "I don't want to center the
//    microphones on the spiral center"; 2026-12-11: "just put the ears spanning the midpoint at a good separation"). They
//    are not drawn and cannot be dragged. Where they sit: player.json spiral_sound.ears_px (ViSoND/spirals/sound_data.py).
//  - One emitter per wave, on the wave's rim at zero phase (Matt: "we want the emitter to be at the position of the
//    zero phase at that distance"), the distance being the wave's detected radius on each frame (Matt: "each frame").
//    The wave table gives, for each detected frame of a wave, its centre, radius and rim angle (the angle of zero
//    phase, unwrapped over the wave; ViSoND/spirals/spiral_export.py rim_fit).
//  - 8 bars, 45 degrees apart, fixed around the wave's centre; bar k at angle k * 45 degrees (0 along +x of the
//    camera image, 90 along +y, which points down) plays the k-th note of the scale chosen, for k = 0..7. The
//    Scale menu under Waves (Matt, 2026-12-11: "gimme the scales option in the menu") offers the units' scales (the
//    page's scale ladders): bar k then plays the k-th note of that scale in C, counted from the first of its notes at
//    or above C4, as the sniffs step through the units' scale (Matt, 2026-12-10). NOT RULED (mine): the key stays C;
//    C4 stays the lowest; the row sits under Instrument; equal
//    temperament at A4 = 440 Hz (the toy's 261.63 to 523.25 Hz are these, rounded). Changing the scale takes effect at
//    the next note. The default is Pentatonic Minor, C4 D#4 F4 G4 A#4 C5 D#5 F5 (Matt, 2026-12-11: "default scale is
//    pentatonic minor"); Ionian (Major) gives the toy's C4 to C5. A note starts
//    when the emitter crosses a bar and holds until it crosses the next (Matt: "make each note last until the next
//    angle is hit"); the wave's end releases it.
//  - Organ tone: one PeriodicWave, harmonics 1, 0.6, 0.4, 0.25, 0.15, 0.1, 0.05; attack time constant 12 ms. Or, by the
//    Instrument menu (Matt, 2026-12-11: "SoundFont instruments"), any instrument of the page's instrument file (see
//    "SoundFont instruments" below). The marimba is the default (Matt: "make the default instrument the marimba").
//  - Per ear: level 0.3 / (1 + d / 2 mm), d the emitter-to-ear distance; Doppler factor 1 / (1 - q), q = (the
//    emitter's speed toward the ear) / c, clipped to +-0.5, c = 32 mm/s / (1 - 2^(-s/12)) for s semitones (default 0, no Doppler:
//    Matt, 2026-12-11, "make it default to 0 doppler"; 3 before, "maybe give it like a three semitone range"): an emitter coming at 32 mm/s is s semitones higher. Speeds are
//    of the recording (mm per second of recording), so the bend does not change with Speed.
//  - Time difference between the ears (Matt: "Scale it to what the ears use"): the toy's delay is d / (ear separation)
//    x 0.66 ms for each ear. Here (NOT RULED, mine) the nearer ear's delay is taken off both, so the nearer ear has none
//    and the farther (d_far - d_near) / separation x 0.66 ms: the same difference between the ears as the toy's, at most
//    0.66 ms, without a delay both ears share.
//    A delay that changes while a tone plays bends its pitch, by the rate it changes, so more at a faster Speed (as in
//    the toy). Here only the farther ear's bends, by (the rate its extra distance changes) / separation x 0.66 ms x
//    Speed: with the ears 2 mm apart (as they sit) and the emitter at 31 mm/s, about 1 cent (at most 2) at 1/20 and 17
//    (at most 35) at real time; twice that with the ears 1 mm apart. It is not undone: undoing it would hold the phase difference
//    between the ears where it started, and for tones this low that difference is how the time difference is heard.
//    A delay never changes faster than half a second per second of listening (faster than time, it would play the
//    sound backward): when it would, it follows behind.
//  - One oscillator, envelope, delay and level per ear, into the two channels of one merger.
//  - Pitch glide (a checkbox, off): while a note holds, its pitch follows the Doppler factor with a 20 ms time constant.
//    Off, each note keeps the factor of the moment it started.
//  - Skip stretches with no wave (a checkbox; it opens checked, as Matt ruled for the toy: "You don't need to play the
//    parts that don't have wave"; the handoff leaves the default to him): after 0.6 s of silence the line goes on from
//    the next wave's start. Only when there is no loop, not in the 0.7 s after the view was moved while playing, and
//    not when the next wave's sound has already been handed over.
//  - Loop one wave (a checkbox) or a time window (Shift + drag, as on every page).
//  - The gate (Matt, 2026-12-11: "sound should be gated at the 1st percentile not 99th. Just silent when it's really
//    low"): a wave is silent while its emitter's amplitude is under amp_lo, the 1st percentile of the amplitude of every
//    block and frame of the lanes (waves.json; the lanes' white). Matt, the same day: "oh wait I forgot that this gating
//    would need smoothing or something", then, of three ways offered: "Smooth first". So the gate tests the emitter's
//    amplitude averaged over 3 frames (below), not the amplitude itself; the dot and the wheel show the amplitude itself.
//  - Over the movie, only a dot at each sounding wave's emitter (Matt: "On the brain image, show a dot at the position
//    that is being sonified only"), its color the negative of the lanes' color for the emitter's phase and amplitude:
//    255 minus each of red, green and blue (Matt: "make the color of the dot just the reverse of the HSV values
//    underlying it"). At the top right of the movie, a wheel of the lanes' colors, phase around it and amplitude from
//    the white centre out, with the same dot at the emitter's phase and amplitude (Matt: "In the lower right show a look
//    up table wheel showing the available colors. move a dot within that circle that is the same as that on the
//    brain"; then "put the LUT in the upper right, lower right occludes relevant cortex"). The lanes' colors: (1 - s) x
//    white + s x the hue of the phase byte (meta.json colormaps.phase_hue), s = log(amplitude / amp_lo) / log(amp_hi /
//    amp_lo) cut to 0..1 (Matt: "let's put S & V on a log scale for df/f"; amp_scale "log" in waves.json; without it,
//    s = (amplitude - amp_lo) / (amp_hi - amp_lo)) (ViSoND/spirals/spiral_export.py). The wheel's radius is s.
// Speed, the clock and the loop are the player's (visond_player.js addSource); the sound goes into the notes' volume, so
// the Volume setting applies. After a stall (the page busy longer than the 0.15 s handed over ahead), sound more than
// 50 ms late is not handed over: what sounds goes on from the present, as the player's own notes do.
//
// NOT RULED (mine), each written down where it is decided below:
//  - Between two rows of a wave, the centre, the radius and the rim angle go in a straight line in time; the emitter's
//    velocity is the rate of change of that path (rotation, the centre's drift, and the radius's change). The toy had
//    rotation and drift, and one radius.
//  - A wave sounds from its first detected frame's time to its last's (the times the table gives, the frames' own).
//    The Waves lane draws each wave half a frame wider on each side.
//  - The first note of a wave is the bar the emitter last passed, as it moves at the wave's first frame.
//  - A new note changes the pitch with no new attack (the organ holds); release time constant 12 ms, as the attack.
//  - Level, delay and pitch are set every 10 ms of listening; level and delay in straight lines between.
//  - Waves that overlap in time each sound, each with its own emitter.
//  - The ears: level, 2 mm apart, either side of the median of the waves' centres (sound_data.py).
//  - The gate's smoothing: each row's amplitude is the mean of the emitter amplitudes of the same wave's rows within 1.5
//    frames of it (its own and the rows on the frames before and after, where the wave has them: 3 frames, fewer at a
//    wave's ends or across a skipped frame); rows with no amplitude are left out of the mean.
//  - The gate: that smoothed amplitude goes in a straight line between rows, and is checked when the level is set (every
//    10 ms of listening): the level goes to 0 below amp_lo, in a straight line over one such step, and back. A row with
//    no smoothed amplitude (every row near it has its emitter outside the camera image): the straight line runs between
//    the rows on either side that have one, or, at a wave's end, holds the nearest; a wave with none is never gated.
//  - The dot's color and its place in the wheel come from the emitter's own phase and amplitude at the time shown (phase
//    along the shorter way round between rows), not from the movie's pixels; it is a disc 5 px in radius with no
//    outline. The wheel: phase 0 at its right, rising counterclockwise; its radius 11 % of the movie picture's
//    smaller side (16 to 64 px), set in from the corner by 3 % (at least 6 px), with a thin gray outline.
"use strict";

const SpiralSound = (() => {
  const NB = 8, STEP = 2 * Math.PI / NB;
  // the bars' notes (MIDI), their pitches (Hz) and names, for the scale chosen (see the header); until setup reads the
  // page's scales, C4 to C5
  const LOWEST = 60, NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  const noteName = (m) => NOTE_NAMES[m % 12] + (Math.floor(m / 12) - 1);
  const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
  function scaleNotes(scale) {
    const lad = VISOND.ladders && VISOND.ladders[scale] && VISOND.ladders[scale].C;
    if (!lad) return [60, 62, 64, 65, 67, 69, 71, 72];
    let start = lad.findIndex((m) => m >= LOWEST);
    if (start < 0 || start + NB > lad.length) start = Math.max(0, lad.length - NB);     // (the sniffs' rule: move down)
    return Array.from({ length: NB }, (_, k) => lad[Math.min(lad.length - 1, start + k)]);
  }
  let MIDI_OF = [60, 62, 64, 65, 67, 69, 71, 72], FR = MIDI_OF.map(hz), NAMES = MIDI_OF.map(noteName);   // (setup sets them)
  function setNotes(scale) { MIDI_OF = scaleNotes(scale); FR = MIDI_OF.map(hz); NAMES = MIDI_OF.map(noteName); }
  const HARM = [0, 1, 0.6, 0.4, 0.25, 0.15, 0.1, 0.05];                       // the toy's organ
  const ATTACK_S = 0.012, RELEASE_S = 0.012, GLIDE_S = 0.02;
  const LEVEL = 0.3, LEVEL_MM = 2, ITD_S = 0.00066, VREF = 32, QMAX = 0.5;
  const MAX_DELAY_S = 0.005;    // a DelayNode's room; the delays here are at most ITD_S
  const GRID_S = 0.01;          // listening seconds between settings of level, delay and pitch
  const GAP_S = 0.6;            // the toy's silence between waves, when stretches with no wave are skipped
  const LATE_S = 0.05;          // after a stall, sound later than this is not handed over (the player's own rule)
  const MAX_SLOPE = 0.5;        // a delay changes by at most this many seconds per second of listening
  // prog: the instrument's program in the page's instrument file, -1 the organ; 12, the marimba, at first (Matt,
  // 2026-12-11: "make the default instrument the marimba")
  const DEF = { dop: 0, itd: true, glide: false, skip: true, draw: true, prog: 12, scale: "Pentatonic Minor" };
  const mod = (k, n) => ((k % n) + n) % n;
  const clip = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

  const DOT_PX = 5;             // the dot's radius, CSS px
  const SMOOTH_HALF = 1.5;      // the gate's smoothing: rows within this many frames of a row are averaged with it
  let W = null;                 // prepare(waves.json)
  const set = { ...DEF, ears: null, inst: null };   // ears: camera pixels (counted from 1), left ear first; inst: instrumentOf(prog)
  let src = null, cv = null, g = null, ui = null, loopWave = null;
  let drawnKey = "", wheelCache = null;
  let raw = null;               // waves.json as read (the self-test counts from it)

  // ------------------------------------------------------------ the waves
  // waves.json -> { waves: [{ i, id, t, x, y, r, th, ph, amp (arrays; mm, radians, %; ph and amp NaN where the
  // emitter is outside the image), gamp (the gate's smoothed amplitude, smoothAmp), t0, t1, notes, lo }], silent, mm,
  // dt, size, lo, hi }. A row with no rim angle is left
  // out; a wave with fewer than two rows left makes no sound. lo, hi: amp_lo and amp_hi (no gate when there is none).
  function prepare(data) {
    const mm = data.pix_mm, waves = [], silent = [];
    const lo = Number.isFinite(data.amp_lo) ? data.amp_lo : -Infinity, hi = Number.isFinite(data.amp_hi) ? data.amp_hi : Infinity;
    const log = data.amp_scale === "log";
    const num = (v) => (v === null || v === undefined || !Number.isFinite(v) ? NaN : v);
    for (const w of data.waves) {
      const rows = w.rows.filter((r) => r[4] !== null && Number.isFinite(r[4]));
      if (rows.length < 2) { silent.push({ id: w.id, why: `${rows.length} row with a rim angle` }); continue; }
      if (rows.some((r, k) => k > 0 && !(r[0] > rows[k - 1][0]))) { silent.push({ id: w.id, why: "times not increasing" }); continue; }
      const wave = { id: w.id, dir: w.direction, t: rows.map((r) => r[0]), x: rows.map((r) => r[1] * mm),
                     y: rows.map((r) => r[2] * mm), r: rows.map((r) => r[3] * mm), th: rows.map((r) => r[4]),
                     ph: rows.map((r) => num(r[5])), amp: rows.map((r) => num(r[6])), lo };
      wave.t0 = wave.t[0]; wave.t1 = wave.t[wave.t.length - 1];
      wave.gamp = smoothAmp(wave.t, wave.amp, data.dt);
      wave.notes = notesOf(wave);
      waves.push(wave);
    }
    waves.sort((a, b) => a.t0 - b.t0 || a.id - b.id);
    waves.forEach((w, i) => { w.i = i; });
    return { waves, silent, mm, dt: data.dt, size: data.image_size, lo, hi, log };
  }

  // The gate's amplitude of each row: the mean of the finite amplitudes of the rows within SMOOTH_HALF frames (of dt s)
  // of it, NaN when there is none (see the top).
  function smoothAmp(t, amp, dt) {
    return t.map((tk) => {
      let sum = 0, n = 0;
      for (let j = 0; j < t.length; j++) if (Math.abs(t[j] - tk) <= SMOOTH_HALF * dt + 1e-9 && Number.isFinite(amp[j])) { sum += amp[j]; n++; }
      return n ? sum / n : NaN;
    });
  }

  // The notes of a wave: [{ t, m, bar }], m the bar's angle in steps (k * 45 degrees, unwrapped), bar = m mod 8. The
  // first is the bar the emitter last passed, as it moves at the start (NOT RULED); then one at each crossing of a bar,
  // at the time the straight line between two rows reaches it. A row exactly on a bar counts as crossing it once.
  function notesOf(w) {
    const n = w.t.length, out = [];
    const up = w.th[1] >= w.th[0];
    const m0 = up ? Math.floor(w.th[0] / STEP + 1e-9) : Math.ceil(w.th[0] / STEP - 1e-9);
    out.push({ t: w.t[0], m: m0, bar: mod(m0, NB) });
    const add = (k, i) => {
      const a = w.th[i], b = w.th[i + 1];
      out.push({ t: w.t[i] + (k * STEP - a) / (b - a) * (w.t[i + 1] - w.t[i]), m: k, bar: mod(k, NB) });
    };
    for (let i = 0; i + 1 < n; i++) {
      const a = w.th[i], b = w.th[i + 1];
      if (b > a) for (let k = Math.floor(a / STEP + 1e-9) + 1; k * STEP <= b; k++) add(k, i);
      else if (b < a) for (let k = Math.ceil(a / STEP - 1e-9) - 1; k * STEP >= b; k--) add(k, i);
    }
    return out;
  }
  // the index of the note sounding at time t (the last that started at or before t)
  function noteIndex(w, t) {
    let lo = 0, hi = w.notes.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (w.notes[mid].t <= t) lo = mid; else hi = mid - 1; }
    return lo;
  }
  // Where the wave is at time t (cut to its span): centre (cx, cy), radius r, rim angle th, the emitter (px, py), all
  // in mm, and the emitter's velocity (vx, vy) in mm per second of recording, along the straight lines between rows.
  // the row a time falls after (cut to the wave's span), and how far it is toward the next (0 to 1)
  function segOf(w, t) {
    const n = w.t.length;
    t = clip(t, w.t0, w.t1);
    let i = 0, hi = n - 2;
    while (i < hi) { const mid = (i + hi + 1) >> 1; if (w.t[mid] <= t) i = mid; else hi = mid - 1; }
    return { i, T: w.t[i + 1] - w.t[i], f: (t - w.t[i]) / (w.t[i + 1] - w.t[i]) };
  }
  function stateAt(w, t) {
    const { i, T, f } = segOf(w, t);
    const lin = (a) => a[i] + f * (a[i + 1] - a[i]), rate = (a) => (a[i + 1] - a[i]) / T;
    const cx = lin(w.x), cy = lin(w.y), r = lin(w.r), th = lin(w.th);
    const c = Math.cos(th), s = Math.sin(th), dr = rate(w.r), dth = rate(w.th);
    return { cx, cy, r, th, px: cx + r * c, py: cy + r * s,
             vx: rate(w.x) + dr * c - r * dth * s, vy: rate(w.y) + dr * s + r * dth * c };
  }
  // The emitter's phase (rad) and amplitude (%) at time t: in a straight line between the rows that have them (the phase
  // the shorter way round); where a row has none (the emitter outside the image), between the nearest that do, or the
  // nearest's at a wave's end; NaN for a wave with none.
  // (amps: the amplitudes to run the line through, the emitter's own by default; the gate gives its smoothed ones)
  function emitterAt(w, t, amps = w.amp) {
    const { i, f } = segOf(w, t), tt = clip(t, w.t0, w.t1);
    const find = (k, d) => { while (k >= 0 && k < w.t.length && !Number.isFinite(amps[k])) k += d; return k >= 0 && k < w.t.length ? k : -1; };
    const a = Number.isFinite(amps[i]) ? i : find(i, -1), b = Number.isFinite(amps[i + 1]) ? i + 1 : find(i + 1, 1);
    if (a < 0 && b < 0) return { ph: NaN, amp: NaN };
    if (a < 0 || b < 0) { const k = a < 0 ? b : a; return { ph: w.ph[k], amp: amps[k] }; }
    const g2 = a === i && b === i + 1 ? f : (tt - w.t[a]) / (w.t[b] - w.t[a]);
    const d = Math.atan2(Math.sin(w.ph[b] - w.ph[a]), Math.cos(w.ph[b] - w.ph[a])), ph = w.ph[a] + g2 * d;
    return { ph: Math.atan2(Math.sin(ph), Math.cos(ph)), amp: amps[a] + g2 * (amps[b] - amps[a]) };
  }
  // the gate: 0 while the emitter's smoothed amplitude is under the wave's amp_lo, else 1 (1 when it has none)
  const gateOf = (w, t) => { const a = emitterAt(w, t, w.gamp).amp; return Number.isFinite(a) && a < w.lo ? 0 : 1; };
  // The lanes' color for a phase (rad) and an amplitude (%), as [r, g, b] (0 to 255), and how full it is (s, 0 to 1):
  // (1 - s) x white + s x the hue of the phase's byte (lut: meta.json colormaps.phase_hue, 768 numbers).
  const phaseByte = (ph) => mod(Math.floor((ph + Math.PI) / (2 * Math.PI) * 256), 256);
  // (log: the log scale, s = log(amp / lo) / log(hi / lo); else (amp - lo) / (hi - lo); cut to 0..1)
  const fullness = (amp, lo, hi, log) => (!Number.isFinite(amp) ? 0 : log ? (amp > lo ? Math.min(1, Math.log(amp / lo) / Math.log(hi / lo)) : 0)
                                                                         : clip((amp - lo) / (hi - lo), 0, 1));
  const mapColor = (ph, s, lut) => { const o = 3 * phaseByte(ph); return [0, 1, 2].map((c) => Math.round(255 * (1 - s) + s * lut[o + c])); };
  const negative = (rgb) => rgb.map((v) => 255 - v);
  const hueLut = () => (typeof meta !== "undefined" && meta && meta.colormaps && meta.colormaps.phase_hue) || null;

  // the toy's made-up speed of sound for s semitones (0: no Doppler)
  const soundSpeed = (s) => (s > 0 ? VREF / (1 - Math.pow(2, -s / 12)) : 0);
  // What each of the two ears E (mm) hears of the emitter in state st: Doppler factor, level, distance d (mm), speed
  // toward the ear (mm/s), delay dl (s) and the rate it changes (seconds per second of recording). The delay is the
  // farther ear's extra distance over the ear separation times 0.66 ms; the nearer ear's is 0 (see the top).
  function earsOf(st, E, sep, c, itd) {
    const out = E.map((ear) => {
      const dx = ear[0] - st.px, dy = ear[1] - st.py, d = Math.hypot(dx, dy) || 1e-9, toward = (st.vx * dx + st.vy * dy) / d;
      return { fac: c > 0 ? 1 / (1 - clip(toward / c, -QMAX, QMAX)) : 1, lv: LEVEL / (1 + d / LEVEL_MM), d, toward, dl: 0, rate: 0 };
    });
    if (itd) {
      const k = ITD_S / Math.max(sep, 1e-6), near = out[0].d <= out[1].d ? out[0] : out[1];
      for (const e of out) { e.dl = Math.min(MAX_DELAY_S, (e.d - near.d) * k); e.rate = (near.toward - e.toward) * k; }
    }
    return out;
  }
  // grid points of a voice's settings: m x step of recording time, m counted as a whole number (stepping by adding, or
  // by flooring t / step again, can land on the same point twice in long recordings)
  const firstGrid = (t, step) => Math.floor(t / step + 1e-9) + 1;
  const earsMm = (s) => s.ears.map(([x, y]) => [x * W.mm, y * W.mm]);
  const sepMm = (s) => Math.hypot(s.ears[1][0] - s.ears[0][0], s.ears[1][1] - s.ears[0][1]) * W.mm;

  // ------------------------------------------------------------ the sound
  const organs = new WeakMap();
  function organ(ctx) {
    if (!organs.has(ctx)) organs.set(ctx, ctx.createPeriodicWave(new Float32Array(HARM.length), Float32Array.from(HARM)));
    return organs.get(ctx);
  }
  // ------------------------------------------------------------ SoundFont instruments (Matt, 2026-12-11: "SoundFont instruments")
  // The page's own instrument file (player.json soundfont, the one every lane of notes plays from), read here as samples
  // (spessasynth_core), so that each ear keeps its own delay, level and Doppler factor. A note of program p at MIDI note
  // n is played as the library's synthesizer plays it (its voice code, read 2026-12-11): every zone the preset gives
  // for (n, velocity), each its sample from start + startAddrsOffset(+coarse x 32768), looped between loopStart and
  // loopEnd (+ their offsets) when sampleModes is 1, 3 or 4, at rate 2^(pitchCorrection / 1200) x 2^((fineTune +
  // 100 coarseTune + (key - root key) scaleTuning) / 1200), root key overridingRootKey if set, else the sample's;
  // gain 10^(-initialAttenuation / 200); and the volume envelope: delay, attack (straight line up), hold, decay (straight
  // in dB, 100 dB in the decay time) to the sustain level, and at the note's end release (straight in dB, 100 dB in the
  // release time), times from timecents (2^(tc / 1200) s), hold and decay scaled by keyNumToVolEnvHold and ...Decay.
  // NOT RULED (mine): velocity 100; the envelope of a note's first zone for all its zones; sampleModes 3 (loop until
  // release) loops through the release too; no filter, no LFOs, no modulation envelope, no pan, no reverb or chorus
  // (the library's synthesizer has them); a new note at each crossing of a bar, the note before released there (the
  // organ glides on with no new attack); the voice's own 12 ms attack is not used (the instrument has its own).
  const VELOCITY = 100;
  let bank = null, bankLoading = null, GT = null;        // the instrument file, read once; GeneratorTypes
  const instruments = new Map();                         // program -> instrumentOf(program)
  async function loadBank() {
    if (bank) return bank;
    if (!bankLoading) bankLoading = (async () => {
      const core = await import("spessasynth_core");
      GT = core.GeneratorTypes;
      bank = core.SoundBankLoader.fromArrayBuffer(await Sonify.loadSoundFont());
      return bank;
    })().catch((err) => { bankLoading = null; throw err; });
    return bankLoading;
  }
  const tcToS = (tc) => Math.pow(2, tc / 1200);
  // Program p of bank 0 as the eight bars' notes: { program, name, notes: [{ zones: [...], env }] } (see above).
  async function instrumentOf(p) {
    const key = `${p}|${MIDI_OF.join(",")}`;            // (an instrument is read at the bars' notes of the scale)
    if (instruments.has(key)) return instruments.get(key);
    const b = await loadBank();
    const preset = b.presets.find((q) => q.program === p && q.bankMSB === 0 && q.bankLSB === 0 && !q.isGMGSDrum);
    if (!preset) throw new Error(`no instrument ${p} in bank 0 of the instrument file`);
    const notes = MIDI_OF.map((n) => {
      const vp = preset.getVoiceParameters(n, VELOCITY);
      if (!vp.length) throw new Error(`${preset.name} has no sound at note ${n}`);
      const zones = vp.map(({ sample, generators: g }) => {
        const sr = sample.sampleRate, len = sample.getAudioData().length;
        const key = g[GT.keyNum] > -1 ? g[GT.keyNum] : n, root = g[GT.overridingRootKey] > -1 ? g[GT.overridingRootKey] : sample.originalKey;
        const cents = g[GT.fineTune] + 100 * g[GT.coarseTune] + (key - root) * g[GT.scaleTuning];
        const start = clip(Math.trunc(g[GT.startAddrsOffset]) + Math.trunc(g[GT.startAddrsCoarseOffset]) * 32768, 0, len - 1);
        const end = clip(len + Math.trunc(g[GT.endAddrOffset]) + Math.trunc(g[GT.endAddrsCoarseOffset]) * 32768, 0, len);
        let ls = clip(sample.loopStart + Math.trunc(g[GT.startloopAddrsOffset]) + Math.trunc(g[GT.startloopAddrsCoarseOffset]) * 32768, 0, len);
        let le = clip(sample.loopEnd + Math.trunc(g[GT.endloopAddrsOffset]) + Math.trunc(g[GT.endloopAddrsCoarseOffset]) * 32768, 0, len);
        if (le < ls) [ls, le] = [le, ls];
        const mode = g[GT.sampleModes], loop = (mode === 1 || mode === 3 || mode === 4) && le - ls >= 1;
        return { sample, rate: Math.pow(2, sample.pitchCorrection / 1200) * Math.pow(2, cents / 1200), start: start / sr,
                 end: end / sr, loop, loopStart: ls / sr, loopEnd: le / sr, gain: Math.pow(10, -g[GT.initialAttenuation] / 200) };
      });
      const g = vp[0].generators;
      const env = { delay: tcToS(g[GT.delayVolEnv]), attack: tcToS(g[GT.attackVolEnv]),
                    hold: tcToS(g[GT.holdVolEnv] + (60 - n) * g[GT.keyNumToVolEnvHold]),
                    decay: tcToS(g[GT.decayVolEnv] + (60 - n) * g[GT.keyNumToVolEnvDecay]),
                    sustain: Math.pow(10, -Math.max(0, g[GT.sustainVolEnv]) / 200), release: tcToS(g[GT.releaseVolEnv]) };
      return { zones, env };
    });
    const inst = { program: p, name: preset.name, notes, midi: MIDI_OF.slice() };
    instruments.set(key, inst);
    return inst;
  }
  // a sample as an AudioBuffer of a context (made once per context)
  const buffers = new WeakMap();
  function bufferOf(ctx, sample) {
    if (!buffers.has(ctx)) buffers.set(ctx, new Map());
    const m = buffers.get(ctx);
    if (!m.has(sample)) {
      const d = sample.getAudioData(), buf = ctx.createBuffer(1, d.length, sample.sampleRate);
      buf.copyToChannel(d, 0);
      m.set(sample, buf);
    }
    return m.get(sample);
  }
  // the envelope's level at t seconds after the note's start (until its release)
  function envAt(e, t) {
    const t0 = e.delay, ta = t0 + e.attack, th = ta + e.hold, S = Math.max(e.sustain, 1e-5), td = th + e.decay * (-20 * Math.log10(S)) / 100;
    if (t <= t0) return 0;
    if (t <= ta) return (t - t0) / Math.max(e.attack, 1e-9);
    if (t <= th) return 1;
    if (t <= td) return Math.pow(S, (t - th) / (td - th));
    return S;
  }
  // One note into node `out` at audio time `when`: every zone's sample at its rate x fac. Returns the note.
  function startNote(ctx, out, note, fac, when) {
    const g = ctx.createGain(), e = note.env, t0 = when + e.delay, ta = t0 + e.attack, th = ta + e.hold;
    const S = Math.max(e.sustain, 1e-5), td = th + e.decay * (-20 * Math.log10(S)) / 100;
    g.gain.value = 0;
    g.gain.setValueAtTime(0, when); g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(1, ta); g.gain.setValueAtTime(1, th);
    if (S < 1) g.gain.exponentialRampToValueAtTime(S, td);
    g.connect(out);
    const srcs = note.zones.map((z) => {
      const src = ctx.createBufferSource(), zg = ctx.createGain();
      src.buffer = bufferOf(ctx, z.sample);
      src.playbackRate.setValueAtTime(z.rate * fac, when);
      if (z.loop) { src.loop = true; src.loopStart = z.loopStart; src.loopEnd = z.loopEnd; }
      zg.gain.value = z.gain;
      src.connect(zg); zg.connect(g);
      if (z.loop) src.start(when, z.start); else src.start(when, z.start, Math.max(1e-4, z.end - z.start));
      return { src, zg, rate: z.rate };
    });
    return { g, srcs, env: e, when, stopAt: Infinity };
  }
  // the note's release at audio time r (not before `now`): from its level then, 100 dB in its release time
  function releaseNote(nt, r) {
    const v = envAt(nt.env, r - nt.when), R = nt.env.release;
    nt.g.gain.cancelScheduledValues(r);
    nt.g.gain.setValueAtTime(v, r);
    nt.g.gain.setTargetAtTime(0, r, R / Math.log(1e5));
    nt.stopAt = r + R + 0.02;
    for (const q of nt.srcs) { try { q.src.stop(nt.stopAt); } catch (err) { /* already stopped */ } }
  }

  // A voice: the sound of one wave in one pass of a loop. Starts at audio time `start` with the wave as it is at
  // recording time ts. Each ear: oscillator -> envelope -> delay -> level -> its channel of the merger (the envelope
  // before the delay, so the farther ear's attack and release come later too).
  function startVoice(ctx, dest, w, ts, start, s) {
    const merger = ctx.createChannelMerger(2);
    merger.connect(dest);
    const ni = noteIndex(w, ts), es = earsOf(stateAt(w, ts), earsMm(s), sepMm(s), soundSpeed(s.dop), s.itd), gate = gateOf(w, ts);
    const f = es.map((e) => FR[w.notes[ni].bar] * e.fac);
    if (s.inst) {                                  // a SoundFont instrument: per ear, notes -> in -> delay -> level
      const ears = [0, 1].map((ch) => {
        const env = ctx.createGain(), dl = ctx.createDelay(MAX_DELAY_S), lv = ctx.createGain();
        env.gain.value = 0; env.gain.setValueAtTime(1, start);
        lv.gain.setValueAtTime(es[ch].lv * gate, start);
        dl.delayTime.setValueAtTime(es[ch].dl, start);
        env.connect(dl); dl.connect(lv); lv.connect(merger, 0, ch);
        const note = startNote(ctx, env, s.inst.notes[w.notes[ni].bar], es[ch].fac, start);
        return { env, dl, lv, note, notes: [note] };
      });
      return { w, ears, f, dl: es.map((e) => e.dl), last: start, start, until: ts, ni, done: false, stopAt: Infinity, inst: s.inst,
               nodes: [merger, ...ears.flatMap((e) => [e.env, e.dl, e.lv])] };
    }
    const ears = [0, 1].map((ch) => {
      const osc = ctx.createOscillator(), env = ctx.createGain(), dl = ctx.createDelay(MAX_DELAY_S), lv = ctx.createGain();
      osc.setPeriodicWave(organ(ctx));
      env.gain.value = 0;
      env.gain.setValueAtTime(0, start);
      env.gain.setTargetAtTime(1, start, ATTACK_S);
      osc.frequency.setValueAtTime(f[ch], start);
      lv.gain.setValueAtTime(es[ch].lv * gate, start);
      dl.delayTime.setValueAtTime(es[ch].dl, start);
      osc.connect(env); env.connect(dl); dl.connect(lv); lv.connect(merger, 0, ch);
      osc.start(start);
      return { osc, env, dl, lv };
    });
    ears[0].osc.onended = () => { for (const n of [merger, ...ears.flatMap((e) => [e.osc, e.env, e.dl, e.lv])]) n.disconnect(); };
    return { w, ears, f, dl: es.map((e) => e.dl), last: start, start, until: ts, ni, done: false, stopAt: Infinity };
  }
  // The voice's settings for recording times in (v.until, hi], each at its audio time at(t): a new note at each crossing
  // of a bar, and every GRID_S of listening the level (0 where the gate is shut) and delay (in straight lines between; a
  // delay changing by at most MAX_SLOPE s per s) and, with glide, the pitch.
  // Settings due at a time already past (handed over late, up to LATE_S) are given at `now` instead: the browser would
  // apply them all at once, and a delay jumping that way would click.
  function advance(v, hi, at, step, s, now) {
    const w = v.w, c = soundSpeed(s.dop), E = earsMm(s), sep = sepMm(s), times = [];
    for (let k = v.ni + 1; k < w.notes.length && w.notes[k].t <= hi; k++) if (w.notes[k].t > v.until) times.push([w.notes[k].t, k]);
    for (let m = firstGrid(v.until, step); m * step <= hi; m++) times.push([m * step, -1]);
    if (hi >= w.t1 && w.t1 > v.until) times.push([w.t1, -1]);
    times.sort((a, b) => a[0] - b[0]);
    for (const [t, k] of times) {
      const es = earsOf(stateAt(w, t), E, sep, c, s.itd), when = Math.max(at(t), now), gate = gateOf(w, t);
      if (k >= 0) v.ni = k;
      const room = MAX_SLOPE * Math.max(0, when - v.last);
      v.ears.forEach((ear, ch) => {
        const e = es[ch], f = FR[w.notes[v.ni].bar] * e.fac;      // a note keeps the bend of its start
        if (v.inst) {                                // a SoundFont instrument: a new note, the one before released
          if (k >= 0) {
            releaseNote(ear.note, when);
            ear.note = startNote(ear.env.context, ear.env, v.inst.notes[w.notes[v.ni].bar], e.fac, when);
            ear.notes.push(ear.note);
          } else if (s.glide) for (const q of ear.note.srcs) q.src.playbackRate.setTargetAtTime(q.rate * e.fac, when, GLIDE_S);
        } else if (k >= 0) ear.osc.frequency.setValueAtTime(f, when);
        else if (s.glide) ear.osc.frequency.setTargetAtTime(f, when, GLIDE_S);
        ear.lv.gain.linearRampToValueAtTime(e.lv * gate, when);
        v.dl[ch] = clip(e.dl, v.dl[ch] - room, v.dl[ch] + room);
        ear.dl.delayTime.linearRampToValueAtTime(v.dl[ch], when);
      });
      v.last = Math.max(v.last, when);
    }
    v.until = Math.max(v.until, hi);
  }
  function release(v, r) {
    if (v.done) return;
    v.done = true;
    if (v.inst) {                                  // a SoundFont instrument: its note's own release
      for (const e of v.ears) releaseNote(e.note, r);
      v.stopAt = Math.max(...v.ears.map((e) => e.note.stopAt));
      return;
    }
    v.stopAt = r + 10 * RELEASE_S;
    for (const e of v.ears) { e.env.gain.setTargetAtTime(0, r, RELEASE_S); e.osc.stop(v.stopAt); }
  }
  // at once (a new clock, a stall, or Stop): a 10 ms fade; a voice not yet begun stays silent. Also a voice already
  // released whose release or start is still ahead: its sound belongs to the old clock.
  function cut(v, now) {
    if (!v.ears || !(v.stopAt > now)) return;
    if (v.inst) {                                  // a SoundFont instrument: every note it has started stops
      for (const e of v.ears) {
        if (v.start > now) { e.env.gain.cancelScheduledValues(0); e.env.gain.setValueAtTime(0, now); }
        else { e.env.gain.cancelScheduledValues(now); e.env.gain.setTargetAtTime(0, now, 0.01); }
        for (const nt of e.notes) for (const q of nt.srcs) { try { q.src.stop(now + 0.08); } catch (err) { /* already stopped */ } }
      }
      v.done = true; v.stopAt = now + 0.08;
      return;
    }
    for (const e of v.ears) {
      if (v.start > now) { e.env.gain.cancelScheduledValues(0); e.env.gain.setValueAtTime(0, now); }
      else { e.env.gain.cancelScheduledValues(now); e.env.gain.setTargetAtTime(0, now, 0.01); }
      try { e.osc.stop(now + 0.08); } catch (err) { /* already stopped */ }
    }
    v.done = true; v.stopAt = now + 0.08;
  }

  // The source the player runs on its clock (visond_player.js addSource): what is due is handed over a little ahead, in
  // pieces of recording time, each in one pass of the loop. Pure in what it is given (the clock and the settings), so
  // the self-test runs it on an offline context.
  // a SoundFont voice's nodes taken out of the graph once its sound is over (the organ's: its oscillator's onended)
  const unhook = (v) => { for (const n of [...v.nodes, ...v.ears.flatMap((e) => e.notes.flatMap((nt) => [nt.g, ...nt.srcs.flatMap((q) => [q.src, q.zg])]))]) n.disconnect(); };
  // offline: a source played into an off-line render (Save clip's sound), all of it handed over before the render
  // starts; it unhooks nothing (a voice unhooked before the render would be silent in it, and the context goes when the
  // render is done)
  function makeSource(waves, settings, { offline = false } = {}) {
    let voices = new Map(), doneU = null, stale = [];     // stale: SoundFont voices cut, to unhook when their sound is over
    function piece(c, now, ta, tb, n, len, cuts) {
      const A = c.A, at = (t) => c.audioTime(A, t + n * len), step = GRID_S * A.speed, s = settings();
      const soonest = now + 0.005, tSoonest = A.tH + (soonest - A.aA) * A.speed - n * len;   // recording time at `soonest`
      for (const w of waves) {
        if (!(w.t0 < tb && w.t1 > ta)) continue;
        const key = w.i + ":" + n;
        let v = voices.get(key);
        const lo = Math.max(ta, w.t0), hi = Math.min(tb, w.t1);
        if (!v) {
          // at its time, or as soon as can be, with the wave as it is then; none if that is after its end (or the cut)
          const ts = Math.max(lo, tSoonest);
          if (ts >= w.t1 || (cuts && ts >= tb)) { voices.set(key, { done: true, stopAt: now }); continue; }
          v = startVoice(c.ctx, c.dest, w, ts, Math.max(at(ts), soonest), s);
          voices.set(key, v);
        }
        if (v.done) continue;
        advance(v, hi, at, step, s, now);
        if (hi >= w.t1) release(v, Math.max(at(w.t1), v.start, now));
        else if (cuts) release(v, Math.max(at(tb), v.start, now));   // the loop's end cuts it
      }
    }
    // hands over recording time [u0, u1) of the unwrapped clock, split where a loop repeats
    function span(c, now, u0, u1) {
      const lp = c.loop;
      for (let u = u0, guard = 0; u < u1 && guard < 10000; guard++) {
        if (!lp) { piece(c, now, u, u1, 0, 0, false); return; }
        const len = lp.b - lp.a;
        let n = c.passOf(lp, u), passEnd = lp.a + (n + 1) * len;
        if (passEnd <= u) { n++; passEnd += len; }
        const end = Math.min(u1, passEnd), ta = u - n * len;
        piece(c, now, ta, ta + (end - u), n, len, end === passEnd);
        u = end;
      }
    }
    const cutAll = (now) => { for (const v of voices.values()) { cut(v, now); if (v.inst && v.ears) stale.push(v); } voices = new Map(); };
    return {
      reset(c, now = c.ctx.currentTime) { cutAll(now); doneU = c.A.tH; },
      end(ctx, now = ctx.currentTime) { cutAll(now); doneU = null; },
      schedule(c, now) {
        if (doneU === null) doneU = c.A.tH;
        const uNow = c.dataTime(c.A, now);
        if (doneU < uNow - LATE_S * c.A.speed) { cutAll(now); doneU = uNow; }     // a stall: go on from the present
        const uH = c.dataTime(c.A, now + c.look);
        if (uH > doneU) { span(c, now, doneU, uH); doneU = uH; }
        for (const [key, v] of voices) if (v.done && v.stopAt < now - 1) { if (v.inst && !offline) unhook(v); voices.delete(key); }
        if (!offline) stale = stale.filter((v) => (v.stopAt < now - 1 ? (unhook(v), false) : true));
      },
      skipTo: (t, speed, lead, ahead = 0) => (settings().skip ? skipTarget(waves, t, speed, lead, ahead) : null),
      status() { let k = 0; for (const v of voices.values()) if (!v.done) k++; return k ? ` · ${k} wave${k > 1 ? "s" : ""} sounding` : ""; },
      toHash,
      get voices() { return voices; },
    };
  }
  // Skipping stretches with no wave: the time to go on from, or null. At time t of the line (no wave sounding), once
  // 0.6 s of listening has passed since the last wave ended (counting the `lead` the player takes to start), the next
  // wave's start; none before the first wave either. Null while a wave sounds, after the last, or when the next wave is
  // within what has been handed over already (`ahead`: listening seconds past the line) plus the lead.
  function skipTarget(waves, t, speed, lead, ahead = 0) {
    let prev = -Infinity, next = Infinity;
    for (const w of waves) {
      if (w.t0 <= t && t < w.t1) return null;
      if (w.t1 <= t) prev = Math.max(prev, w.t1);
      if (w.t0 > t) next = Math.min(next, w.t0);
    }
    if (next === Infinity) return null;
    if ((t - prev) / speed + lead < GAP_S) return null;
    if ((next - t) / speed <= ahead + lead + 0.02) return null;
    return next;
  }

  // ------------------------------------------------------------ the drawing over the movie
  // Camera pixel (x, y), counted from 1, to stage CSS px: pixel x covers x - 1 to x of the picture's width.
  const toScreen = (R, x, y) => [R.x + (x - 0.5) * R.scale, R.y + (y - 0.5) * R.scale];
  const fromScreen = (R, X, Y) => [(X - R.x) / R.scale + 0.5, (Y - R.y) / R.scale + 0.5];
  // the time the drawing shows: the playhead while playing, else the frame the movie shows
  const shownTime = () => (Sonify.playing ? Sonify.headT : VideoPanel.shownT);
  const activeAt = (t) => (t === null || t === undefined ? [] : W.waves.filter((w) => w.t0 <= t && t <= w.t1));

  // the canvas covers the whole video panel (the picture and the white beside it, where a bar's name may fall)
  const panelBox = () => ({ x: 0, y: layout.videoY, w: layout.sw, h: layout.videoH });
  function placeCanvas(B) {
    const dpr = window.devicePixelRatio || 1;
    Object.assign(cv.style, { left: B.x + "px", top: B.y + "px", width: B.w + "px", height: B.h + "px", display: set.draw ? "block" : "none" });
    const w = Math.round(B.w * dpr), h = Math.round(B.h * dpr);
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    return dpr;
  }
  // The wheel of the lanes' colors for the picture R, at its top right: centre (x, y) and radius r in stage CSS px.
  function wheelBox(R) {
    const side = Math.min(R.w, R.h), r = clip(0.11 * side, 16, 64), m = Math.max(6, 0.03 * side);
    return { x: R.x + R.w - m - r, y: R.y + m + r, r };
  }
  // The key beside the wheel (Matt, 2026-12-11: "put another circle next to the color wheel that names the axes. i.r.,
  // r=amplitude, theta = phase"): a circle the wheel's size just left of it (NOT RULED, mine: the place, a gap of a third
  // of the radius (at least 6 px), a white fill so its words read over the movie, the radius drawn to phase 0 and the arc
  // going counterclockwise, as phase rises in the wheel)
  function keyBox(R) {
    const Wb = wheelBox(R), gap = Math.max(6, Wb.r / 3);
    return { x: Wb.x - 2 * Wb.r - gap, y: Wb.y, r: Wb.r };
  }
  const KEY_WORDS = ["r = amplitude", "θ = phase"];
  function drawKey(K) {
    const r = K.r, fs = clip(Math.round(0.25 * r), 8, 13), ink = "#222";
    g.save();
    g.beginPath(); g.arc(K.x, K.y, r, 0, 2 * Math.PI); g.fillStyle = "rgba(255,255,255,0.92)"; g.fill();
    g.lineWidth = 1; g.strokeStyle = "rgba(0,0,0,0.35)"; g.stroke();
    g.strokeStyle = ink; g.fillStyle = ink; g.lineWidth = 1.5; g.lineCap = "round";
    const head = (x, y, ang) => {                                  // an arrowhead at (x, y) pointing along ang
      const h = Math.max(4, 0.12 * r);
      g.beginPath(); g.moveTo(x, y);
      g.lineTo(x - h * Math.cos(ang - 0.45), y - h * Math.sin(ang - 0.45));
      g.lineTo(x - h * Math.cos(ang + 0.45), y - h * Math.sin(ang + 0.45)); g.closePath(); g.fill();
    };
    g.beginPath(); g.moveTo(K.x, K.y); g.lineTo(K.x + 0.9 * r, K.y); g.stroke();          // r: centre to rim, phase 0
    head(K.x + 0.9 * r, K.y, 0);
    const ra = 0.6 * r, end = -100 * Math.PI / 180;                                         // θ: counterclockwise on screen
    g.beginPath(); g.arc(K.x, K.y, ra, -0.12, end, true); g.stroke();
    head(K.x + ra * Math.cos(end), K.y + ra * Math.sin(end), end - Math.PI / 2);
    g.font = `${fs}px system-ui, sans-serif`; g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText(KEY_WORDS[0], K.x, K.y + 0.4 * r);
    g.fillText(KEY_WORDS[1], K.x - 0.05 * r, K.y - 0.22 * r);
    g.restore();
  }
  // where phase ph and fullness s sit in the wheel B (phase 0 at the right, rising counterclockwise; s from the centre)
  const wheelAt = (B, ph, s) => [B.x + s * B.r * Math.cos(ph), B.y - s * B.r * Math.sin(ph)];
  // the wheel as a canvas of its own, 2r x dpr device px square: each pixel's color from its angle and distance
  function wheelCanvas(r, dpr, lut) {
    const n = Math.max(2, Math.round(2 * r * dpr)), key = [n, dpr, lut.length].join(",");
    if (wheelCache && wheelCache.key === key) return wheelCache.cv;
    const c = document.createElement("canvas"); c.width = n; c.height = n;
    const cx = c.getContext("2d"), id = cx.createImageData(n, n), px = id.data, half = n / 2;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const dx = i + 0.5 - half, dy = j + 0.5 - half, rho = Math.hypot(dx, dy) / half;
      if (rho > 1) continue;
      const rgb = mapColor(Math.atan2(-dy, dx), rho, lut), o = (j * n + i) * 4;
      px[o] = rgb[0]; px[o + 1] = rgb[1]; px[o + 2] = rgb[2]; px[o + 3] = 255;
    }
    cx.putImageData(id, 0, 0);
    wheelCache = { key, cv: c };
    return c;
  }
  // The dot of each wave sounding at time t: its place on the picture R, its phase and fullness, and its color.
  function dotsAt(R, t, lut) {
    return activeAt(t).map((w) => {
      const st = stateAt(w, t), em = emitterAt(w, t), s = fullness(em.amp, W.lo, W.hi, W.log);
      const [X, Y] = toScreen(R, st.px / W.mm, st.py / W.mm);
      return { w, X, Y, ph: em.ph, amp: em.amp, s, color: negative(lut ? mapColor(Number.isFinite(em.ph) ? em.ph : 0, s, lut) : [255, 255, 255]) };
    });
  }
  // (t: a time to draw instead of the one shown, for the self-test)
  function draw(tAt = undefined) {
    const R = VideoPanel.pictureRect();
    const t = tAt === undefined ? shownTime() : tAt;
    syncLoopBox();
    if (!R) { if (cv) cv.style.display = "none"; drawnKey = ""; return; }
    const key = [R.x, R.y, R.w, R.h, layout.sw, t, set.draw, window.devicePixelRatio].join(",");
    if (key === drawnKey) return;
    drawnKey = key;
    const B = panelBox(), dpr = placeCanvas(B);
    g.setTransform(dpr, 0, 0, dpr, -B.x * dpr, -B.y * dpr);       // draw in stage CSS px
    g.clearRect(B.x, B.y, B.w, B.h);
    if (!set.draw) return;
    const lut = hueLut(), dots = dotsAt(R, t, lut), css = (c) => `rgb(${c[0]},${c[1]},${c[2]})`;
    for (const d of dots) { g.beginPath(); g.arc(d.X, d.Y, DOT_PX, 0, 2 * Math.PI); g.fillStyle = css(d.color); g.fill(); }
    if (!lut) return;
    const Wb = wheelBox(R);
    g.imageSmoothingEnabled = false;
    g.drawImage(wheelCanvas(Wb.r, dpr, lut), Wb.x - Wb.r, Wb.y - Wb.r, 2 * Wb.r, 2 * Wb.r);
    g.beginPath(); g.arc(Wb.x, Wb.y, Wb.r + 0.5, 0, 2 * Math.PI); g.lineWidth = 1; g.strokeStyle = "rgba(0,0,0,0.35)"; g.stroke();
    drawKey(keyBox(R));
    for (const d of dots) {
      if (!Number.isFinite(d.ph) || !Number.isFinite(d.amp)) continue;
      const [X, Y] = wheelAt(Wb, d.ph, d.s);
      g.beginPath(); g.arc(X, Y, DOT_PX, 0, 2 * Math.PI); g.fillStyle = css(d.color); g.fill();
    }
  }
  function loop() { draw(); requestAnimationFrame(loop); }

  // ------------------------------------------------------------ looping one wave
  // The wave on the screen: the one sounding at the time the drawing shows, else the next to start, else the last.
  function waveOnScreen(t = shownTime() ?? 0.5 * (state.t0 + state.t1)) {
    return W.waves.find((w) => w.t0 <= t && t <= w.t1) || W.waves.find((w) => w.t0 > t) || W.waves[W.waves.length - 1] || null;
  }
  // its loop: half a frame before its first frame to half a frame after its last, as the Waves lane draws it
  const waveLoop = (w) => ({ a: w.t0 - W.dt / 2, b: w.t1 + W.dt / 2 });
  function syncLoopBox() {
    if (!ui) return;
    const lp = Sonify.loop;
    if (loopWave && !(lp && Math.abs(lp.a - loopWave.a) < 1e-9 && Math.abs(lp.b - loopWave.b) < 1e-9)) loopWave = null;
    if (ui.loop.checked !== !!loopWave) ui.loop.checked = !!loopWave;
  }

  // ------------------------------------------------------------ settings, the address
  function toHash(p) {
    p.set("wdop", set.dop); p.set("witd", +set.itd); p.set("wglide", +set.glide); p.set("wskip", +set.skip); p.set("wdraw", +set.draw);
    p.set("wprog", set.prog); p.set("wscale", set.scale);
  }
  function fromHash(p) {
    const d = parseFloat(p.get("wdop"));
    if (d >= 0 && d <= 6) set.dop = d;
    for (const k of ["itd", "glide", "skip", "draw"]) if (p.has("w" + k)) set[k] = p.get("w" + k) === "1";
    const pg = parseInt(p.get("wprog"), 10);
    if (Number.isInteger(pg) && pg >= -1 && pg <= 127) set.prog = pg;
    const sc = p.get("wscale");
    if (sc && VISOND.ladders && Object.hasOwn(VISOND.ladders, sc)) set.scale = sc;
  }
  // the scale for the bars' notes; the instrument, if one is used, is read again at the new notes
  async function useScale(name, say = () => {}) {
    set.scale = name; setNotes(name);
    if (set.prog >= 0) await useProgram(set.prog, say);
  }
  // the instrument for set.prog: the organ (no instrument) at -1, else read from the instrument file (once), then used by
  // every wave that starts after it is ready
  async function useProgram(p, say = () => {}) {
    if (p < 0 || !VISOND.soundfont) { set.prog = -1; set.inst = null; say(""); return; }
    say("reading the instrument file…");
    try { const inst = await instrumentOf(p); set.prog = p; set.inst = inst; say(""); }
    catch (err) { console.error(err); set.prog = -1; set.inst = null; say(`could not read the instrument (the organ plays): ${err.message}`); }
  }
  function showNow() {
    if (!ui) return;
    ui.dopText.textContent = set.dop ? `${set.dop}` : "off";
    ui.now.textContent = `Ears fixed, ${sepMm(set).toFixed(2)} mm apart, either side of the middle of the waves' centres. ` +
      `${W.waves.length} waves sound` + (W.silent.length ? `; ${W.silent.length} cannot (too few frames with a rim angle)` : "") +
      (Number.isFinite(W.lo) ? `; each is silent while its emitter's amplitude is under ${W.lo.toFixed(3)} %` : "") + "." +
      ` The bars play ${NAMES.join(" ")}.`;
  }
  function settingsUI() {
    const panel = document.getElementById("vsound");
    if (!panel) return;
    const head = document.createElement("b"); head.textContent = "Waves"; panel.appendChild(head);
    const row = (label, ...els) => {
      const r = document.createElement("div"); r.className = "vrow";
      const l = document.createElement("span"); l.textContent = label; r.appendChild(l);
      els.forEach((e) => r.appendChild(e)); panel.appendChild(r); return r;
    };
    const box = (key, title) => {
      const c = document.createElement("input"); c.type = "checkbox"; c.checked = !!set[key]; c.title = title;
      c.addEventListener("change", () => { set[key] = c.checked; c.blur(); drawnKey = ""; showNow(); scheduleHash(); });
      return c;
    };
    ui = {};
    const dop = document.createElement("input");
    Object.assign(dop, { type: "range", min: 0, max: 6, step: 0.5, value: set.dop,
                         title: "Semitones of bend for an emitter coming toward an ear at 32 mm/s (0: no Doppler)" });
    ui.dopText = document.createElement("span"); ui.dopText.style.flex = "0 0 28px";
    dop.addEventListener("input", () => { set.dop = +dop.value; showNow(); scheduleHash(); });
    dop.addEventListener("change", () => dop.blur());
    row("Doppler (semitones at 32 mm/s)", dop, ui.dopText);
    // the instrument (Matt, 2026-12-11: "SoundFont instruments"): the organ, or any of the page's instrument file's
    const instSel = document.createElement("select");
    instSel.title = "The waves' instrument: the organ (synthesized, glides from note to note) or one of the page's instruments (each note starts afresh)";
    const opt = (v, text) => { const o = document.createElement("option"); o.value = v; o.textContent = text; instSel.appendChild(o); };
    opt(-1, "Organ (synthesized)");
    if (VISOND.soundfont && VISOND.soundfont.presets) for (const [pg, name] of VISOND.soundfont.presets) opt(pg, name);
    instSel.value = String(set.prog);
    instSel.style.cssText = "flex:1 1 auto;min-width:0";
    ui.instText = document.createElement("span"); ui.instText.style.cssText = "flex:0 0 auto;font-size:12px";   // (a row's spans are 138 px wide)
    instSel.addEventListener("change", async () => {
      instSel.blur(); instSel.disabled = true;
      await useProgram(+instSel.value, (t) => { ui.instText.textContent = t; });
      instSel.value = String(set.prog); instSel.disabled = false; scheduleHash();
    });
    ui.inst = instSel;
    row("Instrument", instSel, ui.instText);
    if (VISOND.ladders) {           // the scale (see the header)
      const scSel = document.createElement("select");
      scSel.title = "The eight bars' notes: eight steps of this scale in C, from the first of its notes at or above C4";
      for (const name of Object.keys(VISOND.ladders)) { const o = document.createElement("option"); o.value = name; o.textContent = name; scSel.appendChild(o); }
      scSel.value = set.scale;
      scSel.style.cssText = "flex:1 1 auto;min-width:0";
      scSel.addEventListener("change", async () => {
        scSel.blur(); scSel.disabled = true;
        await useScale(scSel.value, (t) => { ui.instText.textContent = t; });
        scSel.disabled = false; showNow(); scheduleHash();
      });
      ui.scale = scSel;
      row("Scale", scSel);
    }
    row("Time difference between the ears", box("itd", "The farther ear hears the emitter later by (its extra distance) / (ear separation) × 0.66 ms"));
    row("Pitch glides while a note holds", box("glide", "Off: a note keeps the Doppler bend of the moment it started"));
    row("Skip stretches with no wave", box("skip", "After 0.6 s of silence, go on from the next wave (not while a loop is set)"));
    ui.loop = document.createElement("input"); ui.loop.type = "checkbox";
    ui.loop.title = "Repeat the wave on the screen (the one sounding, else the next); Shift + click on the lanes also ends a loop";
    ui.loop.addEventListener("change", () => {
      ui.loop.blur();
      const w = ui.loop.checked ? waveOnScreen() : null;
      if (w) {         // the loop as the player keeps it (cut to the session's ends)
        const lp = waveLoop(w); Sonify.setLoop(lp.a, lp.b); loopWave = Sonify.loop ? { a: Sonify.loop.a, b: Sonify.loop.b } : null;
      } else if (loopWave) { loopWave = null; Sonify.clearLoop(); }
      syncLoopBox();
    });
    row("Loop the wave on the screen", ui.loop);
    row("Drawing over the movie", box("draw", "A dot at each sounding wave's emitter, in the negative of the lanes' color there, and the wheel of the lanes' colors"));
    ui.now = document.createElement("div"); ui.now.style.cssText = "margin-top:4px;font-size:12px"; panel.appendChild(ui.now);
    showNow();
    // Marks at the bottom (Matt, 2026-12-11: "put marks on the bottom"): the player's Drums heading, which holds the
    // Marks drum, and its rows go after the waves' settings
    const drums = [...panel.children].find((el) => el.tagName === "B" && el.textContent === "Drums");
    if (drums) {
      const part = [drums];
      for (let el = drums.nextElementSibling; el && el.tagName !== "B"; el = el.nextElementSibling) part.push(el);
      panel.append(...part);
    }
  }

  async function setup() {
    const r = await getFile(DATA + VISOND.spiral_sound.file);
    if (!r.ok) throw new Error(`${VISOND.spiral_sound.file}: HTTP ${r.status}`);
    raw = await r.json();
    W = prepare(raw);
    set.ears = VISOND.spiral_sound.ears_px.map((e) => e.slice());
    fromHash(new URLSearchParams(location.hash.slice(1)));
    setNotes(set.scale);
    const stage = document.getElementById("stage");
    cv = document.createElement("canvas"); cv.id = "wavecv";
    Object.assign(cv.style, { position: "absolute", pointerEvents: "none", display: "none" });
    stage.appendChild(cv);
    g = cv.getContext("2d");
    src = makeSource(W.waves, () => ({ ...set }));
    src.copy = () => makeSource(W.waves, () => ({ ...set }), { offline: true });     // Save clip's sound: a copy of its own, off line
    Sonify.addSource(src);
    // Save clip puts the dot, the wheel and the key over each frame, drawn for the frame's time (Matt, 2026-12-11: "it's
    // saving out without the lookup table & the dot")
    if (typeof Clip !== "undefined" && Clip.addLayer) Clip.addLayer((t) => {
      if (!set.draw || !cv) return null;
      draw(t);
      if (cv.style.display === "none") return null;
      const B = panelBox();
      return { canvas: cv, x: B.x, y: B.y, w: B.w, h: B.h };
    });
    settingsUI();
    if (set.prog >= 0) useProgram(set.prog, (t) => { if (ui && ui.instText) ui.instText.textContent = t; });   // (from the address)
    const btn = document.getElementById("sonify");
    if (btn) btn.title = "Play: the picture scrolls under a line and each wave sounds (S or space)";
    requestAnimationFrame(loop);
  }

  // ------------------------------------------------------------ self-test (?wavesoundtest=1)
  // Plays nothing aloud: the sound is rendered into memory.
  async function test() {
    const checks = [], ok = (name, pass, detail = "") => checks.push({ name, pass: !!pass, detail: typeof detail === "string" ? detail : JSON.stringify(detail) });
    const P = Sonify.debug, mm = W.mm, dt = 1 / 35, f = 5, om = 2 * Math.PI * f, th0 = 1.0, T0 = 10;
    const vid = VideoPanel.element;
    for (let i = 0; i < 100 && vid && vid.readyState < 1; i++) await new Promise((r) => setTimeout(r, 50));
    const planted = (rows) => prepare({ pix_mm: mm, dt, image_size: [560, 560],
      waves: [{ id: 1, direction: 1, frames: rows.map((_, k) => k + 1), rows }] }).waves[0];
    // planted waves: centre (100, 120) px, radius 50 px, 6 frames of 1/35 s; PW turns at -2 pi 5 rad/s (as the data's
    // d = +1 waves), UP at +2 pi 4 rad/s; DRIFT turns like PW while its centre moves and its radius changes
    const PW = planted(Array.from({ length: 6 }, (_, k) => [T0 + k * dt, 100, 120, 50, th0 - om * k * dt]));
    const UP = planted(Array.from({ length: 6 }, (_, k) => [T0 + k * dt, 100, 120, 50, -0.3 + 2 * Math.PI * 4 * k * dt]));
    const DRIFT = planted(Array.from({ length: 6 }, (_, k) => [T0 + k * dt, 100 + 9 * k, 120 - 4 * k * k, 50 + (k % 2 ? 20 : 0), th0 - om * k * dt]));
    // a planted wave with the emitter's phase and amplitude (rows of 7) and a gate at lo
    const plantedG = (rows, lo, hi) => prepare({ pix_mm: mm, dt, image_size: [560, 560], amp_lo: lo, amp_hi: hi,
      waves: [{ id: 1, direction: 1, frames: rows.map((_, k) => k + 1), rows }] }).waves[0];
    // the gate's smoothing worked out another way: by frame numbers, each row with the rows one frame before and after
    const byFrames = (frames, amps) => frames.map((f) => {
      const near = amps.filter((a, j) => Math.abs(frames[j] - f) <= 1 && a !== null && Number.isFinite(a));
      return near.length ? near.reduce((x, y) => x + y, 0) / near.length : NaN;
    });
    // where the straight line through (t, a) crosses lo going down and coming back up: [[down, up], ...]
    const crossings = (t, a, lo) => {
      const out = []; let down = null;
      for (let k = 0; k + 1 < t.length; k++) {
        if ((a[k] < lo) === (a[k + 1] < lo)) continue;
        const tc = t[k] + (lo - a[k]) / (a[k + 1] - a[k]) * (t[k + 1] - t[k]);
        if (a[k + 1] < lo) down = tc; else { out.push([down, tc]); down = null; }
      }
      return out;
    };

    // ---- the notes
    // the bar sounding at each time, worked out another way: the rim angle sampled every 1/4000 of a segment, a crossing
    // wherever floor(angle / 45 degrees) changes (going up, the new floor; going down, one above the new floor)
    const denseBars = (w) => {
      const out = [];
      const up0 = w.th[1] >= w.th[0];
      let bar = up0 ? Math.floor(w.th[0] / STEP + 1e-9) : Math.ceil(w.th[0] / STEP - 1e-9), prev = w.th[0];
      for (let i = 0; i + 1 < w.t.length; i++) for (let j = 1; j <= 4000; j++) {
        const t = w.t[i] + (w.t[i + 1] - w.t[i]) * j / 4000, th = w.th[i] + (w.th[i + 1] - w.th[i]) * j / 4000;
        const a = Math.floor(prev / STEP), b = Math.floor(th / STEP);
        if (b > a) bar = b; else if (b < a) bar = b + 1;
        prev = th;
        out.push([t, mod(bar, NB)]);
      }
      return out;
    };
    const notesAgree = (w) => {
      let bad = 0, n = 0;
      for (const [t, bar] of denseBars(w)) {
        if (w.notes.some((x) => Math.abs(x.t - t) < 1e-6)) continue;        // (at a crossing itself either is right)
        n++; if (w.notes[noteIndex(w, t)].bar !== bar) bad++;
      }
      return { n, bad };
    };
    {
      const thEnd = th0 - om * 5 * dt, want = [{ t: T0, bar: mod(Math.ceil(th0 / STEP), NB) }];
      for (let k = Math.ceil(th0 / STEP) - 1; k * STEP >= thEnd; k--) want.push({ t: T0 + (th0 - k * STEP) / om, bar: mod(k, NB) });
      const err = Math.max(...want.map((x, i) => (PW.notes[i] ? Math.abs(PW.notes[i].t - x.t) : Infinity)));
      ok("a planted wave turning down at 5 Hz: a note at its start (the bar last passed) and at each crossing of a bar, at the time the rim angle reaches it",
         PW.notes.length === want.length && err < 1e-9 && want.every((x, i) => PW.notes[i].bar === x.bar),
         { notes: PW.notes.map((x) => [+(x.t - T0).toFixed(5), NAMES[x.bar]]), worstTimeError: err });
    }
    {
      const om4 = 2 * Math.PI * 4, thEnd = -0.3 + om4 * 5 * dt, want = [{ t: T0, bar: mod(Math.floor(-0.3 / STEP), NB) }];
      for (let k = Math.floor(-0.3 / STEP) + 1; k * STEP <= thEnd; k++) want.push({ t: T0 + (k * STEP + 0.3) / om4, bar: mod(k, NB) });
      const err = Math.max(...want.map((x, i) => (UP.notes[i] ? Math.abs(UP.notes[i].t - x.t) : Infinity)));
      ok("a planted wave turning up at 4 Hz: the same, going up the bars",
         UP.notes.length === want.length && err < 1e-9 && want.every((x, i) => UP.notes[i].bar === x.bar),
         { notes: UP.notes.map((x) => [+(x.t - T0).toFixed(5), NAMES[x.bar]]), worstTimeError: err });
    }
    {
      let n = 0, bad = 0, up = 0, both = 0;
      for (const w of [...W.waves, PW, UP, DRIFT]) {
        const r = notesAgree(w); n += r.n; bad += r.bad;
        const steps = w.th.slice(1).map((x, i) => x - w.th[i]);
        if (steps.some((x) => x > 0)) up++;
        if (steps.some((x) => x > 0) && steps.some((x) => x < 0)) both++;
      }
      ok(`every wave of this session (${W.waves.length}, ${up} with a step up, ${both} turning both ways) and the planted ones: the note sounding agrees with the rim angle sampled finely`,
         n > 100000 && bad === 0, { timesCompared: n, disagree: bad });
    }

    // ---- where the emitter is and how it moves
    {
      let pos = 0, vel = 0, n = 0;
      for (const w of [...W.waves, PW, UP, DRIFT]) {
        w.t.forEach((t, i) => { const s = stateAt(w, t); pos = Math.max(pos, Math.hypot(s.px - (w.x[i] + w.r[i] * Math.cos(w.th[i])), s.py - (w.y[i] + w.r[i] * Math.sin(w.th[i])))); });
        for (let i = 0; i + 1 < w.t.length; i++) for (const fr of [0.25, 0.5, 0.75]) {
          const t = w.t[i] + fr * (w.t[i + 1] - w.t[i]), h = 1e-6 * (w.t[i + 1] - w.t[i]);
          const a = stateAt(w, t - h), b = stateAt(w, t + h), s = stateAt(w, t);
          const fdx = (b.px - a.px) / (2 * h), fdy = (b.py - a.py) / (2 * h);
          vel = Math.max(vel, Math.hypot(s.vx - fdx, s.vy - fdy) / Math.max(1, Math.hypot(fdx, fdy))); n++;
        }
      }
      ok("the emitter: on the rim at each row's rim angle, and its velocity is the rate of change of its place (the centre drifting, the radius changing, every wave of this session and the planted ones)",
         pos < 1e-9 && vel < 1e-5 && n > 1000, { worstPosition_mm: pos, worstVelocityRelative: vel, timesCompared: n });
    }

    // ---- the ears
    {
      const st = { px: 0, py: 0, vx: 32, vy: 0 }, c3 = soundSpeed(3);
      const [toward, away] = earsOf(st, [[5, 0], [-5, 0]], 10, c3, false), [side] = earsOf(st, [[0, 2], [0, -2]], 4, c3, false);
      ok("Doppler: an emitter coming at 32 mm/s is 3 semitones higher at 3 semitones; going away, 1 / (1 + q); across, none",
         Math.abs(toward.fac - Math.pow(2, 3 / 12)) < 1e-12 && Math.abs(away.fac - 1 / (2 - Math.pow(2, -3 / 12))) < 1e-12 && Math.abs(side.fac - 1) < 1e-12,
         { toward: toward.fac, away: away.fac, across: side.fac });
      const st2 = { px: 0, py: 0, vx: 0, vy: 10 }, [e2, e3] = earsOf(st2, [[0, 2], [0, -3]], 1, 0, true);
      ok("level 0.3 / (1 + d / 2 mm); delay: none at the nearer ear, (d_far - d_near) / separation x 0.66 ms at the farther, changing at (speed toward the nearer - toward the farther) / separation x 0.66 ms",
         Math.abs(e2.lv - 0.15) < 1e-12 && Math.abs(e3.lv - 0.12) < 1e-12 && e2.dl === 0 && Math.abs(e3.dl - 0.00066) < 1e-12 &&
         e2.rate === 0 && Math.abs(e3.rate - (10 - -10) * 0.00066) < 1e-12,
         { levels: [e2.lv, e3.lv], delays: [e2.dl, e3.dl], rates: [e2.rate, e3.rate] });
      const [n2, n3] = earsOf(st2, [[0, 2], [0, -3]], 1, 0, false);
      ok("with the time difference switched off, neither ear has a delay", n2.dl === 0 && n3.dl === 0 && n2.rate === 0 && n3.rate === 0,
         { delays: [n2.dl, n3.dl] });
      const fast = { px: 0, py: 0, vx: 200, vy: 0 }, [fT, fA] = earsOf(fast, [[5, 0], [-5, 0]], 10, c3, false);
      ok("Doppler is cut at q = +-0.5: an emitter at 200 mm/s against c = 201 mm/s gives 2 coming and 1/1.5 going",
         Math.abs(fT.fac - 2) < 1e-12 && Math.abs(fA.fac - 1 / 1.5) < 1e-12, { toward: fT.fac, away: fA.fac });
    }
    {
      const want = [261.63, 293.66, 329.63, 349.23, 392, 440, 493.88, 523.25], d = scaleNotes("Ionian (Major)"), fd = d.map(hz);
      const pm = scaleNotes(DEF.scale);
      ok("the bars: by default Pentatonic Minor in C from C4 (C4 D#4 F4 G4 A#4 C5 D#5 F5); Ionian (Major) gives the handoff's C4 to C5, 261.63 to 523.25 Hz (equal temperament, within 0.01 Hz); bar k at k x 45 degrees",
         DEF.scale === "Pentatonic Minor" && pm.join(" ") === "60 63 65 67 70 72 75 77" && pm.map(noteName).join(" ") === "C4 D#4 F4 G4 A#4 C5 D#5 F5" &&
         d.join(" ") === "60 62 64 65 67 69 71 72" && fd.every((f, i) => Math.abs(f - want[i]) < 0.01) &&
         d.map(noteName).join(" ") === "C4 D4 E4 F4 G4 A4 B4 C5" && Math.abs(STEP - Math.PI / 4) < 1e-15,
         { byDefault: pm.map(noteName), major: d.map(noteName), majorHz: fd.map((f) => +f.toFixed(3)) });
    }
    {
      // every scale of the menu: eight consecutive notes of its ladder in C, the first the lowest at or above C4
      const names = Object.keys(VISOND.ladders || {}), bad = [];
      for (const name of names) {
        const lad = VISOND.ladders[name].C, n = scaleNotes(name), i = lad.indexOf(n[0]);
        if (!(n.length === 8 && i >= 0 && n.every((m, k) => lad[i + k] === m) && n[0] >= LOWEST && (i === 0 || lad[i - 1] < LOWEST))) bad.push(name);
      }
      const q = new URLSearchParams(), keep = set.scale;
      set.scale = "Pentatonic Major"; toHash(q); set.scale = DEF.scale; fromHash(q); const back = set.scale; set.scale = keep;
      const opts = ui && ui.scale ? [...ui.scale.options].map((o) => o.value) : [];
      ok(`Scale: each of the page's ${names.length} scales gives eight consecutive notes of it in C from the first at or above C4; the menu lists them all; the address keeps the choice`,
         names.length > 1 && !bad.length && opts.join("|") === names.join("|") && back === "Pentatonic Major" &&
         scaleNotes("Pentatonic Major").map(noteName).join(" ") === "C4 D4 E4 G4 A4 C5 D5 E5",
         { scales: names.length, bad, inMenu: opts.length, fromAddress: back, pentatonicMajor: scaleNotes("Pentatonic Major").map(noteName) });
    }
    {
      // Sound settings: Scale just under Instrument; the Drums heading (the Marks drum) and its rows last, after Waves
      const kids = [...document.getElementById("vsound").children], heads = kids.filter((el) => el.tagName === "B").map((b) => b.textContent);
      const rows = kids.filter((el) => el.classList && el.classList.contains("vrow"));
      const at = (label) => rows.findIndex((r) => r.firstElementChild && r.firstElementChild.textContent === label);
      ok("Sound settings: Scale just under Instrument; Marks (under Drums) at the bottom, after Waves",
         at("Scale") === at("Instrument") + 1 && heads[heads.length - 1] === "Drums" && heads[heads.length - 2] === "Waves" &&
         rows[rows.length - 1].firstElementChild.textContent === "Marks",
         { headings: heads, lastRow: rows.length ? rows[rows.length - 1].firstElementChild.textContent : null });
    }
    {
      const ws = [{ t0: 1, t1: 2 }, { t0: 5, t1: 6 }], sp = 1 / 20;
      const a = skipTarget(ws, 3, sp, 0.08), b = skipTarget(ws, 2.02, sp, 0.08), c = skipTarget(ws, 1.5, sp, 0.08),
            d = skipTarget(ws, 0.5, sp, 0.08), e = skipTarget(ws, 7, sp, 0.08), f2 = skipTarget(ws, 4.998, sp, 0.08),
            h = skipTarget(ws, 4.99, sp, 0.08, 0.3);
      // 0.59 s and 0.61 s of silence, the player's 0.08 s lead counted in
      const g1 = skipTarget(ws, 2 + 0.51 * sp, sp, 0.08), g2 = skipTarget(ws, 2 + 0.53 * sp, sp, 0.08);
      const on = makeSource(ws, () => ({ skip: true })).skipTo(3, sp, 0.08, 0), off = makeSource(ws, () => ({ skip: false })).skipTo(3, sp, 0.08, 0);
      ok("skipping: after 0.6 s of silence (not at 0.59 s, at 0.61 s) the line goes on from the next wave; not during a wave, not after the last, not for the last bit of a stretch, not when the next wave has been handed over already; only with the box checked, which it opens",
         a === 5 && b === null && c === null && d === 1 && e === null && f2 === null && h === null && g1 === null && g2 === 5 &&
         on === 5 && off === null && DEF.skip === true, { a, b, c, d, e, f: f2, handedOver: h, at059: g1, at061: g2, boxOn: on, boxOff: off });
    }

    // ---- the emitter's phase and amplitude between rows, the gate, the colors
    {
      // rows 0..4: amplitude 1, 2, (none: emitter outside the image), 4, 3; phase 3.0, -3.0 (the shorter way round
      // crosses pi), none, 0.5, 0.7
      const ph = [3.0, -3.0, null, 0.5, 0.7], am = [1, 2, null, 4, 3];
      const EW = plantedG(Array.from({ length: 5 }, (_, k) => [T0 + k * dt, 100, 120, 50, th0 - om * k * dt, ph[k], am[k]]), 0.03, 3.3);
      const wrapd = (a) => Math.atan2(Math.sin(a), Math.cos(a));
      const e1 = emitterAt(EW, T0 + 0.25 * dt), e2 = emitterAt(EW, T0 + 1.5 * dt), e3 = emitterAt(EW, T0 + 2.5 * dt), eEnd = emitterAt(EW, T0 + 9);
      const want1 = { ph: wrapd(3.0 + 0.25 * wrapd(-3.0 - 3.0)), amp: 1.25 };
      const want2 = { ph: wrapd(-3.0 + (0.5 / 2) * wrapd(0.5 - -3.0)), amp: 2 + 0.25 * 2 }, want3 = { ph: wrapd(-3.0 + (1.5 / 2) * wrapd(0.5 - -3.0)), amp: 2 + 0.75 * 2 };
      const err = Math.max(...[[e1, want1], [e2, want2], [e3, want3]].map(([a, b]) => Math.max(Math.abs(wrapd(a.ph - b.ph)), Math.abs(a.amp - b.amp))));
      const NONE = plantedG([[T0, 100, 120, 50, th0, null, null], [T0 + dt, 100, 120, 50, th0 - om * dt, null, null]], 0.03, 3.3);
      ok("the emitter's phase and amplitude: in a straight line between rows (the phase the shorter way round, across ±π), over a row with none (the emitter outside the image), held at the end; none at all gives none",
         err < 1e-12 && Math.abs(eEnd.amp - 3) < 1e-12 && Math.abs(eEnd.ph - 0.7) < 1e-12 && Number.isNaN(emitterAt(NONE, T0 + 0.5 * dt).amp),
         { worst: err, between: [e1, e2, e3], atEnd: eEnd });
      // the smoothing ("Smooth first"): each row the mean of the rows one frame either side (worked out here by frame
      // numbers), not across a skipped frame, rows with no amplitude left out
      const ga = [1, 1, 0.01, 0.01, 0.01, 0.01, 1, 1], G = plantedG(ga.map((a, k) => [T0 + k * dt, 100, 120, 50, th0 - om * k * dt, 0, a]), 0.03, 3.3);
      const gs = byFrames(ga.map((_, k) => k + 1), ga), [[tc, to]] = crossings(G.t, gs, 0.03);
      const SK = prepare({ pix_mm: mm, dt, image_size: [560, 560], amp_lo: 0.03, amp_hi: 3.3, waves: [{ id: 1, direction: 1, frames: [1, 2, 4, 5],
        rows: [0, 1, 3, 4].map((f, k) => [T0 + f * dt, 100, 120, 50, th0 - om * f * dt, 0, [0.01, 1, 1, 0.01][k]]) }] }).waves[0];
      const NA = plantedG([[T0, 100, 120, 50, th0, 0, 0.02], [T0 + dt, 100, 120, 50, th0 - om * dt, null, null], [T0 + 2 * dt, 100, 120, 50, th0 - om * 2 * dt, 0, 0.04]], 0.03, 3.3);
      const ONE = plantedG([1, 1, 0.005, 1, 1].map((a, k) => [T0 + k * dt, 100, 120, 50, th0 - om * k * dt, 0, a]), 0.03, 3.3);
      const smoothErr = Math.max(...G.gamp.map((v, k) => Math.abs(v - gs[k])));
      let oneShut = 0; for (let k = 0; k <= 400; k++) oneShut += 1 - gateOf(ONE, T0 + k / 400 * 4 * dt);
      ok("the gate's smoothing: each row's amplitude is the mean of the rows one frame either side, not across a skipped frame, rows with no amplitude left out; a one-row dip no longer shuts the gate",
         smoothErr < 1e-12 && SK.gamp.every((v) => Math.abs(v - 0.505) < 1e-12) && Math.abs(NA.gamp[1] - 0.03) < 1e-12 && oneShut === 0 && SMOOTH_HALF === 1.5,
         { smoothed: G.gamp, acrossSkip: SK.gamp, withMissing: NA.gamp[1], oneRowDipShut: oneShut });
      ok("the gate: shut while the smoothed amplitude is under amp_lo (here 0.03 %, crossed at the straight line's times), open above it, open for a wave with no amplitude and for a session with no amp_lo",
         gateOf(G, tc - 1e-6) === 1 && gateOf(G, tc + 1e-6) === 0 && gateOf(G, to - 1e-6) === 0 && gateOf(G, to + 1e-6) === 1 &&
         gateOf(NONE, T0 + 0.5 * dt) === 1 && gateOf(PW, T0 + 0.5 * dt) === 1 && PW.lo === -Infinity,
         { shutFrom_s: tc - T0, openFrom_s: to - T0 });
      // the session's own: amp_lo and amp_hi as player.json gives them, the lanes' own; each row's phase and amplitude as
      // waves.json gives them
      const pa = Traces.debug.list.find((t) => t.image && t.value === "phase_amp"), ss = VISOND.spiral_sound;
      let rowsBad = 0, nRows = 0, under = 0, missing = 0, smoothBad = 0, underSmooth = 0;
      for (const w of raw.waves) {
        const pw = W.waves.find((x) => x.id === w.id);
        if (!pw) continue;
        const keptIdx = w.rows.map((r, k) => (r[4] !== null ? k : -1)).filter((k) => k >= 0), kept = keptIdx.map((k) => w.rows[k]);
        const gsW = byFrames(keptIdx.map((k) => w.frames[k]), kept.map((r) => r[6]));
        kept.forEach((r, k) => {
          nRows++; const a = r[6] === null ? NaN : r[6];
          if (!(Object.is(pw.amp[k], a) || pw.amp[k] === a) || !(r[5] === null ? Number.isNaN(pw.ph[k]) : pw.ph[k] === r[5])) rowsBad++;
          if (!(Object.is(pw.gamp[k], gsW[k]) || Math.abs(pw.gamp[k] - gsW[k]) < 1e-12)) smoothBad++;
          if (a < W.lo) under++; if (gsW[k] < W.lo) underSmooth++; if (r[6] === null) missing++;
        });
      }
      ok(`this session's gate: amp_lo ${W.lo.toFixed(4)} % (the lanes' white, player.json's), each row's emitter phase and amplitude as waves.json has them, and its smoothed amplitude as worked out by frame numbers (${under} of ${nRows} rows under amp_lo, ${underSmooth} after smoothing; ${missing} with the emitter outside the image)`,
         pa && W.lo === ss.amp_lo && W.hi === ss.amp_hi && W.lo === pa.ampLo && W.hi === pa.ampHi && nRows > 500 && rowsBad === 0 && smoothBad === 0,
         { lo: W.lo, hi: W.hi, lanes: pa ? [pa.ampLo, pa.ampHi] : null, rowsDiffering: rowsBad, smoothedDiffering: smoothBad });
      // the colors: the lanes' own (traces.js imageRgb) for the same phase byte and fullness, at 64 phases and 5 fullnesses
      let worst = 0, n = 0;
      const lut = hueLut();
      if (pa && lut) for (let k = 0; k < 64; k++) for (const sv of [0, 0.25, 0.5, 0.9, 1]) {
        const phv = -Math.PI + (k + 0.37) * 2 * Math.PI / 64, mine = mapColor(phv, sv, lut), lane = Traces.debug.imageRgb(pa, { index: phaseByte(phv), s: sv });
        worst = Math.max(worst, ...mine.map((v, c) => Math.abs(v - lane[c]))); n++;
      }
      ok("the dot's and the wheel's colors are the lanes' (traces.js, for the same phase byte and fullness); fullness 0 is white, phase 0 at full is the hue of phase 0",
         n === 320 && worst === 0 && mapColor(1.0, 0, lut).every((v) => v === 255) && mapColor(0, 1, lut).join() === lut.slice(384, 387).join() &&
         negative([10, 200, 255]).join() === "245,55,0" && fullness(W.lo, W.lo, W.hi, W.log) === 0 && fullness(W.hi * 2, W.lo, W.hi, W.log) === 1,
         { compared: n, worstDifference: worst, phase0Full: mapColor(0, 1, lut) });
      // the dot's fullness is the lanes' (traces.js fullOf): on this page's log scale, at 40 amplitudes from under
      // amp_lo to over amp_hi; and the geometric mean of amp_lo and amp_hi is halfway
      let fWorst = 0;
      if (pa) for (let k = 0; k < 40; k++) { const a = W.lo * Math.pow(W.hi * 2 / (W.lo / 2), k / 39) / 2; fWorst = Math.max(fWorst, Math.abs(fullness(a, W.lo, W.hi, W.log) - Traces.debug.fullOf(pa, a))); }
      ok(`the dot's fullness is the lanes', on this page's ${W.log ? "log" : "linear"} scale (the geometric mean of amp_lo and amp_hi halfway)`,
         pa && W.log === pa.ampLog && W.log === (VISOND.spiral_sound.amp_scale === "log") && fWorst < 1e-12 &&
         (!W.log || Math.abs(fullness(Math.sqrt(W.lo * W.hi), W.lo, W.hi, W.log) - 0.5) < 1e-12),
         { log: W.log, lanes: pa ? pa.ampLog : null, worst: fWorst });
      // the ears: fixed where player.json puts them, level, ear_sep_mm apart, either side of the median of every row's
      // centre in waves.json
      const xs = raw.waves.flatMap((w) => w.rows.map((r) => r[1])).sort((a, b) => a - b), ys = raw.waves.flatMap((w) => w.rows.map((r) => r[2])).sort((a, b) => a - b);
      const med = (v) => (v[(v.length - 1) >> 1] + v[v.length >> 1]) / 2, E0 = set.ears;
      const mid = [(E0[0][0] + E0[1][0]) / 2, (E0[0][1] + E0[1][1]) / 2];
      ok(`the ears: fixed where player.json puts them, level, ${ss.ear_sep_mm} mm apart, either side of the median of the waves' centres`,
         JSON.stringify(E0) === JSON.stringify(ss.ears_px) && E0[0][1] === E0[1][1] && Math.abs(sepMm(set) - ss.ear_sep_mm) < 0.002 &&
         Math.abs(mid[0] - med(xs)) < 0.01 && Math.abs(mid[1] - med(ys)) < 1e-9,
         { ears: E0, sep_mm: sepMm(set), middle: mid, medianCentre: [med(xs), med(ys)] });
    }

    // ---- one frame hands over the next 0.15 s of listening (LOOK_S): a wave starting 0.1 s ahead has its voice after the
    //      first frame, one starting 0.2 s ahead not yet
    try {
      const oc = new OfflineAudioContext(2, 4800, 48000), W2 = planted([[T0 + 0.005, 100, 120, 50, th0], [T0 + 0.005 + dt, 100, 120, 50, th0 - om * dt]]);
      W2.i = 1;
      const source = makeSource([PW, W2], () => ({ ...DEF, ears: [[60, 200], [180, 150]] }));
      const c = { ctx: oc, dest: oc.destination, A: { tH: T0 - 0.005, aA: 0, speed: 1 / 20 }, loop: null, look: P.LOOK_S, lead: P.LEAD_S,
                  dataTime: P.dataTime, audioTime: P.audioTime, wrapT: P.wrapT, passOf: P.passOf };
      source.reset(c, 0); source.schedule(c, 0);
      const keys = [...source.voices.keys()];
      ok("one frame hands over the next 0.15 s of listening: a wave starting 0.1 s ahead has its voice, one starting 0.2 s ahead not yet",
         P.LOOK_S === 0.15 && keys.includes("0:0") && !keys.includes("1:0"), { voices: keys });
      source.end(oc, 0);
    } catch (err) { ok("one frame hands over the next 0.15 s of listening", false, err.stack || err.message); }

    // ---- rendered: planted waves through the scheduler, into memory
    const rate = 48000, EARS = [[60, 200], [180, 150]];
    // frames every 1/60 s of listening from 0 to `seconds`, except in `gaps` ([from, to): no frame); `at` lists calls to
    // make at a frame's time instead of scheduling, e.g. a new clock
    const render = async ({ s, waves = [PW], lp = null, seconds, speed = 1 / 20, aA = 0.1, tH = T0, ears = EARS, gaps = [], calls = [], onFrame = null }) => {
      const oc = new OfflineAudioContext(2, Math.round(seconds * rate), rate);
      const source = makeSource(waves, () => ({ ...s, ears }));
      const c = { ctx: oc, dest: oc.destination, A: { tH, aA, speed }, loop: lp, look: P.LOOK_S, lead: P.LEAD_S,
                  dataTime: P.dataTime, audioTime: P.audioTime, wrapT: P.wrapT, passOf: P.passOf };
      source.reset(c, 0);
      const todo = calls.slice();
      for (let k = 0, now = 0; now < seconds; now = ++k / 60) {
        if (gaps.some(([a, b]) => now >= a && now < b)) continue;
        while (todo.length && todo[0].at <= now) todo.shift().call(source, c);
        if (onFrame) onFrame(now);
        source.schedule(c, now);
      }
      const buf = await oc.startRendering();
      return [buf.getChannelData(0), buf.getChannelData(1)];
    };
    const atOf = (aA, speed) => (t) => aA + (t - T0) / speed;
    const at = atOf(0.1, 1 / 20);
    const rms = (x, a, b) => { let s = 0; const i0 = Math.max(0, Math.round(a * rate)), i1 = Math.min(x.length, Math.round(b * rate)); for (let i = i0; i < i1; i++) s += x[i] * x[i]; return Math.sqrt(s / Math.max(1, i1 - i0)); };
    // the fundamental of x over [a, b) s: the shortest lag between 150 and 1200 Hz at which the normalized
    // autocorrelation peaks within 10 % of its highest (a periodic tone matches itself as well at 2, 3 ... periods; at
    // half a period this organ tone matches at 0.44), refined between samples
    const pitch = (x, a, b) => {
      const i0 = Math.round(a * rate), i1 = Math.round(b * rate), lo = Math.floor(rate / 1200), hi = Math.min(Math.ceil(rate / 150), Math.floor((i1 - i0) / 2));
      const ac = (L) => { let s = 0, e1 = 0, e2 = 0; for (let i = i0; i < i1 - L; i++) { s += x[i] * x[i + L]; e1 += x[i] * x[i]; e2 += x[i + L] * x[i + L]; } return s / Math.sqrt(e1 * e2 || 1); };
      const v = []; for (let L = lo - 1; L <= hi + 1; L++) v[L] = ac(L);
      let top = -Infinity; for (let L = lo; L <= hi; L++) top = Math.max(top, v[L]);
      let best = lo; for (let L = lo; L <= hi; L++) if (v[L] >= 0.9 * top && v[L] >= v[L - 1] && v[L] >= v[L + 1]) { best = L; break; }
      const y0 = v[best - 1], y1 = v[best], y2 = v[best + 1], d = (y0 - y2) / (2 * (y0 - 2 * y1 + y2) || 1);
      return rate / (best + d);
    };
    // the strength of frequency fq in x over [a, b) s (Goertzel, through a Hann window so that a neighbouring tone,
    // such as another note's harmonic, does not leak in), as an amplitude
    const tone = (x, a, b, fq) => {
      const i0 = Math.round(a * rate), i1 = Math.round(b * rate), N = i1 - i0, w = 2 * Math.cos(2 * Math.PI * fq / rate);
      let s1 = 0, s2 = 0;
      for (let i = i0; i < i1; i++) { const s0 = x[i] * 0.5 * (1 - Math.cos(2 * Math.PI * (i - i0) / N)) + w * s1 - s2; s2 = s1; s1 = s0; }
      return 4 * Math.sqrt(Math.max(0, s1 * s1 + s2 * s2 - w * s1 * s2)) / N;
    };
    // the envelope of x at time a: the rms over one period (np samples) centred there
    const envOf = (x, np) => (a) => { const c0 = Math.round(a * rate) - (np >> 1); let s = 0; for (let i = c0; i < c0 + np; i++) s += x[i] * x[i]; return Math.sqrt(s / np); };
    const halfAt = (env, from, to, steady) => { for (let a = from; a < to; a += 2e-5) if (env(a) >= 0.5 * steady) return a; return null; };
    const E = EARS.map(([x, y]) => [x * mm, y * mm]), sep = Math.hypot(E[1][0] - E[0][0], E[1][1] - E[0][1]), c3 = soundSpeed(3);
    const heardF = (w, k, ch, s = 3) => FR[w.notes[k].bar] * earsOf(stateAt(w, w.notes[k].t), E, sep, soundSpeed(s), true)[ch].fac;
    const S3 = { dop: 3, itd: true, glide: false, skip: false, draw: true };
    try {
      const [L, R] = await render({ s: S3, seconds: at(PW.t1) + 0.4 });
      // each note: the pitch in the middle of its time in each ear, against the bar's pitch times that ear's Doppler factor
      {
        let worst = 0; const got = [];
        for (let i = 0; i < PW.notes.length; i++) {
          const a = at(PW.notes[i].t), b = i + 1 < PW.notes.length ? at(PW.notes[i + 1].t) : at(PW.t1);
          if (b - a < 0.12) continue;
          const m = 0.5 * (a + b), w = Math.min(0.15, 0.4 * (b - a));
          for (let ch = 0; ch < 2; ch++) {
            const want = heardF(PW, i, ch), have = pitch(ch ? R : L, m - w, m + w);
            worst = Math.max(worst, Math.abs(have / want - 1)); got.push([NAMES[PW.notes[i].bar], ch ? "R" : "L", +have.toFixed(2), +want.toFixed(2)]);
          }
        }
        ok("rendered: every note in each ear is its bar's pitch times that ear's Doppler factor at the note's start (within 0.1 %)",
           got.length >= 8 && worst < 0.001, { worstRelative: +worst.toExponential(2), notes: got });
      }
      // when the notes change: just before each crossing (and the ear's delay) the old note, just after it the new one
      {
        let bad = 0, n = 0; const seen = [];
        const es0 = (t) => earsOf(stateAt(PW, t), E, sep, c3, true);
        for (let i = 1; i < PW.notes.length; i++) for (let ch = 0; ch < 2; ch++) {
          const tc = at(PW.notes[i].t) + es0(PW.notes[i].t)[ch].dl, x = ch ? R : L;
          const before = pitch(x, tc - 0.012, tc - 0.002), after = pitch(x, tc + 0.002, tc + 0.012);
          const wb = heardF(PW, i - 1, ch), wa = heardF(PW, i, ch);
          n++; if (Math.abs(before / wb - 1) > 0.006 || Math.abs(after / wa - 1) > 0.006) bad++;
          if (seen.length < 4) seen.push([NAMES[PW.notes[i].bar], ch ? "R" : "L", +before.toFixed(1), +wb.toFixed(1), +after.toFixed(1), +wa.toFixed(1)]);
        }
        ok("rendered: each note changes at its crossing's time (the old note 2 to 12 ms before it, the new one 2 to 12 ms after, each ear with its own delay)",
           n >= 10 && bad === 0, { changes: n, wrong: bad, first: seen });
      }
      // level: each ear's loudness in the middle of the wave, against 0.3 / (1 + d / 2 mm)
      {
        const t = T0 + 0.07, m = at(t), [eL, eR] = earsOf(stateAt(PW, t), E, sep, c3, true);
        const ratio = rms(L, m - 0.02, m + 0.02) / rms(R, m - 0.02, m + 0.02);
        ok("rendered: the two ears' loudness in the middle of the wave is in the ratio of their levels (within 3 %)",
           Math.abs(ratio / (eL.lv / eR.lv) - 1) < 0.03, { measured: +ratio.toFixed(4), want: +(eL.lv / eR.lv).toFixed(4) });
      }
      // start: the nearer ear's envelope (the rms over one period of its note) reaches half at ln 2 x 12 ms after the
      // wave's first frame; end: silent after
      {
        const [eL, eR] = earsOf(stateAt(PW, T0), E, sep, c3, true), ch = eL.dl === 0 ? 0 : 1, near = ch ? R : L;
        const np = Math.round(rate / heardF(PW, 0, ch));
        const env = (a) => { const c0 = Math.round(a * rate) - (np >> 1); let s = 0; for (let i = c0; i < c0 + np; i++) s += near[i] * near[i]; return Math.sqrt(s / np); };
        const steady = env(at(T0) + 0.08);
        let half = null;
        for (let a = at(T0) - 0.002; a < at(T0) + 0.04; a += 1e-4) if (env(a) >= 0.5 * steady) { half = a; break; }
        const peak = Math.max(rms(L, at(T0) + 0.05, at(T0) + 0.1), 1e-9);
        const before = rms(L, 0, at(T0) - 0.002) / peak, after = rms(L, at(PW.t1) + 0.15, at(PW.t1) + 0.35) / peak;
        const late = half === null ? null : (half - at(T0)) * 1000;
        ok("rendered: the sound starts at the wave's first frame (half its level ln 2 x 12 ms = 8.3 ms later, within 1.5 ms) and is released at its last",
           late !== null && Math.abs(late - Math.LN2 * 12) < 1.5 && before < 1e-4 && after < 1e-3,
           { halfLevelAfter_ms: late && +late.toFixed(2), before: +before.toExponential(1), afterEnd: +after.toExponential(1), delays_ms: [eL.dl * 1000, eR.dl * 1000] });
      }
      // release: the nearer ear at the wave's last frame falls to e^-1 of its level in 12 ms (within 0.07), under 1 % by 60 ms
      {
        const [eL] = earsOf(stateAt(PW, PW.t1), E, sep, c3, true), ch = eL.dl === 0 ? 0 : 1, x = ch ? R : L;
        const env = envOf(x, Math.round(rate / heardF(PW, PW.notes.length - 1, ch))), r1 = at(PW.t1), steady = env(r1 - 0.006);
        const e12 = env(r1 + 0.012) / steady, e60 = env(r1 + 0.06) / steady;
        ok("rendered: the release at the wave's last frame is smooth: e^-1 of the level 12 ms later (within 0.07), under 1 % at 60 ms",
           Math.abs(e12 - Math.exp(-1)) < 0.07 && e60 < 0.01, { at12ms: +e12.toFixed(3), at60ms: +e60.toExponential(1) });
      }
      // the farther ear's attack comes later by its delay (the envelope is before the delay): no Doppler, one ear 0.14 mm
      // from the emitter's first place and the other 0.65 mm, in line, so the farther ear's delay is near its 0.66 ms most
      {
        const S0 = { ...S3, dop: 0 }, ears = [[127, 170], [127, 200]];
        const E2 = ears.map(([x, y]) => [x * mm, y * mm]), sep2 = Math.hypot(E2[1][0] - E2[0][0], E2[1][1] - E2[0][1]);
        const [L7, R7] = await render({ s: S0, ears, seconds: at(T0) + 0.12 });
        const np = Math.round(rate / FR[PW.notes[0].bar]), envL = envOf(L7, np), envR = envOf(R7, np);
        const hL = halfAt(envL, at(T0) - 0.002, at(T0) + 0.04, envL(at(T0) + 0.09)), hR = halfAt(envR, at(T0) - 0.002, at(T0) + 0.04, envR(at(T0) + 0.09));
        const [d0, d1] = earsOf(stateAt(PW, T0), E2, sep2, 0, true), want = (d1.dl - d0.dl) * 1000, got = hL !== null && hR !== null ? (hR - hL) * 1000 : null;
        // over the attack, the farther ear's sound is the nearer ear's delayed by the delay and scaled by the levels' ratio,
        // sample by sample (between samples in a straight line); an envelope after the delay would not be delayed
        const D = (d1.dl - d0.dl) * rate, k = d1.lv / d0.lv, i0 = Math.round(at(T0) * rate + D) + 1, i1 = Math.round((at(T0) + 0.02) * rate);
        let res = 0, sig = 0;
        for (let i = i0; i < i1; i++) { const x = i - D, j = Math.floor(x), f = x - j, nearAt = L7[j] * (1 - f) + L7[j + 1] * f, r = R7[i] - k * nearAt; res += r * r; sig += R7[i] * R7[i]; }
        const resid = Math.sqrt(res / sig);
        ok("rendered: the farther ear's attack is the nearer ear's, later by its delay (the envelope is before the delay): over the first 20 ms the two differ by under 1 %",
           got !== null && want > 0.4 && resid < 0.01, { residual: +resid.toFixed(4), halfLevelLater_ms: got && +got.toFixed(3), delay_ms: +want.toFixed(3) });
      }
      // the time difference between the ears, with no Doppler (the two ears then hear the same tone): the lag of the
      // best match of right against left, against the farther ear's delay
      {
        const S0 = { ...S3, dop: 0 }, [L0, R0] = await render({ s: S0, seconds: at(T0 + 0.06) });
        const t = T0 + 0.04, m = at(t), [eL, eR] = earsOf(stateAt(PW, t), E, sep, 0, true), want = (eL.dl - eR.dl) * rate;
        const i0 = Math.round((m - 0.03) * rate), n = Math.round(0.06 * rate);
        let best = 0, bv = -Infinity;
        for (let lag = -60; lag <= 60; lag++) { let v = 0; for (let i = i0; i < i0 + n; i++) v += L0[i] * R0[i - lag]; if (v > bv) { bv = v; best = lag; } }
        ok("rendered without Doppler: the farther ear hears the tone later by the difference of the delays (within 1 sample at 48 kHz)",
           Math.abs(best - want) <= 1 && Math.abs(want) > 3, { lagSamples: best, wantSamples: +want.toFixed(2), wantMs: +(want / rate * 1000).toFixed(3) });
        // the organ: harmonics 2, 3 and 4 at 0.6, 0.4 and 0.25 of the first, in the nearer ear (within 10 %)
        const near = eL.dl === 0 ? L0 : R0, k = noteIndex(PW, t), f0 = FR[PW.notes[k].bar];
        const hw = [1, 2, 3, 4].map((m) => tone(near, at(t) - 0.03, at(t) + 0.03, f0 * m)), ratios = hw.map((v) => v / hw[0]);
        ok("rendered: the organ tone, harmonics 2, 3, 4 at 0.6, 0.4, 0.25 of the first (within 10 %)",
           Math.abs(ratios[1] / 0.6 - 1) < 0.1 && Math.abs(ratios[2] / 0.4 - 1) < 0.1 && Math.abs(ratios[3] / 0.25 - 1) < 0.1,
           { ratios: ratios.map((r) => +r.toFixed(3)) });
        // with the time difference switched off, no lag between the ears
        const [L8, R8] = await render({ s: { ...S0, itd: false }, seconds: at(T0 + 0.06) });
        let b8 = 0, v8 = -Infinity;
        for (let lag = -60; lag <= 60; lag++) { let v = 0; for (let i = i0; i < i0 + n; i++) v += L8[i] * R8[i - lag]; if (v > v8) { v8 = v; b8 = lag; } }
        ok("rendered with the time difference switched off: the ears hear the tone at the same time", b8 === 0, { lagSamples: b8 });
      }
      // glide: one note in one ear where the Doppler bend changes most inside the note. Its pitch over 40 ms in the note's
      // middle is what a 20 ms glide toward the bend (set every 10 ms of listening) gives, worked out here step by step
      // (within 0.2 %), and far from the bend at the note's start
      {
        let pick = null;
        for (let i = 0; i + 1 < PW.notes.length; i++) for (let ch = 0; ch < 2; ch++) {
          const a = PW.notes[i].t, b = PW.notes[i + 1].t, m = 0.5 * (a + b);
          if ((b - a) / (1 / 20) < 0.2) continue;
          const fm = FR[PW.notes[i].bar] * earsOf(stateAt(PW, m), E, sep, c3, true)[ch].fac, fs = heardF(PW, i, ch);
          if (!pick || Math.abs(fm / fs - 1) > Math.abs(pick.fm / pick.fs - 1)) pick = { i, ch, m, fm, fs };
        }
        const [L9, R9] = await render({ s: { ...S3, glide: true }, seconds: at(PW.t1) + 0.1 });
        const have = pitch(pick.ch ? R9 : L9, at(pick.m) - 0.02, at(pick.m) + 0.02);
        // the glide worked out: from the note's start, every 1e-5 s of listening, toward the target set at the last grid point
        const step = GRID_S / 20, bar = PW.notes[pick.i].bar, target = (t) => FR[bar] * earsOf(stateAt(PW, t), E, sep, c3, true)[pick.ch].fac;
        let v = pick.fs, tgt = pick.fs, m = Math.floor(PW.notes[pick.i].t / step + 1e-9) + 1, sum = 0, cnt = 0;
        for (let a = at(PW.notes[pick.i].t); a < at(pick.m) + 0.02; a += 1e-5) {
          while (at(m * step) <= a) { tgt = target(m * step); m++; }
          v = tgt + (v - tgt) * Math.exp(-1e-5 / GLIDE_S);
          if (a >= at(pick.m) - 0.02) { sum += v; cnt++; }
        }
        const want = sum / cnt;
        ok("rendered with glide: inside a note the pitch glides toward the Doppler bend of the moment (as worked out, within 0.2 %), away from the bend at the note's start",
           Math.abs(have / want - 1) < 0.002 && Math.abs(want / pick.fs - 1) > 0.004,
           { note: NAMES[PW.notes[pick.i].bar], ear: pick.ch ? "R" : "L", have: +have.toFixed(2), workedOut: +want.toFixed(2), bendNow: +pick.fm.toFixed(2), bendAtStart: +pick.fs.toFixed(2) });
      }
      // two waves at once (as 45 of this session's 233 overlap): each sounds, each at its own note
      {
        const PW2 = planted(Array.from({ length: 5 }, (_, k) => [T0 + 0.04 + k * dt, 150, 60, 40, 2.0 + 2 * Math.PI * 4.5 * k * dt]));
        PW2.i = 1;                                    // (each planted wave is wave 0 of its own list; a session's are numbered)
        const [L10] = await render({ s: S3, waves: [PW, PW2], seconds: at(PW.t1) + 0.1 });
        const fAt = (w, t) => { const k = noteIndex(w, t); return FR[w.notes[k].bar] * earsOf(stateAt(w, w.notes[k].t > w.t0 ? w.notes[k].t : w.t0), E, sep, c3, true)[0].fac; };
        let win = null;
        for (let a = at(PW2.t0) + 0.02; a + 0.12 < at(Math.min(PW.t1, PW2.t1)); a += 0.01) {
          const ta = T0 + (a - 0.1) / 20, tb = T0 + (a + 0.12 - 0.1) / 20;
          if (noteIndex(PW, ta) !== noteIndex(PW, tb) || noteIndex(PW2, ta) !== noteIndex(PW2, tb)) continue;
          const fA = fAt(PW, ta), fB = fAt(PW2, ta);
          if ([1, 2, 3, 4].every((m) => Math.abs(fB - m * fA) > 25 && Math.abs(fA - m * fB) > 25)) { win = { a, fA, fB }; break; }
        }
        const tA = win && tone(L10, win.a, win.a + 0.12, win.fA), tB = win && tone(L10, win.a, win.a + 0.12, win.fB);
        ok("rendered: two waves at once each sound, at their own notes", win && tA > 0.01 && tB > 0.01,
           win ? { window_s: +win.a.toFixed(3), firstWave: [+win.fA.toFixed(1), +tA.toFixed(4)], secondWave: [+win.fB.toFixed(1), +tB.toFixed(4)] } : "no window where neither changes note");
      }
      // a changing delay bends pitch by the rate it changes, which grows with Speed (as in the toy; not undone, see the
      // top). At real time, no Doppler, ears 0.3 mm apart beside the orbit: in each note the nearer ear (no delay) hears
      // its bar's pitch, the farther ear that pitch times (1 - the rate its delay changed over the window)
      {
        const S0 = { ...S3, dop: 0 }, ears = [[118, 190], [118, 172]], at1 = atOf(0.1, 1);
        const E2 = ears.map(([x, y]) => [x * mm, y * mm]), sep2 = Math.hypot(E2[1][0] - E2[0][0], E2[1][1] - E2[0][1]);
        const [L1, R1] = await render({ s: S0, speed: 1, ears, seconds: at1(PW.t1) + 0.1 });
        const dlAt = (a) => earsOf(stateAt(PW, T0 + (a - 0.1)), E2, sep2, 0, true).map((e) => e.dl);
        let worst = 0, biggest = 0; const got = [];
        for (let i = 0; i < PW.notes.length; i++) {
          const a = at1(PW.notes[i].t) + 0.004, b = (i + 1 < PW.notes.length ? at1(PW.notes[i + 1].t) : at1(PW.t1)) - 0.002;
          if (b - a < 0.015) continue;
          const d0 = dlAt(a), d1 = dlAt(b);
          if ((d0[0] === 0) !== (d1[0] === 0)) continue;              // (the nearer ear changes inside the window)
          for (let ch = 0; ch < 2; ch++) {
            const bend = 1 - (d1[ch] - d0[ch]) / (b - a), want = FR[PW.notes[i].bar] * bend, have = pitch(ch ? R1 : L1, a, b);
            worst = Math.max(worst, Math.abs(have / want - 1)); biggest = Math.max(biggest, Math.abs(1 - bend));
            got.push([NAMES[PW.notes[i].bar], ch ? "R" : "L", +have.toFixed(2), +want.toFixed(2)]);
          }
        }
        ok(`rendered at real time (delays changing up to ${(biggest * 100).toFixed(2)} % of the time passing): each ear hears its bar's pitch times 1 - the rate its delay changes, the nearer ear none (within 0.1 %)`,
           got.length >= 6 && worst < 0.001 && biggest > 0.002, { worstRelative: +worst.toExponential(2), notes: got });
      }
      // a delay that would change faster than time: ears 0.002 mm apart, one above and one below the rim at 0 degrees,
      // where the emitter passes between them as it crosses bar 0, 0.5 ms (of recording) after a 20 ms grid point, at
      // 2 x real time: the farther ear's delay should fall 0.63 ms in 0.25 ms of listening. Every delay setting handed
      // to the browser is recorded: between any two it changes by at most 0.5 s per s, where the wanted delays do not
      {
        const LIM = planted(Array.from({ length: 6 }, (_, k) => [T0 + k * dt, 100, 120, 50, om * 0.0205 - om * k * dt]));
        const S0 = { ...S3, dop: 0 }, ears = [[150, 119.94], [150, 120.06]], speed = 2, at2 = atOf(0.1, speed);
        const E2 = ears.map(([x, y]) => [x * mm, y * mm]), sep2 = Math.hypot(E2[1][0] - E2[0][0], E2[1][1] - E2[0][1]);
        const proto = AudioParam.prototype, keep = { lin: proto.linearRampToValueAtTime, val: proto.setValueAtTime }, seen = new Map();
        const note = (param, v, t) => { if (param.maxValue === Math.fround(MAX_DELAY_S) && param.defaultValue === 0) { if (!seen.has(param)) seen.set(param, []); seen.get(param).push([t, v]); } };
        proto.linearRampToValueAtTime = function (v, t) { note(this, v, t); return keep.lin.call(this, v, t); };
        proto.setValueAtTime = function (v, t) { note(this, v, t); return keep.val.call(this, v, t); };
        try { await render({ s: S0, waves: [LIM], speed, ears, seconds: at2(LIM.t1) + 0.05 }); }
        finally { proto.linearRampToValueAtTime = keep.lin; proto.setValueAtTime = keep.val; }
        let given = 0, wanted = 0, pts = 0, ch = 0; const gaps = new Map();
        for (const list of seen.values()) for (let i = 1; i < list.length; i++) { const g = Math.round((list[i][0] - list[i - 1][0]) * 1e6); gaps.set(g, (gaps.get(g) || 0) + 1); }
        const usual = [...gaps].sort((x, y) => y[1] - x[1])[0][0] / 1e6;     // the commonest step between settings, s
        for (const list of seen.values()) {
          const c = ch++ % 2;
          const want = list.map(([t]) => earsOf(stateAt(LIM, T0 + (t - 0.1) * speed), E2, sep2, 0, true)[c].dl);
          for (let i = 1; i < list.length; i++) {
            const dt2 = list[i][0] - list[i - 1][0];
            if (!(dt2 > 0)) continue;
            pts++;
            given = Math.max(given, Math.abs(list[i][1] - list[i - 1][1]) / dt2);
            wanted = Math.max(wanted, Math.abs(want[i] - want[i - 1]) / dt2);
          }
        }
        ok("a delay that would change faster than time (the emitter passing between ears 0.002 mm apart at 2 x real time): every setting handed over changes by at most 0.5 s per s, so the sound never plays backward; settings every 10 ms of listening",
           pts > 15 && given <= 0.5 + 1e-9 && wanted > 0.5 && Math.abs(usual - 0.01) < 2e-6,
           { settings: pts, fastestGiven: +given.toFixed(4), fastestWanted: +wanted.toFixed(3), commonestStep_s: usual });
      }
      // a loop that cuts the wave: the first pass ends on the note sounding at the loop's end, the second starts again on
      // the first note, and the cut note is gone after the cut
      {
        const lp = { a: T0, b: T0 + 0.06 }, pass2 = at(T0) + (lp.b - lp.a) * 20;
        const [L1] = await render({ s: S3, lp, seconds: pass2 + 0.6 });
        const last = noteIndex(PW, lp.b - 1e-6), want0 = heardF(PW, 0, 0), wantLast = heardF(PW, last, 0);
        const n1 = (PW.notes[1].t - T0) * 20;
        const p1 = pitch(L1, at(T0) + 0.03, at(T0) + n1 - 0.01), pEnd = pitch(L1, at(PW.notes[last].t) + 0.005, pass2 - 0.005),
              p2 = pitch(L1, pass2 + 0.03, pass2 + n1 - 0.01);
        const gone = tone(L1, pass2 + 0.06, pass2 + n1 - 0.01, wantLast) / tone(L1, pass2 + 0.06, pass2 + n1 - 0.01, want0);
        ok("rendered on a loop that cuts the wave: the first pass ends on the note sounding at the loop's end, the second starts again on the first note, and the cut note does not ring on",
           Math.abs(p1 / want0 - 1) < 0.001 && Math.abs(pEnd / wantLast - 1) < 0.001 && Math.abs(p2 / want0 - 1) < 0.001 && gone < 0.01,
           { firstPass: [+p1.toFixed(2), +want0.toFixed(2)], atTheCut: [+pEnd.toFixed(2), +wantLast.toFixed(2)], secondPass: [+p2.toFixed(2), +want0.toFixed(2)], cutNoteAfter: +gone.toExponential(1) });
      }
      // a stall (no frame for a while): a wave that began and ended in it makes no sound; one that began in it and still
      // sounds starts at once on the note of the present
      {
        const SHORT = planted([[T0 + 0.08, 100, 120, 50, th0], [T0 + 0.1, 100, 120, 50, th0 - om * 0.02]]);   // listening 1.7 to 2.1
        const [L2] = await render({ s: S3, waves: [SHORT], seconds: 2.6, gaps: [[1.4, 2.15]] });
        const blip = rms(L2, 2.1, 2.6);
        const aA = 0.5, at5 = atOf(aA, 1 / 20), resume = 1.3, [L3] = await render({ s: S3, aA, seconds: 1.6, gaps: [[0.2, resume]] });
        // (a voice that starts late takes the wave as it is when it starts: the note and the Doppler bend of that moment)
        const tStart = T0 + (resume + 0.005 - aA) / 20, k = noteIndex(PW, tStart),
              want = FR[PW.notes[k].bar] * earsOf(stateAt(PW, tStart), E, sep, c3, true)[0].fac;
        const nextAt = k + 1 < PW.notes.length ? at5(PW.notes[k + 1].t) : Infinity;
        const have = pitch(L3, resume + 0.03, Math.min(resume + 0.13, nextAt - 0.01)), quietBefore = rms(L3, 0.2, resume - 0.01);
        ok("rendered with a stall: a wave wholly inside it makes no sound after; one still sounding starts at once on the present note",
           blip < 1e-6 && Math.abs(have / want - 1) < 0.001 && quietBefore < 1e-6,
           { afterTheShortWave: +blip.toExponential(1), resumedPitch: [+have.toFixed(2), +want.toFixed(2), NAMES[PW.notes[k].bar]], beforeResume: +quietBefore.toExponential(1) });
      }
      // a stall while a wave sounds, the wave ending inside it (an offline render cannot show sound arriving late, so what
      // is handed over is recorded): every setting, start and stop handed over is at most 50 ms before the frame that
      // hands it over, so what sounds goes on from the present (here: what still sounded fades out over 10 ms)
      {
        const proto = AudioParam.prototype, osp = OscillatorNode.prototype, names = ["setValueAtTime", "linearRampToValueAtTime", "setTargetAtTime"];
        const keep = Object.fromEntries(names.map((n) => [n, proto[n]])), keepStop = osp.stop;
        let frameNow = 0, worst = 0, n = 0, worstWhat = "";
        const late = (what, t) => { n++; if (frameNow - t > worst) { worst = frameNow - t; worstWhat = what; } };
        for (const nm of names) proto[nm] = function (v, t, ...rest) { late(nm, t); return keep[nm].call(this, v, t, ...rest); };
        osp.stop = function (t) { late("stop", t); return keepStop.call(this, t); };
        let L6 = null;
        try { [L6] = await render({ s: S3, seconds: 3.4, gaps: [[1.0, 3.2]], onFrame: (now) => { frameNow = now; } }); }
        finally { for (const nm of names) proto[nm] = keep[nm]; osp.stop = keepStop; }
        const after = rms(L6, 3.3, 3.4);
        ok("rendered with a stall that outlasts the wave: nothing is handed over for a time already past, and once frames come again the wave is silent within 0.1 s",
           n > 100 && worst <= 1e-9 && after < 1e-6, { handedOver: n, latest_s: +worst.toFixed(6), what: worstWhat, after: +after.toExponential(1) });
      }
      // short stalls, under 50 ms past what was handed over (frames stop at 1.0 s and come again at 1.167 s; stop at 2.81 s
      // and come again at 2.983 s, the wave's release at 2.957 s falling between): what is handed over late is given at
      // the frame's time, never for a time already past (the browser would apply it all at once: a delay would jump)
      {
        const proto = AudioParam.prototype, osp = OscillatorNode.prototype, names = ["setValueAtTime", "linearRampToValueAtTime", "setTargetAtTime"];
        const keep = Object.fromEntries(names.map((n) => [n, proto[n]])), keepStop = osp.stop;
        let frameNow = 0, worst = 0, n = 0, worstWhat = "";
        const late = (what, t) => { n++; if (frameNow - t > worst) { worst = frameNow - t; worstWhat = what; } };
        for (const nm of names) proto[nm] = function (v, t, ...rest) { late(nm, t); return keep[nm].call(this, v, t, ...rest); };
        osp.stop = function (t) { late("stop", t); return keepStop.call(this, t); };
        try { await render({ s: S3, seconds: 3.2, gaps: [[1.0, 1.17], [2.81, 2.98]], onFrame: (now) => { frameNow = now; } }); }
        finally { for (const nm of names) proto[nm] = keep[nm]; osp.stop = keepStop; }
        ok("rendered with short stalls (under 50 ms past what was handed over, one across the wave's release): nothing is handed over for a time already past",
           n > 100 && worst <= 1e-9, { handedOver: n, latest_s: +worst.toFixed(6), what: worstWhat });
      }
      // a stall of 0.12 s past what was handed over (frames stop at 1.0 s, come again at 1.25 s, mid-wave): more than
      // 50 ms late, so the wave starts again from the present, a new voice within 10 ms of the frame
      {
        const osp = OscillatorNode.prototype, keepStart = osp.start, starts = [];
        let frameNow = 0;
        osp.start = function (t) { starts.push([frameNow, t]); return keepStart.call(this, t); };
        try { await render({ s: S3, seconds: 1.4, gaps: [[1.0, 1.25]], onFrame: (now) => { frameNow = now; } }); }
        finally { osp.start = keepStart; }
        const fresh = starts.filter(([f]) => f >= 1.25);
        ok("rendered with a stall 0.12 s past what was handed over: the sounding wave starts again from the present (two oscillators, within 10 ms of the frame)",
           fresh.length === 2 && fresh.every(([f, t]) => t >= f && t - f <= 0.01), { startsAfterResume: fresh });
      }
      // a new clock while a wave sounds (at 1.0 s; the new clock has no wave near): it fades over 10 ms, no click
      {
        const calls = [{ at: 1.0, call: (source, c) => { c.A = { tH: T0 + 50, aA: 1.0 + P.LEAD_S, speed: 1 / 20 }; source.reset(c, 1.0); } }];
        const [L11] = await render({ s: S3, seconds: 1.2, calls });
        const k = noteIndex(PW, T0 + 0.045), env = envOf(L11, Math.round(rate / heardF(PW, k, 0)));
        const before = env(0.99), e5 = env(1.005) / before, e60 = env(1.06) / before;
        ok("rendered: a wave cut by a new clock fades out (0.45 to 0.75 of its level 5 ms after, under 1 % at 60 ms), no click",
           before > 1e-3 && e5 > 0.45 && e5 < 0.75 && e60 < 0.01, { at5ms: +e5.toFixed(3), at60ms: +e60.toExponential(1) });
      }
      // a new clock while a short wave's whole sound, release included, is already handed over (real time, a 29 ms wave,
      // the new clock 5 ms into it): its sound belongs to the old clock and stops with the fade, not at its own release
      {
        const SH = planted([[T0, 100, 120, 50, th0], [T0 + dt, 100, 120, 50, th0 - om * dt]]);
        const calls = [{ at: 0.105, call: (source, c) => { c.A = { tH: T0 + 50, aA: 0.105 + P.LEAD_S, speed: 1 }; source.reset(c, 0.105); } }];
        const [L12] = await render({ s: S3, waves: [SH], speed: 1, seconds: 0.3, calls });
        const tail = rms(L12, 0.19, 0.3);
        ok("rendered: a new clock stops even a wave whose release was already handed over (silent once its 80 ms fade is done)",
           rms(L12, 0.1, 0.105) > 1e-3 && tail < 1e-7, { before: +rms(L12, 0.1, 0.105).toExponential(1), after: tail });
      }
      // a wave at 8,250 s of recording at 1/40 (where t / step is near 2^25, and stepping by flooring t / step again
      // would stand still): its settings come every 10 ms of listening, as anywhere
      {
        const FAR = planted(Array.from({ length: 3 }, (_, k) => [8250 + k * dt, 100, 120, 50, th0 - om * k * dt]));
        const proto = AudioParam.prototype, keepLin = proto.linearRampToValueAtTime, times = [];
        proto.linearRampToValueAtTime = function (v, t) { if (this.maxValue === Math.fround(MAX_DELAY_S)) times.push(t); return keepLin.call(this, v, t); };
        try { await render({ s: S3, waves: [FAR], speed: 1 / 40, tH: 8250, seconds: 0.5 }); } finally { proto.linearRampToValueAtTime = keepLin; }
        const steps = times.slice(1).map((t, i) => t - times[i]).filter((d) => d > 1e-9).sort((a, b) => a - b), med = steps[steps.length >> 1];
        ok("a wave at 8,250 s of recording played at 1/40: its settings come every 10 ms of listening (no grid point repeats)",
           times.length > 40 && Math.abs(med - 0.01) < 1e-6, { settings: times.length, medianStep_s: med });
      }
      // the gate, rendered: a planted wave whose emitter's amplitude is under amp_lo on rows 3 to 6, so that its smoothed
      // amplitude falls under between rows 3 and 4 and comes back between rows 5 and 6. The level goes in a straight line
      // over the 10 ms step around each crossing, so the sound is checked 12 ms of listening either side of each: the
      // tone before; silence from 12 ms after the first crossing to 12 ms before the second; the tone again from 12 ms
      // after it; no jump at either switch (no sample-to-sample step larger than in the steady tone)
      {
        const gra = [1, 1, 1, 0.005, 0.005, 0.005, 0.005, 1, 1, 1];
        const GR = plantedG(gra.map((a, k) => [T0 + k * dt, 100, 120, 50, th0 - om * k * dt, 0, a]), 0.03, 3.3);
        const [L13] = await render({ s: S3, waves: [GR], seconds: at(GR.t1) + 0.2 });
        const [[c0, c1]] = crossings(GR.t, byFrames(gra.map((_, k) => k + 1), gra), 0.03), tc = at(c0), to = at(c1);
        const steady = rms(L13, tc - 0.2, tc - 0.012), shut = rms(L13, tc + 0.012, to - 0.012) / steady, back = rms(L13, to + 0.012, to + 0.1) / steady;
        const jump = (a, b) => { let m = 0; for (let i = Math.round(a * rate) + 1; i < Math.round(b * rate); i++) m = Math.max(m, Math.abs(L13[i] - L13[i - 1])); return m; };
        const jSteady = jump(tc - 0.1, tc - 0.02), jClose = jump(tc - 0.015, tc + 0.015) / jSteady, jOpen = jump(to - 0.015, to + 0.015) / jump(to + 0.02, to + 0.1);
        ok("rendered: the gate shuts the sound within 12 ms of listening after the smoothed amplitude falls under amp_lo, keeps it silent until 12 ms before it comes back, and opens it within 12 ms after, with no jump",
           steady > 1e-3 && shut < 1e-4 && back > 0.3 && jClose < 1.2 && jOpen < 1.2,
           { shutOverSteady: +shut.toExponential(1), backOverSteady: +back.toFixed(3), stepAtShutting: +jClose.toFixed(3), stepAtOpening: +jOpen.toFixed(3) });
      }
      // ---- SoundFont instruments (program 19 of the page's file, a looped organ sound)
      if (VISOND.soundfont) {
        const inst = await instrumentOf(19), core = await import("spessasynth_core");
        // the pitch of x over [a, b) s near f0 (within 6 %): the lag of the highest normalized autocorrelation there,
        // refined between samples (a sampled organ can carry an octave below, which the free search takes)
        const pitchNear = (x, a, b, f0) => {
          const i0 = Math.round(a * rate), i1 = Math.round(b * rate), lo = Math.floor(rate / (f0 * 1.06)), hi = Math.ceil(rate / (f0 / 1.06));
          const ac = (L) => { let s2 = 0, e1 = 0, e2 = 0; for (let i = i0; i < i1 - L; i++) { s2 += x[i] * x[i + L]; e1 += x[i] * x[i]; e2 += x[i + L] * x[i + L]; } return s2 / Math.sqrt(e1 * e2 || 1); };
          let best = lo, bv = -Infinity;
          for (let L = lo; L <= hi; L++) { const v = ac(L); if (v > bv) { bv = v; best = L; } }
          const y0 = ac(best - 1), y1 = bv, y2 = ac(best + 1), d = (y0 - y2) / (2 * (y0 - 2 * y1 + y2) || 1);
          return rate / (best + d);
        };
        // the frequency of the strongest tone of x over [a, b) s within 3 % of f0: Goertzel through a Hann window every
        // 0.05 %, refined between steps. (In a wave, the note before still sounds in its release, 12 % or more away: the
        // autocorrelation blends the two, a spectral peak does not.)
        const peakNear = (x, a, b, f0) => {
          const i0 = Math.round(a * rate), i1 = Math.round(b * rate), N = i1 - i0, mag = [];
          for (let k = -60; k <= 60; k++) {
            const fq = f0 * (1 + 0.0005 * k), w = 2 * Math.cos(2 * Math.PI * fq / rate);
            let s1 = 0, s2 = 0;
            for (let i = i0; i < i1; i++) { const s0 = x[i] * 0.5 * (1 - Math.cos(2 * Math.PI * (i - i0) / N)) + w * s1 - s2; s2 = s1; s1 = s0; }
            mag.push(Math.sqrt(Math.max(0, s1 * s1 + s2 * s2 - w * s1 * s2)));
          }
          let j = 0; for (let k = 1; k < mag.length; k++) if (mag[k] > mag[j]) j = k;
          const y0 = mag[Math.max(0, j - 1)], y1 = mag[j], y2 = mag[Math.min(mag.length - 1, j + 1)], d = (y0 - y2) / (2 * (y0 - 2 * y1 + y2) || 1);
          return f0 * (1 + 0.0005 * (j - 60 + (j > 0 && j < mag.length - 1 ? d : 0)));
        };
        // each bar's note alone, 0.6 s: its pitch from the library's own synthesizer, and from this file's notes (each
        // synthesizer left to the garbage collector: shutting one down also empties the samples they share)
        const libF = [], ourF = [];
        for (let b = 0; b < 8; b++) {
          const eng = new core.SpessaSynthProcessor(rate, { eventsEnabled: false });
          eng.soundBankManager.addSoundBank(bank, "main");
          if (eng.ready) await eng.ready;
          eng.programChange(0, 19); eng.noteOn(0, MIDI_OF[b], VELOCITY);
          const n = Math.round(0.6 * rate), Lb = new Float32Array(n), Rb = new Float32Array(n);
          for (let i = 0; i < n; i += 128) eng.process(Lb, Rb, i, Math.min(128, n - i));
          libF.push(pitchNear(Lb, 0.25, 0.55, FR[b]));
          const oc = new OfflineAudioContext(1, n, rate);
          startNote(oc, oc.destination, inst.notes[b], 1, 0);
          ourF.push(pitchNear((await oc.startRendering()).getChannelData(0), 0.25, 0.55, FR[b]));
        }
        const wNote = Math.max(...ourF.map((f, b) => Math.abs(f / libF[b] - 1)));
        ok(`a SoundFont instrument (${inst.name}): each bar's note at the pitch the library's own synthesizer plays it at (within 0.1 %)`,
           inst.notes.length === 8 && wNote < 0.001, { worstRelative: +wNote.toExponential(2), ours: ourF.map((f) => +f.toFixed(2)), library: libF.map((f) => +f.toFixed(2)) });
        // a planted wave on it: every note in each ear is the same note played alone at the same point of its recording
        // (the recording's own pitch drifts a little: this organ has a tremulant), times that ear's Doppler factor at the
        // note's start; a new note at every crossing (sources started: notes x zones x 2 ears). At rate x fac, the
        // recording is read fac times as fast, so the point of it at time u after the note's start is u x fac.
        const S19 = { ...S3, inst }, proto = AudioBufferSourceNode.prototype, keepStart = proto.start;
        let starts = 0;
        proto.start = function (...a) { starts++; return keepStart.apply(this, a); };
        let L19, R19;
        try { [L19, R19] = await render({ s: S19, seconds: at(PW.t1) + 1.5 }); } finally { proto.start = keepStart; }
        const alone = new Map();
        const aloneOf = async (bar) => {
          if (!alone.has(bar)) { const oc = new OfflineAudioContext(1, Math.round(2.5 * rate), rate); startNote(oc, oc.destination, inst.notes[bar], 1, 0); alone.set(bar, (await oc.startRendering()).getChannelData(0)); }
          return alone.get(bar);
        };
        let worst = 0; const got = [];
        for (let i = 0; i < PW.notes.length; i++) {
          const a = at(PW.notes[i].t), b = i + 1 < PW.notes.length ? at(PW.notes[i + 1].t) : at(PW.t1);
          if (b - a < 0.2) continue;
          const m = 0.5 * (a + b) + 0.03, w = Math.min(0.12, 0.35 * (b - a)), bar = PW.notes[i].bar, x1 = await aloneOf(bar);
          for (let ch = 0; ch < 2; ch++) {
            const e0 = earsOf(stateAt(PW, PW.notes[i].t > PW.t0 ? PW.notes[i].t : PW.t0), E, sep, c3, true)[ch], fac = e0.fac;
            const u0 = (m - w - a - e0.dl) * fac, u1 = (m + w - a - e0.dl) * fac;          // that stretch of the recording
            const ref = pitchNear(x1, u0, u1, FR[bar]);
            const want = peakNear(x1, u0, u1, ref) * fac, have = peakNear(ch ? R19 : L19, m - w, m + w, ref * fac);
            worst = Math.max(worst, Math.abs(have / want - 1)); got.push([NAMES[PW.notes[i].bar], ch ? "R" : "L", +have.toFixed(2), +want.toFixed(2)]);
          }
        }
        const wantStarts = 2 * PW.notes.reduce((n, x) => n + inst.notes[x.bar].zones.length, 0);
        ok("rendered on a SoundFont instrument: each note in each ear is that note alone, at the same point of its recording, times that ear's Doppler factor at the note's start (within 0.3 %), and every crossing starts a new note",
           got.length >= 6 && worst < 0.003 && starts === wantStarts, { worstRelative: +worst.toExponential(2), sourcesStarted: starts, want: wantStarts, notes: got });
        // glide on a SoundFont instrument: late in the note where the Doppler factor changes most, the pitch is the same note
        // alone, at the point of its recording reached by then, times the factor the glide has reached (within 0.3 %). The
        // glide is worked out step by step, as for the organ: every 10 ms of listening a new target (the factor then),
        // followed with a 20 ms time constant; the recording is read at rate x that factor, so the point reached is its
        // running sum over listening time from the note's start (after the ear's delay)
        {
          let pick = null;
          for (let i = 0; i + 1 < PW.notes.length; i++) for (let ch = 0; ch < 2; ch++) {
            const a = at(PW.notes[i].t), b = at(PW.notes[i + 1].t);
            if (b - a < 0.4) continue;
            const tl = PW.notes[i].t + 0.75 * (PW.notes[i + 1].t - PW.notes[i].t);
            const f0 = earsOf(stateAt(PW, PW.notes[i].t), E, sep, c3, true)[ch].fac, f1 = earsOf(stateAt(PW, tl), E, sep, c3, true)[ch].fac;
            if (!pick || Math.abs(f1 / f0 - 1) > Math.abs(pick.f1 / pick.f0 - 1)) pick = { i, ch, f0, f1, tl };
          }
          const [Lg, Rg] = await render({ s: { ...S19, glide: true }, seconds: at(PW.t1) + 0.2 });
          const bar = PW.notes[pick.i].bar, x1 = await aloneOf(bar), a = at(PW.notes[pick.i].t), mL = at(pick.tl);
          const facRec = (t) => earsOf(stateAt(PW, t), E, sep, c3, true)[pick.ch], dl0 = facRec(PW.notes[pick.i].t).dl;
          const stepR = GRID_S / 20, dtL = 1e-5;
          let feff = pick.f0, tgt = pick.f0, m = Math.floor(PW.notes[pick.i].t / stepR + 1e-9) + 1, u = 0, u0 = null, u1 = null, fsum = 0, fn = 0;
          for (let tau = a; tau < mL + 0.06; tau += dtL) {
            while (at(m * stepR) <= tau) { tgt = facRec(m * stepR).fac; m++; }
            feff = tgt + (feff - tgt) * Math.exp(-dtL / GLIDE_S);
            if (tau >= a + dl0) u += dtL * feff;
            if (u0 === null && tau >= mL - 0.06) u0 = u;
            if (tau >= mL - 0.06) { fsum += feff; fn++; }
          }
          u1 = u;
          const fEff = fsum / fn, ref = pitchNear(x1, u0, u1, FR[bar]);
          const want = peakNear(x1, u0, u1, ref) * fEff, have = peakNear(pick.ch ? Rg : Lg, mL - 0.06, mL + 0.06, ref * fEff);
          ok("rendered on a SoundFont instrument with glide: inside a note the pitch follows the Doppler factor of the moment (the note alone at the point of its recording reached, times that factor, within 0.3 %)",
             Math.abs(pick.f1 / pick.f0 - 1) > 0.02 && Math.abs(have / want - 1) < 0.003,
             { have: +have.toFixed(2), want: +want.toFixed(2), glideReached: +fEff.toFixed(4), factorThen: +pick.f1.toFixed(4), factorAtStart: +pick.f0.toFixed(4), note: NAMES[bar], ear: pick.ch ? "R" : "L" });
        }
        // the wave's end: its last note released with the instrument's own release time, then silence
        const lastEnv = inst.notes[PW.notes[PW.notes.length - 1].bar].env, r1 = at(PW.t1), steady = rms(L19, r1 - 0.15, r1 - 0.01);
        const tail = rms(L19, r1 + lastEnv.release + 0.1, r1 + lastEnv.release + 0.3) / steady, just = rms(L19, r1 + 0.002, r1 + 0.012) / steady;
        ok(`rendered on a SoundFont instrument: the wave's last note is released with the instrument's own release (${(lastEnv.release * 1000).toFixed(0)} ms), then silence`,
           steady > 1e-3 && tail < 1e-4 && (lastEnv.release < 0.05 || just > 0.3), { justAfter: +just.toFixed(3), afterRelease: +tail.toExponential(1) });
        // the time difference between the ears, no Doppler: the farther ear later by its delay (within 1 sample)
        {
          const [L0, R0] = await render({ s: { ...S19, dop: 0 }, seconds: at(T0 + 0.06) });
          const t = T0 + 0.04, mm2 = at(t), [eL, eR] = earsOf(stateAt(PW, t), E, sep, 0, true), want = (eL.dl - eR.dl) * rate;
          const i0 = Math.round((mm2 - 0.03) * rate), n = Math.round(0.06 * rate);
          let best = 0, bv = -Infinity;
          for (let lag = -60; lag <= 60; lag++) { let v = 0; for (let i = i0; i < i0 + n; i++) v += L0[i] * R0[i - lag]; if (v > bv) { bv = v; best = lag; } }
          ok("rendered on a SoundFont instrument without Doppler: the farther ear hears it later by the difference of the delays (within 1 sample)",
             Math.abs(best - want) <= 1 && Math.abs(want) > 3, { lagSamples: best, wantSamples: +want.toFixed(2) });
        }
        // a new clock while it sounds: every note it started stops (silent once the 80 ms fade is done)
        {
          const calls = [{ at: 1.0, call: (source, c) => { c.A = { tH: T0 + 50, aA: 1.0 + P.LEAD_S, speed: 1 / 20 }; source.reset(c, 1.0); } }];
          const [L20] = await render({ s: S19, seconds: 1.5, calls });
          ok("rendered on a SoundFont instrument: a new clock stops every note it started", rms(L20, 0.9, 0.99) > 1e-3 && rms(L20, 1.1, 1.5) < 1e-6,
             { before: +rms(L20, 0.9, 0.99).toExponential(1), after: rms(L20, 1.1, 1.5) });
        }
        // the menu: the organ and the page's instruments; the organ by default; the address keeps the choice
        // (its width, with the settings shown: wide enough to read an instrument's name)
        const panel = document.getElementById("vsound"), wasShown = panel && panel.style.display;
        if (panel) panel.style.display = "block";
        const menuW = ui && ui.inst ? ui.inst.getBoundingClientRect().width : 0;
        if (panel) panel.style.display = wasShown;
        const q = new URLSearchParams(), keepProg = set.prog;
        set.prog = 19; toHash(q); set.prog = -1; fromHash(q); const back = set.prog; set.prog = keepProg;
        const marimba = (VISOND.soundfont.presets.find((x) => x[0] === DEF.prog) || [])[1];
        ok(`the Instrument menu: the organ and the page's ${VISOND.soundfont.presets.length} instruments, the marimba by default (${marimba}); the address keeps the choice`,
           ui && ui.inst && ui.inst.options.length === VISOND.soundfont.presets.length + 1 && ui.inst.options[0].value === "-1" && DEF.prog === 12 && marimba === "Marimba" && back === 19 && menuW >= 120,
           { options: ui && ui.inst ? ui.inst.options.length : null, fromAddress: back, menuWidth_px: menuW });
        // another scale: the instrument is read again at its notes; its top bar against the library playing that note
        const keepScale = set.scale, keepP = set.prog, keepInst = set.inst;
        set.prog = 19; await useScale("Pentatonic Major");
        const pi = set.inst, midi = MIDI_OF.slice(), f7 = FR[7], n7 = Math.round(0.6 * rate);
        const eng7 = new core.SpessaSynthProcessor(rate, { eventsEnabled: false });
        eng7.soundBankManager.addSoundBank(bank, "main");
        if (eng7.ready) await eng7.ready;
        eng7.programChange(0, 19); eng7.noteOn(0, midi[7], VELOCITY);
        const L7b = new Float32Array(n7), R7b = new Float32Array(n7);
        for (let i = 0; i < n7; i += 128) eng7.process(L7b, R7b, i, Math.min(128, n7 - i));
        const lib7 = pitchNear(L7b, 0.25, 0.55, f7), oc7 = new OfflineAudioContext(1, n7, rate);
        startNote(oc7, oc7.destination, pi.notes[7], 1, 0);
        const our7 = pitchNear((await oc7.startRendering()).getChannelData(0), 0.25, 0.55, f7);
        set.prog = keepP; set.inst = keepInst; set.scale = keepScale; setNotes(keepScale);
        ok("Scale Pentatonic Major: the instrument is read again at C4 D4 E4 G4 A4 C5 D5 E5, and its top bar (E5) sounds at the pitch the library plays E5 at (within 0.1 %)",
           pi && pi.midi.join(" ") === "60 62 64 67 69 72 74 76" && Math.abs(our7 / lib7 - 1) < 0.001 && Math.abs(f7 - hz(76)) < 1e-9,
           { notes: pi ? pi.midi : null, ours: +our7.toFixed(2), library: +lib7.toFixed(2), equalTempered: +f7.toFixed(2) });
      }
      // a new clock 3 ms before a voice was to start (a speed change, a loop, a pan, a skip): it never sounds
      {
        const calls = [{ at: 0.097, call: (source, c) => { c.A = { tH: T0 + 50, aA: 0.097 + P.LEAD_S, speed: 1 / 20 }; source.reset(c, 0.097); } }];
        const [L4] = await render({ s: S3, seconds: 0.5, calls });
        ok("rendered: a voice stopped just before its start never sounds (no click)", rms(L4, 0, 0.5) < 1e-7, { rms: rms(L4, 0, 0.5) });
      }
    } catch (err) {
      ok("rendered: the sound of planted waves", false, err.stack || err.message);
    }
    // Save clip's sound (Matt, 2026-12-11: "save clip isn't saving the sound"): the player's off-line render, the one
    // Save clip uses, has the waves in it. A wave whose gate is open at its start, with no other wave sounding near
    // it: silence before it, then sound from its start's time on the clip's clock ((t - a) / speed); and silence over
    // a stretch with no wave
    {
      const sp = 1 / 20, by = W.waves.slice().sort((x, y) => x.t0 - y.t0);
      const w = by.find((x) => x.t1 - x.t0 > 0.1 && gateOf(x, x.t0) && !by.some((y) => y !== x && y.t1 > x.t0 - 0.1 && y.t0 < x.t0 + 0.02));
      let gap = null;                       // 0.3 s with no wave, 0.1 s clear of the one before (its release)
      for (let i = 1; i < by.length && !gap; i++) {
        const end = Math.max(...by.slice(0, i).map((y) => y.t1));
        if (by[i].t0 - end > 0.45) gap = end + 0.1;
      }
      if (!w || gap === null) ok("Save clip's sound: the waves are in it", false, { wave: !!w, gap });
      else {
        const a = w.t0 - 0.05, b = w.t0 + 0.15, m = await Sonify.renderSound(a, b, sp, (b - a) / sp), R = m.rate;
        const both = m.channels[0].map((v, i) => Math.abs(v) + Math.abs(m.channels[1][i]));
        const peak = both.reduce((q, v) => Math.max(q, v), 0), on = both.findIndex((v) => v > 0.01 * peak), want = (w.t0 - a) / sp;
        const g = await Sonify.renderSound(gap, gap + 0.3, sp, 0.3 / sp), quiet = Math.max(...g.channels.map((x) => x.reduce((q, v) => Math.max(q, Math.abs(v)), 0)));
        // a long clip on a SoundFont instrument (the marimba), as Matt saved it (2,546.06 to 2,550.466 s at 1/5): every note
        // whose gate is open is heard, the first 60 ms after it louder than 1e-3 RMS. (Voices unhooked while the clip's
        // sound was handed over, before the render, were silent: only the last notes were heard.)
        const keepP = set.prog, keepI = set.inst;
        await useProgram(12);
        const la = 2546.06, lb = 2550.466, ls = 0.2, L = await Sonify.renderSound(la, lb, ls, (lb - la) / ls);
        const inst = set.inst && set.inst.name;
        set.prog = keepP; set.inst = keepI;
        const lr = (x, i0, i1) => { let q = 0; for (let i = i0; i < i1; i++) q += x[i] * x[i]; return Math.sqrt(q / Math.max(1, i1 - i0)); };
        let due = 0, heard = 0; const missed = [];
        for (const v of W.waves) for (const nt of v.notes) {
          if (nt.t < la + 0.02 || nt.t > lb - 0.02 || !gateOf(v, nt.t) || !gateOf(v, nt.t + 0.06 * ls)) continue;
          due++;
          const i0 = Math.round((nt.t - la) / ls * L.rate), lvl = Math.max(lr(L.channels[0], i0, i0 + Math.round(0.06 * L.rate)), lr(L.channels[1], i0, i0 + Math.round(0.06 * L.rate)));
          if (lvl > 1e-3) heard++; else if (missed.length < 6) missed.push([v.i, +nt.t.toFixed(3), +lvl.toExponential(1)]);
        }
        ok(`Save clip's sound, a ${((lb - la) / ls).toFixed(0)} s clip on ${inst}: every note whose gate is open is heard`,
           inst === "Marimba" && due > 20 && heard === due, { notes: due, heard, missed });
        // Save clip's picture has the dot, the wheel and the key (Matt, 2026-12-11: "it's saving out without the lookup table
        // & the dot"): a clip of a wave with a dot, at real time (6 frames): every fully opaque pixel of the page's own
        // drawing for a frame's time is the same pixel in the clip's frame, and the dot's centre is the dot's color
        {
          const spSel = document.querySelector('[data-key="speed"]'), keepSp = spSel ? spSel.value : null, wv = by.reduce((m, x) => (x.t1 - x.t0 > m.t1 - m.t0 ? x : m), by[0]);
          const res = { frames: 0, opaque: 0, wrong: 0, dots: 0, dotWrong: 0, keyInk: 0 };
          let err = null;
          if (!spSel) err = "no speed menu";
          else if (wv.t1 - wv.t0 < 0.25) err = "no wave lasts 0.25 s";
          else {
            const a2 = wv.t0 + 0.02;
            spSel.value = "1"; spSel.dispatchEvent(new Event("change"));
            Sonify.setLoop(a2, a2 + 0.2);
            try {
              await Clip.make(async (k, t, canvas) => {
                const gc = canvas.getContext("2d"), dpr = layout.dpr, B = panelBox(), ox = Math.round(B.x * dpr), oy = Math.round(B.y * dpr);
                const all = cv.getContext("2d").getImageData(0, 0, cv.width, cv.height).data, same = cv.width === Math.round(B.w * dpr);
                if (!same) { err = "the page's canvas is not at the clip's scale"; return; }
                const clipPx = gc.getImageData(ox, oy, cv.width, cv.height).data, R0 = VideoPanel.pictureRect(), K = keyBox(R0);
                res.frames++;
                for (let j = 0; j < cv.height; j += 2) for (let i = 0; i < cv.width; i += 2) {
                  const o = (j * cv.width + i) * 4;
                  if (all[o + 3] !== 255) continue;
                  res.opaque++;
                  if (Math.abs(all[o] - clipPx[o]) > 2 || Math.abs(all[o + 1] - clipPx[o + 1]) > 2 || Math.abs(all[o + 2] - clipPx[o + 2]) > 2) res.wrong++;
                  if (Math.hypot((i / dpr + B.x) - K.x, (j / dpr + B.y) - K.y) < K.r) res.keyInk++;      // (an opaque pixel inside the key: its words and arrows)
                }
                for (const d of dotsAt(R0, t, hueLut())) {
                  const i = Math.round((d.X - B.x) * dpr), j = Math.round((d.Y - B.y) * dpr);
                  if (i < 0 || j < 0 || i >= cv.width || j >= cv.height) continue;
                  res.dots++;
                  const o = (j * cv.width + i) * 4;
                  if (Math.abs(clipPx[o] - d.color[0]) > 2 || Math.abs(clipPx[o + 1] - d.color[1]) > 2 || Math.abs(clipPx[o + 2] - d.color[2]) > 2) res.dotWrong++;
                }
              });
            } catch (e) { err = String(e && e.message || e); }
            Sonify.clearLoop();
            spSel.value = keepSp; spSel.dispatchEvent(new Event("change"));
          }
          ok("Save clip's picture: the dot, the wheel and the key are over each frame, every fully opaque pixel of the page's drawing for that time the same in the clip, each dot's centre in its color",
             !err && res.frames >= 5 && res.opaque > 200 && res.wrong === 0 && res.keyInk > 10 && res.dots >= res.frames && res.dotWrong === 0, { ...res, err });
        }
        ok("Save clip's sound: the waves are in it, a wave first heard at its start's time on the clip's clock (within 30 ms), silent before it and where no wave is",
           peak > 1e-3 && on / R >= want - 0.002 && on / R <= want + 0.03 && quiet < 1e-6,
           { wave: w.i, start: +w.t0.toFixed(3), peak: +peak.toFixed(4), heardAt_s: +(on / R).toFixed(4), wanted_s: +want.toFixed(4), gapAt: +gap.toFixed(3), gapPeak: quiet });
      }
    }
    // the session's own waves: counted again from waves.json (two or more rows with a rim angle, times increasing)
    {
      const all = W.waves.flatMap((w) => w.notes.map((n) => n.t >= w.t0 - 1e-12 && n.t <= w.t1 + 1e-12)).every(Boolean);
      const playable = raw.waves.filter((w) => { const r = w.rows.filter((x) => x[4] !== null); return r.length >= 2 && r.every((x, i) => i === 0 || x[0] > r[i - 1][0]); }).length;
      ok(`this session: ${W.waves.length} waves sound (of ${VISOND.spiral_sound.n_waves}), as many as waves.json has with two or more rows with a rim angle, each with its notes inside its own span`,
         W.waves.length === playable && W.waves.length + W.silent.length === raw.waves.length && raw.waves.length === VISOND.spiral_sound.n_waves && all && W.waves.length > 0,
         { sounding: W.waves.length, playableInFile: playable, silent: W.silent, notes: W.waves.reduce((n, w) => n + w.notes.length, 0) });
    }
    // looping the wave on the screen: a time inside a wave no other overlaps picks that wave; a time between waves, the
    // next; its loop runs from half a frame before its first frame to half a frame after its last
    {
      const lone = W.waves.find((w, i) => W.waves.every((o, j) => j === i || o.t1 < w.t0 || o.t0 > w.t1) && i > 0);
      const mid = 0.5 * (lone.t0 + lone.t1), before = W.waves[lone.i - 1], gapT = 0.5 * (before.t1 + lone.t0);
      const between = before.t1 < lone.t0 && W.waves.every((o) => !(o.t0 <= gapT && gapT <= o.t1));
      const lp = waveLoop(lone);
      ok("looping the wave on the screen: the wave sounding at that time, else the next; its loop is its frames plus half a frame each side",
         waveOnScreen(mid) === lone && (!between || waveOnScreen(gapT) === lone) && Math.abs(lp.a - (lone.t0 - W.dt / 2)) < 1e-12 && Math.abs(lp.b - (lone.t1 + W.dt / 2)) < 1e-12,
         { wave: lone.id, picked: waveOnScreen(mid).id, gapChecked: between });
    }
    // the drawing sits on the movie's picture: camera pixel (1, 1) (counted from 1) has its centre half a pixel in from
    // the picture's top left as the browser draws the video (object-fit: contain), the far corner falls on the picture's,
    // the pointer's place maps back to the same pixel, and the canvas covers the video
    {
      drawnKey = ""; draw();
      const v = VideoPanel.element, R = VideoPanel.pictureRect(), box = v ? v.getBoundingClientRect() : null, cr = cv.getBoundingClientRect();
      const st = document.getElementById("stage").getBoundingClientRect();
      const sc = box ? Math.min(box.width / v.videoWidth, box.height / v.videoHeight) : NaN;
      const left = box && box.left + (box.width - v.videoWidth * sc) / 2 - st.left, top = box && box.top + (box.height - v.videoHeight * sc) / 2 - st.top;
      const c1 = R && toScreen(R, 1, 1), cN = R && toScreen(R, v.videoWidth + 0.5, v.videoHeight + 0.5);
      const back = R && fromScreen(R, ...toScreen(R, 123.4, 456.7));
      const d = R ? Math.max(Math.abs(c1[0] - (left + 0.5 * sc)), Math.abs(c1[1] - (top + 0.5 * sc)),
                             Math.abs(cN[0] - (left + v.videoWidth * sc)), Math.abs(cN[1] - (top + v.videoHeight * sc)),
                             Math.abs(back[0] - 123.4), Math.abs(back[1] - 456.7)) : Infinity;
      const fine = d < 1e-6 && Math.abs(cr.left - box.left) < 0.6 && Math.abs(cr.top - box.top) < 0.6 && Math.abs(cr.width - box.width) < 0.6 && Math.abs(cr.height - box.height) < 0.6;
      ok("the drawing lands on the movie's picture: pixel (1, 1) half a pixel in from the picture's corner, the far corner on its corner, the pointer mapped back exactly",
         fine, { largestDifference_px: d, cssPxPerCameraPixel: sc });
      // what is drawn, read back at the middle of five waves' spans (each sounding alone there): at the emitter, the dot,
      // the negative of the lanes' color (traces.js) for the emitter's phase and amplitude; in the wheel, at the same
      // phase and fullness, the same dot; elsewhere in the wheel, the lanes' color for each pixel's angle and distance
      // from the centre; and nothing else anywhere (no rim, bars or ears)
      const pa = Traces.debug.list.find((t) => t.image && t.value === "phase_amp");
      if (R && set.draw && pa && hueLut()) {
        const dpr = cv.width / cv.getBoundingClientRect().width, B0 = panelBox();
        const read = (X, Y) => Array.from(g.getImageData(Math.floor((X - B0.x) * dpr), Math.floor((Y - B0.y) * dpr), 1, 1).data);
        const near = (a, b, tol) => a[3] > 250 && [0, 1, 2].every((c) => Math.abs(a[c] - b[c]) <= tol);
        const alone = W.waves.filter((w) => W.waves.every((o) => o === w || o.t1 < w.t0 || o.t0 > w.t1));
        let bad = 0, wheelBad = 0, wheelN = 0, extra = 0; const seen = [];
        for (const w of [0.02, 0.2, 0.4, 0.6, 0.8].map((f) => alone[Math.floor(f * alone.length)]).filter(Boolean)) {
          const t = 0.5 * (w.t0 + w.t1), stt = stateAt(w, t), em = emitterAt(w, t), sv = fullness(em.amp, W.lo, W.hi, W.log);
          drawnKey = ""; draw(t);
          const want = negative(Traces.debug.imageRgb(pa, { index: phaseByte(em.ph), s: sv }));
          const [X, Y] = toScreen(R, stt.px / W.mm, stt.py / W.mm), Wb = wheelBox(R), [WX, WY] = wheelAt(Wb, em.ph, sv);
          const onBrain = read(X, Y), inWheel = read(WX, WY);
          if (!near(onBrain, want, 1) || !near(inWheel, want, 1)) bad++;
          seen.push({ wave: w.id, phase_deg: +(em.ph * 180 / Math.PI).toFixed(1), amp: +em.amp.toFixed(3), want, onBrain, inWheel });
          // the wheel away from the dot: 24 points, each against the lanes' color for that device pixel's own centre
          for (let k = 0; k < 24; k++) {
            const phk = -Math.PI + (k + 0.5) * 2 * Math.PI / 24, sk = [0.1, 0.45, 0.8][k % 3], [PX, PY] = wheelAt(Wb, phk, sk);
            if (Math.hypot(PX - WX, PY - WY) < DOT_PX + 2) continue;
            const xd = Math.floor((PX - B0.x) * dpr), yd = Math.floor((PY - B0.y) * dpr), cxp = B0.x + (xd + 0.5) / dpr, cyp = B0.y + (yd + 0.5) / dpr;
            const lane = Traces.debug.imageRgb(pa, { index: phaseByte(Math.atan2(-(cyp - Wb.y), cxp - Wb.x)), s: Math.hypot(cxp - Wb.x, cyp - Wb.y) / Wb.r });
            wheelN++; if (!near(read(PX, PY), lane, 8)) wheelBad++;
          }
          // nothing drawn outside the dot and the wheel
          const all = g.getImageData(0, 0, cv.width, cv.height).data;
          for (let j = 0; j < cv.height; j += 2) for (let i = 0; i < cv.width; i += 2) {
            if (all[(j * cv.width + i) * 4 + 3] === 0) continue;
            const x = B0.x + (i + 0.5) / dpr, y = B0.y + (j + 0.5) / dpr;
            const Kb = keyBox(R);
            if (Math.hypot(x - X, y - Y) <= DOT_PX + 1 || Math.hypot(x - Wb.x, y - Wb.y) <= Wb.r + 2 || Math.hypot(x - Kb.x, y - Kb.y) <= Kb.r + 2) continue;
            extra++;
          }
        }
        // the key beside the wheel (Matt: "put another circle next to the color wheel that names the axes"): the wheel's
        // size, just left of it at its height, not overlapping it, inside the picture, its words drawn (the canvas's text
        // calls recorded) and its circle drawn (pixels read back on its rim)
        {
          const Kq = keyBox(R), Wq2 = wheelBox(R), texts = [], keepFill = CanvasRenderingContext2D.prototype.fillText;
          CanvasRenderingContext2D.prototype.fillText = function (t, ...a) { if (this === g) texts.push(String(t)); return keepFill.call(this, t, ...a); };
          try { drawnKey = ""; draw(0.5 * (W.waves[0].t0 + W.waves[0].t1)); } finally { CanvasRenderingContext2D.prototype.fillText = keepFill; }
          const dprK = cv.width / cv.getBoundingClientRect().width, B1 = panelBox();
          const rim = [0, 0.5, 1, 1.5].map((q) => { const a2 = q * Math.PI; return Array.from(g.getImageData(Math.floor((Kq.x + (Kq.r - 0.5) * Math.cos(a2) - B1.x) * dprK), Math.floor((Kq.y + (Kq.r - 0.5) * Math.sin(a2) - B1.y) * dprK), 1, 1).data)[3]; });
          const placed = Kq.r === Wq2.r && Kq.y === Wq2.y && Kq.x < Wq2.x && Wq2.x - Kq.x >= 2 * Kq.r && Kq.x - Kq.r >= R.x && Kq.y - Kq.r >= R.y;
          ok("the key beside the wheel: the wheel's size, just left of it at its height, inside the picture, drawn, its words \"r = amplitude\" and \"θ = phase\"",
             placed && KEY_WORDS.every((w) => texts.includes(w)) && rim.every((a2) => a2 > 0),
             { key: { x: Kq.x - R.x, y: Kq.y - R.y, r: Kq.r }, wheel: { x: Wq2.x - R.x, y: Wq2.y - R.y }, words: texts, rimAlpha: rim });
        }
        // the wheel inside the picture's top right quarter (Matt: "put the LUT in the upper right")
        const Wq = wheelBox(R), topRight = Wq.x - Wq.r >= R.x + R.w / 2 && Wq.x + Wq.r <= R.x + R.w && Wq.y - Wq.r >= R.y && Wq.y + Wq.r <= R.y + R.h / 2;
        ok("what is drawn: at each of five waves' emitters a dot in the negative of the lanes' color there, the same dot in the wheel at that phase and fullness, the wheel in the lanes' colors inside the picture's top right quarter, and nothing else",
           bad === 0 && seen.length === 5 && wheelN > 80 && wheelBad === 0 && extra === 0 && topRight,
           { dots: seen, wheelPoints: wheelN, wheelWrong: wheelBad, drawnElsewhere: extra, wheel: { x: Wq.x - R.x, y: Wq.y - R.y, r: Wq.r, pictureW: R.w, pictureH: R.h } });
      } else ok("what is drawn", false, "no picture, the drawing switched off, no phase and amplitude lane, or no phase_hue colors");
      drawnKey = "";
    }
    return { passed: checks.filter((c) => c.pass).length, total: checks.length, checks };
  }

  return { setup, test, prepare, notesOf, stateAt, earsOf, soundSpeed, skipTarget, makeSource,
           get debug() { return { W, set, src, FR, NAMES, STEP }; } };
})();
