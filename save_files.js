// browser_visond: the two files the Save menu writes besides the video (Matt, 2026-12-12: "Sound only", "MIDI file").
//
// Pure functions on bytes, no page: the page (visond_clip.js) calls them in the person's own browser tab, and
// ViSoND/tools/test_save_files.js calls them in deno, with a reader for each file that is used only by the test.
//
//   wav(channels, rate)   a RIFF WAV file: PCM, 16 bits, interleaved, little endian. channels: Float32Arrays of one
//                         length, -1 to 1 (louder is cut at the ends, not wrapped).
//   midi({ name, text, ppq, tempoUs, channels, notes })
//                         a Standard MIDI File, format 1: a first track for the tempo and the name, then one track for
//                         each channel that has notes, named, with its instrument and controllers at tick 0. Time is
//                         in seconds of the file as a player plays it: tick = seconds x ppq x 1e6 / tempoUs (960 ticks
//                         a quarter note at 120 a minute is 1,920 ticks a second, about half a millisecond).
//                           channels: [{ ch (0 to 15), name, program (0 to 127), bank (optional, 0 to 127),
//                                        cc: { controller number: value } }]
//                           notes:    [[start seconds, end seconds, ch, pitch, velocity]], any order.
//                         A note ends at least one tick after it starts (one shorter than a tick would otherwise be a note off
//                         before its note on, and stick). At one tick note offs come before note ons, so that a note that ends
//                         where the next of its pitch starts is not cut. A velocity under 1 is written as 1 (0 would be a
//                         note off).
// Nothing here reads or sends a file anywhere.
"use strict";

