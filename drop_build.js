// browser_visond, drop-in page: what is done with the files a person drops in.
//
// No page, no network: reading the files (text in, numbers out) and checking the lanes. Which note each event plays, how the
// units are ordered and clustered, and the session's files are ViSoND's own Python (ViSoND/standard.py), given to
// buildSession as spec.rules. The drop page (drop_page.js) calls this in the person's own browser tab, and
// tools/test_drop_build.js calls it in deno. Nothing here reads or sends a file anywhere.
//
// Five kinds of lane (Matt, 2026-12-09, "straight event->drum, and pulse interval plot to pitch", and the neurons-as-notes
// spikes mode of the other pages; the trace lane, 2026-12-20, "Let's do traces ... ready for Leah ... video and photometry"):
//   drum    one hit of one drum sound for every event, at the time it happened (the blink lane's kind).
//   pulse   a note for every event after the first, its pitch the rate 1 / (the gap since the previous event in the SAME
//           list), in log steps: Bullock & Diecke's pulse interval plot (J. Physiol. 134: 47-87, 1956) with the vertical
//           axis made pitch. One rate range, shared by every pulse lane, so that one pitch is one rate in every lane.
//           Matt's rule (DECISIONS.md 2026-12-09: "each fish would get their own track"; confirmed the same day, when
//           the fish page, builders/sawtell.py, was changed to it).
//   spikes  one note for every spike, one row for every unit. The units are sorted by similarity (correlation, cosine distance
//           or earth mover's: Matt, 2026-12-18, "options to sort by all 3"; the page opens on the cosine) and cut into clusters,
//           each a track (the 4131/3 page's way: Matt, 2026-12-17, "Clusters should be separate tracks", "as the 4131/3"), or kept
//           in the order of their numbers (the Niell page's "follow unit number"), neighbors in that order sharing notes. Each
//           cluster has its own volume, octave and number of notes, as each area of the psilocybin page (Matt, 2026-12-18), and
//           its notes rise down its rows unless "flip note order" is unticked. Of the units sharing a note, all can play, or only
//           the most typical one (Matt, 2026-12-18: "1. most typical"), the others not drawn ("do not draw silent units") unless
//           "show unplayed notes" is ticked ("the option to keep the unplayed notes visually present"). A unit whose 95th
//           percentile firing rate is 0 is left out (the area page's rule: Matt, 2026-12-17, "if a unit's 95th percentile == 0,
//           exclude"), and a "max mean firing rate" leaves out the units above it (the area page's menu).
//   trace   a signal sampled evenly in time (photometry, a speed, a coordinate): a line, and notes by the rule of the Datta lab page
//           (builders/datta.py dff_notes, run unchanged by standard.py: Matt, 2026-12-16, "you quantize the timeseries into semitone
//           steps and we pass that through the selected scale"; "keep the notes at a constant tempo"; "under the 5th percentile are
//           silent"; 2026-12-17, "note rate"): the trace smoothed by a Gaussian of 0.1 s, a note every 1 / rate s, its row the trace
//           in 36 equal steps from its 5th to its 99th percentile.
//   ethogram  a whole number for each frame, the behavioral syllable (Matt, 2026-12-23: "call it 'ethogram lane'. takes a sequence of
//           numbers, one per frame"), as the Datta lab page has them: a strip of solid colors, and one drum, the same for all, on every
//           change (2026-12-16, "just sounding the transitions"). Its frames are the video's, unless the lane is given a rate of its own.
// A lane never filters, smooths or averages the events it is given (the trace lane's notes are said in the page's Help). What is computed (the gaps, the rows, the cut
// into note groups, the units' similarity) is said in the page's Help.
//
// buildSession() turns the lanes into the five files the viewer fetches (player.json, meta.json, ticks.u32, rows.u16,
// orderings.json), in memory; standard.session writes the three JSON files with webview.py's own pieces, so the viewer is
// not changed. tools/test_drop_build.js checks the result against what Python writes.
"use strict";

