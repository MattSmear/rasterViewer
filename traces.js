// Behavioral traces under the raster (optional).
//
// If data/traces.json exists (written by traces/prep_traces.py), each trace it lists is drawn in
// its own lane below the raster, on the raster's time axis. A trace is a regularly sampled
// series: sample i belongs to time t0 + i * dt on the viewer's clock; NaN marks missing data.
//
// How a lane is drawn:
//   - black background, a gray dashed line at zero, the trace as a white line;
//   - the area between zero and the trace is shaded, green above zero and red below, and the
//     shade deepens with distance from zero. The vertical range of a lane never changes with
//     the view, so in a window too short to show any change over time the height and shade of
//     the band still show the level;
//   - when a screen column holds two or more samples, the white line is their mean, and a
//     translucent band spans their smallest to their largest value, so brief events stay
//     visible at any zoom. The mean, minimum and maximum of a column are exact (no sample is
//     skipped or counted twice): see aggregate().
//
// A trace of "kind": "blocks" in traces.json is a recording too long to hold in the page, such as
// 3 hours of audio at 30 kHz (webview.py write_audio_trace). Its "file" lists, for each block of
// "block" samples, the smallest, the largest and the sum; "raw_file" holds every sample as 16-bit
// numbers, and the page fetches a piece of it by byte range only when the view is narrow enough to
// show single samples (at most RAW_MAX_SAMPLES in view). It is drawn the same way as any trace
// (mean as the line, smallest to largest as the band) from the samples when they are at hand, and
// otherwise from the blocks, each block counted in exactly one screen column (a column's edges
// are moved to the nearest block edge: less than one block of samples, 32, in a column of hundreds).
//
// A trace of "kind": "spectrogram" is a picture of the sound over time (webview.py write_spectrogram):
// "levels" lists files of bytes, frame after frame, each frame its "n_bins" frequencies from 0 up; level 0
// is every frame (the sound's spectrum, "hop" samples after the last), each coarser level the average
// power of "pool" frames of the one below. A byte is a level in dB, evenly from store[0] (byte 0) to
// store[1] (byte 255). The page fetches pieces of the level files by byte range, picks the coarsest
// level whose frames are no longer than a screen column, and shows in each column, at each frequency,
// the average power of the frames in it (each frame in exactly one column, the column's edges moved to
// frame edges), in dB, in the colors of ropa from db[0] (white) to db[1] (yellow), cut at both ends.
// The average of power, not the largest value: the largest of hundreds of quiet frames is already loud.
//
// A trace of "kind": "image" is a picture of a movie over time (ViSoND/spirals/make_page.py: the rotating waves of a
// widefield session): its rows are blocks of pixels in one order ("x, then y" or "y, then x"), its columns are frames,
// frame j drawn over t0 + (j - 1/2) dt to t0 + (j + 1/2) dt. "levels" lists files of bytes, frame after frame, each
// frame its pooled rows: level k pools "pool" blocks in a row, finest first. A "value": "phase" byte is an angle
// (byte b covers -pi + b 2pi/256 to -pi + (b + 1) 2pi/256) and its "agree" file how much the pooled blocks agree (the
// length of the mean of their unit vectors, times 255); a "value": "dff" byte is dF/F (byte - 128) / 127 * limit.
// The files are fetched whole when the page opens. A lane of h device pixels draws from the coarsest level with at
// least h rows (the finest when none has); device row r covers the pooled rows floor(r rows / h) up to
// floor((r + 1) rows / h) (at least one), weighted by their numbers of blocks. Phase: the angle of their mean
// vector, in the colors of "colormap", faded toward gray ("gray") as that vector shortens (Matt, 2026-12-10: "1a");
// dF/F: their mean, -limit to +limit across "colormap". One canvas holds every frame of the lane at its height, and
// the view draws its part of it, a frame per column without smoothing (zoomed out, a column shows one frame).
// A "value": "phase_amp" lane (Matt, 2026-12-11: "a phase/amplitude map that is in HSV") has, for each level, the phase
// byte of each pooled row and an "amp" file: the size of the pooled blocks' mean complex value (amplitude x e^(i phase),
// in %) as byte / 255 x "amp_max". A device row is the mean of its pooled rows' complex values, weighted by their
// numbers of blocks; its color is (1 - s) x white + s x "colormap"[its angle's byte], s = (its size - "amp_lo") /
// ("amp_hi" - "amp_lo") cut to 0..1: hue the phase, white to full color with the amplitude (HSV with value 1). With
// "amp_scale": "log" (Matt, 2026-12-11: "let's put S & V on a log scale for df/f"; V stays 1), s = log(size /
// amp_lo) / log(amp_hi / amp_lo), cut to 0..1.
// With "upsample" U and "smooth_sigma_bins" (Matt, 2026-12-11: "akin to how I do placemaps, upsample then smooth. up
// sample 10x, smooth 11px width or so"; "this is a 1D smooth"), such a lane is drawn smoothed in time: each device
// row's frames become U columns each, and its complex values a Gaussian of sigma smooth_sigma_bins frames (cut at 2
// sigma, symmetric at the ends), as his place maps are smoothed (ViSoND/spirals/spiral_export.py upsample_smooth_1d is
// the Python of it). U is cut so that the drawing stays under 32,767 columns. The readout gives the frame's own values.
// ?imagetest=1 compares pixels with those make_page.py worked out ("checks").
//
// A trace of "kind": "labels" (Matt, 2026-12-16, the Datta lab session's behavioral syllables: "a few pixels tall, solid
// colored, each time window displaying the current syllable") is a strip that says which of a set of labels holds at
// each time. Its "file" holds, little-endian, the n + 1 times (64-bit floats, seconds) that bound n segments, then the
// n labels (one byte each); "colors" and "names" give each label its "#rrggbb" and its words. Segment i is label i from
// time i to time i + 1; before the first time and after the last nothing is drawn. A device column of the lane shows the
// label that holds longest within it (a zoomed-out strip shows each column's main label, not the last one drawn; the
// first of equal ones wins); the readout names the label under the pointer and the segment's start and end. Its height
// is its "share", as for any lane (a few pixels: a share well under 1). "n_labels_sum", "t_first" and "t_last" are the
// file's totals, for the self-test.
//
// A line lane (an entry of traces.json) or a roll lane (player.json "rolls") may give "color_by": the name of a labels
// lane (Matt, 2026-12-16: "color all the traces in the color of the current syllable"). A line is then drawn in the color of
// the label that holds at each stretch of it (from one point to the next, the color holding at their middle), a roll lane's
// marks each in the color holding at the mark's time, whether or not the labels lane is shown.
//
// A lane may give "share" (a roll of player.json, an image entry of traces.json): its part of the height against the
// others' (1 when left out; other lanes are always 1).
//
// A host that cannot serve byte ranges, or limits the size of a file (GitHub Pages: 100 MB), is given the
// same data cut into files: an entry of traces.json may list "parts" (a file cut in pieces, joined in
// order), a trace of blocks may give "raw_pieces" (an address with {n} for the number of a piece of the
// raw file, "raw_pad" digits; with "raw_codec": "flac" each piece is a FLAC file, decoded here to the
// exact samples), and each level of a spectrogram "pieces" and "pad" in the same way. A piece is then
// fetched whole. An address starting with / or http is used as it is, any other is
// taken from the data folder.
//
// Right-click a lane to hide it; traces that are not shown are listed at the bottom left, click
// one to show it. A trace listed with "show": false in traces.json starts out not shown.
// Drag the bar between the raster and the traces to divide the height between them.
// ?tracetest=1 runs a self-test; ?audiotest=1 one for a trace of blocks (below), on the page's own audio.
//
// A ViSoND session (data/player.json, see visond_mode.js) changes two things:
//   - the panel sits ABOVE the raster, so the page reads, from the top: breathing, sniff
//     inhalations, units;
//   - after the traces of traces.json it adds a lane of the sniff inhalations, drawn from the
//     same list the player sounds (VISOND.sniff): one mark per inhalation, at its time, in the
//     row of its sniff-rate bin (the fastest sniffing on top). It is the sniff track of the
//     midimatrix as a piano roll. A mark means at least one inhalation of that bin in that
//     screen column; zoomed in, each mark is one inhalation.
//   - a trace marked "after_sniffs" in traces.json (head rotation, running speed) is moved under the sniff lane.
//   - after those, a lane for each of VISOND.events (player.json "events": blinks, gaze shifts, any
//     list of times): one row of marks, drawn like the sniff lane, from the list the player sounds
//     (each mark plays one drum note; visond_player.js).
//   - a session of piano-roll lanes (player.json "rolls": the electric fish) draws one lane for each, a mark
//     for every event at its time, in its row (row 0 at the bottom), as long as its own note. With "raster":
//     false the page has no units, and the lanes take all the height under the video.
//   - a lane of events with "grows" (the Marks lane, visond_mode.js) is made at its first mark, below the others,
//     and kept in step with its list (grow, called by the player); a loop's ends are drawn across the lanes.
"use strict";