const SaveFiles = (() => {
  const ascii = (s) => Array.from(String(s), (c) => { const k = c.charCodeAt(0); return k >= 32 && k < 127 ? k : 63; });

  // ------------------------------------------------------------ WAV
  function wav(channels, rate) {
    const nch = channels.length, n = nch ? channels[0].length : 0;
    if (nch < 1 || nch > 8) throw new Error("a WAV file needs 1 to 8 channels");
    if (!channels.every((c) => c.length === n)) throw new Error("the channels are not all the same length");
    if (!(rate >= 1000 && rate <= 384000)) throw new Error(`a sample rate of ${rate} is not one a WAV file is given`);
    const bytes = n * nch * 2;
    if (bytes > 0xFFFFFFFF - 36) throw new Error("this sound is too long for a WAV file");
    const out = new Uint8Array(44 + bytes), dv = new DataView(out.buffer);
    const tag = (at, s) => { for (let i = 0; i < 4; i++) out[at + i] = s.charCodeAt(i); };
    tag(0, "RIFF"); dv.setUint32(4, 36 + bytes, true); tag(8, "WAVE"); tag(12, "fmt "); dv.setUint32(16, 16, true);
    dv.setUint16(20, 1, true); dv.setUint16(22, nch, true); dv.setUint32(24, rate, true); dv.setUint32(28, rate * nch * 2, true);
    dv.setUint16(32, nch * 2, true); dv.setUint16(34, 16, true); tag(36, "data"); dv.setUint32(40, bytes, true);
    let at = 44;
    for (let i = 0; i < n; i++) {
      for (let c = 0; c < nch; c++) {
        const x = Math.max(-1, Math.min(1, channels[c][i]));
        dv.setInt16(at, Math.round(x < 0 ? x * 32768 : x * 32767), true);
        at += 2;
      }
    }
    return out;
  }
  // (for the test) a WAV file's own header and samples
  function readWav(bytes) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), tag = (at) => String.fromCharCode(...bytes.subarray(at, at + 4));
    if (tag(0) !== "RIFF" || tag(8) !== "WAVE" || tag(12) !== "fmt ") throw new Error("not a WAV file");
    const format = dv.getUint16(20, true), nch = dv.getUint16(22, true), rate = dv.getUint32(24, true), bits = dv.getUint16(34, true);
    if (tag(36) !== "data") throw new Error("the data chunk is not where this reader looks");
    const size = dv.getUint32(40, true), n = size / (nch * 2);
    const channels = Array.from({ length: nch }, () => new Float32Array(n));
    for (let i = 0, at = 44; i < n; i++) for (let c = 0; c < nch; c++, at += 2) channels[c][i] = dv.getInt16(at, true) / 32768;
    return { format, nch, rate, bits, riffSize: dv.getUint32(4, true), dataSize: size, byteRate: dv.getUint32(28, true), blockAlign: dv.getUint16(32, true), channels };
  }

  // ------------------------------------------------------------ MIDI
  const vlq = (n) => { const b = [n & 0x7f]; while ((n = Math.floor(n / 128)) > 0) b.unshift((n & 0x7f) | 0x80); return b; };
  const be = (n, k) => Array.from({ length: k }, (_, i) => Math.floor(n / 2 ** (8 * (k - 1 - i))) & 0xff);
  const meta = (type, bytes) => [0xff, type, ...vlq(bytes.length), ...bytes];
  // A track chunk from [tick, order, bytes] events: the order decides at one tick (setup, note offs, note ons).
  function chunk(events) {
    events.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
    const body = [];
    let last = 0;
    for (const [t, , b] of events) { body.push(...vlq(t - last), ...b); last = t; }
    body.push(0, ...meta(0x2f, []));
    return [...ascii("MTrk"), ...be(body.length, 4), ...body];
  }
  function midi({ name = "", text = "", ppq = 960, tempoUs = 500000, channels = [], notes: given = [] }) {
    if (!(Number.isInteger(ppq) && ppq >= 24 && ppq <= 32767)) throw new Error("ticks to a quarter note: a whole number from 24 to 32767");
    if (!(Number.isInteger(tempoUs) && tempoUs >= 1 && tempoUs <= 0xffffff)) throw new Error("tempo: whole microseconds to a quarter note, up to 16777215");
    const tick = (s) => Math.max(0, Math.round(s * ppq * 1e6 / tempoUs));
    const byCh = new Map(channels.map((c) => [c.ch, []]));
    let notes = 0;
    for (const [start, end, ch, pitch, vel] of given) {
      if (!byCh.has(ch)) continue;                    // (a channel with no setup is not written)
      if (!(Number.isInteger(pitch) && pitch >= 0 && pitch <= 127)) throw new Error(`MIDI pitch ${pitch} is not 0 to 127`);
      const on = tick(start), off = Math.max(on + 1, tick(end));
      byCh.get(ch).push([on, 1, [0x90 | ch, pitch, Math.min(127, Math.max(1, Math.round(vel)))]], [off, 0, [0x80 | ch, pitch, 0]]);
      notes++;
    }
    const conductor = [[0, 0, meta(0x51, be(tempoUs, 3))], [0, 0, meta(0x58, [4, 2, 24, 8])]];
    if (name) conductor.push([0, 0, meta(0x03, ascii(name))]);
    if (text) conductor.push([0, 0, meta(0x01, ascii(text))]);
    const chunks = [chunk(conductor)];
    let tracks = 1;
    for (const c of channels) {
      const list = byCh.get(c.ch);
      if (!list.length) continue;                     // (a channel that plays nothing here has no track)
      if (!(Number.isInteger(c.ch) && c.ch >= 0 && c.ch <= 15)) throw new Error(`MIDI channel ${c.ch} is not 0 to 15`);
      const setup = [[0, -3, meta(0x03, ascii(c.name || `Channel ${c.ch + 1}`))]];
      if (c.bank !== undefined) setup.push([0, -2, [0xb0 | c.ch, 0, c.bank & 0x7f]]);
      setup.push([0, -1, [0xc0 | c.ch, c.program & 0x7f]]);
      Object.entries(c.cc || {}).forEach(([n, v], i) => setup.push([0, -1 + (i + 1) / 1000, [0xb0 | c.ch, +n & 0x7f, Math.min(127, Math.max(0, Math.round(v)))]]));
      chunks.push(chunk(setup.concat(list)));
      tracks++;
    }
    const head = [...ascii("MThd"), ...be(6, 4), ...be(1, 2), ...be(tracks, 2), ...be(ppq, 2)];
    const all = [head, ...chunks], out = new Uint8Array(all.reduce((s, a) => s + a.length, 0));
    let at = 0;
    for (const a of all) { out.set(a, at); at += a.length; }
    return { bytes: out, notes, tracks };
  }
  // (for the test) a Standard MIDI File read back: the header, the tempo, and each track's name and events, each with its
  // absolute tick and its time in seconds.
  function readMidi(bytes) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), tag = (at) => String.fromCharCode(...bytes.subarray(at, at + 4));
    if (tag(0) !== "MThd" || dv.getUint32(4) !== 6) throw new Error("not a Standard MIDI File");
    const format = dv.getUint16(8), ntrks = dv.getUint16(10), ppq = dv.getUint16(12);
    let at = 14, tempoUs = null;
    const tracks = [];
    for (let k = 0; k < ntrks; k++) {
      if (tag(at) !== "MTrk") throw new Error(`track ${k} does not start with MTrk`);
      const end = at + 8 + dv.getUint32(at + 4);
      at += 8;
      const t = { name: "", events: [], ended: false };
      let tk = 0, status = 0;
      const read = () => { let n = 0, b; do { b = bytes[at++]; n = n * 128 + (b & 0x7f); } while (b & 0x80); return n; };
      while (at < end) {
        tk += read();
        let b = bytes[at];
        if (b === 0xff) {
          const type = bytes[at + 1]; at += 2; const len = read(), data = bytes.subarray(at, at + len); at += len;
          if (type === 0x2f) t.ended = true;
          else if (type === 0x03) t.name = String.fromCharCode(...data);
          else if (type === 0x51 && tempoUs === null) tempoUs = (data[0] << 16) | (data[1] << 8) | data[2];
          t.events.push({ tick: tk, kind: "meta", type, data: Array.from(data) });
          continue;
        }
        if (b === 0xf0 || b === 0xf7) { at++; at += read(); continue; }
        if (b & 0x80) { status = b; at++; }                       // else: running status
        const hi = status & 0xf0, ch = status & 0x0f;
        if (hi === 0xc0 || hi === 0xd0) { t.events.push({ tick: tk, kind: hi === 0xc0 ? "program" : "pressure", ch, a: bytes[at++] }); continue; }
        const a = bytes[at++], c = bytes[at++];
        t.events.push({ tick: tk, kind: hi === 0x90 && c > 0 ? "on" : hi === 0x90 || hi === 0x80 ? "off" : hi === 0xb0 ? "cc" : "other", ch, a, b: c });
      }
      at = end;
      tracks.push(t);
    }
    const sec = (tick) => tick * (tempoUs || 500000) / (ppq * 1e6);
    for (const t of tracks) for (const e of t.events) e.seconds = sec(e.tick);
    return { format, ntrks, ppq, tempoUs, tracks, seconds: sec, bytesRead: at };
  }

  return { wav, readWav, midi, readMidi };
})();

if (typeof globalThis !== "undefined") globalThis.SaveFiles = SaveFiles;