const DropBuild = (() => {
  const FS = 30000;               // the viewer's spike clock: whole samples a second, as on every other page
  const MAX_PULSE = 12;           // the player has one MIDI channel for each piano-roll lane (webview.py MAX_TRACKS)
  const MAX_LANES = 64;           // lanes of any kind (a toy limit; the lanes get this much of the window's height)
  const LABEL_MAX = 16;           // characters of a lane's name: the page draws it right-aligned in 110 px
  // Starting values: Matt's words where he gave them, else what the other pages already open on (each is said in the slot)
  const DEFAULTS = {
    rows: 24,                     // the fish page's rows (Matt, 2026-09-18: "default value 24")
    drum: { note: 39, noteMs: 100, velocity: 100 },       // Hand Clap (Matt, 2026-12-09); 100 ms and loudness 100: the blink lane's
    pulse: { program: 117, noteMs: 10, velocity: 100, low: 36 },   // Melodic Tom (Matt, 2026-12-09); 10 ms: the sniff lane's; C2: the sniff lane's lowest note
    // the page's own opening instrument; 10 ms and loudness 100: the Niell page's. Sorted by the cosine distance of the units (Matt,
    // 2026-12-18: "cosine looks a _lot_ better on this dataset", then yes to it as the default sort) into 3 clusters, as the 4131/3
    // page opens (Matt, 2026-12-17: "as the 4131/3"; its notebook's "max tracks" menu runs 1 to 12 and opens on 3); no max rate;
    // every unit of a note plays it (oneUnit false), and with one unit a note the others are not drawn (showUnplayed false); each
    // cluster's notes flipped, the top row lowest (flip true: Matt, 2026-12-18, "flip the order of the sorting into notes").
    spikes: { program: 0, noteMs: 10, velocity: 100, sortBy: "cosine", clusters: 3, maxRate: 0, oneUnit: false, showUnplayed: false, flip: true },
    // the Datta lab page's own: the harp, C3 for the lowest row, a note of 40 ms at loudness 100, 20 notes a second (Matt, 2026-12-16 and
    // 17: his words where he gave them, the rest mine); the page's Sound settings change the instrument, the Scale and the Key
    trace: { program: 46, noteMs: 40, velocity: 100, low: 48, volume: 127, perS: 20, silent: true },   // (silent: under the 5th percentile)
    // the Datta page's: a closed hi-hat of 50 ms, as loud as MIDI goes, on every change; fps: with no video and no rate typed (mine)
    ethogram: { note: 42, noteMs: 50, velocity: 127, fps: 30 },
    notes: 15,                    // notes the units are shared among when the page opens (the other pages' default)
  };
  const TRACE_NOTES_PER_S = [5, 10, 20, 30, 60, 120];    // the notes a second the Datta page offers (standard.py TRACE_NOTES_PER_S)
  const MAX_SYLLABLES = 255;                             // standard.py MAX_SYLLABLES: the viewer's strip holds 256 colors, one of them for no syllable
  const TRACE_ROWS = 36;                                 // standard.py TRACE_ROWS: three octaves, a semitone a row
  const SORTS = ["correlation", "cosine", "emd", "number"];   // how the units are ordered: three distances, or their numbers
  // Each cluster's notes and octave, as the area page's (webview.py AREA_MAX_NOTES and AREA_DEFAULT_OCTAVE; Matt, 2026-12-13:
  // "I want the options to go up to 36")
  const MAX_CLUSTER_NOTES = 36, DEFAULT_OCTAVE = 3;
  const MAX_CLUSTERS = 12;        // the 4131/3 notebook's "max tracks" menu: 1 to 12
  // A pulse or trace lane's own Notes (0: all its rows) and Octave, as the viewer's Sound settings have them (visond_player.js OCT_OFFSETS: -4 to 4 octaves;
  // a lane's Notes menu runs to its rows, at most 256 in an address); the slots keep what the person chose there from one build to the next
  const MAX_LANE_NOTES = 256, OCT_RANGE = [-4, 4];
  const lanePart = (x, lo, hi) => (Number.isInteger(x) && x >= lo && x <= hi ? x : 0);
  // The "Max mean firing rate (spikes/s)" menu of the area page (visond_player.js MAX_RATES; 0 is "none")
  const MAX_RATES = [50, 40, 30, 20, 15, 10, 5, 2, 1];

  class DropError extends Error {}   // a problem with what the person gave: its message is for them, in plain words

  // ------------------------------------------------------------ small things
  // A plain number: no hex, no NaN, no thousands commas. (Written so that a long run of digits followed by something else is
  // refused in one pass: "\d+\.?\d*" would try every split of the digits, minutes for a damaged line of 400,000 digits.)
  const NUM = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
  const WHOLE = /^[+-]?\d+$/;
  const DECIMAL_COMMA = /^[+-]?\d+,\d+$/;                         // 0,5: a number with a decimal comma
  const isName = (c) => !NUM.test(c) && !DECIMAL_COMMA.test(c);   // a cell that names something (a header's cell): not a number of either kind
  const TIME_NAMES = /^(t|time|times|time_s|times_s|time_ms|timestamp|timestamps|seconds|secs|sec|s|ms|event_time|event_times|spike_time|spike_times|onset|onset_s|start|start_s|relativetime)$/i;
  const UNIT_NAMES = /^(unit|units|unit_id|unit_ids|unit_number|cluster|clusters|cluster_id|neuron|neuron_id|neurons|cell|cell_id|cells|id|ids|spike_clusters)$/i;
  const fmtS = (x) => String(+Number(x).toFixed(6));
  const clip = (s, n = 24) => (String(s).length > n ? String(s).slice(0, n - 1) + "…" : String(s));
  const plural = (n, one, many = one + "s") => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
  const stripBom = (s) => (s.charCodeAt(0) === 0xFEFF ? s.slice(1) : s);
  const cleanCell = (s) => { const t = s.trim(); return t.length > 1 && t[0] === '"' && t[t.length - 1] === '"' ? t.slice(1, -1).trim() : t; };
  // A name safe to put on the page: no markup, no control characters, at most `max` characters (LABEL_MAX).
  function shortLabel(name, fallback, max = LABEL_MAX) {
    const s = String(name == null ? "" : name).replace(/[\u0000-\u001f\u007f<>&"'`]/g, " ").replace(/\s+/g, " ").trim();
    const t = s.length > max ? s.slice(0, max - 1).trimEnd() + "…" : s;
    return t || fallback;
  }
  // The units' track name is drawn beside the raster, right-aligned, where the rotated title of the units' axis also is: 12
  // characters fit between them (16 ran into the title, 2026-12-09)
  const TRACK_LABEL_MAX = 12;
  // The first index of a sorted list whose value is not below x
  function lowerBound(a, x) {
    let lo = 0, hi = a.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] < x) lo = m + 1; else hi = m; }
    return lo;
  }

  // ------------------------------------------------------------ reading a table of numbers
  // Lines end with \n, \r\n or (an old Mac file) \r alone. fn(line, number) may return true to stop.
  function forEachLine(text, fn) {
    const n = text.length, crOnly = text.indexOf("\n") < 0 && text.indexOf("\r") >= 0, sep = crOnly ? "\r" : "\n";
    let pos = 0, no = 0;
    while (pos <= n) {
      let end = text.indexOf(sep, pos);
      if (end < 0) end = n;
      let line = text.slice(pos, end);
      if (!crOnly && line.charCodeAt(line.length - 1) === 13) line = line.slice(0, -1);
      no++;
      if (pos === n && line === "") break;                 // nothing after the last line end
      if (fn(line, no) === true) return;
      pos = end + 1;
    }
  }
  const skippable = (line) => { const t = line.trim(); return t === "" || t[0] === "#" || t[0] === "%"; };   // blank, or a comment line
  // A line cut at a delimiter, except inside double quotes ("0,5" is one cell, as a spreadsheet writes it); "" inside quotes is "
  function splitQuoted(s, delim) {
    const out = []; let cur = "", q = false;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (ch === '"') { if (q && s[i + 1] === '"') { cur += '"'; i++; } else q = !q; }
      else if (!q && ch === delim) { out.push(cur); cur = ""; }
      else cur += ch;
    }
    out.push(cur);
    return out;
  }
  const cut = (s, delim) => (delim === " " ? s.trim().split(/\s+/) : s.indexOf('"') >= 0 ? splitQuoted(s, delim) : s.split(delim));
  const splitCells = (s, delim) => (delim === null ? [cleanCell(s)] : cut(s, delim).map(cleanCell));

  // How badly a delimiter cuts the first lines: each cell adds 0 when it is a number, 1 when it is a number with a decimal
  // comma (0,5), 3 when it is anything else (so "0,5;1,2", two decimal-comma cells at the semicolon, costs less than its cut at
  // the comma, "0" "5;1" "2"). A first line whose every cell names something is a header, and adds nothing
  // (a line of numbers with decimal commas is not a header).
  function cutCost(lines, d) {
    let cost = 0;
    lines.forEach((line, i) => {
      const cells = splitCells(line, d);
      if (i === 0 && cells.every(isName)) return;
      for (const c of cells) cost += NUM.test(c) ? 0 : DECIMAL_COMMA.test(c) ? 1 : 3;
    });
    return cost;
  }
  // The delimiter of a table, from its first lines: tab, comma, semicolon or spaces; null for one number a line. First the
  // delimiters that give every line, the header included, the same number of fields; of those, the one whose cells are
  // numbers most often (a file of semicolons with decimal commas, "0,5;7", is cut at its semicolons, so that the decimal
  // commas are found and named, not at its commas into "0" and "5;7"); failing that, one that most of the data lines have
  // (the header's names may hold spaces or commas). A line with another number of fields is then an error of its own,
  // named when the file is read. Returns { delimiter, nCols }.
  function detectDelimiter(lines) {
    const tries = ["\t", ",", ";", " "].map((d) => [d, (s) => cut(s, d).length - 1]);
    let best = null;
    for (const [d, count] of tries) {                       // every line agrees
      const c = lines.map(count);
      if (!(c[0] >= 1 && c.every((x) => x === c[0]))) continue;
      const cost = cutCost(lines, d);
      if (!best || cost < best.cost) best = { delimiter: d, nCols: c[0] + 1, cost };     // (a tie: the earlier in the list)
    }
    if (best) return { delimiter: best.delimiter, nCols: best.nCols };
    const data = lines.length > 1 ? lines.slice(1) : lines;
    for (const [d, count] of tries) {                       // most of the data lines agree
      const c = data.map(count), tally = new Map();
      for (const x of c) if (x >= 1) tally.set(x, (tally.get(x) || 0) + 1);
      let best = 0, bestCount = 0;
      for (const [x, k] of tally) if (k > bestCount) { best = x; bestCount = k; }
      if (bestCount >= Math.ceil(data.length / 2) && bestCount >= 1) return { delimiter: d, nCols: best + 1 };
    }
    return { delimiter: null, nCols: 1 };
  }

  // A file of binary data (an .xlsx or .h5 file, or text saved as UTF-16; .npy and .mat files are read as arrays) read as text is a few thousand odd characters; say so
  // in words instead of "line 1 is not a number". A NUL is never in text; other control characters count when there are at least 4
  // of them and 2% of the first 4,096 characters. A letter that is not UTF-8 (a "ü" or "µ" saved in Latin-1, read as "\uFFFD") is
  // not binary: such a file is read, and the lane says so (notUtf8).
  function assertText(text) {
    const n = Math.min(text.length, 4096);
    let bad = 0;
    for (let i = 0; i < n; i++) { const c = text.charCodeAt(i); if (c === 0 || (c < 32 && c !== 9 && c !== 10 && c !== 13)) bad++; }
    if (bad > 0 && (text.indexOf("\u0000") >= 0 && text.indexOf("\u0000") < n || bad >= Math.max(4, 0.02 * n)))
      throw new DropError("This does not look like a text file of numbers: it holds binary data (an .xlsx or .h5 file, or text saved as UTF-16). The page reads text files such as .csv, .tsv and .txt (save the times as text in UTF-8), .npy and .mat files, and a Kilosort folder: spike_times.npy with spike_clusters.npy.");
  }

  // What a file looks like, from its first lines: { delimiter, nCols, header (names or null), headerLine, firstDataLine }.
  // A first line that is not all numbers is a header, and is skipped. Blank lines and lines starting with # or % are skipped.
  function probeTable(text) {
    const first = [];
    forEachLine(text, (line, no) => {
      if (skippable(line)) return false;
      first.push({ line: line.trim(), no });
      return first.length >= 6;
    });
    if (!first.length) throw new DropError("The file has no numbers in it: it is empty, or holds only blank and comment lines.");
    const { delimiter, nCols } = detectDelimiter(first.map((f) => f.line));
    const cells0 = splitCells(first[0].line, delimiter);
    const header = cells0.every(isName) ? cells0 : null;                     // a header names things: no cell of it is a number
    const data = header ? first.slice(1) : first;
    // every value of the first lines a whole number (no point, no exponent): with a comma between two of them, the commas
    // could be decimal commas (decimalCommas)
    const wholeOnly = data.length > 0 && data.every((f) => splitCells(f.line, delimiter).every((c) => WHOLE.test(c)));
    // exactly one line of numbers with several values in it, and no header: a ROW of times (one list written along a line)
    return { delimiter, nCols, header, headerLine: header ? first[0].no : 0, firstDataLine: data.length ? data[0].no : 0,
             singleRow: !header && data.length === 1 && nCols > 1, wholeOnly };
  }
  // "0,5" is a half written with a decimal comma (a spreadsheet set to German or French writes times so), and also the whole numbers
  // 0 and 5 of a table. When the first line names fewer columns than the lines under it have values (one name over "0,5"), the
  // commas are decimal commas: refused, saying what to do. A file of whole numbers alone with commas between them and no header,
  // in any unit, is read as the table, and the lane says the commas may be decimal commas. Returns { refuse } or { warn } or null.
  const TIME_WORD = /^(t|time|times|zeit|temps|tiempo|tempo|tid|tijd|czas|aika|seconds?|secs?|s|ms|timestamps?|onsets?)(\b|_|\s|\(|\[|$)/i;
  const UNIT_WORD = /^[([]?(s|ms|sec|secs|seconds|msec|us|µs|hz)[)\]]?$/i;
  function decimalCommas(probe) {
    if (probe.delimiter !== "," || !probe.wholeOnly) return null;
    const warn = "Every value in this file is a whole number, with commas between them. If those are decimal commas (0,5 for 0.5), the times are read wrongly: save the file with points (0.5).";
    if (!probe.header) return { warn };                                // (also one line of them: "12,5" is a row of 12 and 5)
    const h = probe.header, timeNamed = h.some((c) => TIME_WORD.test(c));
    const nameAndUnit = h.length >= 2 && h.slice(1).every((c) => UNIT_WORD.test(c));           // "Zeit, s": a name and its unit
    if (timeNamed && (probe.nCols > h.length || nameAndUnit))
      return { refuse: `Line ${probe.headerLine} names a time column ("${clip(h.join(","), 24)}"), but the lines under it have ${probe.nCols} whole numbers with commas between them: those look like decimal commas (0,5 for 0.5), which are not read. Save the file with points (0.5), or name every column in line ${probe.headerLine}.` };
    if (probe.nCols > h.length) return { warn: `Line ${probe.headerLine} names ${plural(h.length, "column")}, but the lines under it have ${probe.nCols} values. ${warn}` };
    return null;
  }
  const notUtf8 = (text) => (text.indexOf("\uFFFD") >= 0 ? "Some characters of this file are not UTF-8 (shown as \uFFFD): it may be saved in another encoding, such as Latin-1. The numbers are read all the same." : null);

  // The wanted columns (0-based) of every data line as arrays of numbers. check(values) may return text for a line that
  // is wrong in some other way. Returns { cols, nLines, bad: [first three problems], nBad }; a line with a problem adds
  // nothing to any column, so the columns stay in step.
  function extractColumns(text, probe, wanted, check = null) {
    const out = wanted.map(() => []), bad = [];
    let nBad = 0, nLines = 0;
    const fail = (no, why) => { nBad++; if (bad.length < 3) bad.push({ no, why }); };
    const one = probe.delimiter === null && probe.nCols === 1;
    const vals = new Array(wanted.length);
    forEachLine(text, (line, no) => {
      if (skippable(line) || no === probe.headerLine) return false;
      nLines++;
      if (one) {
        const tok = cleanCell(line), x = NUM.test(tok) ? Number(tok) : NaN;
        if (!Number.isFinite(x)) fail(no, badNumber(tok)); else out[0].push(x);
        return false;
      }
      const cells = splitCells(line, probe.delimiter);
      if (cells.length !== probe.nCols) { fail(no, `has ${plural(cells.length, "value")}, but the first line of numbers has ${probe.nCols}`); return false; }
      for (let k = 0; k < wanted.length; k++) {
        const tok = cells[wanted[k]], x = NUM.test(tok) ? Number(tok) : NaN;
        if (!Number.isFinite(x)) { fail(no, badNumber(tok)); return false; }
        vals[k] = x;
      }
      const why = check ? check(vals) : null;
      if (why) { fail(no, why); return false; }
      for (let k = 0; k < wanted.length; k++) out[k].push(vals[k]);
      return false;
    });
    return { cols: out, nLines, bad, nBad };
  }
  function badNumber(tok) {
    const t = clip(tok, 20);
    return DECIMAL_COMMA.test(tok) ? `"${t}" has a comma inside a number: decimal commas are not read, use a point`
      : tok === "" ? "has an empty value" : `"${t}" is not a number`;
  }
  function parseProblem(bad, nBad) {
    const more = nBad > 1 ? ` ${plural(nBad - 1, "other line")} ${nBad === 2 ? "has" : "have"} a problem too (for example line ${bad[1].no}).` : "";
    return new DropError(`Line ${bad[0].no} ${bad[0].why}.${more}`);
  }
  const colName = (probe, i) => (probe.header && probe.header[i] ? probe.header[i] : null);

  // The column of times, 1-based `asked` or chosen here: the only column; else the one whose header names a time; else the first.
  function chooseTimeColumn(probe, asked = null) {
    if (asked !== null && asked !== undefined && asked !== "") {
      const k = Math.round(Number(asked));
      if (!(k >= 1 && k <= probe.nCols)) throw new DropError(`There is no column ${asked}: the file has ${plural(probe.nCols, "column")}.`);
      return { index: k - 1, how: "asked" };
    }
    if (probe.nCols === 1) return { index: 0, how: "only" };
    const named = probe.header ? probe.header.findIndex((h) => TIME_NAMES.test(h)) : -1;
    return named >= 0 ? { index: named, how: "named" } : { index: 0, how: "first" };
  }
  // A column taken as the time that no name and no person says is the time ("first"), with a value below zero: more likely a coordinate or a
  // signal (a UMAP table played as nonsense, silently) than a time. The file is refused and the lane asks which column is the time (Matt,
  // 2026-12-22, "Fix and build"). e.askTime: the page then shows the lane's column boxes; a column typed there is taken, below zero or not.
  function askIfNotTime(probe, pick, values) {
    if (pick.how !== "first") return;
    let lo = Infinity;
    for (let i = 0; i < values.length; i++) if (values[i] < lo) lo = values[i];
    if (!(lo < 0)) return;
    const nm = colName(probe, pick.index);
    const e = new DropError(`Which column is the time? No column has a name such as "time", so column ${pick.index + 1}${nm ? ` ("${clip(nm, 16)}")` : ""} was taken as the time, but it goes below zero (to ${fmtS(lo)}). Type the number of the time column in the time column box on this lane (1 is the first column).`);
    e.askTime = true;
    throw e;
  }
  // Whether a file can only be a signal over time, from its first lines: the column a spikes lane would read as the unit has decimals (a unit
  // number is a whole number, so readSpikes would refuse the file), and so has the column a trace lane would read as its values. A file of
  // (unit, time) is not one, whatever the decimals of its times. (Matt, 2026-12-22, "Fix and build": such a file starts as a trace.)
  function looksLikeTrace(text) {
    text = stripBom(String(text));
    const probe = probeTable(text);
    if (probe.nCols < 2 || probe.singleRow) return false;
    const unit = chooseSpikeColumns(probe).unit, value = chooseValueColumn(probe, chooseTimeColumn(probe).index).index;
    let unitDec = false, valueDec = false;
    const dec = (c) => NUM.test(c) && !Number.isInteger(Number(c));
    forEachLine(text, (line, no) => {
      if (skippable(line) || no === probe.headerLine) return false;
      const cells = splitCells(line, probe.delimiter);
      if (cells.length !== probe.nCols) return false;                 // (the last line of the first 64 KB may be cut)
      unitDec = unitDec || dec(cells[unit]); valueDec = valueDec || dec(cells[value]);
      return unitDec && valueDec;
    });
    return unitDec && valueDec;
  }
  // The columns of a spikes file: the unit number and the time. The paper's event file is (identity, time), so with no
  // header to say otherwise, column 1 is the unit and column 2 the time.
  function chooseSpikeColumns(probe, askedUnit = null, askedTime = null) {
    const ask = (v) => (v === null || v === undefined || v === "" ? null : Math.round(Number(v)));
    const u = ask(askedUnit), t = ask(askedTime);
    for (const [v, what] of [[u, "unit"], [t, "time"]])
      if (v !== null && !(v >= 1 && v <= probe.nCols)) throw new DropError(`There is no ${what} column ${v}: the file has ${plural(probe.nCols, "column")}.`);
    if (probe.nCols < 2) throw new DropError("A spikes file needs two columns, the unit number and the time. This file has one.");
    let unit = u === null ? null : u - 1, time = t === null ? null : t - 1, timeHow = t === null ? "first" : "asked";
    if (probe.header) {
      if (time === null) { const i = probe.header.findIndex((h, j) => TIME_NAMES.test(h) && j !== unit); if (i >= 0) { time = i; timeHow = "named"; } }
      if (unit === null) { const i = probe.header.findIndex((h, j) => UNIT_NAMES.test(h) && j !== time); if (i >= 0) unit = i; }
    }
    if (unit === null && time === null) { unit = 0; time = 1; }
    else if (unit === null) unit = time === 0 ? 1 : 0;
    else if (time === null) time = unit === 0 ? 1 : 0;
    if (unit === time) throw new DropError("The unit column and the time column are the same column.");
    return { unit, time, timeHow };
  }
  const divisor = (unit, rate) => {
    if (unit === "s") return 1;
    if (unit === "ms") return 1000;
    if (unit === "samples") {
      const r = Number(rate);
      if (!(Number.isFinite(r) && r > 0)) throw new DropError("The samples need a rate: how many samples are there in a second?");
      return r;
    }
    throw new DropError(`The time unit must be seconds, milliseconds or samples, not "${unit}".`);
  };
  // how many of the first lists' gaps are within 1% of the first gap: all of them means evenly spaced, like a sampled signal
  function evenlySpaced(t) {
    if (t.length < 20) return false;
    const d0 = t[1] - t[0];
    if (!(d0 > 0)) return false;
    for (let i = 2; i < t.length; i++) if (Math.abs(t[i] - t[i - 1] - d0) > 0.01 * d0) return false;
    return true;
  }

  // Event times from a file: { n, times (seconds, in time order), first, last, warnings, ... }. Throws a DropError that
  // says what is wrong and where. col (1-based) picks the column of times when the file has several.
  function readEvents(text, { unit = "s", rate = FS, col = null } = {}) {
    text = stripBom(String(text));
    assertText(text);
    const div = divisor(unit, rate);
    const probe = probeTable(text);
    const dc = decimalCommas(probe);
    if (dc && dc.refuse) throw new DropError(dc.refuse);
    let pick, v;
    if (probe.singleRow) {                                   // one line of numbers: every value on it is a time
      pick = { index: 0, how: "row" };
      const cells = splitCells(text.split(/\r\n|\n|\r/)[probe.firstDataLine - 1], probe.delimiter);
      v = cells.map((c) => (NUM.test(c) ? Number(c) : NaN));
      const k = v.findIndex((x) => !Number.isFinite(x));
      if (k >= 0) throw new DropError(`Line ${probe.firstDataLine}: value ${k + 1} ${badNumber(cells[k])}.`);
    } else {
      pick = chooseTimeColumn(probe, col);
      const { cols, bad, nBad } = extractColumns(text, probe, [pick.index]);
      if (nBad) throw parseProblem(bad, nBad);
      v = cols[0];
      askIfNotTime(probe, pick, v);
    }
    if (!v.length) throw new DropError(`The file has no events in it${probe.header ? ", only a header line" : ""}.`);
    const times = new Float64Array(v.length);
    let sorted = true;
    for (let i = 0; i < v.length; i++) { times[i] = v[i] / div; if (i && times[i] < times[i - 1]) sorted = false; }
    if (!sorted) times.sort();
    const warnings = [];
    if (probe.header) warnings.push("A header line was skipped.");
    if (probe.singleRow) warnings.push(`The file is one line of ${v.length.toLocaleString("en-US")} values: read as a row of times.`);
    else if (probe.nCols > 1) {
      const nm = colName(probe, pick.index);
      warnings.push(`${probe.nCols} columns: reading column ${pick.index + 1}${nm ? ` ("${clip(nm, 16)}")` : ""} as the times${pick.how === "first" ? " (the first)" : ""}.`);
    }
    if (dc && dc.warn) warnings.push(dc.warn);
    if (notUtf8(text)) warnings.push(notUtf8(text));
    if (!sorted) warnings.push("The times were not in time order: they were sorted.");
    const even = evenlySpaced(times);
    if (even) warnings.push(`These times are evenly spaced (every ${fmtS(times[1] - times[0])} s): this looks like a sampled signal, not events.`);
    return { kind: "events", n: times.length, times, first: times[0], last: times[times.length - 1], nCols: probe.singleRow ? 1 : probe.nCols,
             timeCol: pick.index + 1, header: probe.header, delimiter: probe.delimiter, wasSorted: sorted, evenlySpaced: even, singleRow: !!probe.singleRow, warnings };
  }

  // Spikes from a file of (unit number, time): { n, times (seconds, in time order), unitIdx (the rank of each spike's unit
  // among the units in order of their numbers), unitIds (ascending), ... }.
  function readSpikes(text, { unit = "s", rate = FS, unitCol = null, timeCol = null } = {}) {
    text = stripBom(String(text));
    assertText(text);
    const div = divisor(unit, rate);
    const probe = probeTable(text);
    const dc = decimalCommas(probe);
    if (dc && dc.refuse) throw new DropError(dc.refuse);
    const pick = chooseSpikeColumns(probe, unitCol, timeCol);
    const whole = (vals) => (Number.isInteger(vals[0]) ? null : `has the unit "${clip(vals[0], 12)}", which is not a whole number: unit numbers are whole numbers (is column ${pick.unit + 1} really the unit? A signal over time is a Trace as notes lane: change the kind of the lane)`);
    const { cols, bad, nBad } = extractColumns(text, probe, [pick.unit, pick.time], whole);
    if (nBad) throw parseProblem(bad, nBad);
    const n = cols[0].length;
    if (!n) throw new DropError(`The file has no spikes in it${probe.header ? ", only a header line" : ""}.`);
    askIfNotTime(probe, { index: pick.time, how: pick.timeHow }, cols[1]);
    const ids = Float64Array.from(cols[0]);
    const unique = Array.from(new Set(cols[0])).sort((a, b) => a - b);
    if (unique.length > 65535)
      throw new DropError(`The file has ${unique.length.toLocaleString("en-US")} different unit numbers in column ${pick.unit + 1}: the viewer takes at most 65,535 units. Is column ${pick.unit + 1} really the unit, and column ${pick.time + 1} the time?`);
    const rank = new Map(unique.map((u, i) => [u, i]));
    let times = new Float64Array(n), unitIdx = new Uint32Array(n), sorted = true;
    for (let i = 0; i < n; i++) { times[i] = cols[1][i] / div; unitIdx[i] = rank.get(ids[i]); if (i && times[i] < times[i - 1]) sorted = false; }
    if (!sorted) {                                           // the sorter's own files are in time order: this is the rare path
      const order = Uint32Array.from({ length: n }, (_, i) => i).sort((a, b) => times[a] - times[b] || a - b);
      const t2 = new Float64Array(n), u2 = new Uint32Array(n);
      for (let i = 0; i < n; i++) { t2[i] = times[order[i]]; u2[i] = unitIdx[order[i]]; }
      times = t2; unitIdx = u2;
    }
    const warnings = [];
    if (probe.header) warnings.push("A header line was skipped.");
    if (probe.nCols > 2) warnings.push(`${probe.nCols} columns: reading column ${pick.unit + 1} as the unit and column ${pick.time + 1} as the time.`);
    if (dc && dc.warn && probe.nCols > 2) warnings.push(dc.warn);           // (two whole numbers a line is what a spikes file is)
    if (notUtf8(text)) warnings.push(notUtf8(text));
    if (!sorted) warnings.push("The spikes were not in time order: they were sorted by time.");
    if (n > 50 && unique.length > n / 4)
      warnings.push(`There are ${unique.length.toLocaleString("en-US")} different unit numbers in ${n.toLocaleString("en-US")} lines: unit numbers should repeat. Is column ${pick.unit + 1} really the unit, and column ${pick.time + 1} the time?`);
    return { kind: "spikes", n, times, unitIdx, unitIds: unique, first: times[0], last: times[n - 1], nCols: probe.nCols,
             unitCol: pick.unit + 1, timeCol: pick.time + 1, header: probe.header, wasSorted: sorted, warnings };
  }

  // ------------------------------------------------------------ a trace: a signal sampled evenly in time
  // The column of values of a table that has a time column: the one asked for (1-based), else the first whose header does not name a
  // time, else the first that is not the time column.
  function chooseValueColumn(probe, timeIdx, asked = null) {
    if (asked !== null && asked !== undefined && asked !== "") {
      const k = Math.round(Number(asked));
      if (!(k >= 1 && k <= probe.nCols)) throw new DropError(`There is no column ${asked}: the file has ${plural(probe.nCols, "column")}.`);
      if (k - 1 === timeIdx) throw new DropError("The value column and the time column are the same column.");
      return { index: k - 1, how: "asked" };
    }
    const named = probe.header ? probe.header.findIndex((hd, j) => j !== timeIdx && !TIME_NAMES.test(hd)) : -1;
    if (named >= 0) return { index: named, how: "named" };
    for (let j = 0; j < probe.nCols; j++) if (j !== timeIdx) return { index: j, how: "first" };
    throw new DropError("The file has no column of values besides the time.");
  }
  // ------------------------------------------------------------ an ethogram: a whole number for each frame
  const SYLLABLE_NAMES = /^(syllables?|syllable_?(id|ids|index|label|labels)|ethogram)$/i;
  const NOT_A_NUMBER = /^[+-]?nan$/i;                                      // (a frame with no number, as MATLAB and NumPy write it)
  // What the file looks like (probeTable), except that a first line of NaN is a frame, not a header (a name): read as a header, it would put every
  // frame after it one frame early
  function probeEthogram(text) {
    const probe = probeTable(text);
    return probe.header && probe.header.every((c) => NOT_A_NUMBER.test(c)) ? { ...probe, header: null, headerLine: 0, firstDataLine: probe.headerLine } : probe;
  }
  // An ethogram from a file: { kind: "ethogram", n, labels (Float64Array: each frame's number, NaN for none), nNone, nCols, valueCol, ... }.
  // A file of one column (or one line) is the numbers, one for each frame. Of several columns, a row is a frame, and the numbers are in the
  // column asked for (1-based), else the one whose header names a syllable, else the last (a frame number or a time comes first).
  // A negative number or NaN is a frame with no syllable; a decimal is refused, and so is an empty line between two frames (a frame left out
  // without a word would put the rest at the wrong time).
  function readEthogram(text, { valueCol = null } = {}) {
    text = stripBom(String(text));
    assertText(text);
    const probe = probeEthogram(text), warnings = [], labels = [], bad = [];
    const dc = decimalCommas(probe);
    if (dc && dc.refuse) throw new DropError(dc.refuse);
    const oneColumn = probe.nCols === 1 || !!probe.singleRow;
    let col = 0, how = "only", nBad = 0, nNone = 0;
    if (!oneColumn) {
      if (valueCol !== null && valueCol !== undefined && valueCol !== "") {
        const k = Math.round(Number(valueCol));
        if (!(k >= 1 && k <= probe.nCols)) throw new DropError(`There is no column ${valueCol}: the file has ${plural(probe.nCols, "column")}.`);
        col = k - 1; how = "asked";
      } else {
        const named = probe.header ? probe.header.findIndex((c) => SYLLABLE_NAMES.test(c)) : -1;
        col = named >= 0 ? named : probe.nCols - 1; how = named >= 0 ? "named" : "last";
      }
    }
    const fail = (no, why) => { nBad++; if (bad.length < 3) bad.push({ no, why }); };
    const take = (tok, no, at = "") => {
      const x = NOT_A_NUMBER.test(tok) ? -1 : NUM.test(tok) ? Number(tok) : NaN;
      if (Number.isNaN(x)) return fail(no, at + badNumber(tok));
      if (!Number.isInteger(x)) return fail(no, `${at}"${clip(tok, 20)}" is not a whole number: an ethogram is one whole number for each frame`);
      if (x < 0) { nNone++; labels.push(NaN); } else labels.push(x);
    };
    let empty = 0, begun = false;
    forEachLine(text, (line, no) => {
      if (line.trim() === "") { empty = empty || no; return false; }
      if (skippable(line) || no === probe.headerLine) return false;
      if (empty && begun) fail(empty, "is empty: every frame needs a number (NaN or -1 for a frame with no syllable)");
      empty = 0; begun = true;
      const cells = probe.nCols === 1 ? [cleanCell(line)] : splitCells(line, probe.delimiter);
      if (cells.length !== probe.nCols) fail(no, `has ${plural(cells.length, "value")}, but the first line of numbers has ${probe.nCols}`);
      else if (probe.singleRow) cells.forEach((c, k) => take(c, no, `value ${k + 1}, `));
      else take(cells[col], no);
      return false;
    });
    if (nBad) throw parseProblem(bad, nBad);
    if (labels.length < 2) throw new DropError(`An ethogram needs two frames or more: this file has ${labels.length ? "one" : `none${probe.header ? ", only a header line" : ""}`}.`);
    if (probe.header) warnings.push("A header line was skipped.");
    if (!oneColumn) warnings.push(`${probe.nCols} columns: each row is a frame, and the numbers are in column ${col + 1}${colName(probe, col) ? ` ("${clip(colName(probe, col), 16)}")` : ""}${how === "last" ? " (the last)" : ""}.`);
    if (nNone) warnings.push(`${plural(nNone, "frame")} ${nNone === 1 ? "has" : "have"} a negative number or NaN: no syllable, drawn gray.`);
    if (notUtf8(text)) warnings.push(notUtf8(text));
    return { kind: "ethogram", n: labels.length, labels: Float64Array.from(labels), nNone, nCols: oneColumn ? 1 : probe.nCols,
             singleRow: !!probe.singleRow, valueCol: col + 1, header: probe.header, warnings };
  }
  // Whether a file starts as an ethogram, from its first lines: one list of whole numbers in which at least half of the numbers are the same as
  // the one before (a syllable lasts many frames; event times do not repeat so), or a table with a column named for syllables.
  function looksLikeEthogram(text) {
    text = stripBom(String(text));
    const probe = probeEthogram(text);
    if (probe.nCols > 1 && !probe.singleRow) return !!probe.header && probe.header.some((c) => SYLLABLE_NAMES.test(c));
    let n = 0, same = 0, last = null, whole = true;
    forEachLine(text, (line, no) => {
      if (skippable(line) || no === probe.headerLine) return false;
      for (const c of probe.singleRow ? splitCells(line, probe.delimiter) : [cleanCell(line)]) {
        if (NOT_A_NUMBER.test(c)) { if (last === "nan") same++; last = "nan"; n++; continue; }
        if (!NUM.test(c) || !Number.isInteger(Number(c))) { whole = false; return true; }
        if (last === Number(c)) same++;
        last = Number(c); n++;
      }
      return false;
    });
    return whole && n >= 10 && same >= (n - 1) / 2;
  }

  // A trace from a file: { kind: "trace", n, t0, dt, values (Float64Array), first, last (the time of the first and last sample, s), ... }:
  // sample i is at t0 + i dt, as the viewer draws a line. A file of one column (or one line) is the values, one for each sample, at `rate`
  // samples a second, the first at time 0. A file of several columns has the time in one (col, 1-based; else the column whose header
  // names a time, else the first), through the unit (seconds, milliseconds, or samples at `rate`), and the values in another (valueCol;
  // else the first column whose header does not name a time). Times more than a quarter of a step off the straight line through them (a
  // dropped frame, a clock that wanders) are put on an even grid of their median step, the values between samples by straight lines,
  // and the lane says so.
  function readTrace(text, { unit = "s", rate = 30, col = null, valueCol = null } = {}) {
    text = stripBom(String(text));
    assertText(text);
    const probe = probeTable(text);
    const dc = decimalCommas(probe);
    if (dc && dc.refuse) throw new DropError(dc.refuse);
    const warnings = [], oneColumn = probe.nCols === 1 || !!probe.singleRow;
    let values, times = null, pick = null, vpick = null;
    if (oneColumn) {
      if (probe.singleRow) {
        const cells = splitCells(text.split(/\r\n|\n|\r/)[probe.firstDataLine - 1], probe.delimiter);
        values = cells.map((c) => (NUM.test(c) ? Number(c) : NaN));
        const k = values.findIndex((x) => !Number.isFinite(x));
        if (k >= 0) throw new DropError(`Line ${probe.firstDataLine}: value ${k + 1} ${badNumber(cells[k])}.`);
      } else {
        const { cols, bad, nBad } = extractColumns(text, probe, [0]);
        if (nBad) throw parseProblem(bad, nBad);
        values = cols[0];
      }
    } else {
      pick = chooseTimeColumn(probe, col);
      vpick = chooseValueColumn(probe, pick.index, valueCol);
      const { cols, bad, nBad } = extractColumns(text, probe, [pick.index, vpick.index]);
      if (nBad) throw parseProblem(bad, nBad);
      times = cols[0]; values = cols[1];
      askIfNotTime(probe, pick, times);
    }
    const nRead = values.length;
    if (nRead < 2) throw new DropError(`A trace needs two samples or more: this file has ${nRead === 0 ? `none${probe.header ? ", only a header line" : ""}` : "one"}.`);
    let dt, t0, vals = Float64Array.from(values), resampled = null;
    if (oneColumn) {
      const r = Number(rate);
      if (!(Number.isFinite(r) && r > 0)) throw new DropError("A file of one column is the values, one for each sample: how many samples are there in a second?");
      dt = 1 / r; t0 = 0;
      warnings.push(`One column: the values, read as ${r.toLocaleString("en-US")} samples a second, the first at time 0 (Samples a second, on the lane, says how fast they came).`);
    } else {
      const div = divisor(unit, rate);
      let tv = Float64Array.from(times, (x) => x / div), vv = vals, sorted = true;
      for (let i = 1; i < nRead; i++) if (tv[i] < tv[i - 1]) { sorted = false; break; }
      if (!sorted) {
        const order = Uint32Array.from({ length: nRead }, (_, i) => i).sort((a, b) => tv[a] - tv[b] || a - b);
        const t2 = Float64Array.from(order, (i) => tv[i]), v2 = Float64Array.from(order, (i) => vals[i]);
        tv = t2; vv = v2;
        warnings.push("The times were not in time order: the samples were sorted by time.");
      }
      const span = tv[nRead - 1] - tv[0];
      if (!(span > 0)) throw new DropError("All the times are the same: a trace needs time to pass.");
      const mean = span / (nRead - 1);
      let dev = 0;
      for (let i = 0; i < nRead; i++) { const d = Math.abs(tv[i] - (tv[0] + i * mean)); if (d > dev) dev = d; }
      if (dev <= 0.25 * mean) { dt = mean; t0 = tv[0]; vals = vv; }
      else {
        const gaps = [];
        for (let i = 1; i < nRead; i++) if (tv[i] > tv[i - 1]) gaps.push(tv[i] - tv[i - 1]);
        gaps.sort((a, b) => a - b);
        dt = gaps[Math.floor((gaps.length - 1) / 2)];
        const m = Math.floor(span / dt + 1e-9) + 1, g = new Float64Array(m);
        let j = 0;
        for (let k = 0; k < m; k++) {
          const x = tv[0] + k * dt;
          while (j < nRead - 2 && tv[j + 1] < x) j++;
          const a = tv[j], b = tv[j + 1], w = b > a ? Math.min(1, Math.max(0, (x - a) / (b - a))) : 0;
          g[k] = vv[j] + (vv[j + 1] - vv[j]) * w;
        }
        t0 = tv[0]; vals = g;
        resampled = { from: nRead, to: m, dt, off: dev };
        warnings.push(`The times are not evenly spaced (up to ${fmtS(dev)} s off a straight line, more than a quarter of a step): the trace was put on an even grid of ${fmtS(dt)} s (the median step), ${(1 / dt).toLocaleString("en-US", { maximumFractionDigits: 3 })} samples a second, with straight lines between its samples: ${nRead.toLocaleString("en-US")} samples became ${m.toLocaleString("en-US")}.`);
      }
      const hn = probe.header ? probe.header : null;
      warnings.push(`${probe.nCols} columns: the time is in column ${pick.index + 1}${hn ? ` ("${clip(hn[pick.index], 16)}")` : ""}${pick.how === "first" ? " (the first)" : ""}, the values in column ${vpick.index + 1}${hn ? ` ("${clip(hn[vpick.index], 16)}")` : ""}.`);
    }
    if (probe.header) warnings.unshift("A header line was skipped.");
    if (dc && dc.warn) warnings.push(dc.warn);
    if (notUtf8(text)) warnings.push(notUtf8(text));
    const valueName = vpick && probe.header ? probe.header[vpick.index] : null;
    return { kind: "trace", n: vals.length, nRead, t0, dt, values: vals, first: t0, last: t0 + (vals.length - 1) * dt, nCols: oneColumn ? 1 : probe.nCols,
             singleRow: !!probe.singleRow, timeCol: pick ? pick.index + 1 : 0, valueCol: vpick ? vpick.index + 1 : 1, valueName, header: probe.header,
             resampled, warnings };
  }

  // ------------------------------------------------------------ Kilosort and Phy output: .npy files
  // Kilosort's (and Phy's) spike files are NumPy .npy files: spike_times.npy (the time of each spike, in samples), spike_clusters.npy
  // (its unit, as Phy has curated it) or spike_templates.npy (its unit before any curation), and params.py (sample_rate = 30000.).
  // Matt, 2026-12-20, of units the sorter calls noise: "many bulb units have weird waveforms but we are confident they real. don't
  // worry about the noise designation." No unit is left out for its label, whatever cluster_group.tsv or cluster_KSLabel.tsv call it;
  // the page does not read those files. (The page's other rule, a unit whose 95th percentile firing rate is 0 is left out, still holds.)
  const NPY_MAGIC = [0x93, 0x4e, 0x55, 0x4d, 0x50, 0x59];        // \x93NUMPY
  const NPY_TYPES = { "|i1": Int8Array, "|u1": Uint8Array, "<i2": Int16Array, "<u2": Uint16Array, "<i4": Int32Array, "<u4": Uint32Array,
                      "<i8": BigInt64Array, "<u8": BigUint64Array, "<f4": Float32Array, "<f8": Float64Array };
  // The header of a .npy file (its first bytes): { descr: "<u8", dims: [3922603, 1], start: where the numbers begin }
  function npyHeader(u8, name) {
    const say = (why) => new DropError(`${name} is not a NumPy .npy file the page can read: ${why}.`);
    if (u8.length < 10 || NPY_MAGIC.some((b, i) => u8[i] !== b)) throw say("it does not start with the .npy mark");
    const major = u8[6];
    if (major < 1 || major > 3) throw say(`version ${major}.${u8[7]} is not known`);
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const at = major === 1 ? 10 : 12, start = at + (major === 1 ? dv.getUint16(8, true) : dv.getUint32(8, true));
    if (u8.length < start) throw say("its header is cut short");
    const head = new TextDecoder(major === 3 ? "utf-8" : "latin1").decode(u8.subarray(at, start));
    const descr = /'descr'\s*:\s*'([^']*)'/.exec(head), shape = /'shape'\s*:\s*\(([^)]*)\)/.exec(head);
    if (!descr || !shape) throw say("its header does not say what it holds");
    const dims = shape[1].split(",").map((s) => s.trim()).filter((s) => s !== "").map(Number);
    if (dims.some((d) => !Number.isInteger(d) || d < 0)) throw say("its shape cannot be read");
    return { descr: descr[1], dims, start, fortran: /'fortran_order'\s*:\s*True/.test(head) };
  }
  // A .npy file of numbers (an ArrayBuffer) as { dtype, integer, n, values (Float64Array) }. A list, a column (N, 1) or a row (1, N):
  // the files of some sorters are columns.
  function readNpy(buf, name = "the file") {
    const u8 = new Uint8Array(buf), h = npyHeader(u8, name), T = NPY_TYPES[h.descr];
    if (!T) throw new DropError(`${name} holds numbers of type "${h.descr}", which the page does not read (whole numbers of 1 to 8 bytes and decimals of 4 or 8 bytes, the little-endian way a PC or Mac writes them).`);
    if (h.dims.filter((d) => d !== 1).length > 1) throw new DropError(`${name} is a table of ${h.dims.join(" x ")} numbers: the page needs one number for each spike, a list or a column.`);
    const n = h.dims.reduce((a, b) => a * b, 1), bytes = n * T.BYTES_PER_ELEMENT;
    if (u8.length < h.start + bytes) throw new DropError(`${name} is cut short: its header says ${n.toLocaleString("en-US")} numbers, and the file holds ${Math.max(0, Math.floor((u8.length - h.start) / T.BYTES_PER_ELEMENT)).toLocaleString("en-US")}.`);
    const view = (u8.byteOffset + h.start) % T.BYTES_PER_ELEMENT === 0 ? new T(u8.buffer, u8.byteOffset + h.start, n) : new T(u8.slice(h.start, h.start + bytes).buffer);
    const values = new Float64Array(n);
    if (T === BigInt64Array || T === BigUint64Array) for (let i = 0; i < n; i++) values[i] = Number(view[i]);
    else for (let i = 0; i < n; i++) values[i] = view[i];
    return { dtype: h.descr, integer: /^[|<][iu]/.test(h.descr), n, values };
  }
  // sample_rate of a params.py (Python: 30000. or 3e4 or 30000), or null
  function sampleRateOf(text) {
    const m = text ? /^\s*sample_rate\s*=\s*([^\s#]+)/m.exec(text) : null;
    const r = m ? Number(m[1]) : NaN;
    return Number.isFinite(r) && r > 0 ? r : null;
  }
  // Spikes from Kilosort's files, the same answer as readSpikes: files = { times, clusters (ArrayBuffers), params (text or null),
  // timesName, clustersName, labels (true when a cluster_group.tsv or cluster_KSLabel.tsv came with them) }. unit "auto": samples at
  // the rate of params.py (30,000 without one) where the times are whole numbers, as Kilosort writes them; seconds where they are
  // decimals (a file of times made by another program). A lane's own unit and rate otherwise.
  function readKilosort(files, { unit = "auto", rate = null } = {}) {
    const { times: tBuf, clusters: cBuf, params = null, timesName = "spike_times.npy", clustersName = "spike_clusters.npy", labels = false, others = [], timesList = null, clustersList = null } = files;
    // (timesList and clustersList: lists already read, by readList, from files that are not Kilosort's own .npy files, such as .mat files)
    const ts = timesList || readNpy(tBuf, timesName), cs = clustersList || readNpy(cBuf, clustersName);
    if (!ts.n) throw new DropError(`${timesName} has no spikes in it.`);
    if (ts.n !== cs.n) throw new DropError(`${timesName} has ${plural(ts.n, "spike")} and ${clustersName} has ${plural(cs.n, "number")}: there has to be one unit for each spike, in step.`);
    const warnings = [], fileRate = sampleRateOf(params), auto = unit === "auto";
    if (auto) { unit = ts.integer ? "samples" : "s"; if (unit === "samples") rate = fileRate || FS; }
    const div = divisor(unit, rate);
    const t = ts.values, c = cs.values, n = ts.n;
    for (let i = 0; i < n; i++) {
      if (!Number.isFinite(t[i])) throw new DropError(`${timesName} has a time that is not a number (spike ${(i + 1).toLocaleString("en-US")}).`);
      if (!Number.isInteger(c[i])) throw new DropError(`${clustersName} has the unit "${clip(c[i], 12)}" for spike ${(i + 1).toLocaleString("en-US")}, which is not a whole number: unit numbers are whole numbers.`);
    }
    const unique = Array.from(new Set(c)).sort((a, b) => a - b);
    if (unique.length > 65535)
      throw new DropError(`${clustersName} has ${unique.length.toLocaleString("en-US")} different unit numbers: the viewer takes at most 65,535 units. Is it really the unit of each spike?`);
    const rank = new Map(unique.map((u, i) => [u, i]));
    let times = new Float64Array(n), unitIdx = new Uint32Array(n), sorted = true;
    for (let i = 0; i < n; i++) { times[i] = t[i] / div; unitIdx[i] = rank.get(c[i]); if (i && times[i] < times[i - 1]) sorted = false; }
    if (!sorted) {                                           // Kilosort writes the spikes in time order: this is the rare path
      const order = Uint32Array.from({ length: n }, (_, i) => i).sort((a, b) => times[a] - times[b] || a - b);
      const t2 = new Float64Array(n), u2 = new Uint32Array(n);
      for (let i = 0; i < n; i++) { t2[i] = times[order[i]]; u2[i] = unitIdx[order[i]]; }
      times = t2; unitIdx = u2;
      warnings.push("The spikes were not in time order: they were sorted by time.");
    }
    const where = !auto ? "as set on the lane" : fileRate ? "params.py" : params === null ? "no params.py was dropped: 30,000 assumed" : "params.py has no sample_rate: 30,000 assumed";
    const how = unit === "samples" ? `${rate.toLocaleString("en-US")} samples a second (${where})` : unit === "ms" ? "times in milliseconds" : auto ? "times in seconds (the numbers are decimals, not whole samples)" : "times in seconds";
    const named = (nm, l) => `${nm} (${l.variable ? `variable ${l.variable}, ` : ""}${l.dtype})`;
    warnings.unshift(timesName === "spike_times.npy" && /^spike_(clusters|templates)\.npy$/.test(clustersName)
      ? `Read as Kilosort's output: ${timesName} (${ts.dtype}) and ${clustersName}, ${how}.`
      : `Read as spike times and unit numbers: ${named(timesName, ts)} and ${named(clustersName, cs)}, ${how}.`);
    if (clustersName === "spike_templates.npy") warnings.push("spike_templates.npy was used: it holds the template of each spike, before any merging or splitting in Phy (spike_clusters.npy was not given).");
    if (labels) warnings.push("No unit is left out for its label: cluster_group.tsv or cluster_KSLabel.tsv (good, mua, noise) is not used.");
    if (others.length) warnings.push(`${plural(others.length, "other file")} (${others.slice(0, 3).join(", ")}${others.length > 3 ? ", ..." : ""}) ${others.length === 1 ? "was" : "were"} not read: only the spike times, the units and the sample rate are used.`);
    if (unit === "samples" && times[n - 1] < 1 && n > 50) warnings.push(`All the spikes are in the first second (the last is at ${fmtS(times[n - 1])} s): is the sample rate right?`);
    return { kind: "spikes", n, times, unitIdx, unitIds: unique, first: times[0], last: times[n - 1], nCols: 2, unitCol: 0, timeCol: 0, header: null,
             wasSorted: sorted, warnings, source: "kilosort", unit, rate: unit === "samples" ? rate : null };
  }

  // ------------------------------------------------------------ arrays: .npy and .mat files
  // A .npy file, or a variable of a .mat file, is an array of numbers. The page reads one as the numbers of a text file (Matt, 2026-12-21:
  // "now do .mat and .npy files please"): a list (one column or one row) is a column of numbers; a table's rows are lines and its
  // columns are columns. So a lane's kind, its unit, its column boxes and its offset work as they do for a .csv. A list of whole numbers
  // (an integer type: the sample numbers of spikes, as Kilosort writes them) is read as samples at 30,000 a second, and decimals as seconds
  // (arrayUnit; the lane's unit box changes it). A list named for spike times with a list named for unit numbers, in two files, is one
  // spikes lane (readKilosort, which the page's grouping of files and folders calls).
  const MAX_TABLE_NUMBERS = 30e6;      // the most numbers one array gives the readers: as text they are about 12 bytes each
  const TIMES_NAME = /^spike_?times?$/i;                                                                  // spike_times, SpikeTimes
  const UNITS_NAME = /^(spike_?)?(clusters?|cluster_?ids?|units?|unit_?ids?)$|^spike_?templates?$/i;      // spike_clusters, cluster_ids, clusters, spike_templates
  const n2 = (x) => Number(x).toLocaleString("en-US");
  const listSome = (xs, k = 4, sep = "; ") => xs.slice(0, k).join(sep) + (xs.length > k ? `${sep}and ${xs.length - k} more` : "");
  const typedView = (u8, off, T, n) => ((u8.byteOffset + off) % T.BYTES_PER_ELEMENT === 0 ? new T(u8.buffer, u8.byteOffset + off, n) : new T(u8.slice(off, off + n * T.BYTES_PER_ELEMENT).buffer));
  // An array from a file: { format ("npy" or "mat"), name, dtype ("<f8", "uint64"), integer, rows, cols, order ("C": a row after a row, as NumPy
  // writes; "F": a column after a column, as MATLAB does), at(i, j), data() (every number in that order, as a Float64Array) }
  function makeArray(p, view) {
    const big = view instanceof BigInt64Array || view instanceof BigUint64Array;
    return { ...p,
      at: (i, j) => Number(view[p.order === "F" ? j * p.rows + i : i * p.cols + j]),
      nth: (k) => Number(view[k]),                                           // the k-th number in the file's order
      data() {
        const out = new Float64Array(view.length);
        if (big) for (let i = 0; i < out.length; i++) out[i] = Number(view[i]); else for (let i = 0; i < out.length; i++) out[i] = view[i];
        return out;
      } };
  }
  const isList = (a) => a.rows === 1 || a.cols === 1;
  // A .npy file (an ArrayBuffer) as an array: one or two dimensions, C or Fortran order, the types readNpy reads
  function readNpyArray(buf, name = "the file") {
    const u8 = new Uint8Array(buf), h = npyHeader(u8, name), T = NPY_TYPES[h.descr];
    if (!T) throw new DropError(`${name} holds numbers of type "${h.descr}", which the page does not read (whole numbers of 1 to 8 bytes and decimals of 4 or 8 bytes, the little-endian way a PC or Mac writes them).`);
    if (h.dims.length === 0) throw new DropError(`${name} holds one number, not a list or a table.`);
    if (h.dims.length > 2) throw new DropError(`${name} has ${h.dims.length} dimensions (${h.dims.join(" x ")}): the page reads a list or a table, which has one or two.`);
    const rows = h.dims[0], cols = h.dims.length === 2 ? h.dims[1] : 1, n = rows * cols;
    if (!n) throw new DropError(`${name} has no numbers in it.`);
    if (n === 1) throw new DropError(`${name} holds one number, not a list or a table.`);
    if (u8.length < h.start + n * T.BYTES_PER_ELEMENT) throw new DropError(`${name} is cut short: its header says ${n2(n)} numbers, and the file holds ${n2(Math.max(0, Math.floor((u8.length - h.start) / T.BYTES_PER_ELEMENT)))}.`);
    return makeArray({ format: "npy", name, dtype: h.descr, integer: /^[|<][iu]/.test(h.descr), rows, cols, order: h.fortran ? "F" : "C" }, typedView(u8, h.start, T, n));
  }

  // MATLAB .mat files, level 5: what MATLAB writes by default and with -v7 (every variable packed with zlib) and -v6 (not packed), as the
  // MathWorks' "MAT-File Format" describes it. Little-endian files, and arrays of real numbers (also logical): a table, a list, and the
  // numeric fields of a struct. Cell arrays, struct arrays, text, sparse and complex arrays are left out, and the lane says which. Version 7.3
  // files are HDF5 files and version 4 files are older: both are refused in words.
  const MAT_TYPES = { 1: Int8Array, 2: Uint8Array, 3: Int16Array, 4: Uint16Array, 5: Int32Array, 6: Uint32Array, 7: Float32Array, 9: Float64Array, 12: BigInt64Array, 13: BigUint64Array };
  const MAT_CLASS = { 6: "double", 7: "single", 8: "int8", 9: "uint8", 10: "int16", 11: "uint16", 12: "int32", 13: "uint32", 14: "int64", 15: "uint64" };
  const baseOf = (n) => String(n).replace(/\.[^.]*$/, "");
  const matBad = (name, why = "it is damaged or cut short") => new DropError(`${name} is not a MATLAB file the page can read: ${why}.`);
  // The tag of the data element at pos: { type, n (bytes), data (where they begin), next }. A small element keeps up to 4 bytes inside its tag.
  function matTag(dv, pos, end, name) {
    if (pos + 8 > end) throw matBad(name);
    const w = dv.getUint32(pos, true);
    if (w >>> 16) return { type: w & 0xffff, n: w >>> 16, data: pos + 4, next: pos + 8 };
    const n = dv.getUint32(pos + 4, true);
    if (pos + 8 + n > end) throw matBad(name);
    return { type: w, n, data: pos + 8, next: pos + 8 + Math.ceil(n / 8) * 8 };
  }
  async function matInflate(bytes, name) {
    if (typeof DecompressionStream !== "function") throw new DropError(`This browser cannot unpack ${name}, a compressed MATLAB file (it has no DecompressionStream): use a current Chrome, Firefox or Safari, or save the file with the -v6 option of MATLAB's save.`);
    try { return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate"))).arrayBuffer()); }
    catch (e) { throw matBad(name, "a packed part of it is damaged"); }
  }
  // One miMATRIX element at u8[start, start + size): { name, code, dims, count, why (why it is not read), cls, integer, array (a numeric
  // array of the file: see makeArray), fields (a struct of one element: its matrices, named name.field) }. label: the name to give it.
  function matMatrix(u8, dv, start, size, file, depth, label = null) {
    const end = start + size;
    let t = matTag(dv, start, end, file);
    if (t.type !== 6 || t.n < 8) throw matBad(file);
    const w = dv.getUint32(t.data, true), code = w & 0xff, flags = (w >>> 8) & 0xff;
    t = matTag(dv, t.next, end, file);                                        // the dimensions
    if (t.type !== 5 || t.n < 8 || t.n % 4) throw matBad(file);
    const dims = Array.from({ length: t.n / 4 }, (_, k) => dv.getInt32(t.data + 4 * k, true));
    if (dims.some((d) => d < 0)) throw matBad(file);
    t = matTag(dv, t.next, end, file);                                        // the name
    const name = label !== null ? label : t.n ? new TextDecoder().decode(u8.subarray(t.data, t.data + t.n)) : "";
    const count = dims.reduce((a, b) => a * b, 1), logical = !!(flags & 0x02), out = { name, code, dims, count };
    let p = t.next;
    if (code >= 6 && code <= 15) {                                            // an array of numbers
      out.cls = logical ? "logical" : MAT_CLASS[code];
      out.integer = code >= 8 && !logical;
      if (flags & 0x08) { out.why = "complex numbers"; return out; }
      if (dims.length > 2) { out.why = `${dims.length} dimensions`; return out; }
      t = matTag(dv, p, end, file);
      const T = MAT_TYPES[t.type];
      if (!T || t.n !== count * T.BYTES_PER_ELEMENT) throw matBad(file);
      if (count) out.array = makeArray({ format: "mat", name, dtype: out.cls, integer: out.integer, rows: dims[0], cols: dims[1], order: "F" }, typedView(u8, t.data, T, count));
      return out;
    }
    if (code === 2) {                                                         // a struct: its fields, when it is one element
      if (count !== 1) { out.why = `a struct array of ${n2(count)}`; return out; }
      if (depth >= 8) { out.why = "a struct nested too deep"; return out; }
      let f = matTag(dv, p, end, file);                                       // the length of each field's name
      const L = dv.getInt32(f.data, true);
      f = matTag(dv, f.next, end, file);                                      // the names, each padded with zeros to that length
      const names = [];
      for (let k = 0; L > 0 && k + L <= f.n; k += L) { const s = new TextDecoder().decode(u8.subarray(f.data + k, f.data + k + L)), z = s.indexOf("\0"); names.push(z < 0 ? s : s.slice(0, z)); }
      p = f.next;
      out.fields = [];
      for (const fn of names) {
        const m = matTag(dv, p, end, file);
        if (m.type !== 14) throw matBad(file);
        out.fields.push(matMatrix(u8, dv, m.data, m.n, file, depth + 1, name ? `${name}.${fn}` : fn));
        p = m.next;
      }
      return out;
    }
    out.why = code === 1 ? `a cell array, ${dims.join(" x ")}` : code === 4 ? "text" : code === 5 ? "a sparse matrix" : "a MATLAB object (a table, a string, a function)";
    return out;
  }
  function matCollect(m, vars, skipped) {
    if (m.array) { if (m.count >= 2) vars.push(m); }                          // (a single number is not data)
    else if (m.fields) for (const f of m.fields) matCollect(f, vars, skipped);
    else if (m.why) skipped.push(`${m.name} (${m.why})`);
  }
  // A .mat file (an ArrayBuffer): { vars: [the variables of numbers, in the file's order: { name, cls, dims, integer, array }],
  // skipped: ["x (a cell array, 1 x 5)"] }
  async function readMat(buf, name = "the file") {
    const u8 = new Uint8Array(buf);
    if (u8.length < 128) throw matBad(name, "it is shorter than the 128 bytes of a MATLAB file's header");
    const head = new TextDecoder("latin1").decode(u8.subarray(0, 116));
    if (/^MATLAB 7\.3 MAT-file/.test(head))
      throw new DropError(`${name} is a MATLAB version 7.3 file (an HDF5 file), which the page cannot read yet. In MATLAB, save the variables again with save('${baseOf(name)}.mat', 'x', '-v7') (a variable of 2 GB or more cannot be saved that way), or write the numbers to a text file or a .npy file.`);
    if (!/^MATLAB 5\.0 MAT-file/.test(head)) throw new DropError(`${name} does not start as a MATLAB (version 5, 6 or 7) MAT-file does, so the page cannot read it (MATLAB's version 4 and version 7.3 files are not read).`);
    if (!(u8[126] === 0x49 && u8[127] === 0x4d)) throw matBad(name, "it was saved on a big-endian computer, which the page does not read");
    const vars = [], skipped = [], dv0 = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let pos = 128;
    while (pos + 8 <= u8.length) {
      const t = matTag(dv0, pos, u8.length, name);
      if (t.type === 15) {                                                    // a variable packed with zlib: unpacked, it is one data element
        const inner = await matInflate(u8.subarray(t.data, t.data + t.n), name), dv = new DataView(inner.buffer, inner.byteOffset, inner.byteLength);
        const e = matTag(dv, 0, inner.length, name);
        if (e.type !== 14) throw matBad(name);
        matCollect(matMatrix(inner, dv, e.data, e.n, name, 0), vars, skipped);
        pos = t.data + t.n;                                                   // (a packed element is not padded)
      } else if (t.type === 14) { matCollect(matMatrix(u8, dv0, t.data, t.n, name, 0), vars, skipped); pos = t.next; }
      else throw matBad(name);
    }
    return { vars, skipped };
  }
  // The variable of a .mat file a lane reads: the one asked for, else the first
  function matPick(m, asked, name) {
    if (!m.vars.length) throw new DropError(`${name} holds no array of numbers the page can read${m.skipped.length ? ` (${listSome(m.skipped)})` : ""}.`);
    return (asked && m.vars.find((v) => v.name === asked)) || m.vars[0];
  }
  // The text of an array's numbers, as a text file of numbers holds them: a list is one number a line, a table one row a line, a tab
  // between its columns (a comma would make the readers ask whether it is a decimal comma). maxLines: only the first lines (what a lane's kind is guessed from).
  function tableText(a, maxLines = Infinity) {
    const list = isList(a), lines = list ? a.rows * a.cols : a.rows, take = Math.min(lines, maxLines);
    if (take === lines && a.rows * a.cols > MAX_TABLE_NUMBERS)
      throw new DropError(`${a.name} holds ${n2(a.rows * a.cols)} numbers (${n2(a.rows)} x ${n2(a.cols)}), more than this page reads from one array (${MAX_TABLE_NUMBERS / 1e6} million). Save the part you want, a column or some rows, as a file of its own.`);
    const out = new Array(take);
    if (take < lines) {                                                       // the first lines alone
      const C = Math.min(a.cols, 64);                                         // (of a wide table, 64 columns)
      for (let i = 0; i < take; i++) {
        if (list) out[i] = String(a.rows === 1 ? a.at(0, i) : a.at(i, 0));
        else { let s = String(a.at(i, 0)); for (let j = 1; j < C; j++) s += "\t" + a.at(i, j); out[i] = s; }
      }
      return out.join("\n");
    }
    const d = a.data();
    if (list) for (let i = 0; i < take; i++) out[i] = String(d[i]);
    else if (a.order === "F") for (let i = 0; i < take; i++) { let s = String(d[i]); for (let j = 1; j < a.cols; j++) s += "\t" + d[j * a.rows + i]; out[i] = s; }
    else for (let i = 0; i < take; i++) { const o = i * a.cols; let s = String(d[o]); for (let j = 1; j < a.cols; j++) s += "\t" + d[o + j]; out[i] = s; }
    return out.join("\n");
  }
  // The numbers of an array that is one list (a column or a row): { dtype, integer, n, values (Float64Array) }, as readNpy gives them
  function listOf(a) {
    if (!isList(a)) throw new DropError(`${a.name} is a table of ${n2(a.rows)} x ${n2(a.cols)} numbers: the page needs one number for each spike, a list or a column.`);
    const values = a.data();
    return { dtype: a.dtype, integer: a.integer, n: values.length, values };
  }
  // A list from a .npy or .mat file, for the spikes pair: role "times" or "units" picks the variable of a .mat file that is named for it
  // (else its first list)
  async function readList(buf, name, role) {
    if (!/\.mat$/i.test(name)) return readNpy(buf, name);
    const m = await readMat(buf, name), lists = m.vars.filter((v) => isList(v.array));
    const v = lists.find((x) => (role === "times" ? TIMES_NAME : UNITS_NAME).test(x.name)) || lists[0];
    if (!v) {
      const t = m.vars[0];
      throw new DropError(t ? `${name} holds no list of numbers: its variable ${t.name} is a table of ${n2(t.array.rows)} x ${n2(t.array.cols)} numbers, and the page needs one number for each spike, a list or a column.`
        : `${name} holds no array of numbers the page can read${m.skipped.length ? ` (${listSome(m.skipped)})` : ""}.`);
    }
    return { ...listOf(v.array), variable: v.name };
  }
  // How an array's numbers are read when the lane has not been told: whole numbers (an integer type) are samples, decimals seconds.
  // `whole`: decimals that are all whole numbers (MATLAB's double holds sample numbers too): the lane says to set samples if they are.
  function arrayUnit(a) {
    if (a.integer) return { unit: "samples", rate: FS, whole: true };
    let whole = true;
    for (let k = 0, n = Math.min(a.rows * a.cols, 200000); k < n && whole; k++) whole = Number.isInteger(a.nth(k));
    return { unit: "s", rate: FS, whole };
  }
  // What the lane says first about an array it read: where the numbers came from, what the file also holds, and how the unit was chosen
  function arrayNote(file, a, { variable = null, others = [], skipped = [], unit = null } = {}) {
    const shape = isList(a) ? `a list of ${n2(a.rows * a.cols)} numbers` : `${n2(a.rows)} rows of ${n2(a.cols)} columns`;
    let s = `Read ${variable ? `the variable ${variable} of ${file}` : file}: ${shape} (${a.dtype}), as the numbers of a text file.`;
    if (others.length) s += ` The file also has ${listSome(others, 6, ", ")}: the Variable box picks another.`;
    if (skipped.length) s += ` Not read: ${listSome(skipped)}.`;
    if (unit) s += unit.unit === "samples" ? ` Whole numbers are read as samples, ${n2(unit.rate)} a second; the Time unit box changes it.`
      : unit.whole ? " The numbers are all whole, and read as seconds: if they are sample numbers, set the Time unit to samples (and the rate)." : " Decimals are read as seconds; the Time unit box changes it.";
    return s;
  }

  // ------------------------------------------------------------ the note rules: ViSoND's Python
  // Which note each event plays, and which units are shown, in what order and clusters, is worked out by ViSoND's own
  // Python (ViSoND/standard.py), so that each rule is written once. buildSession is given it as spec.rules:
  //   rules.pulse(times, rows, rateLo, rateHi)   times: each pulse lane's; standard.pulse's answer
  //   rules.spikes(lane, settings)               lane: the spikes lane (times, unitIdx, unitIds, offset, i0);
  //                                              standard.spikes' answer
  //   rules.ethogram(labels, fps, offset)       labels: the ethogram lane's numbers; standard.ethogram's answer
  //   rules.session(json)                        what the session is written from; standard.session's three files
  // In the page they run in a worker of this tab (drop_worker.js); in the tests, in Python on this Mac.
  // What the spikes lane asks for, with the page's starting values where nothing is chosen
  function spikeSettings(l) {
    const want = (k, d) => (l[k] === undefined || l[k] === null || l[k] === "" ? d : l[k]);
    return { sortBy: want("sortBy", DEFAULTS.spikes.sortBy),
             clusters: Math.max(1, Math.min(MAX_CLUSTERS, Math.floor(Number(want("clusters", DEFAULTS.spikes.clusters))))),
             maxRate: Number(want("maxRate", DEFAULTS.spikes.maxRate)) || 0, oneUnit: !!l.oneUnit,
             flip: !!want("flip", DEFAULTS.spikes.flip), showUnplayed: !!l.showUnplayed,
             ...(Number(l.simWorkLimit) > 0 ? { simWorkLimit: Number(l.simWorkLimit) } : {}) };     // (a test's: a small file too big)
  }
  // What the trace lane asks for: the notes a second, the note length, and whether it is silent under the 5th percentile (false:
  // the rows start at the trace's lowest value; the rest of the rule is the Datta page's, fixed)
  function traceSettings(l) {
    const want = (k, d) => (l[k] === undefined || l[k] === null || l[k] === "" ? d : l[k]);
    return { perS: Number(want("perS", DEFAULTS.trace.perS)), noteMs: Number(l.noteMs), silent: l.silent !== false };
  }
  // The rules' problems, in plain words
  const allQuiet = (an) => `Every one of the ${an.nUsed.toLocaleString("en-US")} units fires in fewer than 1 second in 20 (its 95th percentile rate in 1 s bins is 0), and a unit like that is left out of the picture and the sound, so there is nothing to show. Is the time unit right (seconds, milliseconds or samples)?`;
  const sameTime = (g) => `${plural(g.n, "pair")} of events happen at the same time (the first at ${fmtS(g.first)} s), so there is no gap to turn into a pitch. Use a drum lane for this file, or take out the repeats.`;
  const badRange = (got) => (got.problem === "lo" ? "The lowest rate has to be above 0 Hz." : got.problem === "hi" ? "The highest rate has to be above 0 Hz."
    : `The highest rate (${fmtS(got.hi)} Hz) has to be above the lowest (${fmtS(got.lo)} Hz).`);
  const typed = (x) => (x !== null && x !== undefined && x !== "" && Number.isFinite(Number(x)) ? Number(x) : null);   // a box: a number, or empty

  // ------------------------------------------------------------ the events a lane shows
  // The index of the first event that is at or after time 0 once `offset` seconds are added. Events before it are left out
  // (Matt, 2026-12-09: "left out"); the page has no time before 0.
  const keptStart = (times, offset) => lowerBound(times, -offset);
  // The events a lane shows once `offset` seconds are added to the file's times (in time order): { i0, t }, t the times of
  // events i0 on. A pulse lane's first event has no gap before it and plays nothing, so it starts at 1 at the earliest.
  // The page, when it moves a lane live, and buildSession both use this, so they cannot differ.
  function laneEvents(times, offset, type) {
    const i0 = Math.max(keptStart(times, offset), type === "pulse" ? 1 : 0), n = Math.max(0, times.length - i0);
    const t = new Float64Array(n);
    for (let i = 0; i < n; i++) t[i] = times[i0 + i] + offset;
    return { i0, t };
  }

  // ------------------------------------------------------------ the session
  const inRange = (x, lo, hi) => Number.isInteger(x) && x >= lo && x <= hi;
  // A pulse lane may be played by one of the server's drum samples as an instrument (Matt, 2026-12-21: "the 808 samples in the pulse and
  // drum lanes"): the viewer numbers them SAMPLE_BASE + their place in the template's drum_samples.instruments (visond_player.js SAMPLE_BASE)
  const SAMPLE_BASE = 128;
  const sampleInstruments = (T) => ((T && T.drum_samples && T.drum_samples.instruments) || []).length;
  // The viewer holds time as whole samples of 1/30000 s in 32 bits (2^32 samples: 39.8 hours); a lane or a video must end a
  // million samples (33 s) before that, so that a note's length or a spike's last sample still fits.
  const TIME_LIMIT = 2 ** 32 - 1e6;
  const LIMIT_HOURS = (TIME_LIMIT / FS / 3600).toFixed(1);
  // The most a scale's note map moves a note up, and down (some of Live's maps move a note up to the next one of the scale,
  // the others move it down to the one at or below it; -1 is "no note")
  function scaleUp(maps) {
    let up = 0;
    for (const m of Object.values(maps || {})) for (let a = 0; a < 12; a++) if (Number.isFinite(m[a]) && m[a] >= 0) up = Math.max(up, m[a] - a);
    return up;
  }
  function scaleDown(maps) {
    let down = 0;
    for (const m of Object.values(maps || {})) for (let a = 0; a < 12; a++) if (Number.isFinite(m[a]) && m[a] >= 0) down = Math.max(down, a - m[a]);
    return down;
  }
  // The session's end: past the last event and its note, the last spike's sample, the video's end. lanes: drum and pulse lanes
  // with `t` (their times now, offset added) and noteMs; a spikes lane with `times` and `offset`. video: { offset_s, duration_s }
  // or null. The page asks it too, before it moves a lane or the video at once: when the end would move, it builds again.
  function sessionEnd(lanes, video) {
    let end = 0;
    for (const l of lanes) {
      if (l.type === "spikes") end = Math.max(end, (Math.round((l.times[l.times.length - 1] + Number(l.offset)) * FS) + 1) / FS);
      else if (l.type === "trace") {          // the line's last sample lasts one step; the last note ends after its length
        if (l.an) end = Math.max(end, l.an.last + l.an.dt);
        if (l.t && l.t.length) end = Math.max(end, l.t[l.t.length - 1] + Number(l.noteMs) / 1000);
      }
      else if (l.type === "ethogram") {       // the end of its last frame; the last change's drum
        if (l.an) end = Math.max(end, l.an.last);
        if (l.t && l.t.length) end = Math.max(end, l.t[l.t.length - 1] + Number(l.noteMs) / 1000);
      }
      else if (l.t && l.t.length) end = Math.max(end, l.t[l.t.length - 1] + Number(l.noteMs) / 1000);
    }
    if (video && Number.isFinite(Number(video.duration_s)) && video.duration_s > 0) end = Math.max(end, Number(video.offset_s || 0) + Number(video.duration_s));
    return end;
  }

  // Checks one lane's own settings: returns the problem in plain words, or null.
  function laneSettingsProblem(l, T) {
    const samples = l.type === "pulse" ? sampleInstruments(T) : 0;
    if (l.type === "drum" || l.type === "ethogram") {
      if (!inRange(l.drumNote, 35, 81)) return "The drum sound has to be one of the 47 General MIDI drum sounds.";
      if (l.type === "ethogram" && !(Number.isFinite(l.fps) && l.fps > 0)) return "Frames a second has to be a number above 0.";
    } else if (!inRange(l.program, 0, 127) && !inRange(l.program, SAMPLE_BASE, SAMPLE_BASE + samples - 1))
      return `The instrument has to be one of the 128 General MIDI instruments${samples ? ` or one of the ${samples} drum samples` : ""}.`;
    if (!(Number(l.noteMs) >= 1 && Number(l.noteMs) <= 5000)) return "The note length has to be between 1 and 5000 ms.";
    if (!inRange(l.velocity, 1, 127)) return "The loudness has to be a whole number from 1 to 127.";
    if ((l.type === "pulse" || l.type === "trace") && !inRange(l.low, 0, 127)) return "The lowest note has to be a whole number from 0 to 127 (MIDI note numbers).";
    if (l.type === "trace" && !TRACE_NOTES_PER_S.includes(Number(l.perS === undefined || l.perS === null || l.perS === "" ? DEFAULTS.trace.perS : l.perS)))
      return `Notes a second has to be one of ${TRACE_NOTES_PER_S.join(", ")}.`;
    if (l.type === "spikes") {
      const has = (k) => l[k] !== undefined && l[k] !== null && l[k] !== "";
      if (has("sortBy") && !SORTS.includes(l.sortBy)) return "The units are sorted by correlation, cosine distance or earth mover's distance, or by their numbers.";
      if (has("clusters") && !inRange(Number(l.clusters), 1, MAX_CLUSTERS)) return `The most clusters has to be a whole number from 1 to ${MAX_CLUSTERS}.`;
      if (has("maxRate") && Number(l.maxRate) !== 0 && !MAX_RATES.includes(Number(l.maxRate))) return `The max mean firing rate has to be none or one of ${MAX_RATES.join(", ")} spikes/s.`;
    }
    if (!Number.isFinite(Number(l.offset))) return "The offset has to be a number of seconds.";
    return null;
  }

  // The hidden rows of a session of lanes alone (the page has no units then, but wants a clock and a count of what is in
  // view): a row for every pulse lane and trace lane (its notes) and one for all the drum lanes together, every event a tick of its row, in time
  // order. lanes: built lanes in the order given, each with `type` and `t` (its events' times now, offset added). The
  // drop page calls this too when it moves a lane at once, so the count follows.
  const isDrums = (l) => l.type === "drum" || l.type === "ethogram";          // (an ethogram's changes are hits of a drum)
  function hiddenRows(lanes) {
    const pulse = lanes.filter((l) => l.type === "pulse" || l.type === "trace"), drums = lanes.filter(isDrums);
    const groups = pulse.map((l) => l.t);
    if (drums.length) groups.push(Float64Array.from(drums.flatMap((l) => Array.from(l.t))).sort());
    const total = groups.reduce((s, t) => s + t.length, 0), tk = new Float64Array(total), rw = new Uint16Array(total);
    let p = 0;
    groups.forEach((t, r) => { for (let i = 0; i < t.length; i++) { tk[p] = Math.round(t[i] * FS); rw[p] = r; p++; } });
    const order = Uint32Array.from({ length: total }, (_, i) => i).sort((a, b) => tk[a] - tk[b] || a - b);
    const ticks = new Uint32Array(total), rows = new Uint16Array(total);
    for (let i = 0; i < total; i++) { ticks[i] = tk[order[i]]; rows[i] = rw[order[i]]; }
    return { n: groups.length, ticks, rows, counts: groups.map((t) => t.length) };
  }

  // spec: { title, lanes, video, settings: { rows, rateLo, rateHi }, template: { ladders, scale_maps, soundfont, colormaps,
  //         state_palette } }. Each lane: { id, type ("drum", "pulse", "spikes"), name, file, times (Float64Array of seconds in
  //         time order, as readEvents or readSpikes made it), offset (seconds), sound (false: switched off when the page
  //         opens), and drum: drumNote, noteMs, velocity; pulse: program, noteMs, velocity, low; spikes: unitIds, unitIdx,
  //         program, noteMs, velocity }. rules: ViSoND's Python (see "the note rules" above).
  // Returns (a promise of) { ok, problems: [{ id, text }], files, player, meta, laneOrder, info }; ok is false when no lane
  // could be made. A lane with a problem is left out and named in `problems`; the rest are built.
  async function buildSession(spec) {
    const problems = [], T = spec.template, settings = spec.settings || {};
    const problem = (l, text) => problems.push({ id: l.id, text });
    const rowsN = settings.rows === undefined || settings.rows === null || settings.rows === "" ? DEFAULTS.rows : Number(settings.rows);
    const lanes = [];
    let nPulse = 0, nSpikes = 0;
    for (const l of spec.lanes) {
      if (lanes.length >= MAX_LANES) { problem(l, `This page takes at most ${MAX_LANES} lanes.`); continue; }
      const bad = laneSettingsProblem(l, T);
      if (bad) { problem(l, bad); continue; }
      if ((l.type === "pulse" || l.type === "trace") && ++nPulse > MAX_PULSE) { problem(l, `This page takes at most ${MAX_PULSE} pulse interval and trace lanes together (the player has one channel for each).`); continue; }
      if (l.type === "spikes" && ++nSpikes > 1) { problem(l, "This page takes one spikes lane: its units are the picture under the lanes."); continue; }
      if (l.type === "spikes" && !(l.times && l.times.length && l.unitIdx)) { problem(l, "This lane has no spikes."); continue; }
      if (l.type === "trace") {
        if (!(l.values && l.values.length >= 2)) { problem(l, "This trace has fewer than two samples."); continue; }
        lanes.push({ ...l, key: `L${l.id}` }); continue;
      }
      if (l.type === "ethogram") {
        if (!(l.labels && l.labels.length >= 2)) { problem(l, "This ethogram has fewer than two frames."); continue; }
        lanes.push({ ...l, key: `L${l.id}` }); continue;
      }
      if (!(l.times && l.times.length)) { problem(l, "This lane has no events."); continue; }
      lanes.push({ ...l, key: `L${l.id}` });
    }

    // --- every lane's events at the times they have now (offset added, those before time 0 left out). This comes before
    // anything the lanes share, so that a lane left out here has no say in it (the pulse lanes' range of rates).
    for (const l of lanes.slice()) {
      const off = Number(l.offset), drop = (text) => { problem(l, text); lanes.splice(lanes.indexOf(l), 1); };
      if (l.type === "trace") {
        // the samples before time 0 once the offset is added are left out; the notes are standard.py's (trace_of)
        const lastSample = l.t0 + (l.values.length - 1) * l.dt + off;
        if (lastSample * FS >= TIME_LIMIT) {
          drop(`These times run to ${lastSample.toLocaleString("en-US", { maximumFractionDigits: 0 })} s, past the viewer's limit of about ${LIMIT_HOURS} hours (it holds time as whole samples of 1/30000 s in 32 bits). Is the time unit right (seconds, milliseconds or samples)?`);
          continue;
        }
        const up = scaleUp(T.scale_maps), down = scaleDown(T.scale_maps), topLow = 127 - up - (TRACE_ROWS - 1);
        if (l.low > topLow) { drop(`With ${TRACE_ROWS} rows the lowest note can be at most ${topLow}: the top row would be above note 127${up ? ` once a scale chosen in Sound settings moves it up (by as much as ${up})` : ""}.`); continue; }
        if (l.low < down) { drop(`The lowest note can be no lower than ${down}: a scale chosen in Sound settings can move the bottom row down by as much as ${down}, below note 0, where it would play nothing.`); continue; }
        const an = await spec.rules.trace(l, traceSettings(l));
        if (an.problem) { drop(an.problem); continue; }
        l.an = an; l.i0 = an.i0; l.t = an.times; l.kept = an.nNotes; l.leftOut = an.i0;
        continue;
      }
      if (l.type === "ethogram") {
        const at = off + Number(l.shift || 0), end = l.labels.length / l.fps + at;       // (shift: the video's own offset, when the frames are the video's)
        if (end * FS >= TIME_LIMIT) { drop(`At ${l.fps.toLocaleString("en-US")} frames a second these frames run to ${end.toLocaleString("en-US", { maximumFractionDigits: 0 })} s, past the viewer's limit of about ${LIMIT_HOURS} hours. Is the frame rate right?`); continue; }
        const an = await spec.rules.ethogram(l.labels, l.fps, at);
        if (an.problem) { drop(an.problem); continue; }
        // every ethogram lane shares one set of colors (a number has one color in all of them), and the viewer holds MAX_SYLLABLES of them
        const all = new Set(an.numbers);
        for (const o of lanes) if (o !== l && o.type === "ethogram" && o.an) for (const x of o.an.numbers) all.add(x);
        if (all.size > MAX_SYLLABLES) { drop(`With this lane the ethograms have ${all.size} different numbers together, and the page has colors for ${MAX_SYLLABLES}.`); continue; }
        l.an = an; l.i0 = an.i0; l.t = an.changes; l.kept = an.changes.length; l.leftOut = an.i0;
        continue;
      }
      if (l.type === "pulse" && l.times.length < 2) { drop("A pulse interval lane needs at least two events: each note's pitch comes from the gap since the event before it."); continue; }
      const last = l.times[l.times.length - 1] + off;
      if (last * FS >= TIME_LIMIT) {
        drop(`These times run to ${last.toLocaleString("en-US", { maximumFractionDigits: 0 })} s, past the viewer's limit of about ${LIMIT_HOURS} hours (it holds time as whole samples of 1/30000 s in 32 bits). Is the time unit right (seconds, milliseconds or samples)?`);
        continue;
      }
      if (l.type === "spikes") {
        const i0 = keptStart(l.times, off), n = l.times.length - i0;
        if (n < 1) { drop("Every spike is before time 0 with this offset: there is nothing to show."); continue; }
        // the viewer draws the units in view as the rows of one GPU texture: at most the browser's largest texture (the page
        // asks it: settings.maxUnits, 16,384 on this Mac)
        const maxUnits = Number(settings.maxUnits) > 0 ? Number(settings.maxUnits) : 65535;
        if (l.unitIds.length > maxUnits) {
          const seen = new Uint8Array(l.unitIds.length); let k = 0;
          for (let i = i0; i < l.times.length; i++) if (!seen[l.unitIdx[i]]) { seen[l.unitIdx[i]] = 1; k++; }
          if (k > maxUnits) { drop(`This file has ${k.toLocaleString("en-US")} units with spikes: this browser's graphics can draw at most ${maxUnits.toLocaleString("en-US")} (its largest picture is that many rows).`); continue; }
        }
        l.i0 = i0; l.leftOut = i0;
        l.kept = n;
        // which units are shown, in what order, in which clusters, and their notes: ViSoND's Python (standard.py spikes). A
        // lane with every unit left out is refused here, like one with no spikes
        const an = await spec.rules.spikes(l, spikeSettings(l));
        if (an.problem) { drop(allQuiet(an)); continue; }
        l.an = an; l.notes = an.nSpikes; l.unitIdsKept = an.unitIdsKept;
      } else {
        const { i0, t } = laneEvents(l.times, off, l.type), n = t.length;
        if (n < 1) { drop("Every event is before time 0 with this offset: there is nothing to show."); continue; }
        l.i0 = i0; l.kept = n; l.t = t;
        l.leftOut = keptStart(l.times, off);                   // events before time 0 (the first pulse event has no gap: counted apart)
      }
    }

    // --- pulse lanes: gaps inside each lane's own list, one rate range for all the pulse lanes that are built
    const pulse = lanes.filter((l) => l.type === "pulse");
    let pulseInfo = null;
    if (pulse.length) {
      if (!(Number.isInteger(rowsN) && rowsN >= 2 && rowsN <= 96)) {
        for (const l of pulse) { problem(l, "The number of rows has to be a whole number from 2 to 96."); lanes.splice(lanes.indexOf(l), 1); }
      } else {
        // the top row's note stays at most 127 and the bottom row's at least 0, also when a scale chosen in Sound settings moves
        // them (scales move a note up by as much as `up`, and down by as much as `down`)
        const up = scaleUp(T.scale_maps), down = scaleDown(T.scale_maps), topLow = 127 - up - (rowsN - 1);
        const fit = [];
        for (const l of pulse) {
          if (l.low > topLow) {
            problem(l, `With ${rowsN} rows the lowest note can be at most ${topLow}: the top row would be above note 127${up ? ` once a scale chosen in Sound settings moves it up (by as much as ${up})` : ""}.`);
            lanes.splice(lanes.indexOf(l), 1); continue;
          }
          if (l.low < down) {
            problem(l, `The lowest note can be no lower than ${down}: a scale chosen in Sound settings can move the bottom row down by as much as ${down}, below note 0, where it would play nothing.`);
            lanes.splice(lanes.indexOf(l), 1); continue;
          }
          fit.push(l);
        }
        if (fit.length) {
          // each event's row, and the range the rows cover, from ViSoND's Python (standard.py pulse)
          const got = await spec.rules.pulse(fit.map((l) => l.times), rowsN, typed(settings.rateLo), typed(settings.rateHi));
          const live = [];
          fit.forEach((l, i) => {
            const g = got.lanes[i];
            if (g.problem) { problem(l, sameTime(g)); lanes.splice(lanes.indexOf(l), 1); }
            else { l.rowsOf = g.rows || null; live.push(l); }
          });
          if (got.problem) { for (const l of live) { problem(l, badRange(got)); lanes.splice(lanes.indexOf(l), 1); } }
          else if (live.length) {
            const g = got.range;
            pulseInfo = { rows: rowsN, lo: g.lo, hi: g.hi, widened: g.widened, edges: Array.from(g.edges), userLo: g.userLo ?? null, userHi: g.userHi ?? null };
          }
        }
      }
    }

    // --- the video: kept unless its length is unknown, or its offset is not a number or puts its end past the viewer's limit
    // (then that is named, and the lanes are built without it)
    let video = spec.video || null;
    if (video) {
      const off = Number(video.offset_s || 0), dur = Number(video.duration_s);
      const end = off + dur;
      if (!(Number.isFinite(dur) && dur > 0)) {
        problems.push({ id: "video", text: "The video file does not say how long it is (a WebM written by a screen recorder can be like that), so the page cannot place it in time. An MP4 copy made with ffmpeg (ViSoND/VIDEO_RECIPES.md) says it." });
        video = null;
      } else if (!Number.isFinite(off)) { problems.push({ id: "video", text: "The video's offset has to be a number of seconds." }); video = null; }
      else if (end * FS >= TIME_LIMIT) {
        problems.push({ id: "video", text: `With this offset the video would end at ${end.toLocaleString("en-US", { maximumFractionDigits: 0 })} s, past the viewer's limit of about ${LIMIT_HOURS} hours, so it is left out. Is the offset in seconds?` });
        video = null;
      }
    }
    if (!lanes.length) return { ok: false, problems, files: {}, player: null, meta: null, laneOrder: [], info: null };
    const pulseLanes = lanes.filter((l) => l.type === "pulse");
    const traceLanes = lanes.filter((l) => l.type === "trace");
    const drumLanes = lanes.filter(isDrums), ethogramLanes = lanes.filter((l) => l.type === "ethogram");
    const spikesLane = lanes.find((l) => l.type === "spikes") || null;

    // --- the session's end: the last event and its note, the last spike's sample, the video's end
    const tEnd = sessionEnd(lanes, video);
    if (!(tEnd * FS < 2 ** 32)) throw new Error("the session's end is past what the viewer holds");     // (each part was checked above)

    // --- what the page's Python writes the session from (standard.session): the pulse and drum lanes, and either the units a
    // spikes lane made (standard.spikes) or, for a page of lanes alone, its hidden rows
    const labelOf = (l, i) => shortLabel(l.name, `Lane ${i + 1}`);
    const rolls = pulseLanes.map((l) => ({
      key: l.key, label: shortLabel(l.name, `Lane ${lanes.indexOf(l) + 1}`), n_rows: rowsN, edges: pulseInfo.edges, low: l.low,
      program: l.program, volume: inRange(l.volume, 0, 127) ? l.volume : 127, note_ms: Number(l.noteMs), velocity: l.velocity,
      notes: lanePart(l.laneNotes, 0, MAX_LANE_NOTES), octave: lanePart(l.laneOct, OCT_RANGE[0], OCT_RANGE[1]),
      times_s: Array.from(l.t), rows: Array.from(l.rowsOf.subarray(l.i0 - 1)) }));   // event i (from 1) has the rate of the gap before it: rates[i - 1]
    const events = drumLanes.map((l) => ({ key: l.key, label: shortLabel(l.name, `Lane ${lanes.indexOf(l) + 1}`), noun: l.type === "ethogram" ? "change" : "event",
      times_s: Array.from(l.t), drum_note: l.drumNote, note_ms: Number(l.noteMs), velocity: l.velocity, ...(l.type === "ethogram" ? { color_by: "ethogram_" + l.key } : {}) }));
    // each ethogram lane is two lanes of the viewer: its strip of colors, and a drum on every change, in the color of the syllable that begins
    const ethograms = ethogramLanes.map((l) => ({ name: "ethogram_" + l.key, label: shortLabel(l.name, `Lane ${lanes.indexOf(l) + 1}`), description: l.file || "",
      bounds: Array.from(l.an.bounds), labels: Array.from(l.an.labels) }));
    // each trace lane is two lanes of the viewer: its line (a trace of traces.json, named trace_<key>) and its notes (a piano-roll lane)
    const traces = traceLanes.map((l) => ({ slot: l.id, version: l.dataVersion, key: l.key, name: "trace_" + l.key,
      label: shortLabel(l.name, `Lane ${lanes.indexOf(l) + 1}`), unit: l.valueName || "", offset: Number(l.offset), per_s: traceSettings(l).perS, silent: traceSettings(l).silent,
      program: Number(l.program), volume: inRange(l.volume, 0, 127) ? l.volume : 127, note_ms: Number(l.noteMs), velocity: l.velocity, low: Number(l.low),
      notes: lanePart(l.laneNotes, 0, MAX_LANE_NOTES), octave: lanePart(l.laneOct, OCT_RANGE[0], OCT_RANGE[1]),
      description: `${l.file || ""}${l.valueName ? `, column ${l.valueName}` : ""}` }));
    const laneOrder = lanes.filter((l) => l.type !== "spikes").flatMap((l) => (l.type === "pulse" ? ["roll_" + l.key] : l.type === "trace" ? ["trace_" + l.key, "roll_" + l.key] : l.type === "ethogram" ? ["ethogram_" + l.key, "events_" + l.key] : ["events_" + l.key]));

    let ticks, rows, n, raster = null, hidden = null, spikesTrackOn = null;
    if (spikesLane) {
      // a units raster: one row for every unit shown, from the top in the order standard.py made, each cluster a band of rows and a track
      const l = spikesLane, { ticks: t, rows: r, ...an } = l.an;
      ticks = t; rows = r; n = an.n;
      const K = an.K, at = lanes.indexOf(l) + 1;
      const names = K === 1 ? [shortLabel(l.name, `Lane ${at}`, TRACK_LABEL_MAX)]
        : Array.from({ length: K }, (_, i) => { const sfx = ` ${i + 1}`; return shortLabel(l.name, `Lane ${at}`, TRACK_LABEL_MAX - sfx.length) + sfx; });
      // each track opens on the lane's instrument and sound switch, unless the person's own settings for these tracks are given
      const progs = Array.isArray(l.trackPrograms) && l.trackPrograms.length === K && l.trackPrograms.every((p) => inRange(p, 0, 127))
        ? l.trackPrograms.slice() : new Array(K).fill(l.program);
      spikesTrackOn = Array.isArray(l.trackOn) && l.trackOn.length === K ? l.trackOn.map(Boolean) : new Array(K).fill(l.sound !== false);
      raster = { ...an, names, programs: progs, note_ms: Number(l.noteMs), velocity: l.velocity };
    } else {
      // lanes alone: the page draws no units; every event is a "spike" of a hidden row so that the page has a clock and a count
      const hr = hiddenRows(lanes);
      ticks = hr.ticks; rows = hr.rows; n = hr.n;
      hidden = { names: lanes.filter((l) => l.type === "pulse" || l.type === "trace").map((l) => shortLabel(l.name, "Lane")).concat(drumLanes.length ? ["Drums"] : []),
                 ticks: Array.from(ticks), rows: Array.from(rows),
                 note_ms: pulseLanes.length ? Number(pulseLanes[0].noteMs) : DEFAULTS.pulse.noteMs, velocity: DEFAULTS.pulse.velocity };
    }

    const info = {
      lanes: lanes.map((l) => ({
        id: l.id, key: l.key, type: l.type, name: l.name, label: labelOf(l, lanes.indexOf(l)), file: l.file, offset: Number(l.offset),
        // a drum lane's drum: the one chosen in Sound settings (a drum sample has a number of 128 and up), else its note; a pulse lane's volume
        sound: l.sound !== false, program: l.program, drumNote: l.drumPick ?? l.drumNote, drumPick: l.drumPick ?? null, volume: l.volume ?? null,
        events: l.type === "trace" ? l.values.length : l.type === "ethogram" ? l.labels.length : l.times.length,
        notes: l.type === "spikes" ? l.notes : l.kept, firstWithoutGap: l.type === "pulse" ? 1 : 0, beforeZero: l.leftOut || 0, i0: l.i0,
        // a trace lane: its samples (the ones from time 0 on), the notes a second, the trace at the edges of the rows, the ticks that are silent
        ...(l.type === "trace" ? { samples: l.an.n, samplesRead: l.values.length, rate: 1 / l.dt, perS: l.an.perS, valueName: l.valueName || null, low: Number(l.low),
          lo: l.an.lo, hi: l.an.hi, step: l.an.step, silent: traceSettings(l).silent, silentTicks: l.an.silent, ticks: l.an.ticks, resampled: l.resampled || null } : {}),
        // an ethogram lane: its frames (from time 0 on), the frame rate and where it is from, the different syllables, the frames with none
        ...(l.type === "ethogram" ? { frames: l.an.n, fps: l.fps, fpsFrom: l.fpsFrom || "typed", shift: Number(l.shift || 0), syllables: l.an.numbers.length, noSyllable: l.an.nNone,
          first: l.an.bounds[0], last: l.an.last } : {}),
        // a spikes lane: the units shown, how they were sorted and cut, and what was left out
        ...(l.type === "spikes" ? { units: l.an.n, sort: l.an.sortUsed, sortAsked: l.an.sortAsked, clusters: l.an.K, clustersAsked: l.an.clustersAsked,
          clusterSizes: l.an.sizes.slice(), unitsInFile: l.an.nUsed, unitsLeftOut: l.an.nLeft, leftOutIds: l.an.leftOut.slice(0, 20),
          unitsOverRate: l.an.overRate, maxRate: l.an.maxRate, rateIgnored: l.an.rateIgnored, tooBig: l.an.tooBig ?? null,
          oneUnit: !!l.an.picks, oneUnitAsked: l.an.oneUnit, showUnplayed: !!l.an.picks && l.an.showUnplayed, flip: l.an.flip } : {}) })),
      pulse: pulseInfo, tEnd, hiddenRows: spikesLane ? 0 : n, spikes: !!spikesLane };

    // --- the files: player.json, meta.json and orderings.json are written by ViSoND's Python (standard.session, with
    // webview.py's own pieces); ticks.u32 and rows.u16 are the arrays in hand
    const written = await spec.rules.session(JSON.stringify({
      title: spec.title || "browser_visond, your data", t_end: tEnd, template: T, video, rolls, events, traces, ethograms, lane_order: laneOrder, raster, lanes: hidden,
      drop: { version: 1, lanes: info.lanes, pulse: pulseInfo && { rows: pulseInfo.rows, lo: pulseInfo.lo, hi: pulseInfo.hi, widened: pulseInfo.widened,
              userLo: pulseInfo.userLo, userHi: pulseInfo.userHi }, spikes: !!spikesLane, unmuted: lanes.filter((l) => l.sound !== false).map((l) => l.key),
              trackOn: spikesTrackOn } }));
    const player = JSON.parse(written.player), meta = JSON.parse(written.meta);
    const files = { "player.json": written.player, "meta.json": written.meta, "ticks.u32": ticks.buffer, "rows.u16": rows.buffer,
                    "orderings.json": written.orderings };
    if (written.traces) {                      // the trace lanes' lines and the ethograms' strips: traces.json and a file for each (standard.py writes them)
      files["traces.json"] = written.traces;
      for (const [name, a] of Object.entries(written.trace_files)) files[name] = a.buffer.slice(a.byteOffset, a.byteOffset + a.byteLength);
    }
    return { ok: true, problems, files, player, meta, laneOrder, info, ticks, rows, built: lanes };
  }

  return { FS, DEFAULTS, MAX_PULSE, MAX_LANES, LABEL_MAX, DropError, shortLabel, lowerBound,
           probeTable, readEvents, readSpikes, readTrace, readNpy, readKilosort, sampleRateOf, TRACE_NOTES_PER_S, TRACE_ROWS, looksLikeTrace, readEthogram, looksLikeEthogram, MAX_SYLLABLES, chooseTimeColumn, chooseSpikeColumns, keptStart, laneEvents,
           hiddenRows, sessionEnd, scaleUp, scaleDown, TIME_LIMIT, buildSession, spikeSettings,
           MAX_CLUSTERS, MAX_RATES, SORTS, MAX_CLUSTER_NOTES, DEFAULT_OCTAVE,
           readNpyArray, readMat, matPick, tableText, isList, listOf, readList, arrayUnit, arrayNote, TIMES_NAME, UNITS_NAME, MAX_TABLE_NUMBERS };
})();

if (typeof globalThis !== "undefined") globalThis.DropBuild = DropBuild;