const Traces = (() => {
  const GAP = 12;            // CSS px between the raster and the trace panel (holds the drag bar)
  const LANE_GAP = 6;        // CSS px between lanes
  const MIN_LANE = 10;       // CSS px: the least height of a lane
  const F = 4;               // each pyramid level summarizes F entries of the level below
  const FRAC_DEFAULT = 0.25, FRAC_MIN = 0.04, FRAC_MAX = 0.8;
  // two lanes above the raster need more room; a session may name its own share (player.json "lanes_frac")
  const fracDefault = () => (VISOND ? VISOND.lanes_frac || 0.3 : FRAC_DEFAULT);
  const POS = "40,210,90", NEG = "245,60,50", SHADE_MAX = 0.95;
  const FILE = "traces.json", FORMAT = "rasterViewer-traces-1";

  let list = [];             // the traces, in the order of the file
  let frac = FRAC_DEFAULT;   // share of the plot height given to the trace panel
  let cv = null, g = null, handle = null, chips = null;
  let hoverX = null;         // pointer x over the panel (CSS px in the stage), or null
  let hoverY = null;         // pointer y over the panel (CSS px from its top), or null
  let loadError = null;

  // ------------------------------------------------------------ data
  // levels[0] is the samples themselves; entry j of level k summarizes samples
  // [j * F^k, (j + 1) * F^k): smallest, largest, sum and number of the non-missing ones.
  // base: for a trace of blocks, the blocks themselves ({ n, mn, mx, sum, cnt }) in place of samples.
  function buildPyramid(v, base) {
    const levels = [base || { n: v.length }];
    let n = levels[0].n, prev = base || null;
    while (n > F) {
      const m = Math.ceil(n / F);
      const mn = new Float32Array(m).fill(Infinity), mx = new Float32Array(m).fill(-Infinity);
      const sum = new Float64Array(m), cnt = new Uint32Array(m);
      for (let i = 0; i < n; i++) {
        const j = Math.floor(i / F);
        if (!prev) {
          const x = v[i];
          if (x === x) { if (x < mn[j]) mn[j] = x; if (x > mx[j]) mx[j] = x; sum[j] += x; cnt[j]++; }
        } else if (prev.cnt[i]) {
          if (prev.mn[i] < mn[j]) mn[j] = prev.mn[i];
          if (prev.mx[i] > mx[j]) mx[j] = prev.mx[i];
          sum[j] += prev.sum[i]; cnt[j] += prev.cnt[i];
        }
      }
      prev = { n: m, mn, mx, sum, cnt };
      levels.push(prev);
      n = m;
    }
    return levels;
  }

  // Smallest, largest, sum and count of the non-missing samples with index in [ia, ib).
  // Exact: the range is split into whole pyramid entries, at most 2 (F - 1) per level.
  // For a trace of blocks (no samples, tr.v is null) the indexes are those of blocks.
  function aggregate(tr, ia, ib, o = {}) {
    const v = tr.v, lv = tr.levels, top = lv.length - 1;
    let lo = Math.max(0, ia), hi = Math.min(lv[0].n, ib), k = 0;
    let mn = Infinity, mx = -Infinity, sum = 0, cnt = 0;
    const take = (i) => {
      if (k === 0 && v) {
        const x = v[i];
        if (x === x) { if (x < mn) mn = x; if (x > mx) mx = x; sum += x; cnt++; }
      } else {
        const L = lv[k], c = L.cnt[i];
        if (c) { if (L.mn[i] < mn) mn = L.mn[i]; if (L.mx[i] > mx) mx = L.mx[i]; sum += L.sum[i]; cnt += c; }
      }
    };
    while (lo < hi) {
      if (k === top) { while (lo < hi) take(lo++); break; }
      while (lo < hi && lo % F) take(lo++);
      while (lo < hi && hi % F) take(--hi);
      lo /= F; hi /= F; k++;
    }
    o.mn = mn; o.mx = mx; o.sum = sum; o.cnt = cnt;
    return o;
  }

  function makeTrace(d, v) {
    if (!(d.dt > 0) || !Number.isFinite(d.t0)) throw new Error(`trace ${d.name}: bad t0 or dt`);
    if (v.length !== d.n) throw new Error(`trace ${d.name}: ${v.length} samples, the list says ${d.n}`);
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < v.length; i++) { const x = v[i]; if (x === x) { if (x < lo) lo = x; if (x > hi) hi = x; } }
    let ylim = Array.isArray(d.ylim) && d.ylim[1] > d.ylim[0] ? d.ylim.slice(0, 2) : null;
    if (!ylim) ylim = lo < hi ? [Math.min(lo, 0), Math.max(hi, 0)] : [-1, 1];
    return { name: d.name, label: d.label || d.name, unit: d.unit || "", t0: d.t0, dt: d.dt, n: d.n,
             share: d.share > 0 ? d.share : 1,                // its part of the height against the other lanes' (see lanes())
             colorBy: d.color_by || null,                     // the name of a labels lane whose colors the line takes
             ylim, v, levels: buildPyramid(v), hidden: d.show === false, rect: null, info: d,
             // a ViSoND session: a plain line on white (the self-test's own traces keep the original look)
             style: VISOND ? VisondMode.TRACE_STYLE : null, shade: !VISOND,
             // a ViSoND session draws no numbers on a trace's axis (Matt, 2026-12-02)
             axis: !VISOND };
  }

  // ------------------------------------------------------------ a trace of blocks (see the top of this file)
  const RAW_MAX_SAMPLES = 1 << 19;       // a view with more samples than this is drawn from the blocks
  const RAW_KEEP = 64;                   // pieces of the raw file kept in memory (the least recently used go)

  // d: the entry of traces.json; buf: the contents of its block file (smallest and largest, 16-bit
  // numbers, then the sums, 32-bit, one of each per block).
  function makeBlocksTrace(d, buf) {
    const nb = d.n_blocks, B = d.block;
    if (!(nb > 0) || !(B >= 1 && B <= 255) || buf.byteLength !== nb * 8 || Math.ceil(d.n / B) !== nb)
      throw new Error(`trace ${d.name}: its block file does not match its list`);
    if (!(d.dt > 0) || !Number.isFinite(d.t0) || !Array.isArray(d.ylim) || !(d.ylim[1] > d.ylim[0]))
      throw new Error(`trace ${d.name}: bad t0, dt or ylim`);
    const base = { n: nb, mn: new Int16Array(buf, 0, nb), mx: new Int16Array(buf, 2 * nb, nb),
                   sum: new Int32Array(buf, 4 * nb, nb), cnt: new Uint8Array(nb).fill(B) };
    base.cnt[nb - 1] = d.n - B * (nb - 1);
    return { name: d.name, label: d.label || d.name, unit: d.unit || "", t0: d.t0, dt: d.dt, n: d.n,
             ylim: d.ylim.slice(0, 2), v: null, blocks: base, B, levels: buildPyramid(null, base),
             raw: { url: d.raw_file ? DATA + d.raw_file : null, pieces: d.raw_pieces || null, pad: d.raw_pad || 0, codec: d.raw_codec || null, fs: Math.round(1 / d.dt), C: d.chunk, cache: new Map(), pending: new Set(), failed: null },
             hidden: d.show === false, rect: null, info: d,
             style: VISOND ? VisondMode.TRACE_STYLE : null, shade: !VISOND, axis: !VISOND };
  }

  // A FLAC file of n 16-bit samples at fs Hz, decoded to the samples themselves. An offline context made
  // at the file's own rate does not resample (an ordinary context would, to its own rate), and FLAC is
  // lossless; but how a browser turns a 16-bit number into a float differs (Chrome divides a positive one by
  // 32767 and a negative one by 32768), so the numbers are turned back by each rule in turn and kept only if
  // the smallest, the largest and the sum of every block of the piece equal the block file's, which was made
  // from the samples before they were encoded. A piece no rule satisfies is an error, never a wrong number.
  const FLAC_RULES = [(f) => (f < 0 ? Math.round(f * 32768) : Math.round(f * 32767)), (f) => Math.round(f * 32768)];
  async function decodeFlac(buf, n, fs, what, tr, c) {
    let b;
    try { b = await new OfflineAudioContext(1, n, fs).decodeAudioData(buf); }
    catch (err) { throw new Error(`${what}: this browser could not decode it (${err.message || err})`); }
    if (b.sampleRate !== fs || b.length !== n) throw new Error(`${what}: decoded to ${b.length} samples at ${b.sampleRate} Hz, wanted ${n} at ${fs}`);
    const f = b.getChannelData(0), B = tr.B, bl = tr.blocks, j0 = c * tr.raw.C / B;
    const order = tr.raw.rule === undefined ? FLAC_RULES.map((_, i) => i) : [tr.raw.rule, ...FLAC_RULES.map((_, i) => i).filter((i) => i !== tr.raw.rule)];
    for (const r of order) {
      const out = new Int16Array(n), rule = FLAC_RULES[r];
      for (let i = 0; i < n; i++) out[i] = rule(f[i]);
      let ok = true;
      for (let j = 0; j * B < n && ok; j++) {
        let mn = 32767, mx = -32768, sum = 0;
        for (let i = j * B, e = Math.min(n, i + B); i < e; i++) { const v = out[i]; if (v < mn) mn = v; if (v > mx) mx = v; sum += v; }
        ok = mn === bl.mn[j0 + j] && mx === bl.mx[j0 + j] && sum === bl.sum[j0 + j];
      }
      if (ok) { tr.raw.rule = r; return out; }
    }
    throw new Error(`${what}: the decoded samples do not match the audio's summary`);
  }

  // The samples [ia, ib) of a trace of blocks as an Int16Array, or null while a piece of the raw file
  // they lie in has not arrived (it is asked for, and the panel is drawn again when it comes).
  function rawWindow(tr, ia, ib) {
    const R = tr.raw, C = R.C, c0 = Math.floor(ia / C), c1 = Math.floor((ib - 1) / C);
    let missing = false;
    for (let c = c0; c <= c1; c++) {
      const piece = R.cache.get(c);
      if (piece) { R.cache.delete(c); R.cache.set(c, piece); }      // most recently used last
      else { missing = true; requestPiece(tr, c); }
    }
    if (missing) return null;
    const w = new Int16Array(ib - ia);
    for (let c = c0; c <= c1; c++) {
      const a = Math.max(ia, c * C), b = Math.min(ib, (c + 1) * C);
      w.set(R.cache.get(c).subarray(a - c * C, b - c * C), a - ia);
    }
    return w;
  }

  async function requestPiece(tr, c) {
    const R = tr.raw;
    if (R.pending.has(c) || R.failed) return;
    R.pending.add(c);
    try {
      const a = c * R.C * 2, b = Math.min(tr.n, (c + 1) * R.C) * 2 - 1;
      const url = R.pieces ? pieceUrl(R.pieces, c, R.pad) : R.url;
      // a file of its own for each piece, or one file and a byte range of it
      const resp = R.pieces ? await getFile(url) : await getFile(url, { headers: { Range: `bytes=${a}-${b}` } });
      if (resp.status !== 206 && resp.status !== 200) throw new Error(`${url}: HTTP ${resp.status}`);
      let buf = await resp.arrayBuffer();
      if (R.codec === "flac") {
        R.cache.set(c, await decodeFlac(buf, (b - a + 1) / 2, R.fs, url, tr, c));
      } else {
        if (resp.status === 200 && !R.pieces) buf = buf.slice(a, b + 1);          // a server that ignores ranges sent it all
        if (buf.byteLength !== b - a + 1) throw new Error(`${url}: ${buf.byteLength} bytes, wanted ${b - a + 1}`);
        R.cache.set(c, new Int16Array(buf));
      }
      while (R.cache.size > RAW_KEEP) R.cache.delete(R.cache.keys().next().value);
    } catch (err) {
      R.failed = err.message; console.error("audio samples not loaded:", err);
    } finally {
      R.pending.delete(c);
    }
    draw();
  }

  // ------------------------------------------------------------ a spectrogram lane (see the top of this file)
  const SPEC_KEEP = 96;                  // pieces kept in memory (the least recently used go)

  // The colors of ropa, 256 of them from low to high, as RGBA bytes (read when first drawn: meta.json
  // may not have arrived yet when the lane is made). A session exported without ropa gets gray.
  function specLut() {
    const lut = new Uint8ClampedArray(256 * 4), cm = meta.colormaps && (meta.colormaps.ropa || meta.colormaps.grayscale);
    for (let i = 0; i < 256; i++) {
      lut[4 * i] = cm ? cm[3 * i] : i; lut[4 * i + 1] = cm ? cm[3 * i + 1] : i; lut[4 * i + 2] = cm ? cm[3 * i + 2] : i; lut[4 * i + 3] = 255;
    }
    return lut;
  }

  function makeSpecTrace(d) {
    if (!(d.n_bins > 1) || !Array.isArray(d.levels) || !d.levels.length || !(d.piece >= 1) || !Array.isArray(d.db) || !(d.db[1] > d.db[0]))
      throw new Error(`trace ${d.name}: its list is incomplete`);
    return { name: d.name, label: d.label || d.name, unit: d.unit || "", spec: true, t0: d.t0, dt: d.dt, n: d.n,
             ylim: Array.isArray(d.ylim) ? d.ylim.slice(0, 2) : [0, d.n_bins * d.bin_hz / 2000], v: null,
             nb: d.n_bins, binHz: d.bin_hz, piece: d.piece, pool_: d.pool || 8, levels: d.levels, db: d.db,
             store: Array.isArray(d.store) ? d.store : d.db, lut: null, pow: null, idx1: null,
             cache: new Map(), pending: new Set(), failed: null, shown: null, key: null,
             hidden: d.show === false, rect: null, info: d,
             style: VISOND ? VisondMode.TRACE_STYLE : null, axis: true };
  }

  // Frames [p * piece, (p + 1) * piece) of level k as a Uint8Array, or null while they have not arrived
  // (they are asked for, and the panel is drawn again when they come).
  function specPiece(tr, k, p) {
    const key = k * 1e6 + p, hit = tr.cache.get(key);
    if (hit) { tr.cache.delete(key); tr.cache.set(key, hit); return hit; }
    requestSpecPiece(tr, k, p);
    return null;
  }

  async function requestSpecPiece(tr, k, p) {
    const key = k * 1e6 + p;
    if (tr.pending.has(key) || tr.failed) return;
    tr.pending.add(key);
    try {
      const L = tr.levels[k], a = p * tr.piece * tr.nb, b = Math.min(L.frames, (p + 1) * tr.piece) * tr.nb - 1;
      const url = L.pieces ? pieceUrl(L.pieces, p, L.pad) : DATA + L.file;
      const resp = L.pieces ? await getFile(url) : await getFile(url, { headers: { Range: `bytes=${a}-${b}` } });
      if (resp.status !== 206 && resp.status !== 200) throw new Error(`${url}: HTTP ${resp.status}`);
      let buf = await resp.arrayBuffer();
      if (resp.status === 200 && !L.pieces) buf = buf.slice(a, b + 1);          // a server that ignores ranges sent it all
      if (buf.byteLength !== b - a + 1) throw new Error(`${url}: ${buf.byteLength} bytes, wanted ${b - a + 1}`);
      tr.cache.set(key, new Uint8Array(buf)); tr.key = null;
      while (tr.cache.size > SPEC_KEEP) tr.cache.delete(tr.cache.keys().next().value);
    } catch (err) {
      tr.failed = err.message; console.error("spectrogram not loaded:", err);
    } finally {
      tr.pending.delete(key);
    }
    draw();
  }

  // The level a view uses: the coarsest whose frames are no longer than a device column (level 0 if
  // even its frames are longer).
  function specLevel(tr, perCol) {
    let k = 0;
    while (k + 1 < tr.levels.length && tr.levels[k + 1].hop <= perCol) k++;
    return k;
  }

  // For a byte: its power, and its color index (0 to 255 over db[0] to db[1], cut) for a column of one frame.
  function specTables(tr) {
    const [s0, s1] = tr.store, [c0, c1] = tr.db;
    tr.pow = new Float64Array(256); tr.idx1 = new Uint8Array(256);
    for (let v = 0; v < 256; v++) {
      const dB = s0 + v / 255 * (s1 - s0);
      tr.pow[v] = Math.pow(10, dB / 10);
      tr.idx1[v] = Math.round(255 * Math.min(1, Math.max(0, (dB - c0) / (c1 - c0))));
    }
  }

  // The columns of the lane R: for each device column, at each frequency, the average power of the frames
  // in it, as a color index (0 to 255 over db[0] to db[1]). img[c * nb + b]; missing counts the frames whose
  // piece has not arrived (left out for now).
  function specColumns(tr, R, vw) {
    if (!tr.pow) specTables(tr);
    const nCol = Math.max(1, Math.round(R.w * vw.dpr)), nb = tr.nb, pow = tr.pow, idx1 = tr.idx1, [c0, c1] = tr.db;
    const tOfX = (x) => vw.t0 + (x - R.x + vw.shift) / R.w * vw.span;
    const sampleAt = (c) => Math.ceil((tOfX(R.x + c / vw.dpr) - tr.t0) / tr.dt);        // as the audio lane's columns
    const perCol = vw.span / nCol / tr.dt, k = specLevel(tr, perCol), F = tr.levels[k].hop, nfr = tr.levels[k].frames;
    const frameEdge = (c) => Math.min(nfr, Math.max(0, Math.round(sampleAt(c) / F)));
    const img = new Uint8Array(nCol * nb), acc = new Float64Array(nb);
    let missing = 0, ja = frameEdge(0);
    for (let c = 0; c < nCol; c++) {
      const jb = frameEdge(c + 1), sa = sampleAt(c), sb = sampleAt(c + 1);
      let j0 = ja, j1 = jb;
      ja = jb;
      if (sb <= 0 || sa >= tr.n) continue;                                              // no sound here
      if (j1 <= j0) { j0 = Math.min(nfr - 1, Math.max(0, Math.floor(sa / F))); j1 = j0 + 1; }   // narrower than a frame: its frame
      acc.fill(0);
      let cnt = 0, one = null, oneOff = 0;
      for (let j = j0; j < j1; j++) {
        const p = Math.floor(j / tr.piece), data = specPiece(tr, k, p);
        if (!data) { missing++; continue; }
        const off = (j - p * tr.piece) * nb;
        for (let b = 0; b < nb; b++) acc[b] += pow[data[off + b]];
        cnt++; one = data; oneOff = off;
      }
      const o = c * nb;
      if (cnt === 1) for (let b = 0; b < nb; b++) img[o + b] = idx1[one[oneOff + b]];
      else if (cnt > 1) for (let b = 0; b < nb; b++) {
        const dB = 10 * Math.log10(acc[b] / cnt);
        img[o + b] = Math.round(255 * Math.min(1, Math.max(0, (dB - c0) / (c1 - c0))));
      }
    }
    return { img, nCol, nb, k, missing, perCol };
  }

  // The lane R: white, the columns in the colors of ropa (high frequencies on top), the lane's border.
  function drawSpectrogram(ctx, tr, R, vw) {
    const key = [vw.t0, vw.span, vw.shift, vw.dpr, R.x, R.w, tr.cache.size].join(",");
    if (!tr.shown || tr.key !== key) {
      const S = specColumns(tr, R, vw), { img, nCol, nb } = S;
      if (!tr.cvs || tr.cvs.width !== nCol || tr.cvs.height !== nb) {
        tr.cvs = document.createElement("canvas"); tr.cvs.width = nCol; tr.cvs.height = nb;
        tr.cx = tr.cvs.getContext("2d"); tr.id = tr.cx.createImageData(nCol, nb);
      }
      const px = tr.id.data, lut = tr.lut || (tr.lut = specLut());
      for (let c = 0; c < nCol; c++) {
        for (let b = 0; b < nb; b++) {
          const v = img[c * nb + b] * 4, o = ((nb - 1 - b) * nCol + c) * 4;
          px[o] = lut[v]; px[o + 1] = lut[v + 1]; px[o + 2] = lut[v + 2]; px[o + 3] = 255;
        }
      }
      tr.cx.putImageData(tr.id, 0, 0);
      tr.shown = S; tr.key = S.missing ? null : key;                                    // not kept while pieces are on their way
    }
    const st = tr.style || { bg: "#ffffff", border: null };
    ctx.save();
    ctx.beginPath(); ctx.rect(R.x, R.y, R.w, R.h); ctx.clip();
    ctx.fillStyle = st.bg; ctx.fillRect(R.x, R.y, R.w, R.h);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(tr.cvs, 0, 0, tr.shown.nCol, tr.shown.nb, R.x, R.y, R.w, R.h);
    if (st.border) { ctx.strokeStyle = st.border; ctx.lineWidth = 1; ctx.strokeRect(R.x + 0.5, R.y + 0.5, R.w - 1, R.h - 1); }
    ctx.restore();
    return tr.shown;
  }

  // What the pointer at (x, y), CSS px in the panel, is over in the spectrogram lane R: its frequency (kHz)
  // and the level there (dB), or null when the pointer is not in the lane.
  function specReadout(tr, x, y, R, vw) {
    const S = tr.shown;
    if (!S || y === null || y < R.y || y > R.y + R.h || x < R.x || x >= R.x + R.w) return null;
    const c = Math.min(S.nCol - 1, Math.max(0, Math.floor((x - R.x) * vw.dpr)));
    const b = Math.min(S.nb - 1, Math.max(0, Math.floor((R.y + R.h - y) / R.h * S.nb)));
    const v = S.img[c * S.nb + b], [lo, hi] = tr.db;           // v: the color index, lo (0) up to hi (255) dB
    return { khz: b * tr.binHz / 1000, byte: v, db: lo + v / 255 * (hi - lo),
             text: `${(b * tr.binHz / 1000).toFixed(1)} kHz, ${v === 0 ? "≤ " + lo.toFixed(0) : v === 255 ? "≥ " + hi.toFixed(0) : (lo + v / 255 * (hi - lo)).toFixed(0)} dB` };
  }

  // ------------------------------------------------------------ an image lane (see the top of this file)
  const IMG_COS = new Float64Array(256), IMG_SIN = new Float64Array(256);
  for (let b = 0; b < 256; b++) { const th = -Math.PI + (b + 0.5) * 2 * Math.PI / 256; IMG_COS[b] = Math.cos(th); IMG_SIN[b] = Math.sin(th); }

  async function makeImageTrace(d) {
    const pa = d.value === "phase_amp";
    const ok = (d.value === "phase" || d.value === "dff" || pa) && d.n_frames > 0 && d.n_blocks > 0 && d.dt > 0 &&
      Array.isArray(d.levels) && d.levels.length && (d.value !== "dff" || d.limit > 0) &&
      (!pa || (d.amp_max > 0 && d.amp_lo >= 0 && d.amp_hi > d.amp_lo && (d.amp_scale !== "log" || d.amp_lo > 0))) &&
      Array.isArray(d.block_x_mm) && d.block_x_mm.length === d.n_blocks && Array.isArray(d.block_y_mm) && d.block_y_mm.length === d.n_blocks;
    if (!ok) throw new Error(`trace ${d.name}: its list is incomplete`);
    const levels = [];
    for (const L of d.levels) {
      const need = d.n_frames * L.rows;
      if (!(L.pool >= 1) || L.rows !== Math.ceil(d.n_blocks / L.pool)) throw new Error(`trace ${d.name}: level ${L.file} has ${L.rows} rows`);
      const bytes = new Uint8Array(await fetchParts([L.file]));
      const agree = d.value === "phase" ? new Uint8Array(await fetchParts([L.agree])) : null;
      const amp = pa ? new Uint8Array(await fetchParts([L.amp])) : null;
      if (bytes.length !== need || (agree && agree.length !== need) || (amp && amp.length !== need)) throw new Error(`trace ${d.name}: ${L.file} is not ${need} bytes`);
      levels.push({ rows: L.rows, pool: L.pool, bytes, agree, amp });
    }
    return { name: d.name, label: d.label || d.name, unit: d.unit || "", image: true, value: d.value, t0: d.t0, dt: d.dt,
             nf: d.n_frames, nb: d.n_blocks, levels, limit: d.limit, gray: d.gray === undefined ? 128 : d.gray,
             ampMax: d.amp_max, ampLo: d.amp_lo, ampHi: d.amp_hi, ampLog: d.amp_scale === "log",
             ups: pa && d.upsample > 1 && d.smooth_sigma_bins > 0 ? Math.max(1, Math.min(Math.round(d.upsample), Math.floor(32767 / d.n_frames))) : 1,
             smoothSig: pa ? d.smooth_sigma_bins : 0, plan: null, bmpU: 1,
             cmap: d.colormap, xs: d.block_x_mm, ys: d.block_y_mm, share: d.share > 0 ? d.share : 1,
             lut: null, bmp: null, bmpRows: 0, bmpLevel: 0, id: null,
             hidden: d.show === false, rect: null, info: d, style: VISOND ? VisondMode.TRACE_STYLE : null, axis: false };
  }

  // The colors of the lane's colormap (meta.json "colormaps"), 256 of them as r, g, b; gray when the session has none.
  function imageLut(tr) {
    const cm = meta.colormaps && meta.colormaps[tr.cmap], lut = new Uint8ClampedArray(768);
    for (let i = 0; i < 256; i++) for (let c = 0; c < 3; c++) lut[3 * i + c] = cm ? cm[3 * i + c] : i;
    return lut;
  }

  // A complex value (cx, sy) of a phase and amplitude lane: its angle and size, s (0 to 1) and its color index.
  // s of an amplitude (%): on the log scale, log(amp / lo) / log(hi / lo); else (amp - lo) / (hi - lo); cut to 0..1
  const fullOf = (tr, amp) => (tr.ampLog ? (amp > tr.ampLo ? Math.min(1, Math.log(amp / tr.ampLo) / Math.log(tr.ampHi / tr.ampLo)) : 0)
                                         : Math.min(1, Math.max(0, (amp - tr.ampLo) / (tr.ampHi - tr.ampLo))));
  function paOf(tr, cx, sy) {
    const ang = Math.atan2(sy, cx), amp = Math.hypot(cx, sy), s = fullOf(tr, amp);
    const index = ((Math.floor((ang + Math.PI) / (2 * Math.PI) * 256) % 256) + 256) % 256;
    return { cx, sy, ang, amp, s, index };
  }
  // The smoothed drawing's columns (see the top): each frame U columns; for each column, the (at most 4) frames it draws
  // from and their weights, from the Gaussian of sigma smoothSig x U columns cut at 2 sigma, mirrored at the ends.
  function smoothPlan(tr) {
    if (tr.plan) return tr.plan;
    const U = tr.ups, N = tr.nf * U, sigma = tr.smoothSig * U, R = Math.ceil(2 * sigma), k = [];
    let ks = 0;
    for (let t = -R; t <= R; t++) { const v = Math.exp(-0.5 * (t / sigma) * (t / sigma)); k.push(v); ks += v; }
    const F = new Int32Array(N * 4).fill(-1), Wt = new Float64Array(N * 4);
    for (let c = 0; c < N; c++) for (let t = -R; t <= R; t++) {
      let u = c + t;
      if (u < 0) u = -u - 1; else if (u >= N) u = 2 * N - u - 1;
      u = Math.min(N - 1, Math.max(0, u));
      const f = Math.floor(u / U);
      let q = 0;
      while (q < 4 && F[c * 4 + q] >= 0 && F[c * 4 + q] !== f) q++;
      if (q === 4) throw new Error("smoothing: a column would draw from more than 4 frames");
      F[c * 4 + q] = f; Wt[c * 4 + q] += k[t + R] / ks;
    }
    return (tr.plan = { U, N, F, Wt });
  }

  // The level a lane of nRow device rows draws from: the coarsest with at least nRow rows, else the finest.
  function imageLevel(tr, nRow) {
    let k = 0;
    for (let q = 0; q < tr.levels.length; q++) if (tr.levels[q].rows >= nRow) k = q;
    return k;
  }

  // Device row r of frame j at level k, for a lane of nRow device rows: the pooled rows it covers (i0 to i1), and
  // phase: its angle (rad), how much they agree (0 to 1), the color index; dF/F: the value (%) and the color index;
  // phase and amplitude: the angle (rad) and size (%) of the mean complex value, s (0 to 1) and the color index.
  function imagePixel(tr, k, j, r, nRow) {
    const L = tr.levels[k], rows = L.rows, pool = L.pool;
    const i0 = Math.floor(r * rows / nRow), i1 = Math.max(i0 + 1, Math.floor((r + 1) * rows / nRow));
    let sw = 0;
    if (tr.value === "phase_amp") {
      let cx = 0, sy = 0;
      for (let i = i0; i < i1; i++) {
        const w = Math.min(pool, tr.nb - i * pool), o = j * rows + i, b = L.bytes[o], a = L.amp[o] / 255 * tr.ampMax;
        cx += w * a * IMG_COS[b]; sy += w * a * IMG_SIN[b]; sw += w;
      }
      cx /= sw; sy /= sw;
      return { i0, i1, ...paOf(tr, cx, sy) };
    }
    if (tr.value === "phase") {
      let cx = 0, sy = 0;
      for (let i = i0; i < i1; i++) {
        const w = Math.min(pool, tr.nb - i * pool), o = j * rows + i, b = L.bytes[o], a = L.agree[o] / 255;
        cx += w * a * IMG_COS[b]; sy += w * a * IMG_SIN[b]; sw += w;
      }
      cx /= sw; sy /= sw;
      const ang = Math.atan2(sy, cx), agree = Math.min(1, Math.hypot(cx, sy));
      const index = ((Math.floor((ang + Math.PI) / (2 * Math.PI) * 256) % 256) + 256) % 256;
      return { i0, i1, ang, agree, index };
    }
    let sum = 0;
    for (let i = i0; i < i1; i++) {
      const w = Math.min(pool, tr.nb - i * pool), b = L.bytes[j * rows + i];
      sum += w * (b - 128) / 127 * tr.limit; sw += w;
    }
    const v = sum / sw;
    return { i0, i1, v, index: Math.round((Math.min(1, Math.max(-1, v / tr.limit)) + 1) / 2 * 255) };
  }
  function imageRgb(tr, q) {
    const lut = tr.lut || (tr.lut = imageLut(tr)), o = 3 * q.index;
    if (tr.value === "phase_amp") { const s = q.s; return [0, 1, 2].map((c) => Math.round(255 * (1 - s) + s * lut[o + c])); }
    if (tr.value !== "phase") return [lut[o], lut[o + 1], lut[o + 2]];
    const a = q.agree, g0 = tr.gray;
    return [Math.round(a * lut[o] + (1 - a) * g0), Math.round(a * lut[o + 1] + (1 - a) * g0), Math.round(a * lut[o + 2] + (1 - a) * g0)];
  }

  // Every frame of the lane at nRow device rows, as a canvas nf wide, or nf x U wide when drawn smoothed in time (made
  // again when the lane's height changes).
  function imageBitmap(tr, nRow) {
    const k = imageLevel(tr, nRow), nf = tr.nf, sm = tr.value === "phase_amp" && tr.ups > 1;
    const P = sm ? smoothPlan(tr) : null, W = sm ? P.N : nf;
    if (!tr.bmp) { tr.bmp = document.createElement("canvas"); }
    tr.bmp.width = W; tr.bmp.height = nRow;
    const cx = tr.bmp.getContext("2d"), id = cx.createImageData(W, nRow), px = id.data;
    if (!sm) {
      for (let r = 0; r < nRow; r++) {
        for (let j = 0; j < nf; j++) {
          const rgb = imageRgb(tr, imagePixel(tr, k, j, r, nRow)), o = (r * nf + j) * 4;
          px[o] = rgb[0]; px[o + 1] = rgb[1]; px[o + 2] = rgb[2]; px[o + 3] = 255;
        }
      }
    } else {
      const lut = tr.lut || (tr.lut = imageLut(tr)), re = new Float64Array(nf), im = new Float64Array(nf);
      const F = P.F, Wt = P.Wt;
      for (let r = 0; r < nRow; r++) {
        for (let j = 0; j < nf; j++) { const q = imagePixel(tr, k, j, r, nRow); re[j] = q.cx; im[j] = q.sy; }
        for (let c = 0; c < W; c++) {
          let a = 0, b = 0;
          for (let q = c * 4, e = q + 4; q < e; q++) { const f = F[q]; if (f < 0) break; a += Wt[q] * re[f]; b += Wt[q] * im[f]; }
          const s = fullOf(tr, Math.hypot(a, b));
          const i3 = 3 * ((((Math.floor((Math.atan2(b, a) + Math.PI) / (2 * Math.PI) * 256)) % 256) + 256) % 256), o = (r * W + c) * 4;
          px[o] = Math.round(255 * (1 - s) + s * lut[i3]); px[o + 1] = Math.round(255 * (1 - s) + s * lut[i3 + 1]);
          px[o + 2] = Math.round(255 * (1 - s) + s * lut[i3 + 2]); px[o + 3] = 255;
        }
      }
    }
    cx.putImageData(id, 0, 0);
    tr.id = id; tr.bmpRows = nRow; tr.bmpLevel = k; tr.bmpU = sm ? P.U : 1;
  }

  // The lane R: the frames in view, each as wide as its time, no smoothing.
  function drawImageLane(ctx, tr, R, vw) {
    const nRow = Math.max(1, Math.round(R.h * vw.dpr));
    if (!tr.bmp || tr.bmpRows !== nRow) imageBitmap(tr, nRow);
    const start = tr.t0 - tr.dt / 2, xOfS = (sf) => R.x + (start + sf * tr.dt - vw.t0) / vw.span * R.w - vw.shift;
    const tL = vw.t0 + vw.shift / R.w * vw.span, sOf = (t) => (t - start) / tr.dt;
    const sa = Math.max(0, Math.min(tr.nf, Math.floor(sOf(tL)))), sb = Math.max(0, Math.min(tr.nf, Math.ceil(sOf(tL + vw.span))));
    const st = tr.style || { bg: "#ffffff", border: null };
    ctx.save();
    ctx.beginPath(); ctx.rect(R.x, R.y, R.w, R.h); ctx.clip();
    ctx.fillStyle = st.bg; ctx.fillRect(R.x, R.y, R.w, R.h);
    if (sb > sa) {
      ctx.imageSmoothingEnabled = false;
      const U = tr.bmpU || 1;
      ctx.drawImage(tr.bmp, sa * U, 0, (sb - sa) * U, nRow, xOfS(sa), R.y, xOfS(sb) - xOfS(sa), R.h);
    }
    if (st.border) { ctx.strokeStyle = st.border; ctx.lineWidth = 1; ctx.strokeRect(R.x + 0.5, R.y + 0.5, R.w - 1, R.h - 1); }
    ctx.restore();
    return { sa, sb, nRow, level: tr.bmpLevel };
  }

  // What the pointer at (x, y), CSS px in the panel, is over in the image lane R, or null outside it.
  function imageReadout(tr, x, y, R, vw) {
    if (!tr.bmp || y === null || y < R.y || y >= R.y + R.h || x < R.x || x >= R.x + R.w) return null;
    const t = vw.t0 + (x - R.x + vw.shift) / R.w * vw.span, s0 = (t - (tr.t0 - tr.dt / 2)) / tr.dt;
    if (s0 < -1e-9 || s0 > tr.nf + 1e-9) return null;                                // not over a frame
    const j = Math.min(tr.nf - 1, Math.max(0, Math.floor(s0)));
    const nRow = tr.bmpRows, r = Math.min(nRow - 1, Math.max(0, Math.floor((y - R.y) / R.h * nRow)));   // as drawImage maps rows
    const k = tr.bmpLevel, q = imagePixel(tr, k, j, r, nRow), pool = tr.levels[k].pool;
    const b0 = q.i0 * pool, b1 = Math.min(tr.nb, q.i1 * pool);
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let b = b0; b < b1; b++) { x0 = Math.min(x0, tr.xs[b]); x1 = Math.max(x1, tr.xs[b]); y0 = Math.min(y0, tr.ys[b]); y1 = Math.max(y1, tr.ys[b]); }
    const span = (a, c) => (a === c ? a.toFixed(2) : `${a.toFixed(2)} to ${c.toFixed(2)}`);
    let where = `x ${span(x0, x1)} mm, y ${span(y0, y1)} mm (${b1 - b0} blocks)`;
    const inf = tr.info;
    if (inf.rows_are && Array.isArray(inf.row_blocks) && Array.isArray(inf.row_span_mm)) {   // rows of whole columns or rows
      const nbk = inf.row_blocks.slice(b0, b1).reduce((s2, v) => s2 + v, 0), sp = inf.row_span_mm.slice(b0, b1);
      const o0 = Math.min(...sp.map((q) => q[0])), o1 = Math.max(...sp.map((q) => q[1])), n = b1 - b0;
      where = inf.rows_are === "camera columns"
        ? `x ${span(x0, x1)} mm, y ${span(o0, o1)} mm (${n} camera column${n > 1 ? "s" : ""}, ${nbk} blocks)`
        : `y ${span(y0, y1)} mm, x ${span(o0, o1)} mm (${n} camera row${n > 1 ? "s" : ""}, ${nbk} blocks)`;
    }
    let cut = false;
    if (tr.value === "dff") { const L = tr.levels[k]; for (let i = q.i0; i < q.i1; i++) { const b = L.bytes[j * L.rows + i]; if (b <= 1 || b >= 255) cut = true; } }
    const what = tr.value === "phase" ? `phase ${(q.ang * 180 / Math.PI).toFixed(0)}°, agreement ${q.agree.toFixed(2)}`
      : tr.value === "phase_amp" ? `phase ${(q.ang * 180 / Math.PI).toFixed(0)}°, amplitude ${q.amp.toFixed(2)} %`
      : `dF/F ${q.v >= 0 ? "+" : "−"}${Math.abs(q.v).toFixed(2)} %${cut ? ` (some blocks beyond ±${tr.limit.toFixed(2)} %, counted at it)` : ""}`;
    return { j, r, q, text: `${what} · ${where}` };
  }

  // The sniff inhalations of a ViSoND session as a lane of marks (see the top of this file).
  // sn is VISOND.sniff: times_s and bins of the sniff notes, n_bins, bin_edges_hz, note_ms.
  // lane (optional): one of VISOND.events, which makes it a lane of one row (n_bins 1) with its own
  // name, noun ("blink") and drum note.
  function makeEvents(sn, style, lane = null) {
    const tr = { name: "sniff_inhalations", label: "Sniffs per s", unit: "Hz", events: true,
                 t: sn.times_s, bins: sn.bins, n: sn.times_s.length, nBins: sn.n_bins,
                 edges: sn.bin_edges_hz || null, dur: sn.note_ms / 1000, ylim: [0, 1],
                 hidden: false, rect: null, info: {}, style };
    if (lane) Object.assign(tr, { name: "events_" + lane.key, key: lane.key, label: lane.label, unit: "", noun: lane.noun,
                                  colorBy: lane.color_by || null });          // (a labels lane whose colors the marks take)
    return tr;
  }
  // The lane of one of VISOND.events: every mark in the one row, in the lane's color if it has one.
  function makeEventLane(e, style) {
    const n = e.times_s.length;
    const sn = { times_s: e.times_s, bins: e.grows ? new Array(n).fill(0) : new Uint8Array(n), n_bins: 1, note_ms: e.note_ms };
    return makeEvents(sn, e.color ? { ...style, line: e.color } : style, e);
  }
  // A lane the page makes itself (a lane of events with "grows": the marks), made at its first mark and kept in step
  // with its list, which the player fills; its drawing is that list.
  function grow(e) {
    let tr = list.find((t) => t.name === "events_" + e.key);
    const made = !tr;
    if (made) { tr = makeEventLane(e, VisondMode.TRACE_STYLE); list.push(tr); }
    while (tr.bins.length < e.times_s.length) tr.bins.push(0);
    tr.n = e.times_s.length;
    if (made) relayout(); else draw();
    return tr;
  }

  // One piano-roll lane (VISOND.rolls): the sniff lane's drawing with this lane's own rows and note lengths,
  // on white, in the lane's own color (r.color: a color for each fish, 2026-12-11), else near-black. Its rows are rates (edges_hz:
  // the fish) or named pitches (row_names, row_tags: behavior marked by hand).
  function makeRoll(r) {
    const durs = Float64Array.from(r.dur_ms, (ms) => ms / 1000);
    const tr = makeEvents({ times_s: r.times_s, bins: r.rows, n_bins: r.n_rows, bin_edges_hz: r.edges_hz, note_ms: 0 },
                          { ...VisondMode.TRACE_STYLE, line: r.color || "#111827" });      // (a lane's own color: Matt, 2026-12-11, one for each fish)
    return Object.assign(tr, { name: "roll_" + r.key, key: r.key, label: r.label, roll: true, noun: r.noun || "pulse",
                               names: r.row_names || null, tags: r.row_tags || null,
                               edgesUnit: r.edges_unit || "Hz",          // what the edges of the rows are (dF/F, for the Datta lane)
                               colorBy: r.color_by || null,              // the name of a labels lane whose colors the marks take
                               plainInk: !r.color && !r.color_by,        // no color of its own: near-black on white, THEME.rollInk on black
                               durs, dur: durs.reduce((m, x) => Math.max(m, x), 0), vel: r.velocity,
                               share: r.share > 0 ? r.share : 1 });
  }
  // Where the names of a lane's rows go, beside the lane R: one at the middle of each row, row 0 at the bottom;
  // none when a row is too low for its letters.
  function rowTags(tr, R) {
    const rh = R.h / tr.nBins;
    return !tr.tags || rh < 9 ? [] : tr.tags.map((text, b) => ({ text, y: R.y + (tr.nBins - 1 - b) * rh + rh / 2 }));
  }
  // ------------------------------------------------------------ a labels lane (see the top of this file)
  function makeLabelsTrace(d, buf) {
    const n = d.n;
    if (!(n > 0) || !Array.isArray(d.colors) || !d.colors.length || !Array.isArray(d.names) || d.names.length !== d.colors.length || d.colors.length > 256)
      throw new Error(`trace ${d.name}: its list is incomplete`);
    if (buf.byteLength !== 8 * (n + 1) + n) throw new Error(`trace ${d.name}: ${d.file} is ${buf.byteLength} bytes, not ${8 * (n + 1) + n}`);
    const t = new Float64Array(buf, 0, n + 1), lab = new Uint8Array(buf, 8 * (n + 1), n);
    for (let i = 0; i < n; i++)
      if (!(t[i + 1] > t[i]) || lab[i] >= d.colors.length) throw new Error(`trace ${d.name}: segment ${i} is out of order or has no color`);
    return { name: d.name, label: d.label || d.name, unit: "", labels: true, t, lab, n, colors: d.colors, names: d.names,
             share: d.share > 0 ? d.share : 1, hidden: d.show === false, rect: null, info: d,
             style: VISOND ? VisondMode.TRACE_STYLE : null, axis: false };
  }
  // The segment of a labels lane that holds time x, or -1 where it has none.
  function labelAt(tr, x) {
    const T = tr.t;
    if (!(x >= T[0] && x < T[tr.n])) return -1;
    let lo = 0, hi = tr.n;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (T[m] <= x) lo = m; else hi = m; }
    return lo;
  }
  // The labels lane whose colors lane `tr` takes ("color_by"), or null. Looked up when first needed, in the whole list (a
  // hidden labels lane still gives its colors).
  function colorByOf(tr) {
    if (!tr.colorBy) return null;
    if (tr.colorByTr === undefined) tr.colorByTr = list.find((t) => t.labels && t.name === tr.colorBy) || null;
    return tr.colorByTr;
  }
  // The label of each device column of the lane R at the view vw: the one that holds longest within the column (the first
  // of equal ones), -1 where the lane has no segment. Column c covers recording time tL + c dtc to tL + (c + 1) dtc.
  function labelsColumns(tr, R, vw) {
    const nCol = Math.max(0, Math.round(R.w * vw.dpr)), out = new Int16Array(nCol).fill(-1), T = tr.t, n = tr.n;
    const tL = vw.t0 + vw.shift / R.w * vw.span, dtc = vw.span / R.w / vw.dpr, acc = new Float64Array(tr.colors.length);
    let i = 0;
    for (let c = 0; c < nCol; c++) {
      const a = tL + c * dtc, b = a + dtc;
      if (b <= T[0] || a >= T[n]) continue;
      while (i < n - 1 && T[i + 1] <= a) i++;                 // the first segment that ends after a (the columns run left to right)
      const touched = [];
      for (let j = i; j < n && T[j] < b; j++) {
        const ov = Math.min(b, T[j + 1]) - Math.max(a, T[j]);
        if (!(ov > 0)) continue;
        const L = tr.lab[j];
        if (acc[L] === 0) touched.push(L);
        acc[L] += ov;
      }
      let best = -1, bestT = 0;
      for (const L of touched) { if (acc[L] > bestT) { bestT = acc[L]; best = L; } acc[L] = 0; }
      out[c] = best;
    }
    return out;
  }
  function drawLabels(ctx, tr, R, vw) {
    const st = tr.style, cols = labelsColumns(tr, R, vw), dpr = vw.dpr;
    ctx.save();
    ctx.beginPath(); ctx.rect(R.x, R.y, R.w, R.h); ctx.clip();
    ctx.fillStyle = THEME.paper || (st && st.bg) || "#ffffff"; ctx.fillRect(R.x, R.y, R.w, R.h);
    for (let c = 0; c < cols.length;) {                       // a run of columns with one label is one solid rectangle
      const L = cols[c];
      let e = c + 1;
      while (e < cols.length && cols[e] === L) e++;
      if (L >= 0) { ctx.fillStyle = tr.colors[L]; ctx.fillRect(R.x + c / dpr, R.y, (e - c) / dpr, R.h); }
      c = e;
    }
    ctx.restore();
  }
  // The lines of the readout for the pointer at x (CSS px in the stage): the label's words, then the segment's start and end.
  function labelsLines(tr, x, R, vw) {
    const i = labelAt(tr, vw.t0 + (x - R.x + vw.shift) / R.w * vw.span);
    return i < 0 ? ["no data"] : [tr.names[tr.lab[i]], `${tr.t[i].toFixed(2)} to ${tr.t[i + 1].toFixed(2)} s`];
  }

  const noUnits = () => !!VISOND && VISOND.raster === false;

  async function load() {
    await loadFile();
    // a trace marked "after_sniffs" goes under the sniff lane, so the breathing line and the sniffs stay together
    const after = VISOND ? list.filter((t) => t.info.after_sniffs) : [];
    list = list.filter((t) => !after.includes(t));
    if (VISOND && VISOND.rolls) for (const r of VISOND.rolls) list.push(makeRoll(r));
    if (VISOND && VISOND.sniff) list.push(makeEvents(VISOND.sniff, VisondMode.TRACE_STYLE));
    list.push(...after);
    if (VISOND && VISOND.events) for (const e of VISOND.events) if (!e.grows) list.push(makeEventLane(e, VisondMode.TRACE_STYLE));
    if (VISOND) frac = fracDefault();
  }

  // The files of a list fetched whole (at once) and joined in order.
  async function fetchParts(files) {
    const bufs = await Promise.all(files.map(async (f) => {
      const r = await getFile(DATA + f);
      if (!r.ok) throw new Error(`${f}: HTTP ${r.status}`);
      return r.arrayBuffer();
    }));
    if (bufs.length === 1) return bufs[0];
    const out = new Uint8Array(bufs.reduce((n, b) => n + b.byteLength, 0));
    let at = 0;
    for (const b of bufs) { out.set(new Uint8Array(b), at); at += b.byteLength; }
    return out.buffer;
  }
  // The address of piece n for an address with {n} in it, padded to `pad` digits.
  function pieceUrl(pattern, n, pad) {
    const u = pattern.replace("{n}", String(n).padStart(pad || 0, "0"));
    return /^(https?:)?\/\//.test(u) || u.startsWith("/") ? u : DATA + u;
  }

  async function loadFile() {
    try {
      const resp = await getFile(DATA + FILE);                // (the server failing is an error, said on the page)
      if (!resp.ok) return;                                   // no traces for this data set
      const man = await resp.json();
      if (man.format !== FORMAT) throw new Error("unknown format " + man.format);
      const out = [];
      for (const d of man.traces) {
        if (d.kind === "spectrogram") { out.push(makeSpecTrace(d)); continue; }      // fetched in pieces, as needed
        if (d.kind === "image") { out.push(await makeImageTrace(d)); continue; }      // its level files, fetched whole
        if (d.kind === "labels") { out.push(makeLabelsTrace(d, await fetchParts(d.parts || [d.file]))); continue; }      // its one file, fetched whole
        const buf = await fetchParts(d.parts || [d.file]);
        out.push(d.kind === "blocks" ? makeBlocksTrace(d, buf) : makeTrace(d, new Float32Array(buf)));
      }
      list = out;
    } catch (err) {
      loadError = err.message; list = [];
      console.error("behavioral traces not loaded:", err);
    }
  }

  // ------------------------------------------------------------ drawing one lane
  // ctx: 2D context in CSS px. R: {x, y, w, h}, the lane. vw: {t0, span, shift, dpr}: time t is
  // drawn at x = R.x + (t - t0) / span * R.w - shift (shift: see Sonify.shiftCss).
  // Returns what it drew, for the readout and the self-test.
  // A trace of blocks: from the samples themselves when they are at hand (the view holds at most
  // RAW_MAX_SAMPLES), otherwise from the blocks. Gives the same kind of result as lanePath, with the
  // smallest and largest value of each column too (colMn, colMx), and the samples used (win, from
  // sample winStart) when there are any.
  function lanePathBlocks(tr, R, vw) {
    const tOfX = (x) => vw.t0 + (x - R.x + vw.shift) / R.w * vw.span;
    const xOfT = (t) => R.x + (t - vw.t0) / vw.span * R.w - vw.shift;
    const nCol = Math.max(1, Math.round(R.w * vw.dpr));
    const perCol = vw.span / nCol / tr.dt;                    // samples per device column
    const segs = [];
    let cur = null;
    const push = (x, m, lo, hi) => {
      if (!cur) { cur = { x: [], m: [], lo: [], hi: [] }; segs.push(cur); }
      cur.x.push(x); cur.m.push(m); cur.lo.push(lo); cur.hi.push(hi);
    };
    const sampleAt = (c) => Math.ceil((tOfX(R.x + c / vw.dpr) - tr.t0) / tr.dt);   // first sample of column c
    const wa = Math.max(0, sampleAt(0) - 1), wb = Math.min(tr.n, sampleAt(nCol) + 1);
    const win = wb > wa && wb - wa <= RAW_MAX_SAMPLES && !tr.raw.failed ? rawWindow(tr, wa, wb) : null;
    if (win && perCol < 2) {                                  // every sample is a point of the line
      for (let i = wa; i < wb; i++) { const x = win[i - wa]; push(xOfT(tr.t0 + i * tr.dt), x, x, x); }
      return { segs, aggregated: false, perCol, nCol, win, winStart: wa };
    }
    const colMean = new Float64Array(nCol).fill(NaN), colCnt = new Uint32Array(nCol), colSum = new Float64Array(nCol);
    const colMn = new Float64Array(nCol).fill(NaN), colMx = new Float64Array(nCol).fill(NaN);
    const fill = (c, cnt, sum, mn, mx) => {
      colCnt[c] = cnt; colSum[c] = sum;
      if (cnt) { colMean[c] = sum / cnt; colMn[c] = mn; colMx[c] = mx; push(R.x + (c + 0.5) / vw.dpr, sum / cnt, mn, mx); } else cur = null;
    };
    if (win) {                                                // column c holds the samples from sampleAt(c) up to sampleAt(c + 1)
      let ia = sampleAt(0);
      for (let c = 0; c < nCol; c++) {
        const ib = sampleAt(c + 1);
        let mn = Infinity, mx = -Infinity, sum = 0, cnt = 0;
        for (let i = Math.max(ia, wa, 0), e = Math.min(ib, wb); i < e; i++) {
          const x = win[i - wa]; if (x < mn) mn = x; if (x > mx) mx = x; sum += x; cnt++;
        }
        fill(c, cnt, sum, mn, mx); ia = ib;
      }
    } else {                                                  // blocks: each lies in exactly one column
      const nb = tr.blocks.n, B = tr.B, o = {};
      const blockEdge = (c) => Math.min(nb, Math.max(0, Math.round(sampleAt(c) / B)));
      let ja = blockEdge(0);
      for (let c = 0; c < nCol; c++) {
        const jb = blockEdge(c + 1), sa = sampleAt(c), sb = sampleAt(c + 1);
        let j0 = ja, j1 = jb;
        if (sb <= 0 || sa >= tr.n) { fill(c, 0, 0, 0, 0); ja = jb; continue; }      // no data here
        if (j1 <= j0) { j0 = Math.min(nb - 1, Math.max(0, Math.floor(sa / B))); j1 = j0 + 1; }   // narrower than a block: its block
        aggregate(tr, j0, j1, o); fill(c, o.cnt, o.sum, o.mn, o.mx); ja = jb;
      }
    }
    return { segs, aggregated: true, perCol, nCol, colMean, colCnt, colSum, colMn, colMx, win, winStart: wa };
  }

  function lanePath(tr, R, vw) {
    if (tr.blocks) return lanePathBlocks(tr, R, vw);
    const tOfX = (x) => vw.t0 + (x - R.x + vw.shift) / R.w * vw.span;
    const xOfT = (t) => R.x + (t - vw.t0) / vw.span * R.w - vw.shift;
    const nCol = Math.max(1, Math.round(R.w * vw.dpr));
    const perCol = vw.span / nCol / tr.dt;                    // samples per device column
    const segs = [];                                          // runs of consecutive points with data
    let cur = null;
    const push = (x, m, lo, hi) => {
      if (!cur) { cur = { x: [], m: [], lo: [], hi: [] }; segs.push(cur); }
      cur.x.push(x); cur.m.push(m); cur.lo.push(lo); cur.hi.push(hi);
    };
    if (perCol < 2) {                                         // every sample is a point of the line
      const ia = Math.max(0, Math.floor((tOfX(R.x) - tr.t0) / tr.dt) - 1);
      const ib = Math.min(tr.n, Math.ceil((tOfX(R.x + R.w) - tr.t0) / tr.dt) + 2);
      for (let i = ia; i < ib; i++) {
        const x = tr.v[i];
        if (x === x) push(xOfT(tr.t0 + i * tr.dt), x, x, x); else cur = null;
      }
      return { segs, aggregated: false, perCol, nCol };
    }
    // column c holds the samples with time in [time of its left edge, time of its right edge)
    const o = {}, colMean = new Float64Array(nCol).fill(NaN), colCnt = new Uint32Array(nCol), colSum = new Float64Array(nCol);
    let ia = Math.ceil((tOfX(R.x) - tr.t0) / tr.dt);
    for (let c = 0; c < nCol; c++) {
      const ib = Math.ceil((tOfX(R.x + (c + 1) / vw.dpr) - tr.t0) / tr.dt);
      aggregate(tr, ia, ib, o);
      colCnt[c] = o.cnt; colSum[c] = o.sum;
      if (o.cnt) { colMean[c] = o.sum / o.cnt; push(R.x + (c + 0.5) / vw.dpr, colMean[c], o.mn, o.mx); } else cur = null;
      ia = ib;
    }
    return { segs, aggregated: true, perCol, nCol, colMean, colCnt, colSum };
  }

  function shadeGradient(ctx, R, lo, hi) {
    const vmax = Math.max(Math.abs(lo), Math.abs(hi)) || 1;
    // an end of the range at zero takes the color of the other end (transparent, but canvas
    // gradients mix the colors themselves, so a green stop would tint a red lane)
    const col = (v, rgb) => `rgba(${rgb},${(SHADE_MAX * Math.min(1, Math.abs(v) / vmax)).toFixed(4)})`;
    const grd = ctx.createLinearGradient(0, R.y, 0, R.y + R.h);
    grd.addColorStop(0, col(hi, hi > 0 ? POS : NEG));
    if (lo < 0 && hi > 0) {
      const z = hi / (hi - lo);
      grd.addColorStop(z, `rgba(${POS},0)`); grd.addColorStop(z, `rgba(${NEG},0)`);
    }
    grd.addColorStop(1, col(lo, lo < 0 ? NEG : POS));
    return grd;
  }

  function drawLane(ctx, tr, R, vw) {
    const [lo, hi] = tr.ylim;
    const yOf = (v) => R.y + (hi - v) / (hi - lo) * R.h;
    const y0 = Math.min(R.y + R.h, Math.max(R.y, yOf(0)));    // zero, or the nearest edge of the lane
    const P = lanePath(tr, R, vw);
    const st = tr.style || { bg: "#000000", line: "#ffffff", zero: "#8a8f96", band: "rgba(255,255,255,0.30)", border: null };
    ctx.save();
    ctx.beginPath(); ctx.rect(R.x, R.y, R.w, R.h); ctx.clip();
    ctx.fillStyle = THEME.paper || st.bg; ctx.fillRect(R.x, R.y, R.w, R.h);
    // a lone point (data on one side only) is drawn half a sample wide
    const half = Math.max(0.5 / vw.dpr, 0.5 * tr.dt / vw.span * R.w);
    const xs = (s) => s.x.length > 1 ? s.x : [s.x[0] - half, s.x[0] + half];
    const ys = (s, a) => s.x.length > 1 ? a : [a[0], a[0]];
    ctx.fillStyle = shadeGradient(ctx, R, lo, hi);
    for (const s of tr.shade === false ? [] : P.segs) {
      const x = xs(s), m = ys(s, s.m);
      ctx.beginPath(); ctx.moveTo(x[0], y0);
      for (let i = 0; i < x.length; i++) ctx.lineTo(x[i], yOf(m[i]));
      ctx.lineTo(x[x.length - 1], y0); ctx.closePath(); ctx.fill();
    }
    if (P.aggregated) {                                       // smallest to largest value of each column
      ctx.fillStyle = st.band;
      for (const s of P.segs) {
        const x = xs(s), a = ys(s, s.hi), b = ys(s, s.lo);
        ctx.beginPath(); ctx.moveTo(x[0], yOf(a[0]));
        for (let i = 1; i < x.length; i++) ctx.lineTo(x[i], yOf(a[i]));
        for (let i = x.length - 1; i >= 0; i--) ctx.lineTo(x[i], yOf(b[i]));
        ctx.closePath(); ctx.fill();
      }
    }
    if (st.zero && lo <= 0 && hi >= 0) {
      ctx.strokeStyle = st.zero; ctx.lineWidth = 1; ctx.setLineDash([4, 4]);
      const yz = Math.round(yOf(0) * vw.dpr) / vw.dpr + 0.5 / vw.dpr;
      ctx.beginPath(); ctx.moveTo(R.x, yz); ctx.lineTo(R.x + R.w, yz); ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.strokeStyle = st.line; ctx.lineWidth = 1.25; ctx.lineJoin = "round";
    const cb = colorByOf(tr);                                 // a labels lane whose colors the line takes
    for (const s of P.segs) {
      const x = xs(s), m = ys(s, s.m);
      if (!cb) {
        ctx.beginPath(); ctx.moveTo(x[0], yOf(m[0]));
        for (let i = 1; i < x.length; i++) ctx.lineTo(x[i], yOf(m[i]));
        ctx.stroke();
        continue;
      }
      // a stretch from one point to the next takes the color of the label holding at its middle; a run of stretches in one
      // color is one path, begun at the point before it (no label there: the line's own color)
      let run = -2;
      for (let i = 1; i < x.length; i++) {
        const k = labelAt(cb, vw.t0 + ((x[i - 1] + x[i]) / 2 - R.x + vw.shift) / R.w * vw.span), lab = k < 0 ? -1 : cb.lab[k];
        if (lab !== run) {
          if (run !== -2) ctx.stroke();
          ctx.strokeStyle = lab < 0 ? st.line : cb.colors[lab];
          ctx.beginPath(); ctx.moveTo(x[i - 1], yOf(m[i - 1]));
          run = lab;
        }
        ctx.lineTo(x[i], yOf(m[i]));
      }
      if (run !== -2) ctx.stroke();
    }
    if (st.border) { ctx.strokeStyle = THEME.frame || st.border; ctx.lineWidth = 1; ctx.strokeRect(R.x + 0.5, R.y + 0.5, R.w - 1, R.h - 1); }
    ctx.restore();
    return P;
  }

  // The value shown for the pointer at x (CSS px), given what drawLane drew (P): the mean of
  // the device column under the pointer when the line is a mean, otherwise the nearest sample.
  // Returns {v, x}: the value (null where there is no data) and where to draw the cursor line.
  // A trace of blocks also gives lo and hi: the smallest and largest sample of that column.
  function valueAt(tr, P, x, R, vw) {
    if (P.aggregated) {
      const c = Math.min(P.nCol - 1, Math.max(0, Math.floor((x - R.x) * vw.dpr)));
      const has = P.colCnt[c] > 0;
      return { v: has ? P.colMean[c] : null, x: R.x + (c + 0.5) / vw.dpr,
               lo: has && P.colMn ? P.colMn[c] : null, hi: has && P.colMx ? P.colMx[c] : null };
    }
    const t = vw.t0 + (x - R.x + vw.shift) / R.w * vw.span;
    const i = Math.round((t - tr.t0) / tr.dt);
    if (tr.v) return { v: i >= 0 && i < tr.n && tr.v[i] === tr.v[i] ? tr.v[i] : null, x };
    return { v: P.win && i >= P.winStart && i < P.winStart + P.win.length ? P.win[i - P.winStart] : null, x };
  }

  // ------------------------------------------------------------ the sniff inhalation lane
  // Marks of the lane tr in R. An inhalation at time t in bin b is a mark from x(t) to x(t + the
  // note's length), at least one device pixel wide, in the b-th row of the lane counted from the
  // bottom (n_bins rows). Two inhalations of one bin in one device column share a mark.
  function drawEvents(ctx, tr, R, vw) {
    const st = tr.style, n = tr.nBins, rh = R.h / n, dpr = vw.dpr;
    const xOfT = (t) => R.x + (t - vw.t0) / vw.span * R.w - vw.shift;
    const tL = vw.t0 + vw.shift / R.w * vw.span, tR = tL + vw.span;      // the lane's time range
    ctx.save();
    ctx.beginPath(); ctx.rect(R.x, R.y, R.w, R.h); ctx.clip();
    ctx.fillStyle = THEME.paper || st.bg; ctx.fillRect(R.x, R.y, R.w, R.h);
    ctx.fillStyle = tr.plainInk && THEME.rollInk ? THEME.rollInk : st.line;
    // (a piano-roll lane's marks are at least 2 x 2 CSS px, so that single pulses are seen as dots)
    const least = tr.roll ? 2 : 1 / dpr, w = Math.max(least, tr.dur / vw.span * R.w), gap = rh >= 4 ? 1 : 0, mh = Math.max(least, rh - gap);
    const last = new Float64Array(n).fill(-Infinity);
    const cb = colorByOf(tr);                                 // a labels lane whose colors the marks take
    let drawn = 0, col = null;
    for (let i = lowerBound(tr.t, tL - tr.dur); i < tr.n && tr.t[i] <= tR; i++) {
      const b = tr.bins[i], x = Math.floor(xOfT(tr.t[i]) * dpr) / dpr;
      if (x === last[b]) continue;
      last[b] = x;
      if (cb) {
        const k = labelAt(cb, tr.t[i]), c = k < 0 ? st.line : cb.colors[cb.lab[k]];
        if (c !== col) { ctx.fillStyle = c; col = c; }
      }
      ctx.fillRect(x, R.y + (n - 1 - b) * rh + gap / 2, tr.durs ? Math.max(least, tr.durs[i] / vw.span * R.w) : w, mh);
      drawn++;
    }
    if (st.border) { ctx.strokeStyle = THEME.frame || st.border; ctx.lineWidth = 1; ctx.strokeRect(R.x + 0.5, R.y + 0.5, R.w - 1, R.h - 1); }
    ctx.restore();
    return { drawn, w, mh, rh };
  }

  // Indices of the inhalations whose mark lies within tol CSS px of x (a position in the stage).
  function eventsNear(tr, x, R, vw, tol = 2) {
    const tOfX = (xx) => vw.t0 + (xx - R.x + vw.shift) / R.w * vw.span, out = [];
    const a = tOfX(x - tol), b = tOfX(x + tol);          // (tr.dur is the longest mark; tr.durs, each one's own)
    for (let i = lowerBound(tr.t, a - tr.dur); i < tr.n && tr.t[i] <= b; i++) if (!tr.durs || tr.t[i] + tr.durs[i] >= a) out.push(i);
    return out;
  }
  // The lines of the readout for those inhalations.
  function eventsText(tr, idx) {
    if (tr.roll && tr.names) {           // a lane of named rows: the row's words (or how many), from when to when
      if (!idx.length) return [`no ${tr.noun} here`];
      let from = Infinity, to = -Infinity;
      for (const i of idx) { from = Math.min(from, tr.t[i]); to = Math.max(to, tr.t[i] + tr.durs[i]); }
      return [idx.length > 1 ? `${idx.length} ${tr.noun}s` : tr.names[tr.bins[idx[0]]], `${from.toFixed(2)} to ${to.toFixed(2)} s`];
    }
    if (tr.roll) {                       // a piano-roll lane: the row's rates, the note, its loudness, the time
      if (!idx.length) return [`no ${tr.noun} here`];
      const hz = (x) => String(+x.toPrecision(3));
      let lo = Infinity, hi = -Infinity;
      for (const i of idx) { lo = Math.min(lo, tr.bins[i]); hi = Math.max(hi, tr.bins[i]); }
      const range = `${hz(tr.edges[lo])} to ${hz(tr.edges[hi + 1])} ${tr.edgesUnit || "Hz"}`;
      if (idx.length > 1) return [`${idx.length} ${tr.noun}s`, range];
      const i = idx[0], note = Sonify.rollNote ? Sonify.rollNote(tr.key, tr.bins[i]) : null;
      return [range, ...(note ? [note === "no sound" ? note : `plays ${note}`] : []), `loudness ${tr.vel[i]} of 127`, `${tr.t[i].toFixed(3)} s`];
    }
    if (tr.noun) {                       // a lane of one row (VISOND.events): the noun, the note, the time
      if (!idx.length) return [`no ${tr.noun} here`];
      if (idx.length > 1) return [`${idx.length} ${tr.noun}s`];
      const note = Sonify.eventNote ? Sonify.eventNote(tr.key) : null;
      return [tr.noun, ...(note ? [`plays ${note}`] : []), `${tr.t[idx[0]].toFixed(3)} s`];
    }
    if (!idx.length) return ["no inhalation here"];
    const fmt = (x) => String(+x.toPrecision(3));
    const range = (b0, b1) => tr.edges ? `${fmt(tr.edges[b0])} to ${fmt(tr.edges[b1 + 1])} Hz` : `bin ${b0} to ${b1}`;
    if (idx.length > 1) {
      let lo = Infinity, hi = -Infinity;
      for (const i of idx) { lo = Math.min(lo, tr.bins[i]); hi = Math.max(hi, tr.bins[i]); }
      return [`${idx.length} inhalations`, range(lo, hi)];
    }
    const i = idx[0], b = tr.bins[i], note = Sonify.sniffNote ? Sonify.sniffNote(b) : null;
    return [range(b, b), ...(note ? [`plays ${note}`] : []), `${tr.t[i].toFixed(3)} s`];
  }

  // ------------------------------------------------------------ the panel
  const visible = () => list.filter((t) => !t.hidden);
  const fmtVal = (x) => (Math.abs(x) >= 1000 ? x.toFixed(0) : Math.abs(x) < 1e-3 ? (x === 0 ? "0" : x.toExponential(1))
    : String(+x.toPrecision(3))).replace(/-/g, "−");

  // Height taken from the plot area (CSS px): {gap, h}, both 0 when no trace is shown.
  // plotH: the plot area's height, which the share is of; avail: what is left of it when a video
  // takes the top (the same as plotH when there is none); given: what the panel has given up to the video, which
  // grows into the room of hidden lanes (spare, viewer.js computeLayout).
  function panel(plotH, avail = plotH, given = 0) {
    if (noUnits()) return { gap: 0, h: Math.max(0, avail) };    // no units under them: the lanes take it all
    const n = visible().length;
    if (!n) return { gap: 0, h: 0 };
    const hMin = n * MIN_LANE + (n - 1) * LANE_GAP;          // every lane keeps some height
    const h = Math.round(Math.min(FRAC_MAX, Math.max(FRAC_MIN, frac)) * plotH) - given;
    return { gap: GAP, h: Math.max(hMin, Math.min(h, avail - GAP - 50)) };
  }
  // The room hidden lanes leave, offered to the video (CSS px). Matt, 2026-12-10: right-click lanes out and "devote the
  // extra space to let the video grow". Each hidden lane's share of what the lanes take with every lane shown, and the gap
  // under them too when none is shown. What the video cannot use stays with the lanes (with none shown: the units).
  // 0 when nothing is hidden, and outside a ViSoND session (no video there).
  function spare(plotH, avail = plotH) {
    const n = list.length, k = visible().length;
    if (!VISOND || !n || k === n) return 0;
    if (noUnits()) {
      const all = list.map(shareOf), hid = list.filter((t) => t.hidden).map(shareOf);
      if (all.every((v) => v === all[0])) return Math.max(0, avail) * (n - k) / n;
      return Math.max(0, avail) * hid.reduce((a, v) => a + v, 0) / all.reduce((a, v) => a + v, 0);
    }
    const hAll = Math.max(n * MIN_LANE + (n - 1) * LANE_GAP,
                          Math.min(Math.round(Math.min(FRAC_MAX, Math.max(FRAC_MIN, frac)) * plotH), avail - GAP - 50));
    const all = list.map(shareOf);
    if (k && !all.every((v) => v === all[0]))
      return hAll * list.filter((t) => t.hidden).map(shareOf).reduce((a, v) => a + v, 0) / all.reduce((a, v) => a + v, 0);
    return k ? hAll * (n - k) / n : hAll + GAP;
  }

  function setup() {
    if (cv || (!list.length && !loadError && !VISOND)) return;     // (a ViSoND session may get a Marks lane later)
    const stage = document.getElementById("stage");
    cv = document.createElement("canvas");
    Object.assign(cv.style, { position: "absolute", left: "0", cursor: "crosshair", display: "none" });
    handle = document.createElement("div");
    handle.title = VISOND ? "Drag to divide the height between the lanes and the units (double-click: default)"
      : "Drag to divide the height between the raster and the traces (double-click: default)";
    Object.assign(handle.style, { position: "absolute", height: GAP + "px", cursor: "ns-resize", display: "none" });
    handle.innerHTML = `<div style="position:absolute;left:50%;top:${GAP / 2 - 2}px;width:56px;height:4px;` +
      `margin-left:-28px;border-radius:2px;background:#6c747d"></div>`;
    chips = document.createElement("div");
    Object.assign(chips.style, { position: "absolute", left: "8px", bottom: "3px", font: "11px Arial",
      color: "#6c747d", whiteSpace: "nowrap", display: "none" });
    stage.insertBefore(cv, document.getElementById("box"));
    stage.appendChild(handle); stage.appendChild(chips);
    g = cv.getContext("2d");

    const grip = handle.firstChild;
    handle.addEventListener("mouseenter", () => { grip.style.background = "#4ea8ff"; });
    handle.addEventListener("mouseleave", () => { if (!dragging) grip.style.background = "#6c747d"; });
    let dragging = false;
    handle.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      dragging = true; e.preventDefault(); e.stopPropagation();
    });
    handle.addEventListener("dblclick", (e) => { e.preventDefault(); frac = fracDefault(); relayout(); });
    window.addEventListener("mousemove", (e) => {
      if (!dragging) return;
      const r = stage.getBoundingClientRect(), plotH = Math.max(50, layout.sh - TOP - BOT);
      const y = e.clientY - r.top + GAP / 2;                  // where the panel's top edge should be
      // below the raster: the panel runs from y to the bottom of the plot; above it (a ViSoND
      // session): from the top of the plot to y - GAP, counted from where the lanes would start if the video had not
      // grown into the room of hidden lanes (the bar then lands at y whether or not the video can grow further)
      const share = VISOND ? (y - GAP - layout.traceY + (layout.videoGrow || 0)) / plotH : (TOP + plotH - y) / plotH;
      frac = Math.min(FRAC_MAX, Math.max(FRAC_MIN, share));
      relayout();
    });
    window.addEventListener("mouseup", () => { if (dragging) { dragging = false; grip.style.background = "#6c747d"; } });

    cv.addEventListener("mousemove", (e) => {
      hoverX = e.clientX - stage.getBoundingClientRect().left; hoverY = e.clientY - cv.getBoundingClientRect().top; draw();
    });
    cv.addEventListener("mouseleave", () => { hoverX = null; hoverY = null; draw(); });
    chips.addEventListener("mousedown", (e) => e.stopPropagation());   // not a click on the plot
    chips.addEventListener("click", (e) => {
      const name = e.target && e.target.dataset ? e.target.dataset.trace : null;
      const tr = list.find((t) => t.name === name);
      if (tr) { tr.hidden = false; relayout(); }
    });
  }

  function relayout() { computeLayout(); requestRender(); }

  // Called at the end of the viewer's computeLayout: put the panel where the layout says.
  function place() {
    if (!cv) return;
    const { dpr, sw, x: px, w: pw } = layout, H = layout.traceH || 0;
    cv.style.display = H ? "block" : "none";
    handle.style.display = H && !noUnits() ? "block" : "none";      // (nothing to divide the height with)
    if (H) {
      cv.width = Math.round(sw * dpr); cv.height = Math.round(H * dpr);
      Object.assign(cv.style, { top: layout.traceY + "px", width: sw + "px", height: H + "px" });
      // the drag bar sits between the panel and the raster
      Object.assign(handle.style, { left: px + "px", width: pw + "px",
                                    top: (VISOND ? layout.traceY + H : layout.traceY - GAP) + "px" });
    }
    const hid = list.filter((t) => t.hidden);
    const what = VISOND ? ["lane", "Lanes"] : ["trace", "Behavioral traces"];
    chips.style.display = list.length || loadError ? "block" : "none";
    chips.textContent = loadError ? `${what[1]} could not be loaded: ${loadError}`
      : !hid.length ? `Right-click a ${what[0]} to hide it` : `${what[1]} not shown (click one to show it): `;
    if (!loadError) for (const t of hid) {
      const b = document.createElement("span");
      b.dataset.trace = t.name; b.title = "Show this trace"; b.textContent = t.label;
      b.style.cssText = `cursor:pointer;color:${THEME.ink2};border:1px solid ${THEME.chip};border-radius:3px;padding:1px 5px;margin-right:4px`;
      chips.appendChild(b);
    }
  }

  const shareOf = (t) => (t.share > 0 ? t.share : 1);
  function lanes() {
    const vis = visible(), n = vis.length, H = layout.traceH || 0;
    const sh = vis.map(shareOf);
    if (sh.every((v) => v === sh[0])) {                    // equal shares (every page before the image lanes)
      const lh = (H - LANE_GAP * (n - 1)) / n;
      return vis.map((tr, i) => ({ tr, R: { x: layout.x, y: i * (lh + LANE_GAP), w: layout.w, h: lh } }));
    }
    const room = H - LANE_GAP * (n - 1), tot = sh.reduce((a, v) => a + v, 0);
    let y = 0;
    return vis.map((tr, i) => {
      const h = room * sh[i] / tot, R = { x: layout.x, y, w: layout.w, h };
      y += h + LANE_GAP;
      return { tr, R };
    });
  }

  // The lane's name: to the left of the lane, with its unit on a second line (a lane has the room
  // where the window is wide); in a narrow window (compactView) inside the lane's top left corner, on one line.
  function laneName(g, tr, R, px, ink, ink2, withUnit) {
    if (compactView()) {
      const text = withUnit && tr.unit ? `${tr.label} (${tr.unit})` : tr.label;
      g.font = "10px Arial"; g.textAlign = "left"; g.textBaseline = "top";
      const w = g.measureText(text).width;
      g.fillStyle = THEME.veil || "rgba(255,255,255,0.78)"; g.fillRect(R.x + 2, R.y + 2, w + 6, 13);
      g.fillStyle = ink2; g.fillText(text, R.x + 5, R.y + 4);
      g.textAlign = "right"; g.textBaseline = "middle";    // the state the lane's tick labels expect
      return;
    }
    g.textAlign = "right"; g.textBaseline = "middle";
    // the lane's name is its axis title (titlePx); the unit goes under it where the lane is tall enough, else beside it
    const size = titlePx(), two = withUnit && R.h >= 2.4 * size && tr.unit;
    g.font = `${size}px Arial`; g.fillStyle = ink;
    // (a lane thinner than its name, such as a strip of labels at the top, keeps the name inside the panel: not cut at the top edge)
    g.fillText(!two && withUnit && R.h >= 30 && tr.unit ? `${tr.label} (${tr.unit})` : tr.label, px - 40, Math.max(R.y + R.h / 2 - (two ? 0.55 * size : 0), size / 2 + 1));
    if (two) { g.font = `${size - 1}px Arial`; g.fillStyle = ink2; g.fillText(`(${tr.unit})`, px - 40, R.y + R.h / 2 + 0.6 * size); }
  }
  // how wide the shown lanes' names are at the axis titles' size: the left margin holds them (viewer.js computeLayout)
  let ruler = null;
  function titleWidth() {
    ruler = ruler || document.createElement("canvas").getContext("2d");
    ruler.font = `${titlePx()}px Arial`;
    return visible().reduce((w, t) => Math.max(w, ruler.measureText(t.label + (t.unit ? ` (${t.unit})` : "")).width), 0);
  }
  // What is under the pointer: right of the lane (room is there when the window is wide), in a narrow
  // window inside the lane, at its right.
  function readoutText(g, text, R, px, pw, ink) {
    g.textBaseline = "middle"; g.font = "12px Arial";
    if (compactView()) {
      g.font = "10px Arial"; g.textAlign = "right";
      const w = g.measureText(text).width;
      g.fillStyle = THEME.veil || "rgba(255,255,255,0.85)"; g.fillRect(px + pw - w - 8, R.y + R.h - 15, w + 6, 13);
      g.fillStyle = ink; g.textBaseline = "top"; g.fillText(text, px + pw - 5, R.y + R.h - 13);
      return;
    }
    g.textAlign = "left"; g.fillStyle = ink;
    g.fillText(text, px + pw + 8, R.y + R.h / 2);
  }

  function draw() {
    if (!cv || !layout.traceH) return;
    const { dpr, sw, x: px, w: pw } = layout, H = layout.traceH;
    const { ink, ink2, ink3 } = THEME;
    const vw = { t0: state.t0, span: state.t1 - state.t0, shift: Sonify.shiftCss, dpr };
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, sw, H);
    const posing = !!VISOND && Sonify.posing;      // a saved clip's frame: no readout, no pointer line, no loop lines
    const hx = hoverX !== null && hoverX >= px && hoverX < px + pw && !posing ? hoverX : null;
    let lineX = hx;
    for (const { tr, R } of lanes()) {
      tr.rect = R;
      if (tr.events) {                       // the sniff inhalations: marks, the rate range, a readout
        drawEvents(g, tr, R, vw);
        laneName(g, tr, R, px, ink, ink2, false);
        for (const { text, y } of rowTags(tr, R)) {          // a lane of named rows: each row's name beside it
          g.font = "10px Arial"; g.fillStyle = ink3; g.strokeStyle = ink3; g.lineWidth = 1;
          g.beginPath(); g.moveTo(px - 4, y); g.lineTo(px, y); g.stroke();
          g.textAlign = "right"; g.textBaseline = "middle"; g.fillText(text, px - 7, y);
        }
        if (tr.edges && R.h >= 24) {         // the rates at the bottom and top of the lane
          g.font = "10px Arial"; g.fillStyle = ink3; g.strokeStyle = ink3; g.lineWidth = 1;
          for (const [v, y, base] of [[tr.edges[tr.nBins], R.y, "top"], [tr.edges[0], R.y + R.h, "bottom"]]) {
            g.beginPath(); g.moveTo(px - 4, y); g.lineTo(px, y); g.stroke();
            g.textBaseline = base; g.fillText(fmtVal(v), px - 7, y);
          }
        }
        if (hx !== null) {
          const lines = eventsText(tr, eventsNear(tr, hx, R, vw)), lh = 13;
          g.textAlign = "left"; g.textBaseline = "middle"; g.font = "11px Arial"; g.fillStyle = ink;
          if (compactView()) readoutText(g, lines.join(" · "), R, px, pw, ink);
          else lines.forEach((s, k) => g.fillText(s, px + pw + 8, R.y + R.h / 2 - lh * (lines.length - 1) / 2 + k * lh));
        }
        continue;
      }
      if (tr.labels) {                       // a labels lane: a strip of solid colors, and the label under the pointer
        drawLabels(g, tr, R, vw);
        laneName(g, tr, R, px, ink, ink2, false);
        if (hx !== null) {
          const lines = labelsLines(tr, hx, R, vw), lh = 13;
          g.textAlign = "left"; g.textBaseline = "middle"; g.font = "11px Arial"; g.fillStyle = ink;
          if (compactView()) readoutText(g, lines.join(" · "), R, px, pw, ink);
          else lines.forEach((t, k) => g.fillText(t, px + pw + 8, R.y + R.h / 2 - lh * (lines.length - 1) / 2 + k * lh));
        }
        continue;
      }
      if (tr.image) {                        // an image lane: its name, and what is under the pointer
        drawImageLane(g, tr, R, vw);
        laneName(g, tr, R, px, ink, ink2, true);
        const q = hx !== null ? imageReadout(tr, hx, hoverY, R, vw) : null;
        if (q) readoutText(g, q.text, R, px, pw, ink);
        continue;
      }
      if (tr.spec) {                         // the spectrogram: ropa, a frequency axis, the frequency and level under the pointer
        drawSpectrogram(g, tr, R, vw);
        const [flo, fhi] = tr.ylim, fy = (v) => R.y + (fhi - v) / (fhi - flo) * R.h;
        laneName(g, tr, R, px, ink, ink2, true);
        g.font = "10px Arial"; g.fillStyle = ink3; g.strokeStyle = ink3; g.lineWidth = 1;
        if (R.h >= 24) {
          const ticks = [0, 5, 10, 15].filter((v) => v >= flo && v <= fhi);
          for (const v of ticks) {
            const y = fy(v), edge = v === fhi ? "top" : v === flo ? "bottom" : "middle";
            if (edge === "middle" && (y - R.y < 12 || R.y + R.h - y < 12)) continue;
            g.beginPath(); g.moveTo(px - 4, y); g.lineTo(px, y); g.stroke();
            g.textBaseline = edge; g.fillText(String(v), px - 7, y);
          }
        }
        const q = hx !== null ? specReadout(tr, hx, hoverY, R, vw) : null;
        if (q) readoutText(g, q.text, R, px, pw, ink);
        continue;
      }
      const P = drawLane(g, tr, R, vw);
      const [lo, hi] = tr.ylim, yOf = (v) => R.y + (hi - v) / (hi - lo) * R.h;
      // name and unit, and the values at the top, at zero and at the bottom of the lane
      laneName(g, tr, R, px, ink, ink2, true);
      g.font = "10px Arial"; g.fillStyle = ink3; g.strokeStyle = ink3; g.lineWidth = 1;
      const tick = (v, base) => {
        const y = yOf(v);
        g.beginPath(); g.moveTo(px - 4, y); g.lineTo(px, y); g.stroke();
        g.textBaseline = base; g.fillText(fmtVal(v), px - 7, y);
      };
      if (tr.axis !== false) {
        if (R.h >= 24) { tick(hi, "top"); tick(lo, "bottom"); }
        if (lo < 0 && hi > 0 && yOf(0) - R.y >= 14 && R.y + R.h - yOf(0) >= 14) tick(0, "middle");
      }
      if (hx !== null) {
        const q = valueAt(tr, P, hx, R, vw);
        if (P.aggregated) lineX = q.x;                       // the middle of the column that is read
        // a trace of blocks: the smallest to the largest sample under the pointer (its mean is near zero)
        readoutText(g, q.v === null ? "no data" : tr.blocks && q.lo !== null && q.lo !== undefined
          ? `${fmtVal(q.lo)} to ${fmtVal(q.hi)}` : `${fmtVal(q.v)} ${tr.unit}`, R, px, pw, ink);
      }
    }
    const vline = (x, style) => {
      g.strokeStyle = style; g.lineWidth = 1;
      g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke();
    };
    if (VISOND && VISOND.cuts) {              // the gaps between a cut session's windows, in the page's background (viewer.js gapSpans)
      g.fillStyle = THEME.paper || "#fff";
      const inLanes = lanes();
      for (const [x, w] of gapSpans()) for (const { R } of inLanes) g.fillRect(x, R.y, w, R.h);
    }
    if (VISOND && Sonify.loopShown) {         // the loop's ends (viewer.js drawLoop draws them over the units)
      g.fillStyle = THEME.loop;
      for (const t of [Sonify.loopShown.a, Sonify.loopShown.b]) {
        const x = px + (t - vw.t0) / vw.span * pw - vw.shift;
        if (x >= px - 0.5 && x <= px + pw + 0.5) g.fillRect(x - 0.75, 0, 1.5, H);
      }
    }
    if (hx !== null) vline(lineX, THEME.hoverLine);
    if (Sonify.headX !== null) vline(Sonify.headX, THEME.head);
  }

  // ------------------------------------------------------------ pointer (called by the viewer)
  // m: pointer position in the stage (CSS px). True when it is over the trace panel.
  const hit = (m) => !!layout.traceH && (VISOND
    ? m.y >= layout.traceY && m.y <= layout.traceY + layout.traceH + GAP
    : m.y >= layout.traceY - GAP && m.y <= layout.traceY + layout.traceH);
  function hideAt(m) {
    const y = m.y - layout.traceY;
    const L = lanes().find(({ R }) => y >= R.y - LANE_GAP / 2 && y <= R.y + R.h + LANE_GAP / 2);
    if (!L || m.x < (VISOND ? 0 : layout.x - 140) || m.x > layout.x + layout.w) return false;
    L.tr.hidden = true; hoverX = null; relayout();
    return true;
  }

  // ------------------------------------------------------------ URL
  // tshow lists the traces that are shown (empty: none), so a link shows what its maker saw
  // whatever the data set's defaults are; without tshow the defaults of traces.json apply.
  function toHash(p) {
    if (!list.length) return;
    p.set("tfrac", frac.toFixed(3));
    p.set("tshow", visible().map((t) => t.name).join(","));
  }
  function fromHash(p) {
    const f = parseFloat(p.get("tfrac"));
    if (Number.isFinite(f)) frac = Math.min(FRAC_MAX, Math.max(FRAC_MIN, f));
    const shown = p.has("tshow") ? new Set(p.get("tshow").split(",")) : null;
    for (const t of list) t.hidden = shown ? !shown.has(t.name) : t.info.show === false;
  }

  // ------------------------------------------------------------ self-test (?tracetest=1)
  // The self-test draws on white and reads pixels as white pages draw them, so it runs on the light theme whatever the page opens on
  // (a session may open black: player.json "black_default"); the page's own theme is put back after.
  function test() {
    const was = THEME;
    THEME = THEMES.light;
    try { return runTest(); } finally { THEME = was; requestRender(); }
  }
  function runTest() {
    const checks = [];
    const check = (name, pass, detail) => checks.push({ name, pass: !!pass, detail });
    let seed = 12345;
    const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
    const brute = (v, ia, ib) => {
      let mn = Infinity, mx = -Infinity, sum = 0, cnt = 0;
      for (let i = Math.max(0, ia); i < Math.min(v.length, ib); i++) {
        const x = v[i]; if (x === x) { if (x < mn) mn = x; if (x > mx) mx = x; sum += x; cnt++; }
      }
      return { mn, mx, sum, cnt };
    };
    const same = (a, b) => a.mn === b.mn && a.mx === b.mx && a.cnt === b.cnt &&
      Math.abs(a.sum - b.sum) <= 1e-9 * (1 + Math.abs(b.sum));

    const series = list.filter((t) => !t.events && !t.blocks && !t.spec && !t.image && !t.labels);   // the traces of traces.json that hold samples (blocks: audioTest)
    // 1. the files: counts and sums recorded by prep_traces.py
    for (const tr of series) {
      const b = brute(tr.v, 0, tr.n), d = tr.info;
      check(`${tr.name}: file matches the list (${tr.n} samples, ${b.cnt} with data)`,
            b.cnt === d.n_valid && Math.abs(b.sum - d.sum) <= 1e-6 * (1 + Math.abs(d.sum)),
            { n_valid: [b.cnt, d.n_valid], sum: [b.sum, d.sum] });
    }
    // 2. aggregate() against a plain loop: synthetic series with gaps, and every loaded trace
    const synth = [1, 3, 4, 5, 16, 17, 1000, 4097].map((n) => {
      const v = new Float32Array(n);
      for (let i = 0; i < n; i++) v[i] = rnd() < 0.15 ? NaN : (rnd() - 0.5) * 20;
      if (n > 600) for (let i = 300; i < 600; i++) v[i] = NaN;        // a long gap
      return { name: `synthetic series of ${n}`, v, n, levels: buildPyramid(v) };
    });
    for (const tr of [...synth, ...series]) {
      let bad = 0, tried = 0;
      for (let q = 0; q < 2000; q++) {
        const a = Math.floor(rnd() * (tr.n + 20)) - 10;
        const len = q % 3 === 0 ? Math.floor(rnd() * 12) : Math.floor(rnd() * (tr.n + 10));
        tried++; if (!same(aggregate(tr, a, a + len), brute(tr.v, a, a + len))) bad++;
      }
      if (!same(aggregate(tr, 0, tr.n), brute(tr.v, 0, tr.n))) bad++;
      check(`${tr.name}: range summaries equal a plain loop (${tried + 1} ranges)`, bad === 0, { bad });
    }
    // 3. columns partition the samples: every sample in view lands in exactly one column
    {
      const n = 5000, v = new Float32Array(n);
      for (let i = 0; i < n; i++) v[i] = Math.sin(i / 37) * 3 + (i % 97 === 0 ? 8 : 0);
      const tr = { name: "t", v, n, t0: 10.003, dt: 0.01, ylim: [-4, 8], levels: buildPyramid(v) };
      const R = { x: 20, y: 0, w: 333, h: 60 };
      let ok = true; const detail = [];
      for (const [t0, span, shift, dpr] of [[10, 50, 0, 1], [12.5, 31.7, 0.5, 2], [5, 70, 0, 1.25], [20.2, 9, 0.8, 1]]) {
        const vw = { t0, span, shift, dpr }, P = lanePath(tr, R, vw);
        const tl = t0 + shift / R.w * span, te = tl + span;
        const want = brute(v, Math.ceil((tl - tr.t0) / tr.dt), Math.ceil((te - tr.t0) / tr.dt));
        let mn = Infinity, mx = -Infinity, pts = 0, cnt = 0, sum = 0;
        for (const s of P.segs) for (let i = 0; i < s.x.length; i++) { mn = Math.min(mn, s.lo[i]); mx = Math.max(mx, s.hi[i]); pts++; }
        for (let c = 0; c < P.nCol; c++) { cnt += P.colCnt[c]; sum += P.colSum[c]; }
        // the readout at the middle of every column is that column's mean
        let readBad = 0;
        for (let c = 0; c < P.nCol; c++) {
          const q = valueAt(tr, P, R.x + (c + 0.5) / dpr, R, vw);
          if (!(q.v === (P.colCnt[c] ? P.colMean[c] : null))) readBad++;
        }
        const good = P.aggregated && mn === want.mn && mx === want.mx && cnt === want.cnt &&
                     Math.abs(sum - want.sum) < 1e-9 * (1 + Math.abs(want.sum)) && readBad === 0;
        ok = ok && good; detail.push({ t0, span, good, pts, cnt, wantCnt: want.cnt, sum, wantSum: want.sum, readBad });
      }
      check("screen columns hold every sample in view exactly once (count, sum, smallest, largest), and the readout gives each column's mean", ok, detail);
    }
    // 4. drawing: a step from +2 to -1 in a lane from -2 to +4
    {
      const n = 400, v = new Float32Array(n);
      for (let i = 0; i < n; i++) v[i] = i < 200 ? 2 : i < 300 ? -1 : NaN;
      const tr = { name: "step", v, n, t0: 0, dt: 0.01, ylim: [-2, 4], levels: buildPyramid(v) };
      const c = document.createElement("canvas"); c.width = 400; c.height = 122;
      const x = c.getContext("2d", { willReadFrequently: true });
      {   // a lane wholly below zero is shaded red only, one wholly above zero green only
        const lane = { x: 0, y: 0, w: 4, h: 100 }, v1 = new Float32Array(4).fill(-2), v2 = new Float32Array(4).fill(2);
        const mk = (v, ylim) => ({ name: "g", v, n: 4, t0: 0, dt: 1, ylim, levels: buildPyramid(v) });
        drawLane(x, mk(v1, [-3, 0]), lane, { t0: -0.5, span: 4, shift: 0, dpr: 1 });
        const pn = [20, 40, 55].map((yy) => Array.from(x.getImageData(2, yy, 1, 1).data));
        drawLane(x, mk(v2, [0, 3]), lane, { t0: -0.5, span: 4, shift: 0, dpr: 1 });
        const pp = [45, 60, 80].map((yy) => Array.from(x.getImageData(2, yy, 1, 1).data));
        check("drawing: a lane that does not cross zero is shaded in one color",
              pn.every((q) => q[1] <= q[2] + 6 && q[0] > q[1]) && pp.every((q) => q[0] <= q[2] + 6 && q[1] > q[0]), { pn, pp });
        x.clearRect(0, 0, 400, 122);
      }
      const R = { x: 0, y: 0.5, w: 400, h: 120 };            // values at half-integer y: lines fill a pixel row
      drawLane(x, tr, R, { t0: 0, span: 4, shift: 0, dpr: 1 });   // one sample per pixel
      const px = (xx, yy) => Array.from(x.getImageData(xx, yy, 1, 1).data);
      const yOf = (val) => Math.floor(0.5 + (4 - val) / 6 * 120);
      const white = (p) => p[0] > 200 && p[1] > 200 && p[2] > 200;
      const green = (p) => p[1] > p[0] + 15 && p[1] > p[2] + 15;
      const red = (p) => p[0] > p[1] + 25 && p[0] > p[2] + 25;
      const black = (p) => p[0] < 12 && p[1] < 12 && p[2] < 12;
      const a = px(100, yOf(2)), b = px(100, yOf(1.8)), b2 = px(100, yOf(1)), c0 = px(100, yOf(3)), d = px(100, yOf(-1));
      const e = px(250, yOf(-1)), f = px(250, yOf(-0.9)), h = px(250, yOf(1)), k = px(350, yOf(1)), k2 = px(350, yOf(-1));
      check("drawing: the line is white at the trace's value", white(a) && white(e), { a, e });
      check("drawing: green between zero and a positive value, deeper further from zero",
            green(b) && green(b2) && b[1] > b2[1] + 20, { b, b2 });
      check("drawing: red between zero and a negative value", red(f), { f });
      check("drawing: nothing beyond the trace, on the other side of zero, or where data are missing",
            black(c0) && black(d) && black(h) && black(k) && black(k2), { c0, d, h, k, k2 });
      // the same series seen from far away, 8 samples per column: column c holds samples
      // 8c - 3 to 8c + 4, so column 25 holds three samples of +2 and five of -1
      x.clearRect(0, 0, 400, 122);
      const P = drawLane(x, tr, { x: 0, y: 0.5, w: 50, h: 120 }, { t0: -0.035, span: 4, shift: 0, dpr: 1 });
      const s0 = P.segs[0], col = (i) => [s0.m[i], s0.lo[i], s0.hi[i]];
      const eq = (u, w) => u.every((q, i) => Math.abs(q - w[i]) < 1e-12);
      check("far view: a column that spans the step shows its mean, smallest and largest value",
            P.aggregated && P.segs.length === 1 && s0.x.length === 38 && eq(col(0), [2, 2, 2]) && eq(col(24), [2, 2, 2]) &&
            eq(col(25), [0.125, -1, 2]) && eq(col(26), [-1, -1, -1]),
            { n: s0.x.length, c0: col(0), c24: col(24), c25: col(25), c26: col(26) });
    }
    // 5. which traces are shown: the defaults of the file, and the URL
    if (list.length) {
      const was = list.map((t) => t.hidden), wasFrac = frac;
      const shownNow = () => visible().map((t) => t.name).join(",");
      const names = list.map((t) => t.name), dflt = list.filter((t) => t.info.show !== false).map((t) => t.name).join(",");
      fromHash(new URLSearchParams(""));
      const a = shownNow();
      fromHash(new URLSearchParams("tshow=" + names[names.length - 1]));
      const b = shownNow();
      fromHash(new URLSearchParams("tshow="));
      const c = shownNow();
      fromHash(new URLSearchParams("tshow=" + names.join(",") + "&tfrac=0.4"));
      const d = shownNow(), p = new URLSearchParams(); toHash(p);
      check("shown traces: the file's defaults without tshow in the URL; otherwise exactly those tshow lists; the URL written back says the same",
            a === dflt && b === names[names.length - 1] && c === "" && d === names.join(",") &&
            p.get("tshow") === d && p.get("tfrac") === "0.400", { dflt, a, b, c, d, written: p.toString() });
      // 6. the panel on screen: lanes inside the panel, time lined up with the raster's axis
      computeLayout();                                       // all traces shown
      const L = lanes(), last = L[L.length - 1].R;
      check("panel: lanes fill the panel and share the raster's left and right edges",
            L[0].R.y === 0 && Math.abs(last.y + last.h - layout.traceH) < 1e-6 && L.every(({ R }) => R.x === layout.x && R.w === layout.w),
            { traceH: layout.traceH, n: L.length });
      if (noUnits()) {
        check("panel: no units: the lanes run from under the video down to the time axis, and no raster is shown",
              Math.abs(layout.traceY - Math.round((TOP + layout.videoH + layout.videoGap) * layout.dpr) / layout.dpr) < 1e-6 &&
              Math.abs(layout.axisY - (layout.traceY + layout.traceH)) < 1e-6 && layout.h === 0 && layout.traceH > 100 &&
              getComputedStyle(document.getElementById("gl")).display === "none",
              { traceY: layout.traceY, traceH: layout.traceH, axisY: layout.axisY, rasterH: layout.h });
      } else if (VISOND) {            // a ViSoND session: lanes at the top of the plot, the raster under them, the axis last
        check("panel: sits above the raster, under the overview strip, and the time axis is under the raster",
              Math.abs(layout.traceY - Math.round((layout.videoY + layout.videoH + layout.videoGap) * layout.dpr) / layout.dpr) < 1e-6 &&
              layout.y >= layout.traceY + layout.traceH + GAP - 1e-6 && Math.abs(layout.axisY - (layout.y + layout.h)) < 1e-6,
              { traceY: layout.traceY, traceH: layout.traceH, rasterTop: layout.y, axisY: layout.axisY });
      } else {
        check("panel: sits below the raster, above the time axis",
              layout.traceY >= layout.y + layout.h && Math.abs(layout.traceY + layout.traceH - layout.axisY) < 1e-6,
              { rasterBottom: layout.y + layout.h, traceY: layout.traceY, axisY: layout.axisY });
      }
      // a hidden lane's room goes to the video, up to the height at which the video fills the window's width; what it
      // cannot use stays with the lanes, and the units keep their height (Matt, 2026-12-10)
      if (VISOND && layout.videoH && VISOND.video && list.length > 1) {
        const before = { v: layout.videoH, lanes: layout.traceH, units: layout.h, grow: layout.videoGrow };
        const plotH = Math.max(50, layout.sh - TOP - BOT), n = list.length;
        const full = Math.min(Math.round(layout.sw * VISOND.video.height / VISOND.video.width), Math.round(0.7 * plotH));
        list[0].hidden = true;
        computeLayout();
        // (the hidden lane's room is its share of the lanes' height: 1/n of it when the shares are equal)
        const want = Math.max(0, Math.min(Math.round(before.lanes * shareOf(list[0]) / list.reduce((a, t) => a + shareOf(t), 0)), full - before.v));
        check("panel: a hidden lane's room goes to the video, up to the height at which the video fills the width; the units keep their height",
              before.grow === 0 && layout.videoGrow === want && layout.videoH === before.v + want &&
              Math.abs(layout.traceH - (before.lanes - want)) <= 1 && layout.h === before.units,
              { before, after: { v: layout.videoH, lanes: layout.traceH, units: layout.h, grow: layout.videoGrow }, want, full });
        list[0].hidden = false;
        computeLayout();
      }
      const hAll = layout.h, vAll = layout.videoH || 0, tAll = layout.traceH;
      for (const t of list) t.hidden = true;
      computeLayout();
      // (the raster's height is a whole number of cells, so it is measured to a cell)
      if (!noUnits()) check("panel: with no trace shown it takes no height (the raster reaches the time axis); its room goes to the video and the units",
            layout.traceH === 0 && layout.axisY === layout.y + layout.h && (layout.h > hAll || (layout.videoH || 0) > vAll) &&
            Math.abs(layout.h + (layout.videoH || 0) - (hAll + vAll + tAll + GAP)) <= 2 * state.block / layout.dpr + 1 && cv.style.display === "none",
            { traceH: layout.traceH, rasterH: [hAll, layout.h], videoH: [vAll, layout.videoH || 0] });
      list.forEach((t, i) => { t.hidden = was[i]; }); frac = wasFrac;
      relayout();
    }
    // 7. the sniff inhalation lane: every inhalation is a mark at its time and in its bin's row, and
    // no other mark is drawn; the readout names the right inhalations
    {
      const n = 24, edges = Array.from({ length: n + 1 }, (_, i) => 1.75 * Math.pow(2, 3 * i / n));
      const t = [], bins = [];
      for (let i = 0; i < 400; i++) { t.push(0.2 + i * 0.0097 + rnd() * 0.004); bins.push(Math.floor(rnd() * n)); }
      const lane = makeEvents({ times_s: t, bins, n_bins: n, bin_edges_hz: edges, note_ms: 10 },
                               { bg: "#ffffff", line: "#7C3AED", border: null });
      const c = document.createElement("canvas"); c.width = 500; c.height = 100;
      const x = c.getContext("2d", { willReadFrequently: true });
      const R = { x: 10, y: 2, w: 480, h: 96 }, vw = { t0: 0, span: 4.8, shift: 0, dpr: 1 };  // 100 px a second, 4 px a bin
      const info = drawEvents(x, lane, R, vw);
      const pix = (xx, yy) => Array.from(x.getImageData(xx, yy, 1, 1).data);
      const purple = (p) => Math.abs(p[0] - 124) < 12 && Math.abs(p[1] - 58) < 12 && Math.abs(p[2] - 237) < 12;
      const white = (p) => p[0] > 250 && p[1] > 250 && p[2] > 250;
      const colOf = (i) => Math.floor(R.x + t[i] / vw.span * R.w), rowOf = (b) => R.y + (n - 1 - b) * 4 + 1;
      const have = new Set();
      let missing = 0;
      for (let i = 0; i < t.length; i++) {
        have.add(colOf(i) + "," + bins[i]);
        if (!purple(pix(colOf(i), rowOf(bins[i])))) missing++;
      }
      let extra = 0, tried = 0;
      for (let q = 0; q < 600; q++) {
        const col = R.x + Math.floor(rnd() * R.w), b = Math.floor(rnd() * n);
        if (have.has(col + "," + b)) continue;
        tried++; if (!white(pix(col, rowOf(b)))) extra++;
      }
      check(`sniff lane: each of ${t.length} inhalations is a mark at its time in its bin's row, and ${tried} cells without one are empty`,
            missing === 0 && extra === 0 && info.drawn === have.size, { missing, extra, drawn: info.drawn, distinct: have.size });
      const i = 150, near = eventsNear(lane, colOf(i) + 0.5, R, vw);
      let empty = null;      // a stretch of the lane with no inhalation within 6 px of it
      for (let xx = R.x + 3; xx < R.x + R.w - 3 && empty === null; xx++)
        if (!eventsNear(lane, xx, R, vw, 6).length) empty = xx;
      const one = eventsText(lane, [i]);
      const want = `${+edges[bins[i]].toPrecision(3)} to ${+edges[bins[i] + 1].toPrecision(3)} Hz`;
      check("sniff lane: the readout names the inhalation under the pointer, its rate range and its time; an empty stretch reads as none",
            near.includes(i) && one[0] === want && one[one.length - 1] === `${t[i].toFixed(3)} s` &&
            (empty === null || eventsText(lane, eventsNear(lane, empty, R, vw))[0] === "no inhalation here"),
            { near, one, want, empty });
      const real = list.find((q) => q.events && q.name === "sniff_inhalations");
      if (real && VISOND.sniff) check("sniff lane: the page's lane is made from the very list the player sounds",
                      real.t === VISOND.sniff.times_s && real.bins === VISOND.sniff.bins && real.nBins === VISOND.sniff.n_bins,
                      { n: real.n });
    }
    // 7b. a lane of events (VISOND.events): one row, a mark at each time, the readout names the noun; the
    // page's own lanes are made from the very lists the player sounds
    {
      const t = [];
      for (let i = 0; i < 36; i++) t.push(0.1 + i * 0.12 + (i % 7) * 0.001);    // 12 px apart, marks 10 px wide: single and double hits both occur
      const lane = makeEventLane({ key: "gaze", label: "Gaze shifts", noun: "gaze shift", times_s: t, note_ms: 100 },
                                 { bg: "#ffffff", line: "#111827", border: null });
      const c = document.createElement("canvas"); c.width = 500; c.height = 20;
      const x = c.getContext("2d", { willReadFrequently: true });
      const R = { x: 10, y: 2, w: 480, h: 16 }, vw = { t0: 0, span: 4.8, shift: 0, dpr: 1 };   // 100 px a second
      const info = drawEvents(x, lane, R, vw);
      const pix = (xx, yy) => Array.from(x.getImageData(xx, yy, 1, 1).data);
      const dark = (p) => p[0] < 40 && p[1] < 50 && p[2] < 70, white = (p) => p[0] > 250 && p[1] > 250 && p[2] > 250;
      let missing = 0;
      for (const ti of t) if (!dark(pix(Math.floor(R.x + ti / vw.span * R.w) + 1, R.y + 8))) missing++;
      const last = t[t.length - 1] + 0.1, firstEmpty = Math.ceil(R.x + last / vw.span * R.w) + 2;
      let extra = 0, tried = 0;
      for (let xx = firstEmpty; xx < R.x + R.w; xx++) { tried++; if (!white(pix(xx, R.y + 8))) extra++; }
      check(`event lane: each of ${t.length} events is a mark in the one row, and ${tried} columns after the last are empty`,
            missing === 0 && extra === 0 && info.drawn === t.length && lane.nBins === 1 && lane.noun === "gaze shift",
            { missing, extra, drawn: info.drawn });
      let bad = 0, kinds = new Set();
      for (let xx = R.x; xx < R.x + R.w; xx += 3) {
        const idx = eventsNear(lane, xx + 0.5, R, vw), lines = eventsText(lane, idx);
        const tOf = (q) => (q - R.x) / R.w * vw.span, tol = 2 / R.w * vw.span;
        const brute = t.filter((ti) => ti + 0.1 >= tOf(xx + 0.5) - tol && ti <= tOf(xx + 0.5) + tol).length;
        const want0 = brute === 0 ? "no gaze shift here" : brute === 1 ? "gaze shift" : `${brute} gaze shifts`;
        kinds.add(Math.min(brute, 2));
        if (idx.length !== brute || lines[0] !== want0 || (brute === 1 && lines[lines.length - 1] !== `${t[idx[0]].toFixed(3)} s`)) bad++;
      }
      check("event lane: the readout says none, one (its time) or how many, against a count over the list", bad === 0 && kinds.size === 3, { bad, kinds: [...kinds] });
      if (VISOND && VISOND.events && VISOND.events.some((e) => !e.grows || e.times_s.length)) {
        const made = VISOND.events.filter((e) => !e.grows || e.times_s.length);     // (the Marks lane is made at its first mark)
        const sameList = made.every((e) => { const q = list.find((l) => l.name === "events_" + e.key); return q && q.t === e.times_s && q.nBins === 1; });
        check(`event lanes: the page's ${made.length} lane(s) are made from the very lists the player sounds`, sameList, { keys: made.map((e) => e.key) });
      }
    }
    // 7d. the lane the page makes itself (the marks): made at the first mark, in step with its list as it grows
    if (VISOND) {
      const e = { key: "t_marks", label: "Made-up marks", noun: "mark", times_s: [], note_ms: 100, color: "#d9480f", grows: true };
      const wasHidden = list.map((t) => t.hidden), before = list.length;
      const noneYet = VISOND.events.filter((x) => x.grows && !x.times_s.length).every((x) => !list.some((t) => t.name === "events_" + x.key));
      const add = (t) => { e.times_s.splice(lowerBound(e.times_s, t), 0, t); return grow(e); };
      const lane = add(2.0);
      const shown = lanes().find((l) => l.tr === lane), onScreen = !!shown && !lane.hidden && shown.R.h > 0 && layout.traceH > 0;
      add(0.5); add(3.1);
      const c = document.createElement("canvas"); c.width = 500; c.height = 20;
      const x = c.getContext("2d", { willReadFrequently: true });
      const R = { x: 10, y: 2, w: 480, h: 16 }, vw = { t0: 0, span: 4.8, shift: 0, dpr: 1 };
      const info = drawEvents(x, lane, R, vw);
      const pix = (xx) => Array.from(x.getImageData(xx, R.y + 8, 1, 1).data);
      const orange = (p) => p[0] > 190 && p[1] > 40 && p[1] < 120 && p[2] < 50, white = (p) => p[0] > 250 && p[1] > 250 && p[2] > 250;
      const at = (t) => Math.floor(R.x + t / vw.span * R.w) + 1;
      check("marks lane: none before the first mark; then shown below the others with room of its own, each mark drawn at its time",
            noneYet && onScreen && list.length === before + 1 && list[list.length - 1] === lane && lane.t === e.times_s && lane.n === 3 && info.drawn === 3 &&
            e.times_s.join() === "0.5,2,3.1" && [0.5, 2.0, 3.1].every((t) => orange(pix(at(t)))) && white(pix(at(1.2))) && white(pix(at(4.0))) &&
            eventsText(lane, [1])[0] === "mark",
            { n: lane.n, drawn: info.drawn, times: e.times_s.join(), noneYet, onScreen });
      list.splice(list.indexOf(lane), 1);
      list.forEach((t, i) => { t.hidden = wasHidden[i]; });
      relayout();
    }
    // 7c. a piano-roll lane: every event a mark at its time, in its row, as long as its own note; the readout;
    // the page's own lanes are made from the very lists the player sounds
    {
      const n = 24, edges = Array.from({ length: n + 1 }, (_, i) => 7 * Math.pow(250, i / n));
      const t = [], rowsT = [], dur = [], vel = [];
      for (let i = 0; i < 150; i++) { t.push(0.1 + i * 0.031 + rnd() * 0.004); rowsT.push(Math.floor(rnd() * n)); dur.push(10 + rnd() * 15); vel.push(1 + Math.floor(rnd() * 127)); }
      const lane = makeRoll({ key: "t", label: "Made up", n_rows: n, edges_hz: edges, times_s: t, rows: rowsT, velocity: vel, dur_ms: dur });
      const c = document.createElement("canvas"); c.width = 1020; c.height = 100;
      const x = c.getContext("2d", { willReadFrequently: true });
      const R = { x: 10, y: 2, w: 1000, h: 96 }, vw = { t0: 0, span: 5, shift: 0, dpr: 1 };      // 200 px a second, 4 px a row
      drawEvents(x, lane, R, vw);
      const dark = (xx, yy) => { const p = x.getImageData(xx, yy, 1, 1).data; return p[0] < 60 && p[1] < 70 && p[2] < 90; };
      let missing = 0, wide = 0;
      for (let i = 0; i < t.length; i++) {
        const x0 = Math.floor(R.x + t[i] / vw.span * R.w), yy = R.y + (n - 1 - rowsT[i]) * 4 + 1, w = dur[i] / 1000 / vw.span * R.w;
        if (!dark(x0 + 1, yy)) missing++;
        if (!dark(x0 + Math.floor(w) - 1, yy)) wide++;                            // as long as its note: dark to near its end
      }
      check(`piano-roll lane: each of ${t.length} events is a mark at its time, in its row, as long as its own note`, missing === 0 && wide === 0, { missing, wide });
      const i = 60, near = eventsNear(lane, R.x + (t[i] + dur[i] / 2000) / vw.span * R.w, R, vw, 0.5);
      const text = eventsText(lane, [i]), hz = (v) => String(+v.toPrecision(3));
      check("piano-roll lane: the readout names the event under the pointer: its row's rates, its loudness, its time",
            near.includes(i) && text[0] === `${hz(edges[rowsT[i]])} to ${hz(edges[rowsT[i] + 1])} Hz` &&
            text.includes(`loudness ${vel[i]} of 127`) && text[text.length - 1] === `${t[i].toFixed(3)} s` &&
            eventsText(lane, [])[0] === "no pulse here" && eventsText(lane, [i, i + 1])[0] === "2 pulses", { near, text });
      if (VISOND && VISOND.rolls) {
        const same = VISOND.rolls.every((r) => { const q = list.find((l) => l.name === "roll_" + r.key);
          return q && q.t === r.times_s && q.bins === r.rows && q.vel === r.velocity && q.nBins === r.n_rows && r.dur_ms.every((ms, k) => Math.abs(q.durs[k] - ms / 1000) < 1e-12); });
        check(`piano-roll lanes: the page's ${VISOND.rolls.length} lanes are made from the very lists the player sounds`, same, { lanes: VISOND.rolls.map((r) => r.label) });
      }
      // a lane of named rows (behavior marked by hand): the readout gives the row's words and the note's start and
      // end; the names beside the lane are at the middle of their rows, the first at the bottom
      const named = makeRoll({ key: "n", label: "Made up", n_rows: 3, row_names: ["low row", "middle row", "top row"],
                               row_tags: ["A2", "E3", "F3"], noun: "note", times_s: [1.0, 2.5, 4.0], rows: [2, 0, 1],
                               velocity: [100, 100, 100], dur_ms: [500, 250, 125] });
      const R3 = { x: 10, y: 2, w: 1000, h: 90 };
      x.fillStyle = "#ffffff"; x.fillRect(0, 0, 1020, 100);
      drawEvents(x, named, R3, vw);
      const mid = (b) => R3.y + (3 - 1 - b) * 30 + 15, at = (t) => Math.floor(R3.x + t / vw.span * R3.w) + 2;
      const tags = rowTags(named, R3);
      check("named rows: each mark is drawn in its row, its readout gives that row's words and its start and end, and each row's name sits at its middle",
            dark(at(1.0), mid(2)) && dark(at(2.5), mid(0)) && dark(at(4.0), mid(1)) && !dark(at(1.0), mid(0)) &&
            eventsText(named, [0]).join("|") === "top row|1.00 to 1.50 s" && eventsText(named, [1, 2]).join("|") === "2 notes|2.50 to 4.13 s" &&
            eventsText(named, [])[0] === "no note here" && tags.map((q) => q.text).join() === "A2,E3,F3" &&
            tags.every((q, b) => Math.abs(q.y - mid(b)) < 1e-9) && rowTags(named, { ...R3, h: 20 }).length === 0 && rowTags(lane, R3).length === 0,
            { text: eventsText(named, [1, 2]), tags });
      if (VISOND && VISOND.rolls && VISOND.rolls.every((r) => r.row_names)) {
        // the page's own words fit the room right of the lanes, and every row has its words and name
        const m = document.createElement("canvas").getContext("2d"); m.font = "11px Arial";
        const room = RM - 8, widest = VISOND.rolls.flatMap((r) => r.row_names).concat(["2650.12 to 2662.60 s"])
          .reduce((a, s) => (m.measureText(s).width > m.measureText(a).width ? s : a), "");
        check("named rows: the longest words of the readout fit beside the lanes, and every row has words and a name",
              m.measureText(widest).width <= room && VISOND.rolls.every((r) => r.row_names.length === r.n_rows && r.row_tags.length === r.n_rows),
              { widest, width: m.measureText(widest).width, room });
      }
    }
    // 7e. a labels lane, on segments made up here: the file's checks, each column's label against a plain loop at views of every
    // width, the pixels drawn, the readout; and the page's own labels lanes against the totals of their files
    {
      const n = 240, K = 12, T = new Float64Array(n + 1), lab = new Uint8Array(n);
      T[0] = 3.07;
      for (let i = 0; i < n; i++) { T[i + 1] = T[i] + 0.15 + rnd() * 1.4; lab[i] = Math.floor(rnd() * K); }
      const hex2 = (v) => v.toString(16).padStart(2, "0");
      const colors = Array.from({ length: K }, (_, k) => `#${hex2(40 + 17 * k)}${hex2(200 - 13 * k)}${hex2(((60 + 29 * k) % 170) + 30)}`);
      const buf = new ArrayBuffer(8 * (n + 1) + n);
      new Float64Array(buf, 0, n + 1).set(T); new Uint8Array(buf, 8 * (n + 1), n).set(lab);
      const entry = { name: "madeup", label: "Made up", n, colors, names: colors.map((_, k) => `label ${k}`), file: "x" };
      const tr = makeLabelsTrace(entry, buf);
      let threw = 0;
      for (const bad of [() => makeLabelsTrace(entry, new ArrayBuffer(8 * (n + 1) + n - 1)),
                         () => { const b2 = buf.slice(0); new Uint8Array(b2, 8 * (n + 1), n)[5] = K; return makeLabelsTrace(entry, b2); },
                         () => { const b2 = buf.slice(0); new Float64Array(b2, 0, n + 1)[9] = T[8]; return makeLabelsTrace(entry, b2); }]) {
        try { bad(); } catch (e) { threw++; }
      }
      check("labels lane: its file is read back whole, and a short file, a label without a color and times out of order are refused",
            tr.labels && tr.n === n && tr.t.length === n + 1 && tr.lab.length === n && tr.t[n] === T[n] && tr.lab[77] === lab[77] && threw === 3, { threw });
      const brute = (R, vw) => {
        const nCol = Math.round(R.w * vw.dpr), out = [], tL = vw.t0 + vw.shift / R.w * vw.span, dtc = vw.span / R.w / vw.dpr;
        for (let c = 0; c < nCol; c++) {
          const a = tL + c * dtc, b = a + dtc, sum = new Array(K).fill(0), order = [];
          for (let j = 0; j < n; j++) { const ov = Math.min(b, T[j + 1]) - Math.max(a, T[j]); if (ov > 0) { if (sum[lab[j]] === 0) order.push(lab[j]); sum[lab[j]] += ov; } }
          let best = -1, bt = 0;
          for (const L of order) if (sum[L] > bt) { bt = sum[L]; best = L; }
          out.push(best);
        }
        return out;
      };
      const views = [[0, 400, 0, 1, 1000], [3.0, 30, 0, 1, 1000], [10.5, 2.2, 7, 2, 700], [50, 9.3, 0.5, 1.25, 331], [-5, 12, 0, 1, 500], [T[n] - 4, 20, 0, 1, 600]];
      let bad = 0, cols = 0;
      for (const [t0, span, shift, dpr, w] of views) {
        const R = { x: 10, y: 2, w, h: 20 }, vw = { t0, span, shift, dpr }, got = labelsColumns(tr, R, vw), want = brute(R, vw);
        cols += want.length;
        if (got.length !== want.length || want.some((L, c) => got[c] !== L)) bad++;
      }
      check(`labels lane: each device column shows the label that holds longest in it, at ${views.length} views from zoomed far out to a few segments wide (${cols} columns against a plain loop)`, bad === 0, { bad });
      const c = document.createElement("canvas"); c.width = 1020; c.height = 40;
      const x = c.getContext("2d", { willReadFrequently: true });
      const R = { x: 10, y: 2, w: 1000, h: 36 }, vw = { t0: 3, span: 25, shift: 0, dpr: 1 };
      x.fillStyle = "#ffffff"; x.fillRect(0, 0, 1020, 40);
      drawLabels(x, tr, R, vw);
      const row = x.getImageData(R.x, R.y + 18, 1000, 1).data, top = x.getImageData(R.x, R.y, 1000, 1).data, bot = x.getImageData(R.x, R.y + R.h - 1, 1000, 1).data, want = brute(R, vw);
      const rgb = (hexc) => [1, 3, 5].map((k) => parseInt(hexc.slice(k, k + 2), 16));
      let wrong = 0;
      for (let col = 0; col < 1000; col++) {
        const e = want[col] < 0 ? [255, 255, 255] : rgb(colors[want[col]]);
        for (const px of [row, top, bot]) if (px[4 * col] !== e[0] || px[4 * col + 1] !== e[1] || px[4 * col + 2] !== e[2]) { wrong++; break; }
      }
      check("labels lane: every column is drawn solid in its label's color, from the lane's top row to its bottom row, and white where there is no segment", wrong === 0, { wrong });
      const i = 40, xm = R.x + ((T[i] + T[i + 1]) / 2 - vw.t0) / vw.span * R.w, xb = R.x + (T[0] - 0.5 - vw.t0 + 0) / vw.span * R.w;
      check("labels lane: the readout gives the label's words, then the segment's start and end, and 'no data' before the first segment",
            labelsLines(tr, xm, R, vw).join("|") === `label ${lab[i]}|${T[i].toFixed(2)} to ${T[i + 1].toFixed(2)} s` && labelsLines(tr, xb, R, vw).join("|") === "no data" && labelAt(tr, T[n]) === -1 && labelAt(tr, T[n] - 1e-9) === n - 1,
            { text: labelsLines(tr, xm, R, vw) });
      for (const t of list.filter((q) => q.labels)) {
        let s = 0;
        for (let k = 0; k < t.n; k++) s += t.lab[k];
        check(`${t.name}: file matches the list (${t.n} segments, ${t.t[0].toFixed(3)} to ${t.t[t.n].toFixed(3)} s)`,
              t.n === t.info.n && s === t.info.n_labels_sum && t.t[0] === t.info.t_first && t.t[t.n] === t.info.t_last, { n: [t.n, t.info.n], sum: [s, t.info.n_labels_sum] });
      }
    }
    // 7f. a line and a roll lane that take the colors of a labels lane: every vertex of the line, and every mark, in the color holding at it
    {
      const K = 3, n = 60, T = new Float64Array(n + 1), lab = new Uint8Array(n);
      T[0] = 3.0;
      for (let i = 0; i < n; i++) { T[i + 1] = T[i] + 0.6 + rnd() * 1.2; lab[i] = i % K; }          // neighbors differ
      const colors = ["#ff0000", "#00ff00", "#0000ff"], buf = new ArrayBuffer(8 * (n + 1) + n);
      new Float64Array(buf, 0, n + 1).set(T); new Uint8Array(buf, 8 * (n + 1), n).set(lab);
      const labels = makeLabelsTrace({ name: "madeup", label: "Made up", n, colors, names: ["a", "b", "c"], file: "x" }, buf);
      const nS = 1500, v = new Float32Array(nS);
      for (let i = 0; i < nS; i++) v[i] = Math.sin(i / 23) * 0.6 + Math.sin(i / 7) * 0.2;
      const line = makeTrace({ name: "l", label: "L", dt: 0.02, t0: 3.0, n: nS, ylim: [-1, 1], color_by: "madeup" }, v);
      const onBlack = { bg: "#000000", line: "#ffffff", zero: null, band: "rgba(255,255,255,0.3)", border: null };      // (colors are read off black)
      line.shade = false; line.colorByTr = labels; line.style = onBlack;
      const rt = [], rb = [];
      for (let i = 0; i < 90; i++) { rt.push(3.3 + i * 0.31); rb.push(i % 4); }
      const roll = makeRoll({ key: "t", label: "Made up", n_rows: 4, edges_hz: [0, 1, 2, 3, 4], times_s: rt, rows: rb, velocity: rt.map(() => 100), dur_ms: rt.map(() => 120), color_by: "madeup" });
      roll.colorByTr = labels; roll.style = onBlack;
      const c = document.createElement("canvas"); c.width = 1020; c.height = 260;
      const x = c.getContext("2d", { willReadFrequently: true });
      x.fillStyle = "#000000"; x.fillRect(0, 0, 1020, 260);
      const R1 = { x: 10, y: 2, w: 1000, h: 120 }, R2 = { x: 10, y: 130, w: 1000, h: 120 }, vw = { t0: 3, span: 30, shift: 0, dpr: 1 };
      drawLane(x, line, R1, vw);
      drawEvents(x, roll, R2, vw);
      const chan = (px) => (px[0] > px[1] && px[0] > px[2] ? 0 : px[1] > px[0] && px[1] > px[2] ? 1 : px[2] > px[0] && px[2] > px[1] ? 2 : -1);
      const colTop = (R, col) => { const d = x.getImageData(col, R.y, 1, R.h).data; let best = -1, bv = 0; for (let y = 0; y < R.h; y++) { const m = Math.max(d[4 * y], d[4 * y + 1], d[4 * y + 2]); if (m > bv) { bv = m; best = y; } } return best < 0 ? null : d.slice(4 * best, 4 * best + 4); };
      let badLine = 0, tried = 0;
      for (let i = 0; i < nS; i += 5) {
        const t = 3.0 + i * 0.02;
        if (t >= T[n] - 0.2) break;
        const k = labelAt(labels, t);
        if (k < 0 || Math.min(t - T[k], T[k + 1] - t) < 0.12) continue;                      // (not near a change of label)
        const col = Math.round(R1.x + (t - vw.t0) / vw.span * R1.w), px = colTop(R1, col);
        tried++;
        if (!px || chan(px) !== lab[k]) badLine++;
      }
      let badMarks = 0, shown = 0;
      for (let i = 0; i < rt.length; i++) {
        const t = rt[i], k = labelAt(labels, t);
        if (k < 0 || t > vw.t0 + vw.span - 0.3) continue;
        const col = Math.round(R2.x + (t + 0.04 - vw.t0) / vw.span * R2.w), px = colTop(R2, col);
        shown++;
        if (!px || chan(px) !== lab[k]) badMarks++;
      }
      check(`color_by: a line takes the color of the label holding at each stretch (${tried} points checked), and a roll lane's marks the color at their time (${shown} marks)`,
            tried > 100 && badLine === 0 && shown > 50 && badMarks === 0, { badLine, tried, badMarks, shown });
      // without a labels lane to take from, the lane's own color
      const plain = makeTrace({ name: "p", label: "P", dt: 0.02, t0: 3.0, n: nS, ylim: [-1, 1], color_by: "nothing here" }, v);
      check("color_by: a name that no labels lane has gives no colors (the line's own)", colorByOf(plain) === null && colorByOf(makeTrace({ name: "q", label: "Q", dt: 0.02, t0: 0, n: nS }, v)) === null);
      // a page's own lanes that ask for colors: each finds its labels lane
      for (const t of list.filter((q) => q.colorBy)) check(`${t.name}: takes its colors from the labels lane '${t.colorBy}', which the page has`, !!colorByOf(t) && colorByOf(t).labels === true);
    }
    // 7g. the black background's opening state: the address wins, then the session's black_default, then white
    {
      const q = (t) => new URLSearchParams(t), on = (t, j) => VisondMode.initialBlack(q(t), j);
      check("black background: opens as the address says (vblack=1 black, vblack=0 white), else as the session's black_default says, else white",
            on("vblack=1", {}) === true && on("vblack=0", { black_default: true }) === false && on("vblack=1", { black_default: true }) === true &&
            on("", { black_default: true }) === true && on("t0=3", { black_default: true }) === true && on("", {}) === false && on("t0=3", { black_default: false }) === false,
            { a: on("", { black_default: true }), b: on("vblack=0", { black_default: true }) });
    }
    // 8. a trace of blocks, on samples made up here: the summaries, the columns drawn from the samples
    // and from the blocks, and the readout, each against a plain loop over the samples
    {
      const B = 32, n = 100003, x = new Int16Array(n);
      for (let i = 0; i < n; i++) x[i] = Math.round((rnd() - 0.5) * 200 + (i > 40000 && i < 52000 ? Math.sin(i / 9) * 20000 : 0));
      const rawBrute = (a, b) => {
        let mn = Infinity, mx = -Infinity, sum = 0, cnt = 0;
        for (let i = Math.max(0, a); i < Math.min(n, b); i++) { const v = x[i]; if (v < mn) mn = v; if (v > mx) mx = v; sum += v; cnt++; }
        return { mn, mx, sum, cnt };
      };
      const tr = synthBlocks(x, B, 1024), nb = tr.blocks.n;
      {
        let bad = 0, tried = 3000;
        for (let q = 0; q < tried; q++) {
          const ja = Math.floor(rnd() * (nb + 20)) - 10, jb = ja + (q % 3 === 0 ? Math.floor(rnd() * 6) : Math.floor(rnd() * nb));
          if (!same(aggregate(tr, ja, jb), rawBrute(ja * B, jb * B))) bad++;
        }
        check(`blocks: ${nb} blocks of ${B} samples (the last holds ${tr.blocks.cnt[nb - 1]}); the summary of ${tried} ranges of blocks equals a loop over their samples`, bad === 0, { bad });
      }
      const R = { x: 20, y: 0, w: 333, h: 60 }, edgeS = (vw, c) => Math.ceil((vw.t0 + (c / vw.dpr + vw.shift) / R.w * vw.span - tr.t0) / tr.dt);
      const colsRaw = [], colsBlk = [];
      // from the samples: columns of many samples, one with the data's end in view, and a view with one sample or less per column
      let okRaw = true; const dRaw = [];
      for (const [t0, span, shift, dpr] of [[0.5, 0.3, 0, 1], [0.0, 3.6, 0.5, 2], [-0.2, 1.1, 0, 1.25], [1.0, 0.9, 0.8, 1]]) {
        const vw = { t0, span, shift, dpr }, P = lanePath(tr, R, vw);
        let bad = 0, cnt = 0;
        for (let c = 0; c < P.nCol; c++) {
          const w = rawBrute(edgeS(vw, c), edgeS(vw, c + 1)); cnt += P.colCnt[c];
          if (P.colCnt[c] !== w.cnt || Math.abs(P.colSum[c] - w.sum) > 1e-9 || (w.cnt && (P.colMn[c] !== w.mn || P.colMx[c] !== w.mx))) bad++;
        }
        const want = rawBrute(edgeS(vw, 0), edgeS(vw, P.nCol)).cnt;
        okRaw = okRaw && P.aggregated && P.win && bad === 0 && cnt === want; dRaw.push({ t0, span, bad, cnt, want, fromSamples: !!P.win });
      }
      check("blocks, view with samples at hand: every column holds exactly the samples that lie in it (count, sum, smallest, largest)", okRaw, dRaw);
      {
        const vw = { t0: 1.0, span: 0.004, shift: 0, dpr: 1 }, P = lanePath(tr, R, vw);   // 120 samples in 333 columns: one point per sample
        const first = Math.max(0, Math.floor(1.0 / tr.dt) - 1);
        const q = valueAt(tr, P, R.x + R.w / 2, R, vw), t = vw.t0 + (R.w / 2) / R.w * vw.span, i = Math.round(t / tr.dt);
        check("blocks, view with fewer than 2 samples per column: every sample is a point of the line, and the readout is the sample under the pointer",
              !P.aggregated && P.segs.length === 1 && P.segs[0].x.length >= 120 && P.segs[0].m[0] === x[first] && q.v === x[i],
              { points: P.segs[0].x.length, first: P.segs[0].m[0], want: x[first], readout: q.v, wantReadout: x[i] });
      }
      tr.raw.failed = "no samples (test)";                                  // now only the blocks can be used
      let okBlk = true; const dBlk = [];
      const bEdge = (vw, c) => Math.min(nb, Math.max(0, Math.round(edgeS(vw, c) / B)));
      for (const [t0, span, shift, dpr] of [[0.5, 0.3, 0, 1], [0.0, 3.6, 0.5, 2], [-0.2, 1.1, 0, 1.25], [1.0, 9, 0.8, 1], [2.0, 0.04, 0, 1]]) {
        const vw = { t0, span, shift, dpr }, P = lanePath(tr, R, vw);
        let bad = 0, cnt = 0, narrow = 0;
        for (let c = 0; c < P.nCol; c++) {
          const sa = edgeS(vw, c), sb = edgeS(vw, c + 1);
          let j0 = bEdge(vw, c), j1 = bEdge(vw, c + 1), w;
          if (sb <= 0 || sa >= n) w = { cnt: 0, sum: 0 };
          else if (j1 <= j0) { narrow++; j0 = Math.min(nb - 1, Math.max(0, Math.floor(sa / B))); w = rawBrute(j0 * B, (j0 + 1) * B); }
          else { w = rawBrute(j0 * B, j1 * B); cnt += w.cnt; }
          if (P.colCnt[c] !== w.cnt || Math.abs(P.colSum[c] - w.sum) > 1e-9 || (w.cnt && (P.colMn[c] !== w.mn || P.colMx[c] !== w.mx))) bad++;
        }
        // columns that lie in the data and are not narrower than a block: together exactly the samples of the blocks between the view's two edges
        const whole = narrow === 0 ? rawBrute(bEdge(vw, 0) * B, bEdge(vw, P.nCol) * B).cnt : cnt;
        okBlk = okBlk && P.aggregated && !P.win && bad === 0 && cnt === whole; dBlk.push({ t0, span, bad, cnt, whole, narrow });
      }
      check("blocks, view too wide for the samples (or none at hand): every column holds exactly the samples of its blocks, each block in one column, none left out or counted twice; a column narrower than a block shows that block", okBlk, dBlk);
      // drawing: a loud stretch (samples 40000 to 52000, 1.33 s to 1.73 s) is a pale band; the quiet rest is not
      const cv2 = document.createElement("canvas"); cv2.width = 400; cv2.height = 100;
      const x2 = cv2.getContext("2d", { willReadFrequently: true });
      const st = { bg: "#ffffff", line: "#7C3AED", zero: null, band: "rgba(124,58,237,0.25)", border: null };
      const trD = { ...tr, style: st, shade: false };
      const lane = { x: 0, y: 0, w: 400, h: 100 };
      const paint = (vw) => { x2.clearRect(0, 0, 400, 100); x2.fillStyle = "#fff"; x2.fillRect(0, 0, 400, 100); drawLane(x2, trD, lane, vw); };
      const pix = (xx, yy) => Array.from(x2.getImageData(xx, yy, 1, 1).data);
      const white = (p) => p[0] > 250 && p[1] > 250 && p[2] > 250, tinted = (p) => p[1] < 235 && p[0] > p[1];
      const yHigh = 50 - Math.round(0.4 * 50);                          // 40% of the way from zero to the top
      const views = [[1.0, 1.2, "block"], [1.0, 1.2, "samples"]];
      const dd = [];
      for (const [t0, span, how] of views) {
        tr.raw.failed = how === "block" ? "no samples (test)" : null;
        const vw = { t0, span, shift: 0, dpr: 1 };
        paint(vw);
        const xl = Math.floor((1.5 - t0) / span * 400), xq = Math.floor((1.1 - t0) / span * 400), xq2 = Math.floor((2.2 - t0) / span * 400);
        dd.push({ how, loud: pix(xl, yHigh), quiet: pix(xq, yHigh), quiet2: pix(Math.min(399, xq2), yHigh) });
      }
      tr.raw.failed = null;
      check("blocks, drawing: a loud stretch shows as the pale band, the quiet stretches do not, from the blocks and from the samples",
            dd.every((q) => tinted(q.loud) && white(q.quiet) && white(q.quiet2)), dd);
    }
    // 9. a spectrogram lane, on frames made up here: the level chosen, the columns against a plain loop, one loud
    // frame standing out at every zoom, the colors, and the readout
    {
      const nb = 129, hop = 128, pool = 8, piece = 64, n = 400000, nf0 = Math.ceil(n / hop), db = [20, 49.7], store = [0, 110.3];   // (not round numbers: no color index falls exactly between two; the bytes reach below the colors)
      const lv = [new Uint8Array(nf0 * nb)];
      for (let i = 0; i < lv[0].length; i++) lv[0][i] = Math.floor(rnd() * 41);        // a quiet floor: 0 to 18 dB, under the colors' 20
      const noteJ = 1500, noteB = 40;                       // one loud frame at one frequency: 110 dB
      lv[0][noteJ * nb + noteB] = 255;
      for (let k = 1; k < 5; k++) {                         // levels as write_spectrogram makes them, the last group short (here with rounded bytes: the test only needs a set that is the same for the page and the loop)
        const a0 = lv[k - 1], na = a0.length / nb, m = Math.ceil(na / pool), o = new Uint8Array(m * nb);
        for (let g = 0; g < m; g++) for (let b = 0; b < nb; b++) {
          let sum = 0, c = 0;
          for (let j = g * pool; j < Math.min(na, (g + 1) * pool); j++) { sum += Math.pow(10, (store[0] + a0[j * nb + b] / 255 * (store[1] - store[0])) / 10); c++; }
          o[g * nb + b] = Math.round(255 * Math.min(1, Math.max(0, (10 * Math.log10(sum / c) - store[0]) / (store[1] - store[0]))));
        }
        lv.push(o);
      }
      const mk = (frames) => {                              // a trace with every piece of every level at hand
        const d = { name: "spec", label: "Spectrogram", unit: "kHz", kind: "spectrogram", n, t0: 0, dt: 1 / 30000, n_bins: nb, bin_hz: 30000 / 256,
                    piece, db, store, ylim: [0, 15], levels: frames.map((a, k) => ({ file: `l${k}`, frames: a.length / nb, hop: hop * pool ** k })) };
        const t = makeSpecTrace(d);
        frames.forEach((a, k) => { for (let p = 0; p * piece * nb < a.length; p++) t.cache.set(k * 1e6 + p, a.slice(p * piece * nb, (p + 1) * piece * nb)); });
        return t;
      };
      const tr = mk(lv);
      const levelsAt = [10, 127, 128, 1023, 1024, 5000, 8192, 70000, 1e6].map((pc) => specLevel(tr, pc)).join();
      check(`spectrogram: levels of ${lv.map((a) => a.length / nb).join(", ")} frames; the level used is the coarsest whose frames are no longer than a column`,
            levelsAt === "0,0,0,0,1,1,2,3,4", { got: levelsAt });
      const R = { x: 20, y: 0, w: 333, h: 100 };
      const sampleAt = (vw, c) => Math.ceil((vw.t0 + (c / vw.dpr + vw.shift) / R.w * vw.span) / tr.dt);
      const dec = (v) => Math.pow(10, (store[0] + v / 255 * (store[1] - store[0])) / 10);
      const toIdx = (dB) => Math.round(255 * Math.min(1, Math.max(0, (dB - db[0]) / (db[1] - db[0]))));
      let allOk = true; const dd = [];
      for (const [t0, span, shift, dpr] of [[1.0, 0.4, 0, 1], [6.3, 0.3, 0.7, 2], [0, 13.4, 0, 1], [0, 13.4, 0, 2], [-1, 16, 0.5, 1.25], [5, 3, 0, 1], [0, 13.4, 0, 0.1]]) {
        const vw = { t0, span, shift, dpr }, S = specColumns(tr, R, vw), k = S.k, F = tr.levels[k].hop, nfr = tr.levels[k].frames;
        let bad = 0;
        const edge = (c) => Math.min(nfr, Math.max(0, Math.round(sampleAt(vw, c) / F)));
        for (let c = 0; c < S.nCol; c++) {
          const sa = sampleAt(vw, c), sb = sampleAt(vw, c + 1);
          let j0 = edge(c), j1 = edge(c + 1);
          const exp = new Uint8Array(nb);
          if (!(sb <= 0 || sa >= n)) {
            if (j1 <= j0) { j0 = Math.min(nfr - 1, Math.max(0, Math.floor(sa / F))); j1 = j0 + 1; }
            for (let b = 0; b < nb; b++) {
              let sum = 0; for (let j = j0; j < j1; j++) sum += dec(lv[k][j * nb + b]);
              exp[b] = toIdx(10 * Math.log10(sum / (j1 - j0)));
            }
          }
          for (let b = 0; b < nb; b++) if (S.img[c * nb + b] !== exp[b]) { bad++; break; }
        }
        allOk = allOk && bad === 0 && S.missing === 0; dd.push({ t0, span, dpr, level: k, bad, missing: S.missing });
      }
      check("spectrogram: every column holds, at every frequency, the average power of exactly the frames in it (in dB, as a color index), at 7 views of every level", allOk, dd);
      let keep = true; const kd = [];
      for (const [t0, span, w, dpr] of [[0, 13.4, 333, 1], [0, 13.4, 60, 1], [0, 13.4, 20, 1], [0, 13.4, 600, 2], [6.0, 1.0, 333, 1], [6.38, 0.03, 333, 1]]) {
        const Rv = { x: 20, y: 0, w, h: 100 }, vw = { t0, span, shift: 0, dpr }, S = specColumns(tr, Rv, vw);
        const tNote = (noteJ * hop + hop / 2) / 30000, c = Math.floor((tNote - t0) / span * S.nCol);
        const others = []; for (let cc = 0; cc < S.nCol; cc++) if (Math.abs(cc - c) > 2) others.push(S.img[cc * nb + noteB]);
        others.sort((x, y) => x - y);
        const med = others[others.length >> 1] || 0, at = Math.max(...[c - 1, c, c + 1].filter((cc) => cc >= 0 && cc < S.nCol).map((cc) => S.img[cc * nb + noteB]));
        const found = at >= med + 20; keep = keep && found; kd.push({ span, nCol: S.nCol, level: S.k, atNote: at, median: med, found });
      }
      check("spectrogram: one loud frame at one frequency stands out from the quiet ones at every zoom, from 30 ms to the whole recording (the average power of its column is far above the others')", keep, kd);
      // colors: a block of the top byte is ropa's top color, zeros are white; the readout
      const blk = new Uint8Array(nf0 * nb); for (let j = 1000; j < 2000; j++) for (let b = 60; b < 70; b++) blk[j * nb + b] = 255;
      const tb = mk([blk, ...[1, 2, 3, 4].map((k) => { const m = Math.ceil(nf0 / pool ** k), o = new Uint8Array(m * nb); for (let j = 0; j < m; j++) if (j * pool ** k < 2000 && (j + 1) * pool ** k > 1000) for (let b = 60; b < 70; b++) o[j * nb + b] = 255; return o; })]);
      const cvs = document.createElement("canvas"); cvs.width = 400; cvs.height = 120;
      const cx = cvs.getContext("2d", { willReadFrequently: true });
      const lane = { x: 0, y: 10, w: 400, h: 100 }, vw = { t0: 0, span: 13.4, shift: 0, dpr: 1 };
      cx.fillStyle = "#fff"; cx.fillRect(0, 0, 400, 120);
      tb.style = { bg: "#ffffff", border: null };
      drawSpectrogram(cx, tb, lane, vw);
      const lut = specLut(), top = [lut[255 * 4], lut[255 * 4 + 1], lut[255 * 4 + 2]];
      const xIn = Math.floor((1500 * hop / 30000) / 13.4 * 400), yIn = Math.round(lane.y + lane.h - (65.5 / nb) * lane.h), xOut = 20, yOut = 20;
      const pin = Array.from(cx.getImageData(xIn, yIn, 1, 1).data), pout = Array.from(cx.getImageData(xOut, yOut, 1, 1).data);
      const near = (p, q) => q.every((v, i) => Math.abs(p[i] - v) <= 8);
      const rd = specReadout(tb, xIn, yIn, lane, vw);
      check("spectrogram: a block at 110 dB (above the colors' top, 50 dB) is drawn in ropa's top color, a quiet stretch at 0 dB (under the colors' bottom, 20 dB) in its bottom color (white); the readout gives its frequency and level",
            near(pin, top) && near(pout, [lut[0], lut[1], lut[2]]) && rd && rd.byte === 255 && rd.text.startsWith(`${(65 * 30000 / 256 / 1000).toFixed(1)} kHz`) && rd.text.endsWith("≥ 50 dB"),
            { pin, top, pout, rd });
      check("spectrogram: the colors are the page's ropa (first white, last yellow) for a session that carries it",
            !meta.colormaps || !meta.colormaps.ropa || (lut[0] === meta.colormaps.ropa[0] && lut[255 * 4 + 2] === meta.colormaps.ropa[255 * 3 + 2] && top[0] > 240 && top[2] < 40),
            { first: [lut[0], lut[1], lut[2]], last: top });
    }
    const passed = checks.filter((c) => c.pass).length;
    return { passed, total: checks.length, checks, traces: list.map((t) => t.name) };
  }

  // A trace of blocks made from samples in memory, for the self-test: the block file as webview.py
  // writes it, and the pieces of the raw file already at hand.
  function synthBlocks(x, B, C) {
    const n = x.length, nb = Math.ceil(n / B), buf = new ArrayBuffer(nb * 8);
    const mn = new Int16Array(buf, 0, nb), mx = new Int16Array(buf, 2 * nb, nb), sm = new Int32Array(buf, 4 * nb, nb);
    for (let j = 0; j < nb; j++) {
      let a = 32767, b = -32768, s = 0;
      for (let i = j * B; i < Math.min(n, (j + 1) * B); i++) { const v = x[i]; if (v < a) a = v; if (v > b) b = v; s += v; }
      mn[j] = a; mx[j] = b; sm[j] = s;
    }
    const tr = makeBlocksTrace({ name: "synthetic", n, n_blocks: nb, block: B, t0: 0, dt: 1 / 30000, chunk: C,
                                 ylim: [-32768, 32767], raw_file: "none" }, buf);
    for (let c = 0; c * C < n; c++) tr.raw.cache.set(c, x.slice(c * C, Math.min(n, (c + 1) * C)));
    return tr;
  }

  // ------------------------------------------------------------ self-test of a trace of blocks (?audiotest=1)
  // On the page's own audio: the block file against the raw file, and columns drawn from each against
  // a plain loop. Reads pieces of the raw file by byte range, so it takes a few seconds.
  async function audioTest() {
    const checks = [];
    const check = (name, pass, detail) => checks.push({ name, pass: !!pass, detail });
    const tr = list.find((t) => t.blocks);
    if (!tr) return { passed: 0, total: 0, error: "this session has no trace of blocks", checks };
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const get = async (a, b) => {                              // samples [a, b) of the raw file, waited for
      for (let i = 0; i < 600; i++) { const w = rawWindow(tr, a, b); if (w) return w; await sleep(25); }
      throw new Error(`samples ${a} to ${b} did not arrive${tr.raw.failed ? ": " + tr.raw.failed : ""}`);
    };
    let seed = 4242;
    const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
    const B = tr.B, C = tr.raw.C, nb = tr.blocks.n, d = tr.info;
    // 1. the block file against the list's own totals
    {
      let sum = 0, cnt = 0, lo = Infinity, hi = -Infinity;
      for (let j = 0; j < nb; j++) { sum += tr.blocks.sum[j]; cnt += tr.blocks.cnt[j]; if (tr.blocks.mn[j] < lo) lo = tr.blocks.mn[j]; if (tr.blocks.mx[j] > hi) hi = tr.blocks.mx[j]; }
      check(`the block file matches the list: ${d.n.toLocaleString()} samples, their sum, and the lane's range (smallest to largest sample)`,
            cnt === d.n && sum === d.sum && lo === d.ylim[0] && hi === d.ylim[1], { cnt, n: d.n, sum, listSum: d.sum, lo, hi, ylim: d.ylim });
    }
    // 2. the block file against the raw file: every block of 40 pieces of the raw file, spread over the recording
    {
      const nPieces = Math.ceil(d.n / C), picks = new Set([0, nPieces - 1]);
      while (picks.size < Math.min(40, nPieces)) picks.add(Math.floor(rnd() * nPieces));
      let blocks = 0, bad = 0;
      for (const c of picks) {
        const a = c * C, b = Math.min(d.n, a + C), w = await get(a, b);
        for (let j = a / B; j < Math.ceil(b / B); j++) {
          let mn = 32767, mx = -32768, s = 0;
          for (let i = j * B; i < Math.min(b, (j + 1) * B); i++) { const v = w[i - a]; if (v < mn) mn = v; if (v > mx) mx = v; s += v; }
          blocks++; if (mn !== tr.blocks.mn[j] || mx !== tr.blocks.mx[j] || s !== tr.blocks.sum[j]) bad++;
        }
      }
      check(`the block file against the raw file: all ${blocks.toLocaleString()} blocks of ${picks.size} pieces of it (smallest, largest, sum)`, bad === 0, { bad, blocks });
    }
    // 3. the lane at views of every width: columns from the samples (narrow views) and from the blocks (wide ones)
    {
      const R = { x: 20, y: 0, w: 640, h: 60 };
      const edgeS = (vw, c) => Math.ceil((vw.t0 + (c / vw.dpr + vw.shift) / R.w * vw.span - tr.t0) / tr.dt);
      const detail = []; let ok = true;
      for (const span of [0.004, 0.05, 0.4, 2, 9, 17, 18, 60, 600, 10812]) {
        const t0 = span >= 10000 ? 0 : 10 + rnd() * (d.n * tr.dt - span - 20), vw = { t0, span, shift: 0, dpr: 2 };
        let P = lanePath(tr, R, vw);
        for (let i = 0; i < 600 && P.win === null && span * 1 / tr.dt <= RAW_MAX_SAMPLES - 4; i++) { await sleep(25); P = lanePath(tr, R, vw); }   // the pieces arrive
        const a = edgeS(vw, 0), b = edgeS(vw, P.nCol);
        // the same samples, got straight from the raw file (up to 20 s: the rest is read from the blocks' own samples)
        let bad = 0, cnt = 0, via = P.win ? "samples" : "blocks";
        // (a block of margin each side: the columns drawn from blocks have their edges moved to block edges)
        const w0 = Math.max(0, a - B), w = b - a <= 60 * 30000 ? await get(w0, Math.min(d.n, b + B)) : null;
        if (!P.aggregated) {                                       // fewer than 2 samples per column: one point per sample
          for (let k = 0; k < P.segs[0].m.length; k++) if (P.segs[0].m[k] !== w[P.winStart + k - w0]) bad++;
          ok = ok && bad === 0 && P.segs[0].m.length >= b - a; detail.push({ span, via: "one point per sample", bad, points: P.segs[0].m.length, samplesInView: b - a });
          continue;
        }
        for (let c = 0; c < P.nCol; c++) {
          let sa = edgeS(vw, c), sb = edgeS(vw, c + 1);
          if (!P.win && w) {                                       // from the blocks: the column's edges move to the nearest block edge
            const j0 = Math.min(nb, Math.max(0, Math.round(sa / B))), j1 = Math.min(nb, Math.max(0, Math.round(sb / B)));
            if (j1 > j0) { sa = j0 * B; sb = j1 * B; } else sa = sb = null;     // (a narrower column is not compared)
          }
          if (sa === null || !w) { cnt += P.colCnt[c]; continue; }
          let mn = Infinity, mx = -Infinity, s = 0, k = 0;
          for (let i = Math.max(sa, w0, 0); i < Math.min(sb, w0 + w.length, d.n); i++) { const v = w[i - w0]; if (v < mn) mn = v; if (v > mx) mx = v; s += v; k++; }
          cnt += P.colCnt[c];
          if (P.colCnt[c] !== k || Math.abs(P.colSum[c] - s) > 1e-6 || (k && (P.colMn[c] !== mn || P.colMx[c] !== mx))) bad++;
        }
        if (!w) {                                                  // too wide to read the samples back: the columns together are the blocks between the view's edges
          const j0 = Math.min(nb, Math.max(0, Math.round(a / B))), j1 = Math.min(nb, Math.max(0, Math.round(b / B)));
          let whole = 0, lo = Infinity, hi = -Infinity, cLo = Infinity, cHi = -Infinity;
          for (let j = j0; j < j1; j++) { whole += tr.blocks.cnt[j]; lo = Math.min(lo, tr.blocks.mn[j]); hi = Math.max(hi, tr.blocks.mx[j]); }
          for (let c = 0; c < P.nCol; c++) if (P.colCnt[c]) { cLo = Math.min(cLo, P.colMn[c]); cHi = Math.max(cHi, P.colMx[c]); }
          if (cnt !== whole || cLo !== lo || cHi !== hi) bad++;
          detail.push({ span, via, bad, cnt, whole, lo: [cLo, lo], hi: [cHi, hi] });
        } else detail.push({ span, via, bad, cnt, samplesInView: b - a });
        ok = ok && bad === 0;
      }
      check("the lane at 10 widths, 4 ms to the whole recording: every column equals a plain loop over the raw samples (from the samples when the view holds " +
            RAW_MAX_SAMPLES + " or fewer, from the blocks otherwise, its edges moved to block edges)", ok, detail);
    }
    // 4. the spectrogram, if the session has one: its bytes against the formula worked out here from the raw samples
    // (a plain DFT, in float64), its coarser levels against the average power of the finer, and its columns at 8 widths
    const sp = list.find((t) => t.spec);
    if (sp) {
      const piece = async (k, p) => { for (let i = 0; i < 600; i++) { const a = specPiece(sp, k, p); if (a) return a; await sleep(25); } throw new Error(`level ${k} piece ${p} did not arrive${sp.failed ? ": " + sp.failed : ""}`); };
      const nb = sp.nb, N = sp.info.window, H = sp.info.hop, [s0, s1] = sp.store, [c0, c1] = sp.db, nf = sp.levels[0].frames;
      const byteOf = (dB) => Math.round(255 * Math.min(1, Math.max(0, (dB - s0) / (s1 - s0))));
      const decPow = (v) => Math.pow(10, (s0 + v / 255 * (s1 - s0)) / 10);
      const w = Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N));
      const w2 = w.reduce((a, x) => a + x * x, 0);
      const cosT = Array.from({ length: N }, (_, i) => Math.cos(2 * Math.PI * i / N)), sinT = Array.from({ length: N }, (_, i) => Math.sin(2 * Math.PI * i / N));
      const expected = async (j) => {                           // the bytes of frame j from the samples
        const a = j * H - (N - H) / 2, s = new Float64Array(N), lo_ = Math.max(a, 0), hi_ = Math.min(a + N, d.n);
        if (hi_ > lo_) { const raw = await get(lo_, hi_); for (let i = lo_; i < hi_; i++) s[i - a] = raw[i - lo_]; }
        let mean = 0; for (let i = 0; i < N; i++) mean += s[i]; mean /= N;
        for (let i = 0; i < N; i++) s[i] = (s[i] - mean) * w[i];
        const out = new Uint8Array(nb);
        for (let b = 0; b < nb; b++) {
          let re = 0, im = 0;
          for (let i = 0; i < N; i++) { const ph = (b * i) % N; re += s[i] * cosT[ph]; im -= s[i] * sinT[ph]; }
          out[b] = byteOf(10 * Math.log10((re * re + im * im) / w2 + 1e-10));
        }
        return out;
      };
      const picks = new Set([0, 1, 2, nf - 2, nf - 1]);
      while (picks.size < 24) picks.add(Math.floor(rnd() * nf));
      let cells = 0, off = 0, worst = 0;
      for (const j of picks) {
        const want = await expected(j), p = Math.floor(j / sp.piece), data = await piece(0, p), o = (j - p * sp.piece) * nb;
        for (let b = 0; b < nb; b++) { const df = Math.abs(want[b] - data[o + b]); cells++; if (df) off++; if (df > worst) worst = df; }
      }
      check(`the spectrogram's level 0 against the formula worked out here from the raw samples: ${picks.size} frames (the first, the last, the rest spread over the recording), a plain DFT in float64`,
            worst <= 1 && off / cells < 0.01, { cells, notExact: off, worstDifference: worst });
      let pooledBad = 0, pooledTried = 0, pooledWorst = 0;
      for (let k = 1; k < sp.levels.length; k++) {
        for (let q = 0; q < 12; q++) {
          const j = q === 0 ? sp.levels[k].frames - 1 : Math.floor(rnd() * sp.levels[k].frames), sum = new Float64Array(nb), atFloor = new Uint8Array(nb);
          let cnt = 0;
          for (let c = j * sp.pool_; c < Math.min(sp.levels[k - 1].frames, (j + 1) * sp.pool_); c++) {
            const p = Math.floor(c / sp.piece), data = await piece(k - 1, p), o = (c - p * sp.piece) * nb;
            // a frame of level k - 1 stands for pool ** (k - 1) frames of level 0, except the last, which may stand for fewer
            const span1 = sp.pool_ ** (k - 1), wt = (Math.min(nf, (c + 1) * span1) - c * span1) / span1;
            for (let b = 0; b < nb; b++) { sum[b] += wt * decPow(data[o + b]); if (data[o + b] === 0) atFloor[b] = 1; }
            cnt += wt;
          }
          const p = Math.floor(j / sp.piece), data = await piece(k, p), o = (j - p * sp.piece) * nb;
          // (a frame below the bottom of the range is stored as that bottom, so a bin with one is left out here)
          let worstHere = 0; for (let b = 0; b < nb; b++) if (!atFloor[b]) worstHere = Math.max(worstHere, Math.abs(byteOf(10 * Math.log10(sum[b] / cnt)) - data[o + b]));
          pooledTried++; pooledWorst = Math.max(pooledWorst, worstHere); if (worstHere > 2) pooledBad++;
        }
      }
      check(`the spectrogram's coarser levels: ${pooledTried} frames of levels 1 to ${sp.levels.length - 1} (the last of each among them) each equal the average power of their ${sp.pool_} frames of the level below (the last frame of a level standing for fewer than a full group, weighted for that), to 2 bytes (bytes are rounded at every level; bins where a frame sits at the bottom of the range, where everything below it is stored alike, are left out)`, pooledBad === 0, { pooledBad, pooledWorst });
      const Rs = { x: 20, y: 0, w: 640, h: 100 }, ddv = []; let okv = true;
      for (const span of [0.05, 0.4, 3, 20, 120, 900, 3600, 10812]) {
        const t0 = span >= 10000 ? 0 : 20 + rnd() * (d.n * sp.dt - span - 40), vw = { t0, span, shift: 0, dpr: 2 };
        let S = null;
        for (let i = 0; i < 400; i++) { S = specColumns(sp, Rs, vw); if (!S.missing) break; await sleep(25); }
        const k = S.k, F = sp.levels[k].hop, nfr = sp.levels[k].frames;
        const sampleAt = (c) => Math.ceil((vw.t0 + (c / vw.dpr) / Rs.w * vw.span - sp.t0) / sp.dt);
        const edge = (c) => Math.min(nfr, Math.max(0, Math.round(sampleAt(c) / F)));
        let bad = 0, frames = 0;
        for (let c = 0; c < S.nCol; c += 7) {                          // every 7th column
          const sa = sampleAt(c), sb = sampleAt(c + 1); let j0 = edge(c), j1 = edge(c + 1);
          const exp = new Uint8Array(nb);
          if (!(sb <= 0 || sa >= sp.n)) {
            if (j1 <= j0) { j0 = Math.min(nfr - 1, Math.max(0, Math.floor(sa / F))); j1 = j0 + 1; }
            const sum = new Float64Array(nb);
            for (let j = j0; j < j1; j++) { const p = Math.floor(j / sp.piece), data = await piece(k, p), o = (j - p * sp.piece) * nb; frames++; for (let b = 0; b < nb; b++) sum[b] += decPow(data[o + b]); }
            for (let b = 0; b < nb; b++) exp[b] = Math.round(255 * Math.min(1, Math.max(0, (10 * Math.log10(sum[b] / (j1 - j0)) - c0) / (c1 - c0))));
          }
          for (let b = 0; b < nb; b++) if (S.img[c * nb + b] !== exp[b]) { bad++; break; }
        }
        okv = okv && bad === 0 && !S.missing; ddv.push({ span, level: k, framesChecked: frames, bad });
      }
      check("the spectrogram lane at 8 widths, 50 ms to the whole recording: every 7th column equals the average power of the frames in it (dB, as a color index), read back from the files", okv, ddv);
    }
    const passed = checks.filter((c) => c.pass).length;
    return { passed, total: checks.length, checks, pieces: tr.raw.cache.size, failed: tr.raw.failed };
  }

  // ?imagetest=1: every image lane's checks (pixels make_page.py worked out from the same files), through imagePixel and
  // through the lane's canvas; where a frame is drawn; the lanes' shares; the waves lane silent.
  function imageTest() {
    const checks = [], add = (name, pass, detail) => checks.push({ name, pass: !!pass, detail });
    const imgs = list.filter((t) => t.image);
    add("image lanes loaded", imgs.length > 0 && !loadError, `${imgs.length} lanes${loadError ? "; " + loadError : ""}`);
    for (const tr of imgs) {
      const cs = tr.info.checks || [];
      let worst = 0, bad = 0, levelBad = 0, n = 0;
      for (const nRow of [...new Set(cs.map((c) => c.n_rows))]) {
        imageBitmap(tr, nRow);                                   // the canvas the lane would draw at that height
        for (const c of cs.filter((q) => q.n_rows === nRow)) {
          n++;
          if (imageLevel(tr, nRow) !== c.level) levelBad++;
          const q = imagePixel(tr, c.level, c.frame, c.row, nRow), rgb = imageRgb(tr, q);
          const di = Math.min(Math.abs(q.index - c.index), 256 - Math.abs(q.index - c.index));
          const d = Math.max(...rgb.map((v, i) => Math.abs(v - c.rgb[i])));
          const close = tr.value === "phase" ? Math.abs(q.agree - c.agree) < 1e-5
            : tr.value === "phase_amp" ? Math.abs(q.amp - c.amp) < 1e-5 * tr.ampMax && Math.abs(q.s - c.s) < 1e-5
            : Math.abs(q.v - c.dff) < 1e-6 * tr.limit;
          if (!(close && di <= 1 && (di === 0 ? d <= 1 : d <= 24))) bad++;
          worst = Math.max(worst, d);
        }
      }
      add(`${tr.label}: pixels as make_page.py`, n > 0 && !bad && !levelBad, `${n} pixels, ${bad} differ, ${levelBad} at another level, largest color difference ${worst}`);
      // drawn smoothed in time: the drawing's pixels against those make_page.py worked out (upsample_smooth_1d)
      const sc2 = tr.info.smooth_checks || [];
      if (tr.value === "phase_amp" && tr.info.upsample > 1) {
        let sn = 0, sbad = 0, sworst = 0;
        for (const nRow of [...new Set(sc2.map((c) => c.n_rows))]) {
          imageBitmap(tr, nRow);
          const W2 = tr.bmp.width, d2 = tr.bmp.getContext("2d").getImageData(0, 0, W2, nRow).data;
          for (const c of sc2.filter((q) => q.n_rows === nRow)) {
            sn++;
            const o = (c.row * W2 + c.col) * 4, dd = Math.max(...[0, 1, 2].map((i) => Math.abs(d2[o + i] - c.rgb[i])));
            if (dd > 1 || tr.bmpLevel !== c.level) sbad++;
            sworst = Math.max(sworst, dd);
          }
        }
        add(`${tr.label}: drawn smoothed in time as make_page.py (${tr.bmpU} columns a frame, a Gaussian of ${tr.smoothSig} frame)`,
            sn > 50 && !sbad && tr.bmpU === tr.info.upsample, `${sn} pixels, ${sbad} differ, largest color difference ${sworst}`);
      }
    }
    // where frames are drawn: a 2 s view around the middle frame; the lanes canvas on screen read back at the middle of
    // frames, against the lane's own bitmap there (drawImageLane's placement), and the readout under the same point
    const keep0 = [state.t0, state.t1];
    const mid = imgs.length ? imgs[0].t0 + Math.floor(imgs[0].nf / 2) * imgs[0].dt : 0;
    state.t0 = mid - 1; state.t1 = mid + 1; draw();
    const dpr = layout.dpr || 1, sc = g.getImageData(0, 0, cv.width, cv.height).data, vw = { t0: state.t0, span: 2, shift: Sonify.shiftCss, dpr };
    for (const tr of imgs) {
      const R = tr.rect;
      if (!R) { add(`${tr.label}: frames drawn at their times`, false, "the lane is not drawn"); continue; }
      const nRow = tr.bmpRows, BW = tr.bmp.width, U = tr.bmpU || 1, bd = tr.bmp.getContext("2d").getImageData(0, 0, BW, nRow).data;
      let seen = 0, wrong = 0, readWrong = 0;
      for (let j = 0; j < tr.nf; j++) {
        const xc = R.x + (tr.t0 + j * tr.dt - vw.t0) / vw.span * R.w - vw.shift;
        if (xc < R.x + 2 || xc > R.x + R.w - 2) continue;
        for (const frac of [0.25, 0.5, 0.75]) {
          const yc = R.y + R.h * frac, r = Math.min(nRow - 1, Math.floor(frac * nRow));
          const xd = Math.floor(xc * dpr), yd = Math.floor(yc * dpr), o = (yd * cv.width + xd) * 4;
          const cols = U > 1 ? [j * U + (U >> 1) - 1, j * U + (U >> 1)] : [j];        // the frame's middle column(s)
          const near = [r - 1, r, r + 1].filter((v) => v >= 0 && v < nRow).some((rr) => cols.some((cc) => {
            const b = (rr * BW + cc) * 4; return Math.abs(sc[o] - bd[b]) <= 2 && Math.abs(sc[o + 1] - bd[b + 1]) <= 2 && Math.abs(sc[o + 2] - bd[b + 2]) <= 2;
          }));
          const q = imageReadout(tr, xc, yc, R, vw);
          seen++; if (!near) wrong++; if (!q || q.j !== j) readWrong++;
        }
      }
      add(`${tr.label}: frames drawn at their times`, seen > 0 && !wrong && !readWrong,
          `${seen} points of ${Math.round(seen / 3)} frames: ${wrong} on screen differ from the frame's own pixels, ${readWrong} read as another frame`);
    }
    state.t0 = keep0[0]; state.t1 = keep0[1];
    const L = lanes(), wave = L.find(({ tr }) => tr.roll), img = L.find(({ tr }) => tr.image);
    add("waves lane's share of the height", wave && img && Math.abs(wave.R.h / img.R.h - wave.tr.share / img.tr.share) < 0.01,
      wave && img ? `${wave.R.h.toFixed(1)} px against ${img.R.h.toFixed(1)} px, shares ${wave.tr.share} and ${img.tr.share}` : "no waves lane");
    const r0 = VISOND && VISOND.rolls ? VISOND.rolls[0] : null;
    add("waves lane silent", r0 && r0.pitch.every((p) => p < 0), r0 ? `pitch ${JSON.stringify(r0.pitch)}` : "no waves lane");
    draw();
    return { passed: checks.filter((c) => c.pass).length, total: checks.length, checks };
  }

  // The audio of a session that has a trace of blocks, for the player: null when there is none, otherwise
  // { fs, n, failed, window(a, b), prefetch(a, b) }. window gives the samples [a, b) as an Int16Array, or
  // null while a piece of the file they lie in has not arrived (it is asked for); prefetch only asks.
  function audio() {
    const t = list.find((q) => q.blocks);
    if (!t) return null;
    const pieces = (a, b) => { const C = t.raw.C, out = []; for (let c = Math.floor(a / C); c <= Math.floor((b - 1) / C); c++) out.push(c); return out; };
    return { fs: Math.round(1 / t.dt), n: t.n, get failed() { return t.raw.failed; },
             window: (a, b) => { a = Math.max(0, a); b = Math.min(t.n, b); return b > a && !t.raw.failed ? rawWindow(t, a, b) : null; },
             prefetch: (a, b) => { a = Math.max(0, a); b = Math.min(t.n, b); if (b > a) for (const c of pieces(a, b)) if (!t.raw.cache.has(c)) requestPiece(t, c); } };
  }

  // For a saved clip (visond_clip.js): the lanes' canvas; whether a piece of a lane's file (the audio's samples,
  // the spectrogram) is on its way, the lane drawing again when it comes; why one could not be loaded, if so; and
  // retry, so that one failed request does not stop every later clip.
  const canvas = () => cv;
  const retry = () => { for (const t of list) { if (t.raw) t.raw.failed = null; if (t.spec) { t.failed = null; t.key = null; } } };
  const pending = () => list.some((t) => (t.raw && t.raw.pending.size > 0) || (t.spec && t.pending.size > 0));
  const failed = () => list.map((t) => (t.raw && t.raw.failed) || (t.spec && t.failed)).find(Boolean) || null;

  // A notes lane after the player gave its entry of VISOND.rolls other lists (a lane with rates: the player's applyRollRates): the lane draws those lists.
  function setRoll(r) {
    const tr = list.find((t) => t.roll && t.key === r.key);
    if (!tr) return;                                  // (not made yet: makeRoll reads the lists when it is)
    const durs = Float64Array.from(r.dur_ms, (ms) => ms / 1000);
    Object.assign(tr, { t: r.times_s, bins: r.rows, n: r.times_s.length, durs, dur: durs.reduce((m, x) => Math.max(m, x), 0), vel: r.velocity });
    draw();
  }

  // whether the lane named `name` is hidden (right-click), for what is drawn over the video (roll_dots.js)
  const laneHidden = (name) => { const t = list.find((x) => x.name === name); return !!(t && t.hidden); };
  return { load, setup, panel, spare, place, draw, titleWidth, hit, hideAt, toHash, fromHash, test, audioTest, imageTest, audio, grow, setRoll, canvas, pending, failed, retry, laneHidden,
           get count() { return list.length; },
           get debug() { return { list, frac, lanes: lanes(), aggregate, lanePath, drawLane, valueAt,
                                  drawEvents, eventsNear, eventsText, rawWindow, makeBlocksTrace, specColumns, specPiece, specReadout,
                                  imageLevel, imagePixel, imageRgb, imageBitmap, imageReadout, paOf, fullOf }; } };
})();
