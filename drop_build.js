// browser_visond, drop-in page: what is done with the files a person drops in.
//
// Pure functions, no page, no network: text in, numbers out. The drop page (drop_page.js) calls them in the person's own
// browser tab, and tools/test_drop_build.js calls them in deno. Nothing here reads or sends a file anywhere.
//
// Three kinds of lane (Matt, 2026-12-09, "straight event->drum, and pulse interval plot to pitch", and the neurons-as-notes
// spikes mode of the other pages):
//   drum    one hit of one drum sound for every event, at the time it happened (the blink lane's kind).
//   pulse   a note for every event after the first, its pitch the rate 1 / (the gap since the previous event in the SAME
//           list), in log steps: Bullock & Diecke's pulse interval plot (J. Physiol. 134: 47-87, 1956) with the vertical
//           axis made pitch. One rate range, shared by every pulse lane, so that one pitch is one rate in every lane.
//           Matt's rule (DECISIONS.md 2026-12-09: "each fish would get their own track"; confirmed the same day, when
//           the fish page, builders/sawtell.py, was changed to it).
//   spikes  one note for every spike, one row for every unit, units in the order of their numbers (the Niell page's
//           "follow unit number"), neighbors in that order sharing notes. No analysis of the spikes is made.
// A lane never filters, smooths or averages the events it is given. What is computed (the gaps, the rows, the cut
// into note groups) is said in the page's Help.
//
// buildSession() turns the lanes into the five files the viewer fetches (player.json, meta.json, ticks.u32, rows.u16,
// orderings.json), in memory, in the form ViSoND/webview.py writes them (export_rolls for lanes alone, export for a
// units raster); the viewer is not changed. tools/test_drop_build.js checks the result against what Python writes.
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
    spikes: { program: 0, noteMs: 10, velocity: 100 },    // the page's own opening instrument; 10 ms and loudness 100: the Niell page's
    notes: 15,                    // notes the units are shared among when the page opens (the other pages' default)
  };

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

  // A file of binary data (a .npy, .mat, .xlsx or .h5 file, or text saved as UTF-16) read as text is a few thousand odd characters; say so
  // in words instead of "line 1 is not a number". A NUL is never in text; other control characters count when there are at least 4
  // of them and 2% of the first 4,096 characters. A letter that is not UTF-8 (a "ü" or "µ" saved in Latin-1, read as "\uFFFD") is
  // not binary: such a file is read, and the lane says so (notUtf8).
  function assertText(text) {
    const n = Math.min(text.length, 4096);
    let bad = 0;
    for (let i = 0; i < n; i++) { const c = text.charCodeAt(i); if (c === 0 || (c < 32 && c !== 9 && c !== 10 && c !== 13)) bad++; }
    if (bad > 0 && (text.indexOf("\u0000") >= 0 && text.indexOf("\u0000") < n || bad >= Math.max(4, 0.02 * n)))
      throw new DropError("This does not look like a text file of numbers: it holds binary data (a .npy, .mat, .xlsx or .h5 file, or text saved as UTF-16). The page reads text files such as .csv, .tsv and .txt; save the times as text in UTF-8.");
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
  // The columns of a spikes file: the unit number and the time. The paper's event file is (identity, time), so with no
  // header to say otherwise, column 1 is the unit and column 2 the time.
  function chooseSpikeColumns(probe, askedUnit = null, askedTime = null) {
    const ask = (v) => (v === null || v === undefined || v === "" ? null : Math.round(Number(v)));
    const u = ask(askedUnit), t = ask(askedTime);
    for (const [v, what] of [[u, "unit"], [t, "time"]])
      if (v !== null && !(v >= 1 && v <= probe.nCols)) throw new DropError(`There is no ${what} column ${v}: the file has ${plural(probe.nCols, "column")}.`);
    if (probe.nCols < 2) throw new DropError("A spikes file needs two columns, the unit number and the time. This file has one.");
    let unit = u === null ? null : u - 1, time = t === null ? null : t - 1;
    if (probe.header) {
      if (time === null) { const i = probe.header.findIndex((h, j) => TIME_NAMES.test(h) && j !== unit); if (i >= 0) time = i; }
      if (unit === null) { const i = probe.header.findIndex((h, j) => UNIT_NAMES.test(h) && j !== time); if (i >= 0) unit = i; }
    }
    if (unit === null && time === null) { unit = 0; time = 1; }
    else if (unit === null) unit = time === 0 ? 1 : 0;
    else if (time === null) time = unit === 0 ? 1 : 0;
    if (unit === time) throw new DropError("The unit column and the time column are the same column.");
    return { unit, time };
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
    const whole = (vals) => (Number.isInteger(vals[0]) ? null : `has the unit "${clip(vals[0], 12)}", which is not a whole number: unit numbers are whole numbers (is column ${pick.unit + 1} really the unit?)`);
    const { cols, bad, nBad } = extractColumns(text, probe, [pick.unit, pick.time], whole);
    if (nBad) throw parseProblem(bad, nBad);
    const n = cols[0].length;
    if (!n) throw new DropError(`The file has no spikes in it${probe.header ? ", only a header line" : ""}.`);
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

  // ------------------------------------------------------------ pulse interval: gaps, rows, pitches
  // The rate of every event after the first: 1 / (its time minus the time of the event before it), the events of ONE
  // list in time order, as builders/sawtell.py computes it (1 / numpy.diff). Two events at one time have no gap, so no
  // rate: that is an error, never a guess.
  //
  // Rounding. A time is held as a double: reading it from the text, and dividing it into seconds, can each move it by half
  // of its last bit (an ulp), and subtracting two can round by half an ulp more, so a gap can be off by 2.5 ulp of the
  // latest time: `eps`, in seconds. The 0.1 s gaps of 0.1, 0.2, 0.3 ... come out as 0.1 and 0.09999999999999998.
  // buildSession takes gaps that differ by less than rounding can make as the same gap, in the two places where the last
  // bits would otherwise decide something: whether every gap is the same, and on which side of a row's edge a rate falls
  // (edgeSlack). The rates themselves are not changed.
  const ulp = (x) => (x > 0 ? Math.pow(2, Math.floor(Math.log2(x)) - 52) : Number.MIN_VALUE);
  function pulseRates(times) {
    const n = times.length;
    if (n < 2) throw new DropError("A pulse interval lane needs at least two events: each note's pitch comes from the gap since the event before it.");
    const rates = new Float64Array(n - 1);
    let lo = Infinity, hi = -Infinity, gmin = Infinity, gmax = 0, dup = null, nDup = 0;
    for (let i = 0; i < n - 1; i++) {
      const dt = times[i + 1] - times[i];
      if (!(dt > 0)) { if (dup === null) dup = times[i]; nDup++; continue; }
      const r = 1 / dt;
      rates[i] = r;
      if (r < lo) lo = r;
      if (r > hi) hi = r;
      if (dt < gmin) gmin = dt;
      if (dt > gmax) gmax = dt;
    }
    if (nDup) throw new DropError(`${plural(nDup, "pair")} of events happen at the same time (the first at ${fmtS(dup)} s), so there is no gap to turn into a pitch. Use a drum lane for this file, or take out the repeats.`);
    return { rates, lo, hi, gmin, gmax, eps: 2.5 * ulp(Math.max(Math.abs(times[0]), Math.abs(times[n - 1]))) };
  }
  // How far below a row's edge a rate r may be and still be the edge's own rate, for a lane whose gaps are off by up to eps
  // seconds, in a session whose edges are off by at most edgeRel of themselves: the rate's own rounding (r * eps of r), the
  // edge's (the range's ends are rates of the lanes they come from, off by those lanes' rounding, and every edge is cut from
  // them), and a few last bits of pow and log10 (8 * 2^-52 of r). So a rate on an edge is on it in every lane, and one rate
  // is one row in every lane, whatever the size of the lanes' times.
  const edgeSlack = (r, eps, edgeRel = 0) => r * (r * eps + edgeRel + 8 * 2 ** -52);
  // n + 1 edges, log-spaced from lo to hi: numpy's logspace(log10(lo), log10(hi), n + 1), as builders/sawtell.py's log_bin_edges
  function logEdges(lo, hi, n) {
    const a = Math.log10(lo), b = Math.log10(hi), step = (b - a) / n, e = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) e[i] = Math.pow(10, i * step + a);
    e[n] = Math.pow(10, b);
    return e;
  }
  // The row of a rate: the number of edges at or below it, less one, kept inside the rows (numpy's digitize, clipped, as
  // sawtell.py's discretize_log): the lowest and highest rows also take the rates below and above the range. A rate less
  // than `slack` below an edge counts as on it (edgeSlack: rounding cannot tell them apart), so it goes in the row above,
  // as a rate on the edge does; with slack 0 this is discretize_log exactly.
  function rowOfRate(r, edges, slack = 0) {
    const rows = edges.length - 1, x = r + slack;
    let lo = 0, hi = edges.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (edges[m] <= x) lo = m + 1; else hi = m; }
    return Math.min(rows - 1, Math.max(0, lo - 1));
  }
  // The range of rates the rows cover: the person's ends where given, else the lowest and highest rate of all the pulse
  // lanes that are built. A range with no spread (every gap the same, `flat`: the same to the rounding of doubles) is opened
  // to half the rate up to twice it, and the page says so.
  function resolveRange(dataLo, dataHi, userLo = null, userHi = null, flat = false) {
    const has = (x) => x !== null && x !== undefined && x !== "" && Number.isFinite(Number(x));
    const uLo = has(userLo) ? Number(userLo) : null, uHi = has(userHi) ? Number(userHi) : null;
    for (const [x, what] of [[uLo, "lowest"], [uHi, "highest"]])
      if (x !== null && !(x > 0)) throw new DropError(`The ${what} rate has to be above 0 Hz.`);
    let lo = uLo !== null ? uLo : dataLo, hi = uHi !== null ? uHi : dataHi, widened = false;
    if (uLo === null && uHi === null && (flat || !(hi > lo))) { lo = dataLo / 2; hi = dataHi * 2; widened = true; }
    else if (!(hi > lo)) throw new DropError(`The highest rate (${fmtS(hi)} Hz) has to be above the lowest (${fmtS(lo)} Hz).`);
    return { lo, hi, widened, userLo: uLo, userHi: uHi };
  }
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

  // ------------------------------------------------------------ units: the notes they share, their rates
  // Which note each row plays when the units share k notes: the units in order of their numbers (row 0, on top, the
  // lowest number; the highest note) are cut into k runs of nearly equal size, the sizes differing by at most one. The
  // Niell page's "follow unit number" is K-means on each unit's place in that order; on evenly spaced places it cuts
  // runs of the same sizes (tools/test_drop_build.js compares them). Note 0 is the lowest; the top row has note k - 1.
  function groupOfRows(n, k) {
    const g = new Array(n);
    for (let r = 0; r < n; r++) g[r] = Math.floor((n - 1 - r) * k / n);
    return g;
  }
  // player.json's groups, made when the page asks (n units give n arrays of n numbers: too many to hold for a big session)
  function lazyGroups(n) {
    const cache = new Map(), keys = () => Array.from({ length: n }, (_, i) => String(i + 1));
    const ok = (key) => typeof key === "string" && /^[0-9]+$/.test(key) && +key >= 1 && +key <= n;
    return new Proxy({}, {
      get(_, key) {
        if (!ok(key)) return undefined;
        const k = +key;
        let g = cache.get(k);
        if (!g) { g = groupOfRows(n, k); cache.set(k, g); if (cache.size > 6) cache.delete(cache.keys().next().value); }
        return g;
      },
      has: (_, key) => ok(key),
      ownKeys: () => keys(),
      getOwnPropertyDescriptor: (_, key) => (ok(key) ? { value: undefined, enumerable: true, configurable: true } : undefined),
    });
  }
  // numpy.percentile with its default (linear) method, on an ascending array
  function percentile(sorted, q) {
    const m = sorted.length;
    if (!m) return NaN;
    const pos = (q / 100) * (m - 1), lo = Math.floor(pos), hi = Math.ceil(pos);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
  }
  // Each unit's 5th and 95th percentile firing rate (spikes a second), counted in whole 1 s bins from 0 to the last whole
  // second, empty bins included: webview.py unit_rate_percentiles, which the page's "per unit" colors are scaled by.
  // (t0: the first sample of the span, 0 by default: webview.py's; the page gives the start of the spike file's own span)
  function unitRatePercentiles(ticks, rows, n, tEnd, fs = FS, t0 = 0) {
    const nBins = Math.floor(tEnd + 1e-9);
    if (nBins < 1) return { p05: new Array(n).fill(0), p95: new Array(n).fill(0), bins: 0 };
    const counts = new Uint32Array(n * nBins);
    for (let i = 0; i < ticks.length; i++) { const b = Math.floor((ticks[i] - t0) / fs); if (b >= 0 && b < nBins) counts[rows[i] * nBins + b]++; }
    const p05 = new Array(n), p95 = new Array(n), row = new Float64Array(nBins);
    for (let u = 0; u < n; u++) {
      for (let b = 0; b < nBins; b++) row[b] = counts[u * nBins + b];
      row.sort();
      p05[u] = percentile(row, 5); p95[u] = percentile(row, 95);
    }
    return { p05, p95, bins: nBins };
  }

  // ------------------------------------------------------------ the session
  const range = (n) => Array.from({ length: n }, (_, i) => i);
  const bincount = (ticks, minlength) => {
    const out = new Array(minlength).fill(0);
    for (let i = 0; i < ticks.length; i++) { const b = Math.floor(ticks[i] / FS); if (b >= 0 && b < minlength) out[b]++; }
    return out;
  };
  const inRange = (x, lo, hi) => Number.isInteger(x) && x >= lo && x <= hi;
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
      else if (l.t && l.t.length) end = Math.max(end, l.t[l.t.length - 1] + Number(l.noteMs) / 1000);
    }
    if (video && Number.isFinite(Number(video.duration_s)) && video.duration_s > 0) end = Math.max(end, Number(video.offset_s || 0) + Number(video.duration_s));
    return end;
  }

  // Checks one lane's own settings: returns the problem in plain words, or null.
  function laneSettingsProblem(l) {
    if (l.type === "drum") {
      if (!inRange(l.drumNote, 35, 81)) return "The drum sound has to be one of the 47 General MIDI drum sounds.";
    } else if (!inRange(l.program, 0, 127)) return "The instrument has to be one of the 128 General MIDI instruments.";
    if (!(Number(l.noteMs) >= 1 && Number(l.noteMs) <= 5000)) return "The note length has to be between 1 and 5000 ms.";
    if (!inRange(l.velocity, 1, 127)) return "The loudness has to be a whole number from 1 to 127.";
    if (l.type === "pulse" && !inRange(l.low, 0, 127)) return "The lowest note has to be a whole number from 0 to 127 (MIDI note numbers).";
    if (!Number.isFinite(Number(l.offset))) return "The offset has to be a number of seconds.";
    return null;
  }

  // The hidden rows of a session of lanes alone (the page has no units then, but wants a clock and a count of what is in
  // view): a row for every pulse lane and one for all the drum lanes together, every event a tick of its row, in time
  // order. lanes: built lanes in the order given, each with `type` and `t` (its events' times now, offset added). The
  // drop page calls this too when it moves a lane at once, so the count follows.
  function hiddenRows(lanes) {
    const pulse = lanes.filter((l) => l.type === "pulse"), drums = lanes.filter((l) => l.type === "drum");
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
  //         program, noteMs, velocity }.
  // Returns { ok, problems: [{ id, text }], files, player, meta, laneOrder, info }; ok is false when no lane could be made.
  // A lane with a problem is left out and named in `problems`; the rest are built.
  function buildSession(spec) {
    const problems = [], T = spec.template, settings = spec.settings || {};
    const problem = (l, text) => problems.push({ id: l.id, text });
    const rowsN = settings.rows === undefined || settings.rows === null || settings.rows === "" ? DEFAULTS.rows : Number(settings.rows);
    const lanes = [];
    let nPulse = 0, nSpikes = 0;
    for (const l of spec.lanes) {
      if (lanes.length >= MAX_LANES) { problem(l, `This page takes at most ${MAX_LANES} lanes.`); continue; }
      const bad = laneSettingsProblem(l);
      if (bad) { problem(l, bad); continue; }
      if (l.type === "pulse" && ++nPulse > MAX_PULSE) { problem(l, `This page takes at most ${MAX_PULSE} pulse interval lanes (the player has one channel for each).`); continue; }
      if (l.type === "spikes" && ++nSpikes > 1) { problem(l, "This page takes one spikes lane: its units are the picture under the lanes."); continue; }
      if (l.type === "spikes" && !(l.times && l.times.length && l.unitIdx)) { problem(l, "This lane has no spikes."); continue; }
      if (!(l.times && l.times.length)) { problem(l, "This lane has no events."); continue; }
      lanes.push({ ...l, key: `L${l.id}` });
    }

    // --- every lane's events at the times they have now (offset added, those before time 0 left out). This comes before
    // anything the lanes share, so that a lane left out here has no say in it (the pulse lanes' range of rates).
    for (const l of lanes.slice()) {
      const off = Number(l.offset), drop = (text) => { problem(l, text); lanes.splice(lanes.indexOf(l), 1); };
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
        let lo = Infinity, hi = -Infinity, gmin = Infinity, gmax = 0, epsLo = 0, epsHi = 0, epsGmin = 0, epsGmax = 0;
        for (const l of pulse) {
          if (l.low > topLow) {
            problem(l, `With ${rowsN} rows the lowest note can be at most ${topLow}: the top row would be above note 127${up ? ` once a scale chosen in Sound settings moves it up (by as much as ${up})` : ""}.`);
            lanes.splice(lanes.indexOf(l), 1); continue;
          }
          if (l.low < down) {
            problem(l, `The lowest note can be no lower than ${down}: a scale chosen in Sound settings can move the bottom row down by as much as ${down}, below note 0, where it would play nothing.`);
            lanes.splice(lanes.indexOf(l), 1); continue;
          }
          try { l.analysis = pulseRates(l.times); }
          catch (e) { if (!(e instanceof DropError)) throw e; problem(l, e.message); lanes.splice(lanes.indexOf(l), 1); continue; }
          const a = l.analysis;           // (each extreme with the rounding of the lane it comes from)
          if (a.lo < lo) { lo = a.lo; epsLo = a.eps; }
          if (a.hi > hi) { hi = a.hi; epsHi = a.eps; }
          if (a.gmin < gmin) { gmin = a.gmin; epsGmin = a.eps; }
          if (a.gmax > gmax) { gmax = a.gmax; epsGmax = a.eps; }
        }
        const live = lanes.filter((l) => l.type === "pulse");
        if (live.length) {
          let rg = null;
          // every gap of every pulse lane the same, to the rounding of the two gaps furthest apart: the range has no spread
          try { rg = resolveRange(lo, hi, settings.rateLo, settings.rateHi, gmax - gmin <= epsGmax + epsGmin); }
          catch (e) { if (!(e instanceof DropError)) throw e; for (const l of live) { problem(l, e.message); lanes.splice(lanes.indexOf(l), 1); } }
          if (rg) {
            const edges = logEdges(rg.lo, rg.hi, rowsN);
            // an end of the range taken from the data is a rate of the lane it comes from, off by that lane's rounding; a typed end
            // is exact. Each lane's rates carry their own rounding.
            const edgeRel = Math.max(rg.userLo === null ? lo * epsLo : 0, rg.userHi === null ? hi * epsHi : 0);
            for (const l of live) l.rowsOf = Int16Array.from(l.analysis.rates, (r) => rowOfRate(r, edges, edgeSlack(r, l.analysis.eps, edgeRel)));
            pulseInfo = { rows: rowsN, lo: rg.lo, hi: rg.hi, widened: rg.widened, edges: Array.from(edges), userLo: rg.userLo, userHi: rg.userHi };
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
    const drumLanes = lanes.filter((l) => l.type === "drum");
    const spikesLane = lanes.find((l) => l.type === "spikes") || null;

    // --- the session's end: the last event and its note, the last spike's sample, the video's end
    const tEnd = sessionEnd(lanes, video);
    if (!(tEnd * FS < 2 ** 32)) throw new Error("the session's end is past what the viewer holds");     // (each part was checked above)

    // --- the hidden rows (lanes alone) or the units (a spikes lane): what meta.json, ticks.u32 and rows.u16 describe
    const labelOf = (l, i) => shortLabel(l.name, `Lane ${i + 1}`);
    const rolls = pulseLanes.map((l) => {
      const label = shortLabel(l.name, `Lane ${lanes.indexOf(l) + 1}`), n = l.kept;
      const rows = Array.from(l.rowsOf.subarray(l.i0 - 1));    // event i (from 1) has the rate of the gap before it: rates[i - 1]
      const pitch = range(rowsN).map((r) => r + l.low);        // chromatic: each row a half step up from the lowest note
      return { key: l.key, label, noun: "event", n_rows: rowsN, edges_hz: pulseInfo.edges, times_s: Array.from(l.t), rows,
               velocity: new Array(n).fill(l.velocity), dur_ms: new Array(n).fill(Number(l.noteMs)), pitch, silent: 0,
               program: l.program, shift: l.low - 1, note_map: range(12), volume_db: 0, volume_cc: 127, pan: 0, pan_cc: 64 };
    });
    const events = drumLanes.map((l) => ({ key: l.key, label: shortLabel(l.name, `Lane ${lanes.indexOf(l) + 1}`), noun: "event",
      times_s: Array.from(l.t), drum_note: l.drumNote, note_ms: Number(l.noteMs), velocity: l.velocity }));
    const laneOrder = lanes.filter((l) => l.type !== "spikes").map((l) => (l.type === "pulse" ? "roll_" : "events_") + l.key);

    let ticks, rows, n, meta, player;
    const baseMeta = { dataset: spec.title || "browser_visond, your data", fs: FS, t_start: 0.0 };
    const palette = (k) => (T.state_palette && T.state_palette[String(k)]) || Array.from({ length: k }, () => "#4C72B0");
    if (spikesLane) {
      // a units raster: one row for every unit, the lowest unit number on top
      const l = spikesLane, off = Number(l.offset), nU = l.unitIds.length;
      const kept = l.times.length - l.i0;
      ticks = new Uint32Array(kept); rows = new Uint16Array(kept);
      let usedUnit = new Uint8Array(nU);
      for (let i = 0; i < kept; i++) { ticks[i] = Math.round((l.times[l.i0 + i] + off) * FS); rows[i] = l.unitIdx[l.i0 + i]; usedUnit[rows[i]] = 1; }
      // (a time sort again: adding an offset keeps the order, and rounding to a sample never reverses it)
      n = nU;
      const idsKept = l.unitIds.filter((_, u) => usedUnit[u]);
      if (idsKept.length !== nU) {
        // units whose every spike is before time 0: they have no row (renumber the rows of the units that remain)
        const newRow = new Int32Array(nU).fill(-1); let k = 0;
        for (let u = 0; u < nU; u++) if (usedUnit[u]) newRow[u] = k++;
        for (let i = 0; i < kept; i++) rows[i] = newRow[rows[i]];
        l.unitIdsKept = idsKept; n = idsKept.length;
      } else l.unitIdsKept = l.unitIds;
      // the span the spike file covers, in the session: from its own time 0 (or its first spike, if that is earlier), moved by its
      // offset, and never before the session's 0, to its last spike's sample
      const t0 = Math.round(Math.max(0, off + Math.min(0, l.times[0])) * FS), tSpikes = (ticks[kept - 1] + 1 - t0) / FS;
      const pct = unitRatePercentiles(ticks, rows, n, tSpikes, FS, t0);
      let degenerate = 0;
      for (let u = 0; u < n; u++) if (!(pct.p95[u] > pct.p05[u])) degenerate++;
      // each unit's mean rate over the time its spike file covers (the span above), the span its percentiles are counted over:
      // not over the session, which a video, a lane or the file's own offset can make longer (webview.py divides by the
      // session's end, which there is the recording's)
      const r0 = new Array(n).fill(0);
      for (let i = 0; i < kept; i++) r0[rows[i]]++;
      for (let u = 0; u < n; u++) r0[u] = r0[u] / tSpikes;
      // rows run from the top: row 0 is the lowest unit number
      meta = { ...baseMeta, n_rows: n, n_spikes: kept, t_end: tEnd, rate_percentile_bin_s: 1.0, rate_percentile_bins: pct.bins,
        rows: { cluster: l.unitIdsKept.slice(), probe: new Array(n).fill(0), shank: new Array(n).fill(0), y_um: new Array(n).fill(0.0),
                r0, seg_start: new Array(n).fill(0), seg_end: new Array(n).fill(n),
                ...(degenerate ? {} : { rate_p05: pct.p05, rate_p95: pct.p95 }) },
        segments: [{ probe: 0, shank: 0, start: 0, end: n }], probe_hues: palette(1),
        pop_rate_1s: bincount(ticks, Math.ceil(tEnd) + 1), colormaps: T.colormaps };
      player = { format: "browser_visond-1", title: baseMeta.dataset, n_units: n, raster: true,
        tracks: [{ id: 0, units: n, name: shortLabel(l.name, `Lane ${lanes.indexOf(l) + 1}`, TRACK_LABEL_MAX), program: l.program }],
        row_track: new Array(n).fill(0), similarity_by_row: range(n).map((r) => n - 1 - r), pitch_order: "picture", pitch_by: "order",
        groups: {}, groups_rule: "equal_runs", default_notes: Math.min(DEFAULTS.notes, n),     // (drop_shim.js makes the groups when asked: lazyGroups)
        note_ms: Number(l.noteMs), velocity: l.velocity };
      l.degenerate = degenerate;
    } else {
      // lanes alone: the page draws no units; every event is a "spike" of a hidden row so that the page has a clock and a count
      const hr = hiddenRows(lanes);
      ticks = hr.ticks; rows = hr.rows; n = hr.n;
      const names = pulseLanes.map((l) => shortLabel(l.name, "Lane")).concat(drumLanes.length ? ["Drums"] : []);
      meta = { ...baseMeta, n_rows: n, n_spikes: ticks.length, t_end: tEnd,
        rows: { cluster: range(n), probe: range(n), shank: new Array(n).fill(0), y_um: new Array(n).fill(0.0),
                r0: hr.counts.map((c) => c / tEnd), seg_start: range(n), seg_end: range(n).map((i) => i + 1) },
        segments: range(n).map((i) => ({ probe: i, shank: 0, start: i, end: i + 1 })), probe_hues: palette(n),
        pop_rate_1s: bincount(ticks, Math.ceil(tEnd) + 1), colormaps: T.colormaps };
      const g = {};
      for (let k = 1; k <= n; k++) g[String(k)] = range(n).map((i) => Math.min(n - 1 - i, k - 1));
      player = { format: "browser_visond-1", title: baseMeta.dataset, n_units: n, raster: false,
        tracks: names.map((name, i) => ({ id: i, units: 1, name })), row_track: range(n), similarity_by_row: range(n).map((i) => n - 1 - i),
        pitch_order: "none", pitch_by: "similarity", groups: g, default_notes: n,
        note_ms: pulseLanes.length ? Number(pulseLanes[0].noteMs) : DEFAULTS.pulse.noteMs, velocity: DEFAULTS.pulse.velocity };
    }

    const start = Math.min(35, tEnd);
    const info = {
      lanes: lanes.map((l) => ({
        id: l.id, key: l.key, type: l.type, name: l.name, label: labelOf(l, lanes.indexOf(l)), file: l.file, offset: Number(l.offset),
        sound: l.sound !== false, program: l.program, drumNote: l.drumNote, events: l.times.length,
        notes: l.kept, firstWithoutGap: l.type === "pulse" ? 1 : 0, beforeZero: l.leftOut || 0, i0: l.i0,
        units: l.type === "spikes" ? (l.unitIdsKept || l.unitIds).length : undefined, unitsWithoutPercentiles: l.degenerate || 0 })),
      pulse: pulseInfo, tEnd, hiddenRows: spikesLane ? 0 : n, spikes: !!spikesLane };
    Object.assign(player, {
      rolls: rolls.length ? rolls : null, events: events.length ? events : null, sniff: null, breathing: false, audio: null, spectrogram: null,
      ladders: T.ladders, scale_maps: rolls.length ? T.scale_maps : {}, lane_checks: [], soundfont: T.soundfont, video: videoInfo(video),
      checks: [], view_s: start, lane_order: laneOrder,
      drop: { version: 1, lanes: info.lanes, pulse: pulseInfo && { rows: pulseInfo.rows, lo: pulseInfo.lo, hi: pulseInfo.hi, widened: pulseInfo.widened,
              userLo: pulseInfo.userLo, userHi: pulseInfo.userHi }, spikes: !!spikesLane, unmuted: lanes.filter((l) => l.sound !== false).map((l) => l.key) } });
    const files = {
      "player.json": JSON.stringify(player), "meta.json": JSON.stringify(meta),
      "ticks.u32": ticks.buffer, "rows.u16": rows.buffer,
      "orderings.json": JSON.stringify({ orderings: [{ key: "visond", label: "ViSoND", axis: spikesLane ? "Units in the order of their numbers" : "lanes", isort: range(n) }] }),
    };
    return { ok: true, problems, files, player, meta, laneOrder, info, ticks, rows, built: lanes };
  }
  // what the page needs to know about the video
  function videoInfo(v) {
    if (!v) return null;
    const o = { url: v.url, name: v.name, bytes: v.bytes, offset_s: Number(v.offset_s || 0), codec: v.codec || null,
                width: v.width, height: v.height, fps: v.fps || null, duration_s: v.duration_s };
    return o;
  }

  return { FS, DEFAULTS, MAX_PULSE, MAX_LANES, LABEL_MAX, DropError, shortLabel, lowerBound,
           probeTable, readEvents, readSpikes, chooseTimeColumn, chooseSpikeColumns,
           pulseRates, logEdges, rowOfRate, resolveRange, keptStart, laneEvents, groupOfRows, lazyGroups, percentile,
           unitRatePercentiles, hiddenRows, sessionEnd, scaleUp, scaleDown, edgeSlack, TIME_LIMIT, buildSession };
})();

if (typeof globalThis !== "undefined") globalThis.DropBuild = DropBuild;
