// browser_visond: save the loop as a video clip (Matt, 2026-12-08): the picture, and the notes' sound.
//
// What is saved: the plot area as on screen (video, lanes and their names, units, axes, color bar, the line), without
// the menu bar, the panels, the status line, readouts or the loop's own lines, at the screen's pixels (trimmed to even
// numbers, as H.264 needs). 30 frames a second; frame k stands for recording time a + k x speed / 30 in the loop
// [a, b), so the clip is (b - a) / speed long, at most 60 s. The sound is one pass of the loop as Play sounds it: the
// notes, instruments, volumes and limiter of Sound settings, and the recording's own sound only when Song is checked.
//
// How: each frame is drawn by the page's own drawing (visond_player.js pose: the picture holds still or scrolls as
// Play does), after any lane data it needs has arrived. The video frame under it is read from the video file itself,
// decoded in order, the one the video panel's own rule gives for that time (video_panel.js videoTime). The two are
// put together as they are stacked on screen and written as H.264 in MP4 (Mediabunny, vendor/), with the sound
// (rendered off line by visond_player.js renderSound) as AAC, or as Opus where the browser cannot make AAC (Firefox;
// Matt, 2026-12-08: "Use Opus"), held in memory and then saved by the browser to its downloads. Play stops, and the
// page takes no clicks or keys while saving. ?cliptest=1 checks it; ?cliptest=coded also reads the coded frame numbers
// of the made-up test video.
//
// Other drawing over the picture (addLayer; spiral_sound.js, the rotating waves' dot, wheel and key, Matt, 2026-12-11:
// "it's saving out without the lookup table & the dot"): each layer is given the frame's recording time, draws itself for
// it on a canvas of its own and says where that canvas goes ({ canvas, x, y, w, h }, stage CSS px); it is put over the
// frame after the lanes, as it is over the picture on screen.
"use strict";

const Clip = (() => {
  const FPS = 30, MAX_S = 60, SOUND_BITRATE = 192000;
  const LIB = "./vendor/mediabunny/mediabunny.min.mjs";
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let busy = false, button = null, cover = null, library = null;
  const lib = () => library || (library = import(LIB).catch((e) => { library = null; throw e; }));
  const layers = [];       // other drawing over the picture (see the header)
  const addLayer = (fn) => { layers.push(fn); };

  // The frames of the stretch [a, b) at `speed`: how many, and the recording time of frame k.
  function plan(a, b, speed) {
    const n = Math.ceil((b - a) * FPS / speed - 1e-6);
    return { n, seconds: n / FPS, time: (k) => a + k * speed / FPS };
  }
  // The session's short name, from its title: "browser_visond, Niell lab: blinks and gaze shifts" is niell_lab.
  const sessionName = () => String(VISOND.title || "").replace(/^browser_visond,\s*/i, "").split(":")[0].toLowerCase()
    .replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "clip";
  const fileName = (a, b, speed) => `${sessionName()}_${a.toFixed(3)}-${b.toFixed(3)}s_x${+speed.toFixed(3)}.mp4`;

  // ------------------------------------------------------------ one frame
  // Where the video's picture sits in its panel: the video element's own fit (object-fit: contain), in screen pixels.
  function videoRect(vw, vh) {
    const { dpr, sw, videoY, videoH } = layout, s = Math.min(sw / vw, videoH / vh);
    return { x: (sw - vw * s) / 2 * dpr, y: (videoY + (videoH - vh * s) / 2) * dpr, w: vw * s * dpr, h: vh * s * dpr };
  }
  // The page's canvases put together as they are stacked on screen, over the video's frame, on white.
  function composite(g, sample, rect, t) {
    const { dpr } = layout, px = (v) => Math.round(v * dpr);
    g.fillStyle = "#ffffff"; g.fillRect(0, 0, g.canvas.width, g.canvas.height);
    if (sample && rect) { g.imageSmoothingEnabled = true; g.imageSmoothingQuality = "high"; sample.draw(g, rect.x, rect.y, rect.w, rect.h); }
    if (!noUnits()) {            // the units: one cell is state.block screen pixels, shifted and cut as on screen
      const x = px(layout.x), y = px(layout.y), w = layout.W * state.block, h = layout.H * state.block, shift = px(Sonify.shiftCss);
      g.save(); g.beginPath(); g.rect(x, y, w - shift, h); g.clip();
      g.imageSmoothingEnabled = false;
      g.drawImage(document.getElementById("gl"), x - shift, y, w, h);
      g.restore();
    }
    g.drawImage(document.getElementById("overlay"), 0, 0);
    const lanes = Traces.canvas();
    if (lanes && layout.traceH) g.drawImage(lanes, 0, px(layout.traceY));
    for (const layer of layers) {
      const L = layer(t);
      if (L && L.canvas) { g.imageSmoothingEnabled = false; g.drawImage(L.canvas, px(L.x), px(L.y), px(L.w), px(L.h)); }
    }
  }
  // While saving, the plot keeps the size it had when Save clip was pressed: the menu bar can change height above it
  // (Play's button changes its word as Play stops, or as the instruments arrive) and the window can be resized.
  function holdSize(on) {
    const el = document.getElementById("stage");
    Object.assign(el.style, on ? { width: el.clientWidth + "px", height: el.clientHeight + "px", right: "auto", bottom: "auto" }
                               : { width: "", height: "", right: "", bottom: "" });
    computeLayout(); requestRender();
  }
  // The layout the frames are drawn in: if it still changes while saving (browser zoom, another display), the save stops.
  const layoutKey = () => [layout.dpr, layout.sw, layout.sh, layout.x, layout.y, layout.W, layout.H, layout.traceY, layout.traceH,
    layout.videoY, layout.videoH, layout.axisY].join();
  // The lanes drawn from pieces of a file ask for them as they draw, and draw again when they come: wait until none
  // is on its way. True if there was a wait.
  async function laneData() {
    let waited = false;
    for (let i = 0; Traces.pending(); i++) {
      if (i >= 3000) throw new Error("a lane's data did not arrive");
      waited = true; await sleep(10);
    }
    const why = Traces.failed();
    if (why) throw new Error(`a lane's data could not be loaded: ${why}`);
    return waited;
  }
  async function drawAt(t) {
    Sonify.pose(t);
    for (let again = 0; await laneData(); again++) {
      if (again >= 20) throw new Error("a lane's data kept being asked for again");
      Sonify.pose(t);          // draw what arrived (which may ask for more)
    }
  }

  // ------------------------------------------------------------ the file being written
  // A canvas of W x H and an H.264 MP4 in memory that takes the canvas's picture, a frame at a time. The encoder is
  // given the picture's bytes, not the canvas: handed a canvas that is on the graphics card (Chrome moves one there as
  // soon as a video frame or another such canvas is drawn on it), Chrome 156 on this Mac stretched a picture whose width
  // is not a multiple of 4 sideways by up to 2 pixels (found 2026-12-08; the self-test checks the file's pixels).
  // With sound ({ rate, channels } from renderSound, and codec "aac" or "opus") it has a sound track too, fed a second
  // at a time as the picture goes in. Both encoders put a short silent lead-in before the sound; the library marks it so
  // that players skip it.
  async function writer(MB, W, H, sound = null) {
    const canvas = document.createElement("canvas");
    canvas.width = W; canvas.height = H;
    const g = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
    const output = new MB.Output({ format: new MB.Mp4OutputFormat(), target: new MB.BufferTarget() });
    const source = new MB.VideoSampleSource({ codec: "avc", quality: MB.QUALITY_VERY_HIGH });
    output.addVideoTrack(source, { frameRate: FPS });
    let audio = null, sent = 0;
    if (sound) { audio = new MB.AudioBufferSource({ codec: sound.codec, bitrate: SOUND_BITRATE }); output.addAudioTrack(audio); }
    await output.start();
    const add = async (k) => {
      const s = new MB.VideoSample(g.getImageData(0, 0, W, H).data,
        { format: "RGBA", codedWidth: W, codedHeight: H, timestamp: k / FPS, duration: 1 / FPS });
      try { await source.add(s); } finally { s.close(); }
    };
    const addSound = async (seconds) => {            // the sound up to `seconds` into the clip
      if (!audio) return;
      const { rate, channels } = sound, n = channels[0].length;
      while (sent < n && sent < seconds * rate) {
        const m = Math.min(rate, n - sent), buf = new AudioBuffer({ numberOfChannels: channels.length, length: m, sampleRate: rate });
        channels.forEach((x, c) => buf.copyToChannel(x.subarray(sent, sent + m), c));
        await audio.add(buf);
        sent += m;
      }
    };
    return { canvas, g, output, add, addSound };
  }
  // The clip's sound format here: AAC where the browser can make it (Chrome, Edge), else Opus (Firefox), else null.
  async function soundCodec(MB) {
    if (typeof AudioEncoder === "undefined" || typeof OfflineAudioContext === "undefined") return null;
    for (const codec of ["aac", "opus"])
      if (await MB.canEncodeAudio(codec, { numberOfChannels: 2, sampleRate: 48000, bitrate: SOUND_BITRATE })) return codec;
    return null;
  }

  // ------------------------------------------------------------ the video file
  async function openVideo(MB) {
    const el = VideoPanel.element;
    for (let i = 0; el && el.readyState < 1 && !el.error && i < 3000; i++) await sleep(10);      // its size and length
    if (!el || el.error || el.readyState < 1) throw new Error("the video is not loaded");
    const input = new MB.Input({ formats: MB.ALL_FORMATS,
      source: new MB.UrlSource(VISOND.video.url, { getRetryDelay: (n) => (n < 3 ? 1 : null) }) });
    try {
      const track = await input.getPrimaryVideoTrack();
      if (!track) throw new Error("the video file has no picture in it");
      if (!(await track.canDecode())) throw new Error("this browser cannot decode the video file");
      return { input, el, first: await track.getFirstTimestamp(), sink: new MB.VideoSampleSink(track) };
    } catch (err) { input.dispose(); throw err; }
  }

  // ------------------------------------------------------------ while saving: no clicks, no keys
  const BLOCKED = ["keydown", "keyup", "keypress", "mousemove", "pointermove", "mousedown", "mouseup", "click", "dblclick", "contextmenu", "pointerdown",
    "wheel", "touchstart", "touchmove", "gesturestart", "gesturechange", "gestureend"];
  function swallow(e) {
    e.stopImmediatePropagation();
    if (!(e.type.startsWith("key") && (e.ctrlKey || e.metaKey))) e.preventDefault();    // (reload and the like still work)
  }
  function block(on) {
    for (const type of BLOCKED) {
      if (on) window.addEventListener(type, swallow, { capture: true, passive: false });
      else window.removeEventListener(type, swallow, { capture: true });
    }
    if (on) {
      cover = document.createElement("div");
      cover.id = "vsaving";
      Object.assign(cover.style, { position: "fixed", left: "0", top: "0", right: "0", bottom: "0", zIndex: "100", cursor: "progress" });
      document.body.appendChild(cover);
    } else if (cover) { cover.remove(); cover = null; }
  }

  // ------------------------------------------------------------ the clip
  // The clip of the loop as it stands, in memory: { buffer, name, frames, seconds, width, height, sound }, sound being
  // what its audio track was made from ({ rate, channels, notes, codec }), or null when this browser cannot make one. A reason
  // the clip cannot be made is an Error that says so. The view, the loop and the settings are as before when it
  // returns; Play has stopped. look(k, t, canvas, video's place), if given, sees each frame before it is encoded.
  async function make(look = null) {
    if (busy) throw new Error("a clip is being saved");
    const lp = Sonify.loop;
    if (!lp) throw new Error("make a loop first (Shift + drag): Save clip saves the loop");
    const speed = Sonify.speed, P = plan(lp.a, lp.b, speed);
    if (P.n > MAX_S * FPS) throw new Error(`a clip is at most ${MAX_S} s long: this loop at this speed would be ${P.seconds.toFixed(P.seconds < 61 ? 2 : 1)} s`);
    if (typeof VideoEncoder === "undefined") throw new Error("this browser cannot encode video");
    busy = true;
    holdSize(true);                  // before Play stops: its button's new word can move the menu bar
    Sonify.setSaving(true);
    block(true);
    Traces.retry();                  // what could not be loaded before is asked for again
    Sonify.say(`saving a clip of ${P.n} frames…`, 3600000);
    let video = null, output = null, done = false;
    try {
      const MB = await lib();
      if (VISOND.video) video = await openVideo(MB);
      VideoPanel.hold(true);
      if (!Sonify.poseStart()) throw new Error("the loop could not be drawn");
      const W = 2 * Math.floor(Math.round(layout.sw * layout.dpr) / 2), H = 2 * Math.floor(Math.round(layout.sh * layout.dpr) / 2);
      const key = layoutKey();        // taken with the size: every frame is drawn in this layout
      if (!(await MB.canEncodeVideo("avc", { width: W, height: H, quality: MB.QUALITY_VERY_HIGH, frameRate: FPS })))
        throw new Error(`this browser cannot encode H.264 video at ${W} × ${H}`);
      // the sound first: one pass of the loop as Play sounds it, as long as the picture
      let sound = null;
      const codec = await soundCodec(MB);
      if (codec) {
        Sonify.say("saving a clip: making its sound…", 3600000);
        sound = { ...(await Sonify.renderSound(lp.a, lp.b, speed, P.seconds)), codec };
        Sonify.say(`saving a clip of ${P.n} frames…`, 3600000);
      }
      const file = await writer(MB, W, H, sound), { canvas, g } = file;
      output = file.output;
      const rect = video && layout.videoH ? videoRect(video.el.videoWidth, video.el.videoHeight) : null;
      const times = Array.from({ length: P.n }, (_, k) => P.time(k));
      // the video's frames for the clip's frames, in order (before the file's first picture, that one, as the page
      // shows); without a video, nothing under the page
      const frames = video ? video.sink.samplesAtTimestamps(times.map((t) => Math.max(video.first, VideoPanel.videoTime(t)))) : times.map(() => null);
      let k = 0;
      for await (const sample of frames) {
        try {
          if (video && !sample) throw new Error(`the video file has no frame for ${times[k].toFixed(3)} s`);
          await drawAt(times[k]);
          if (layoutKey() !== key) throw new Error("the page's layout changed while saving (zoom, or another display)");
          composite(g, sample, rect, times[k]);
          if (look) await look(k, times[k], canvas, rect);
        } finally { if (sample) sample.close(); }
        await file.add(k);
        k++;
        await file.addSound(k / FPS);
      }
      if (k !== P.n) throw new Error(`${k} frames were drawn, ${P.n} were wanted`);
      await file.addSound(Infinity);
      await output.finalize();
      done = true;
      return { buffer: output.target.buffer, name: fileName(lp.a, lp.b, speed), frames: k, seconds: k / FPS, width: W, height: H, sound };
    } finally {
      try {
        if (output && !done) await output.cancel().catch(() => {});
        Sonify.poseEnd();
        VideoPanel.hold(false);
        if (video) video.input.dispose();
      } finally {                      // whatever happens above, the page is given back
        holdSize(false);
        block(false);
        Sonify.setSaving(false);
        busy = false;
        Sonify.say("", 0);
      }
    }
  }

  function download(buffer, name) {
    const url = URL.createObjectURL(new Blob([buffer], { type: "video/mp4" })), a = document.createElement("a");
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  async function save() {
    if (busy) return;
    try {
      const c = await make();
      download(c.buffer, c.name);
      const heard = !c.sound ? "" : c.sound.song ? ", with sound, the recording's own included" : ", with sound";
      const left = c.sound ? "" : "; no sound: this browser cannot make AAC or Opus sound";
      Sonify.say(`clip saved to the browser's downloads: ${c.name} (${c.seconds.toFixed(1)} s, ${c.width} × ${c.height}${heard})${left}`, 10000);
    } catch (err) {
      console.error("clip:", err);
      Sonify.say(`clip not saved: ${err.message}`, 10000);
    }
  }

  function setup() {
    const play = document.getElementById("sonify");
    if (!play || button) return;
    button = document.createElement("button");
    button.id = "vclip"; button.textContent = "Save clip";
    button.title = `Save the loop (Shift + drag) as a video file: the plot as Play shows it, with the sound Play makes, at the Speed chosen. At most ${MAX_S} s.`;
    // in a narrow window (a phone) it is behind View, so that layout is as before; a page of lanes only has no View
    // button there (visond_mode.js applyLanesOnly), so there it stays in the bar
    button.className = VISOND.raster === false ? "" : "vmore";
    button.addEventListener("click", () => { button.blur(); save(); });
    play.after(button);
  }

  // ------------------------------------------------------------ self-test (?cliptest=1, ?cliptest=coded)
  // Makes clips in memory (nothing is downloaded or heard), reads them back with the same library, and compares what
  // is in the file with the page. coded: the video is tools/make_test_video.py's, whose left strip codes each frame.
  async function test(mode) {
    const checks = [];
    const check = (name, pass, detail) => checks.push({ name, pass: !!pass, detail });
    const result = (error) => ({ passed: checks.filter((c) => c.pass).length, total: checks.length, checks, ...(error ? { error } : {}) });
    if (!VISOND) return result("not a ViSoND session");
    if (typeof VideoEncoder === "undefined") return result("this browser has no video encoder");
    const MB = await lib();
    const cfg = Sonify.debug.cfg;
    const was = { view: [state.t0, state.t1], loop: Sonify.loop, speed: cfg.speed };
    const show = (t0, t1) => { state.t0 = t0; state.t1 = t1; clampView(); computeLayout(); render(); };
    const px = (v) => Math.round(v * layout.dpr);
    const refusal = async () => { try { await make(); return ""; } catch (err) { return err.message; } };
    // a clip read back: its frames' times and size; each(k, canvas) sees each decoded frame
    const read = async (buffer, each) => {
      const input = new MB.Input({ formats: MB.ALL_FORMATS, source: new MB.BufferSource(buffer) });
      const track = await input.getPrimaryVideoTrack();
      const out = { codec: await track.getCodec(), width: await track.getDisplayWidth(), height: await track.getDisplayHeight(),
                    duration: await track.computeDuration(), times: [] };        // the picture's (the sound ends a little after)
      const c = document.createElement("canvas"); c.width = out.width; c.height = out.height;
      const g = c.getContext("2d", { willReadFrequently: true });
      let k = 0;
      for await (const s of new MB.VideoSampleSink(track).samples()) {
        out.times.push(s.timestamp);
        if (each) { s.draw(g, 0, 0, out.width, out.height); each(k, g); }
        s.close(); k++;
      }
      input.dispose();
      return out;
    };
    // the sound of a clip as a player gets it (from time 0, the encoder's lead-in left out), each channel; null if none
    const readSound = async (buffer) => {
      const input = new MB.Input({ formats: MB.ALL_FORMATS, source: new MB.BufferSource(buffer) });
      const track = await input.getPrimaryAudioTrack();
      if (!track) { input.dispose(); return null; }
      const info = { codec: await track.getCodec(), rate: await track.getSampleRate(), channels: await track.getNumberOfChannels(),
                     duration: await track.computeDuration() };
      const parts = [];
      for await (const s of new MB.AudioSampleSink(track).samples()) {
        const planes = Array.from({ length: info.channels }, (_, c) => {
          const x = new Float32Array(s.numberOfFrames);
          s.copyTo(x, { planeIndex: c, format: "f32-planar" });
          return x;
        });
        parts.push([Math.round(s.timestamp * info.rate), planes]);
        s.close();
      }
      input.dispose();
      const end = parts.reduce((m, [at, p]) => Math.max(m, at + p[0].length), 0);
      const all = Array.from({ length: info.channels }, () => new Float32Array(end));
      for (const [at, p] of parts) p.forEach((x, c) => { for (let i = 0; i < x.length; i++) if (at + i >= 0) all[c][at + i] = x[i]; });
      return { ...info, samples: all[0], all };
    };
    // the sound format a clip should have here, asked of the browser itself (not of soundCodec): AAC, else Opus
    const wanted = async () => {
      if (typeof AudioEncoder === "undefined") return null;
      for (const [name, codec] of [["aac", "mp4a.40.2"], ["opus", "opus"]])
        if ((await AudioEncoder.isConfigSupported({ codec, sampleRate: 48000, numberOfChannels: 2, bitrate: 192000 })).supported) return name;
      return null;
    };
    // the dark runs in a row of pixels: their centers (weighted by darkness) and widths
    const darkRuns = (d) => {
      const runs = [];
      let cur = null;
      for (let i = 0; i < d.length / 4; i++) {
        const dark = 255 - (d[4 * i] + d[4 * i + 1] + d[4 * i + 2]) / 3;
        if (dark > 55) { if (!cur) { cur = { sum: 0, w: 0, n: 0 }; runs.push(cur); } cur.sum += dark * (i + 0.5); cur.w += dark; cur.n++; }
        else cur = null;
      }
      return runs.map((r) => ({ x: r.sum / r.w, n: r.n }));
    };
    const meanDiff = (a, b, step = 4) => {          // mean absolute difference of two RGBA pictures, a pixel in `step`
      let s = 0, n = 0;
      for (let i = 0; i < a.length; i += 4 * step) { s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); n += 3; }
      return s / n;
    };
    // a clip of the loop made and read back, with what each frame was drawn from, the line found in each decoded
    // frame, and the pointer's line, the loop's lines and its bar looked for
    const examine = async (probe = {}) => {
      const frames = [], keep = new Map();
      let headY = 0, gapY = 0, lane = null, rect = null, plot = null;
      const made = await make(async (k, t, canvas, r) => {
        rect = r;
        if (k === 0) {
          plot = [2 * Math.floor(px(layout.sw) / 2), 2 * Math.floor(px(layout.sh) / 2)];
          lane = Traces.debug.lanes;
          const between = lane.length > 1 ? px(layout.traceY + lane[0].R.y + lane[0].R.h + 3) : null;
          headY = noUnits() ? between : px(layout.traceY + layout.traceH + 1.5);
          gapY = between === null ? headY : between;
        }
        frames.push({ t, t0: state.t0, t1: state.t1, shift: Sonify.shiftCss, pending: Traces.pending(), still: Sonify.loop.b - Sonify.loop.a <= (state.t1 - state.t0) * (1 + 1e-9) });
        if (probe.keep && probe.keep(k)) keep.set(k, canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data);
        if (probe.during) probe.during(k);
      });
      const x0 = px(layout.x) - 4, x1 = px(layout.x + layout.w) + 4, decoded = new Map(), codes = [];
      const info = await read(made.buffer, (k, g) => {
        const f = frames[k];
        f.head = darkRuns(g.getImageData(x0, headY, x1 - x0, 1).data).map((r) => ({ x: r.x + x0, n: r.n }));
        f.gap = g.getImageData(x0, gapY, x1 - x0, 1).data;
        f.bar = g.getImageData(x0, px(layout.axisY) + 2, x1 - x0, 1).data;
        if (keep.has(k)) decoded.set(k, g.getImageData(0, 0, g.canvas.width, g.canvas.height).data);
        if (mode === "coded" && rect) {       // the made-up video's strip, 32 of its 640 columns in, half way down
          const d = g.getImageData(Math.round(rect.x + rect.w * 32 / 640) - 1, Math.round(rect.y + rect.h / 2) - 1, 3, 3).data;
          let r = 0; for (let i = 0; i < d.length; i += 4) r += d[i];
          codes.push(r / 9 * 219 / 255 / 4);
        }
      });
      return { made, info, frames, keep, decoded, codes, x0, rect, plot };
    };
    // the checks that read the page after a clip assume its size has not changed meanwhile
    const sizeNow = () => [window.innerWidth, window.innerHeight, document.getElementById("stage").clientHeight, window.devicePixelRatio].join(" ");
    const size0 = sizeNow();
    // the line in every decoded frame, against where the picture draws that frame's time
    const lineCheck = (E, tol) => {
      let bad = 0, worst = 0, first = null;
      for (const f of E.frames) {
        const want = (layout.x + (f.t - f.t0) / (f.t1 - f.t0) * layout.w - f.shift) * layout.dpr;
        const off = f.head.length === 1 && f.head[0].n <= 5 ? Math.abs(f.head[0].x - want) : Infinity;
        if (off > tol) { bad++; if (!first) first = { t: f.t, want, found: f.head }; } else worst = Math.max(worst, off);
      }
      return { bad, worstPx: +worst.toFixed(2), frames: E.frames.length, first };
    };

    try {
      const videoAt = (t) => {                  // the video time of the frame for recording time t (the panel's rule)
        const f = VISOND.video.fps, d = VideoPanel.element.duration;
        return Math.min(Math.max(0, (Math.floor((t - (VISOND.video.offset_s || 0)) * f + 1e-6) + 0.5) / f), (Number.isFinite(d) ? d : Infinity) - 0.5 / f);
      };
      // 0. the button can be reached in this window: shown, or behind a View button that is shown
      {
        const view = document.getElementById("vviewbtn"), seen = (el) => !!el && el.isConnected && getComputedStyle(el).display !== "none";
        const afterPlay = !!button && button.isConnected && !!button.previousElementSibling && button.previousElementSibling.id === "sonify";
        check("the Save clip button is next to Play and can be reached: shown, or behind View with the View button shown",
              afterPlay && (seen(button) || (button.classList.contains("vmore") && seen(view))),
              { width: window.innerWidth, nextToPlay: afterPlay, button: seen(button), view: seen(view), behindView: !!button && button.classList.contains("vmore") });
      }
      // 1. frames and name
      {
        const a = plan(600, 601.5, 0.2), b = plan(0, 0.1, 1 / 3), c = plan(10, 11, 2), d = plan(5, 5.001, 2);
        check("plan: frame k stands for start + k x speed / 30, and the clip is (window / speed) long, to within a frame",
              a.n === 225 && a.seconds === 7.5 && Math.abs(a.time(224) - (600 + 224 * 0.2 / 30)) < 1e-9 && a.time(224) < 601.5 &&
              b.n === 9 && c.n === 15 && d.n === 1, { a: a.n, b: b.n, c: c.n, d: d.n });
        check("name: the session's short name, the window in seconds, the speed",
              fileName(600, 601.5, 0.2) === `${sessionName()}_600.000-601.500s_x0.2.mp4` && /^[a-z0-9_]+$/.test(sessionName()) &&
              fileName(1, 2, 1 / 3).endsWith("_1.000-2.000s_x0.333.mp4"), { name: fileName(600, 601.5, 0.2) });
      }
      // the file keeps every pixel where it was, at sizes whose width is not a multiple of 4: thin lines made up here,
      // drawn onto the writer's canvas from another canvas, as a clip's layers are
      {
        const off = [];
        for (const [W, H] of [[730, 600], [1366, 590]]) {
          const xs = [37, Math.round(W / 2), W - 40], file = await writer(MB, W, H);
          const layer = document.createElement("canvas"); layer.width = W; layer.height = H;
          const lg = layer.getContext("2d");
          lg.fillStyle = "#000"; for (const x of xs) lg.fillRect(x, 0, 3, H);
          for (let k = 0; k < 3; k++) {
            file.g.fillStyle = "#fff"; file.g.fillRect(0, 0, W, H); file.g.drawImage(layer, 0, 0);
            await file.add(k);
          }
          await file.output.finalize();
          await read(file.output.target.buffer, (k, g) => {
            if (k !== 2) return;
            const runs = darkRuns(g.getImageData(0, H - 50, W, 1).data);
            off.push({ W, off: xs.map((x, i) => (runs.length === xs.length ? +(runs[i].x - (x + 1.5)).toFixed(2) : null)) });
          });
        }
        check("the file keeps every pixel in its place: 3 pixel lines at known places, in frames 730 and 1366 pixels wide, come back within a quarter pixel",
              off.length === 2 && off.every((o) => o.off.every((d) => d !== null && Math.abs(d) <= 0.25)), off);
      }
      // a stretch to save: around a blink where the session has blinks, in the video's own span when there is one
      const end = Math.min(TE, VISOND.video && VISOND.video.duration_s ? VISOND.video.duration_s : TE);
      const blinks = ((VISOND.events || []).find((e) => e.key === "blink") || {}).times_s || [];
      const mid = blinks.find((t) => t > Math.min(600, TS + 0.3 * (end - TS)) && t < end - 2) ?? TS + 0.3 * (end - TS);
      // 2. refusals change nothing
      {
        Sonify.clearLoop(); show(mid - 1, mid + 1);
        const none = await refusal();
        cfg.speed = 0.1; Sonify.setLoop(mid - 3.5, mid + 3.5);
        const before = [state.t0, state.t1].join(), long = await refusal();
        cfg.speed = 1; Sonify.setLoop(mid - 30, mid + 30.015);
        const before2 = [state.t0, state.t1].join(), justOver = await refusal();
        check("no loop, or a clip over 60 s (70 s, and just over): refused with the reason, and nothing changes",
              /loop/.test(none) && /at most 60 s/.test(long) && /70\.0 s/.test(long) && /60\.03 s/.test(justOver) && [state.t0, state.t1].join() === before2 &&
              before === [state.t0, state.t1].join() && !Sonify.playing && !document.getElementById("vsaving"), { none, long, justOver });
      }
      // 3. a loop that fits in the view, at 1/5 speed
      cfg.speed = 0.2; show(mid - 0.6, mid + 0.6); Sonify.setLoop(mid - 0.4, mid + 0.35); render();
      const view0 = [state.t0, state.t1], loop0 = { ...Sonify.loop };
      // what each frame should be is worked out here, not by the code under test
      const P = { n: Math.ceil((loop0.b - loop0.a) * 30 / 0.2 - 1e-6), time: (k) => loop0.a + k * 0.2 / 30 };
      // a pointer left over the lanes: its line and readout must not be in the clip
      const lanesCv = Traces.canvas(), hoverX = layout.x + 0.9 * layout.w;
      if (lanesCv && layout.traceH) { const r = lanesCv.getBoundingClientRect(); lanesCv.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: r.left + hoverX, clientY: r.top + 5 })); }
      // a readout pinned to a cell before saving must not be in the clip
      pinned = { x: layout.x + layout.w / 2, y: layout.y + layout.h / 2, key: viewKey() };
      const tried = {};
      const picks = [0.05, 0.2, 0.35, 0.5, 0.65, 0.8, 0.95].map((f) => Math.floor(f * (P.n - 1)));    // frames the video is checked on
      const keepSet = new Set([0, Math.floor(P.n / 2), P.n - 1]);
      const E = await examine({
        keep: (k) => keepSet.has(k) || picks.includes(k),
        during: (k) => {                          // while saving: a key, the wheel and a press do nothing
          if (k === 0) tried.pinned = pinned !== null;
          if (k !== 2) return;
          const stage = document.getElementById("stage"), r = stage.getBoundingClientRect(), t0 = state.t0;
          const at = { clientX: r.left + layout.x + layout.w / 2, clientY: r.top + layout.y + 5, bubbles: true, cancelable: true };
          document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
          stage.dispatchEvent(new WheelEvent("wheel", { ...at, deltaY: -300 }));
          stage.dispatchEvent(new MouseEvent("mousedown", { ...at, button: 0, shiftKey: true }));
          window.dispatchEvent(new MouseEvent("mouseup", { ...at, button: 0, shiftKey: true }));
          const top = document.elementFromPoint(at.clientX, at.clientY);
          Object.assign(tried, { moved: state.t0 !== t0, loop: Sonify.loop && Sonify.loop.a === loop0.a && Sonify.loop.b === loop0.b,
                                 cover: !!document.getElementById("vsaving"), pointerOnCover: !!top && top.id === "vsaving" });
        },
      });
      const [wantW, wantH] = E.plot;
      check(`file: H.264, ${P.n} frames at 30 a second, as long as window / speed to within a frame, the plot area's pixels trimmed to even`,
            E.info.codec === "avc" && E.info.times.length === P.n && E.info.times.every((t, k) => Math.abs(t - k / FPS) < 1e-4) &&
            Math.abs(E.info.duration - (loop0.b - loop0.a) / 0.2) <= 1 / FPS + 1e-4 && E.info.width === wantW && E.info.height === wantH,
            { codec: E.info.codec, frames: E.info.times.length, wantFrames: P.n, duration: E.info.duration, size: [E.info.width, E.info.height], wantSize: [wantW, wantH], bytes: E.made.buffer.byteLength });
      check("frames: as many as window / speed x 30, each drawn for its own time, and the picture held still",
            E.frames.length === P.n && E.frames.every((f, k) => Math.abs(f.t - P.time(k)) < 1e-9 && f.still), { frames: E.frames.length, wanted: P.n });
      {
        const L = lineCheck(E, 1.0);
        const moved = E.frames[E.frames.length - 1].head[0] && E.frames[0].head[0] ? E.frames[E.frames.length - 1].head[0].x - E.frames[0].head[0].x : 0;
        check("the line: in every saved frame it stands where the picture draws that frame's time (within a screen pixel), and the picture holds still",
              L.bad === 0 && moved > 0.5 * layout.w * layout.dpr * (loop0.b - loop0.a) / (view0[1] - view0[0]) && E.frames.every((f) => f.t0 === E.frames[0].t0 && f.shift === 0), { ...L, movedPx: Math.round(moved) });
      }
      {
        // (the file keeps colour once for every 2 x 2 pixels, and a browser's own conversion back can be a few levels
        // off in strong colours, so the video's area is judged on brightness)
        const diffs = [...keepSet].map((k) => +meanDiff(E.keep.get(k), E.decoded.get(k)).toFixed(2));
        const luma = E.rect ? [...E.keep.keys()].map((k) => {
          const a = E.keep.get(k), b = E.decoded.get(k), W = E.info.width, rc = E.rect;
          let s = 0, n = 0;
          for (let y = Math.ceil(rc.y) + 2; y < Math.floor(rc.y + rc.h) - 2; y++)
            for (let x = Math.ceil(rc.x) + 2; x < Math.floor(rc.x + rc.w) - 2; x++) {
              const i = 4 * (y * W + x);
              s += Math.abs(0.2126 * (a[i] - b[i]) + 0.7152 * (a[i + 1] - b[i + 1]) + 0.0722 * (a[i + 2] - b[i + 2])); n++;
            }
          return +(s / n).toFixed(2);
        }) : [];
        check("the file holds what was drawn for it: whole frames differ from what was encoded by less than 4 levels of 255 on average, and the video's area by less than 4 in brightness",
              diffs.every((d) => d < 4) && luma.every((d) => d < 4), { meanDifference: diffs, videoBrightness: luma });
      }
      {
        // the loop's own lines and bar, and the pointer's line, are looked for where they would be
        const blue = (d, i) => i >= 0 && 4 * i + 2 < d.length && d[4 * i + 2] > d[4 * i] + 50 && d[4 * i + 2] > 120;
        const gray = (d, i) => i >= 0 && 4 * i + 2 < d.length && 255 - (d[4 * i] + d[4 * i + 1] + d[4 * i + 2]) / 3 > 30;
        const at = (t, f) => px(layout.x + (t - f.t0) / (f.t1 - f.t0) * layout.w - f.shift) - E.x0;
        let lines = 0, bar = 0, pointer = 0, pointerLooked = 0;
        for (const f of E.frames) {
          const head = f.head.length ? f.head[0].x - E.x0 : -99;
          for (const t of [loop0.a, loop0.b]) for (const i of [at(t, f) - 1, at(t, f), at(t, f) + 1]) if (Math.abs(i - head) > 3 && blue(f.gap, i)) lines++;
          for (let i = at(loop0.a, f) + 4; i < at(loop0.b, f) - 4; i += 9) if (blue(f.bar, i)) bar++;
          const h = px(hoverX) - E.x0;
          if (Math.abs(h - head) > 4) { pointerLooked++; for (const i of [h - 1, h, h + 1]) if (gray(f.gap, i)) pointer++; }
        }
        check("not in the clip: the loop's lines and its bar, and the line of a pointer left over the lanes",
              lines === 0 && bar === 0 && pointer === 0 && pointerLooked > 0, { loopLinePixels: lines, barPixels: bar, pointerPixels: pointer, framesLooked: pointerLooked });
        if (lanesCv) lanesCv.dispatchEvent(new MouseEvent("mouseleave"));
      }
      check("while saving: the page takes no key, wheel or press, a cover takes the pointer, the loop stays and no pinned readout is drawn",
            tried.cover && tried.pointerOnCover && !tried.moved && tried.loop && tried.pinned === false, tried);
      check("after saving: the view, the loop and the speed are as before, nothing is left over the page",
            Math.abs(state.t0 - view0[0]) < 1e-12 && Math.abs(state.t1 - view0[1]) < 1e-12 && Sonify.loop.a === loop0.a && Sonify.loop.b === loop0.b &&
            cfg.speed === 0.2 && !Sonify.posing && !Sonify.playing && !document.getElementById("vsaving") && Sonify.headX === null,
            { view: [state.t0, state.t1], was: view0 });
      // 4. the video
      if (mode === "coded" && VISOND.video) {
        const fps = VISOND.video.fps, circ = (a, b) => { const d = Math.abs(a - b) % 50; return Math.min(d, 50 - d); };
        let bad = 0, worst = 0, first = null;
        E.frames.forEach((f, k) => {
          const want = Math.floor((P.time(k) - (VISOND.video.offset_s || 0)) * fps + 1e-6) % 50, d = circ(E.codes[k], want);
          worst = Math.max(worst, d); if (!(d <= 0.6)) { bad++; if (!first) first = { k, t: f.t, want, got: +E.codes[k].toFixed(2) }; }
        });
        check(`the made-up video's coded strip: all ${E.frames.length} saved frames hold the video frame the panel's rule gives for their time`,
              E.codes.length === E.frames.length && bad === 0, { bad, worstCodeDifference: +worst.toFixed(2), first });
      }
      if (VISOND.video && E.rect) {
        // what went into the file against the video element's own picture at that time and at the frames on either
        // side, each drawn where and how the clip draws the video; inside the picture, a margin of 2 pixels left out
        const el = VideoPanel.element, fps = VISOND.video.fps, rc = E.rect, W = E.info.width;
        const x = Math.ceil(rc.x) + 2, y = Math.ceil(rc.y) + 2, w = Math.floor(rc.x + rc.w) - 2 - x, h = Math.floor(rc.y + rc.h) - 2 - y;
        const c = document.createElement("canvas"); c.width = E.info.width; c.height = E.info.height;
        const g = c.getContext("2d", { willReadFrequently: true });
        const elementAt = async (vt) => {
          if (Math.abs(el.currentTime - vt) > 1e-4) {
            await new Promise((r) => { const done = () => { el.removeEventListener("seeked", done); r(); }; el.addEventListener("seeked", done); setTimeout(done, 5000); el.currentTime = vt; });
          }
          await sleep(40);
          g.imageSmoothingEnabled = true; g.imageSmoothingQuality = "high";
          g.drawImage(el, rc.x, rc.y, rc.w, rc.h);
          return g.getImageData(x, y, w, h).data;
        };
        VideoPanel.hold(true);
        const rows = [];
        for (const k of picks) {
          const vt = videoAt(P.time(k));
          const before = await elementAt(vt - 1 / fps), here = await elementAt(vt), after = await elementAt(vt + 1 / fps);
          const full = E.keep.get(k), mine = new Uint8ClampedArray(w * h * 4);
          for (let r = 0; r < h; r++) mine.set(full.subarray(4 * ((y + r) * W + x), 4 * ((y + r) * W + x + w)), 4 * r * w);
          // for each neighbor: where it differs from this frame, the clip must side with this one (a neighbor that is
          // the same picture, as a repeated video frame is, says nothing either way)
          const sides = [before, after].map((side) => {
            let n = 0, dh = 0, ds = 0;
            for (let i = 0; i < here.length; i += 4) {
              if (Math.abs(here[i + 1] - side[i + 1]) <= 4) continue;
              n++; dh += Math.abs(mine[i + 1] - here[i + 1]); ds += Math.abs(mine[i + 1] - side[i + 1]);
            }
            return { n, here: n ? +(dh / n).toFixed(1) : null, side: n ? +(ds / n).toFixed(1) : null };
          });
          rows.push({ k, whole: +meanDiff(mine, here, 1).toFixed(2), before: sides[0], after: sides[1] });
        }
        VideoPanel.hold(false);
        const told = rows.map((r) => [r.before, r.after].filter((s) => s.n >= 50)).filter((s) => s.length);
        check("the video that went into the saved frames is the panel's: over the whole picture within 4 levels of 255 on average, and where it changes from one video frame to the next, nearer this time's frame than the neighbor",
              rows.every((r) => r.whole < 4) && told.length >= 3 && told.every((s) => s.every((q) => q.here < q.side)), rows);
      }
      // 5. the same window again
      {
        const E2 = await examine({ keep: (k) => keepSet.has(k) });
        const diffs = [...keepSet].map((k) => +meanDiff(E.decoded.get(k), E2.decoded.get(k)).toFixed(2));
        const sound = !E.made.sound ? !E2.made.sound : !!E2.made.sound && E.made.sound.notes === E2.made.sound.notes &&
          E.made.sound.channels.every((x, c) => x.length === E2.made.sound.channels[c].length && x.every((v, i) => v === E2.made.sound.channels[c][i]));
        check("saved twice: the same number of frames at the same times, the same pictures, and the same sound",
              E2.info.times.length === E.info.times.length && E2.info.times.every((t, k) => t === E.info.times[k]) &&
              E2.info.width === E.info.width && E2.info.height === E.info.height && diffs.every((d) => d < 1) && sound,
              { meanDifference: diffs, soundSame: sound, notes: E.made.sound && E.made.sound.notes });
      }
      // 6. a loop longer than the view: the picture scrolls, as Play does
      {
        cfg.speed = 1; show(mid - 0.25, mid + 0.25); Sonify.setLoop(mid - 0.5, mid + 0.7); render();
        // a pointer moving over the plot meanwhile must not leave the video panel on its time afterwards
        const move = (k) => {
          if (k !== 2) return;
          const r = document.getElementById("stage").getBoundingClientRect();
          window.dispatchEvent(new MouseEvent("mousemove", { clientX: r.left + layout.x + 0.8 * layout.w, clientY: r.top + layout.axisY - 5, bubbles: true }));
        };
        const v0 = [state.t0, state.t1], S = await examine({ during: move });
        const panelT = VideoPanel.active ? VideoPanel.debug.hoverT : null;
        const L = lineCheck(S, 1.6), moved = S.frames[S.frames.length - 1].t0 - S.frames[0].t0;
        const middle = S.frames.every((f) => Math.abs((f.head[0] ? f.head[0].x : -1) - px(layout.x + layout.w / 2)) < 0.03 * layout.w * layout.dpr || f.t0 <= TS + 1e-9);
        check("a loop longer than the view: the picture scrolls under the line at mid view, the line at its time in every frame, and the view is put back",
              L.bad === 0 && S.frames.every((f) => !f.still) && Math.abs(moved - (1.2 - 1 / 30)) < 0.01 && middle &&
              Math.abs(state.t0 - v0[0]) < 1e-12 && Math.abs(state.t1 - v0[1]) < 1e-12 && S.info.times.length === 36 && panelT === null,
              { ...L, movedS: +moved.toFixed(4), frames: S.info.times.length, atMidView: middle, panelLeftOnPointer: panelT });
      }
      // 7. the button: a file is handed to the browser under its name (caught here, so nothing is saved)
      {
        cfg.speed = 1; show(mid - 0.6, mid + 0.6); Sonify.setLoop(mid - 0.1, mid + 0.1);
        let got = null;
        HTMLAnchorElement.prototype.click = function () { got = { name: this.download, href: this.href }; };
        try {
          button.click();
          for (let i = 0; i < 3000 && (busy || !got); i++) await sleep(10);
          const blob = got ? await (await fetch(got.href)).blob() : null;
          const sounds = await wanted();
          check("the button: saves one MP4 under the name made for the window, and says in the status line that it did, with its sound or why not",
                got && got.name === fileName(Sonify.loop.a, Sonify.loop.b, 1) && blob && blob.size > 1000 && blob.type === "video/mp4" && /clip saved/.test(Sonify.status()) &&
                (sounds ? /with sound/ : /no sound: this browser cannot make AAC or Opus sound/).test(Sonify.status()),
                { name: got && got.name, bytes: blob && blob.size, status: Sonify.status(), sounds });
          if (VISOND.audio && sounds) {          // a page with the recording's own sound: the status line says when it is in
            const was = cfg.songOn;
            const said = [];
            try {
              for (const checked of [true, false]) {
                cfg.songOn = checked; got = null;
                button.click();
                for (let i = 0; i < 3000 && (busy || !got); i++) await sleep(10);
                said.push(!!got && /clip saved/.test(Sonify.status()) && /the recording's own included/.test(Sonify.status()));
              }
              check("the status line says that the recording's own sound is in the clip when Song is checked, and not when it is not",
                    said[0] === true && said[1] === false, { said, status: Sonify.status() });
            } finally { cfg.songOn = was; }
          }
        } finally { delete HTMLAnchorElement.prototype.click; }
      }
      // 8. the menu bar changing height while saving (Play's button changes its word), as the page's own watcher sees it
      {
        cfg.speed = 1; show(mid - 0.6, mid + 0.6); Sonify.setLoop(mid - 0.2, mid + 0.2);
        const bar = document.getElementById("bar"), pad = document.createElement("div");
        pad.style.cssText = "width:100%;height:40px;flex:none";
        const settle = async () => { await Promise.race([new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))), sleep(500)]); await sleep(60); };
        const stageH = () => document.getElementById("stage").clientHeight;
        const h0 = stageH(), want = 2 * Math.floor(px(layout.sh) / 2), sizes = new Set();
        let made = null, why = "";
        try {
          made = await make(async (k) => {
            if (k === 2) { bar.appendChild(pad); await settle(); }
            sizes.add([layout.sw, layout.sh, layout.H].join(" "));
          });
        } catch (err) { why = err.message; }
        const during = [...sizes];
        pad.remove(); await settle();
        check("a menu bar that changes height while saving leaves the plot's size and the clip as they were, and the page follows the window again after",
              !why && made && made.height === want && during.length === 1 && stageH() === h0 && !document.getElementById("stage").style.height,
              { why, sizesDuring: during, saved: made && made.height, wanted: want, stageBefore: h0, stageAfter: stageH() });
      }
      // 9. a lane drawn from pieces of a file (the audio's samples): one failed request does not stop every later clip
      const blocks = Traces.debug.list.find((t) => t.blocks);
      if (blocks) {
        const R = blocks.raw, url = R.url, pieces = R.pieces;
        cfg.speed = 1; show(mid - 0.6, mid + 0.6); Sonify.setLoop(mid - 0.2, mid + 0.2);
        R.failed = "made up: one request failed";
        const after = await refusal();
        R.cache.clear(); R.failed = null; R.url = "no-such-samples.i16"; R.pieces = null;
        const cannot = await refusal();
        R.url = url; R.pieces = pieces; R.cache.clear(); R.failed = null;
        const again = await refusal();
        check("samples that failed to load once are asked for again by the next clip; samples that cannot load stop the clip that needs them, and say why",
              after === "" && /could not be loaded/.test(cannot) && again === "", { after, cannot, again });
      }
      // 10 and on: from the third review (2026-12-08), which planted faults in copies and found these gaps. Frames
      // against the page as the DOM lays it out, the line over every layer, colors, lane data, failures and after.
      {
        const dark = (d, i) => 255 - (d[i] + d[i + 1] + d[i + 2]) / 3;
        const off = (a, b, i) => Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 45;
        const stage = document.getElementById("stage");
        // the page's own layers where the DOM puts them (not from `layout`, which the clip draws from), video left out
        const fromDom = (W, H) => {
          const c = document.createElement("canvas"); c.width = W; c.height = H;
          const g = c.getContext("2d", { willReadFrequently: true }), s = stage.getBoundingClientRect(), dpr = window.devicePixelRatio;
          g.fillStyle = "#fff"; g.fillRect(0, 0, W, H);
          for (const el of [document.getElementById("gl"), document.getElementById("overlay"), Traces.canvas()]) {
            if (!el || getComputedStyle(el).display === "none") continue;
            const r = el.getBoundingClientRect(), x = (r.left - s.left) * dpr, y = (r.top - s.top) * dpr, w = r.width * dpr, h = r.height * dpr;
            const inset = /inset\(([^)]*)\)/.exec(el.style.clipPath || ""), cut = inset ? parseFloat(inset[1].trim().split(/\s+/)[3] || "0") : 0;
            g.save(); g.beginPath(); g.rect(x + cut * dpr, y, w - cut * dpr, h); g.clip();
            g.imageSmoothingEnabled = el.id !== "gl";
            g.drawImage(el, Math.round(x), Math.round(y), Math.round(w), Math.round(h));
            g.restore();
          }
          return g.getImageData(0, 0, W, H).data;
        };
        for (const [name, speed, a, b, view] of [["held still", 0.2, mid - 0.4, mid + 0.35, [mid - 0.6, mid + 0.6]],
                                                  ["scrolling", 1, mid - 0.5, mid + 0.7, [mid - 0.25, mid + 0.25]]]) {
          cfg.speed = speed; Sonify.clearLoop(); show(view[0], view[1]);
          // does the page itself have colors? (measured before the loop is set, whose lines are blue)
          const plain = fromDom(2 * Math.floor(px(layout.sw) / 2), 2 * Math.floor(px(layout.sh) / 2));
          let pageColored = 0;
          for (let i = 0; i < plain.length; i += 4) if (Math.max(plain[i], plain[i + 1], plain[i + 2]) - Math.min(plain[i], plain[i + 1], plain[i + 2]) >= 100) pageColored++;
          Sonify.setLoop(a, b); render();
          const lp = Sonify.loop, held = name === "held still";
          const before = fromDom(2 * Math.floor(px(layout.sw) / 2), 2 * Math.floor(px(layout.sh) / 2));       // the page before saving
          let layers = 0, margins = 0, videoOff = 0, loopLeft = 0, saved0 = null;
          const line = {};
          const made = await make(async (k, t, canvas, rect) => {
            const g = canvas.getContext("2d"), W = canvas.width, H = canvas.height;
            if (k === 0) saved0 = g.getImageData(0, 0, W, H).data;
            if (VISOND.video) {              // the video where the element shows it, with the element's own fit
              const v = VideoPanel.element, vr = v.getBoundingClientRect(), s = stage.getBoundingClientRect(), d = window.devicePixelRatio;
              const sc = Math.min(vr.width / v.videoWidth, vr.height / v.videoHeight), w = v.videoWidth * sc, h = v.videoHeight * sc;
              const want = [(vr.left - s.left + (vr.width - w) / 2) * d, (vr.top - s.top + (vr.height - h) / 2) * d, w * d, h * d];
              if (!rect || [rect.x, rect.y, rect.w, rect.h].some((q, i) => Math.abs(q - want[i]) > 1)) videoOff++;
            }
            const mine = g.getImageData(0, 0, W, H).data, want = lp.a + k * speed / 30;
            render();                        // a full redraw of this picture, then the layers as the DOM has them
            const dom = fromDom(W, H), y0 = layout.videoH ? px(layout.videoY + layout.videoH) + 1 : 0;
            let n = 0, m = 0;
            for (let y = y0; y < H; y++) for (let x = 0; x < W; x++) {
              const i = 4 * (y * W + x);
              if (off(dom, mine, i)) n++;
              // held still: the margins (lane names, color bar, axis numbers) are the page's from before saving
              if (held && (x < px(layout.x) - 2 || x > px(layout.x + layout.w) + 8 || y > px(layout.axisY) + 7) && off(before, mine, i)) m++;
            }
            layers = Math.max(layers, n); margins = Math.max(margins, m);
            // the line, in every layer: dark down each lane and the units at this time's place, and once between lanes
            const x = Math.round((layout.x + (want - state.t0) / (state.t1 - state.t0) * layout.w - Sonify.shiftCss) * layout.dpr - 0.5);
            const parts = Traces.debug.lanes.map((l, i) => ["lane " + i, px(layout.traceY + l.R.y) + 2, px(layout.traceY + l.R.y + l.R.h) - 2]);
            if (!noUnits()) parts.push(["units", px(layout.y) + 2, px(layout.y + layout.h) - 2]);
            for (const [part, top, bottom] of parts) {
              const d = g.getImageData(x - 1, top, 3, Math.max(1, bottom - top)).data;
              let hit = 0;
              for (let r = 0; r < d.length; r += 12) if (Math.max(dark(d, r), dark(d, r + 4), dark(d, r + 8)) > 100) hit++;
              if (hit < 0.97 * (d.length / 12)) line[part] = (line[part] || 0) + 1;
            }
            const L = Traces.debug.lanes;
            if (L.length > 1) {
              const x0 = px(layout.x) + 1, x1 = px(layout.x + layout.w) - 1, d = g.getImageData(x0, px(layout.traceY + L[0].R.y + L[0].R.h + 3), x1 - x0, 1).data;
              let runs = 0, wide = 0, cur = 0;
              for (let i = 0; i < d.length; i += 4) { if (dark(d, i) > 55) { if (!cur) runs++; cur++; wide = Math.max(wide, cur); } else cur = 0; }
              if (runs !== 1 || wide > 4) line.between = (line.between || 0) + 1;
            }
            if (held && !noUnits()) {        // no blue line of the loop's ends over the units
              const top = px(layout.y) + 2, rows = px(layout.y + layout.h) - 2 - top;
              const blue = (xx) => { const d = g.getImageData(xx, top, 1, rows).data; let c = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 2] > d[i] + 50 && d[i + 2] > 120) c++; return c / rows; };
              for (const end of [lp.a, lp.b]) {
                const lx = Math.round((layout.x + (end - state.t0) / (state.t1 - state.t0) * layout.w) * layout.dpr - 0.5);
                if (Math.max(blue(lx - 1), blue(lx), blue(lx + 1)) - blue(lx + 6) > 0.5) loopLeft++;
              }
            }
          });
          check(`${name}: every saved frame is the page's own layers where the DOM puts them, the video where the element shows it, and the line down every lane and the units`,
                layers < 200 && videoOff === 0 && Object.keys(line).length === 0 && made.frames === Math.ceil((lp.b - lp.a) * 30 / speed - 1e-6),
                { pixelsOff: layers, videoMisplaced: videoOff, lineMissing: line, frames: made.frames });
          if (held) {
            check("held still: the margins are the page's from before saving, and no loop line is over the units", margins < 200 && loopLeft === 0, { pixelsOff: margins, loopLines: loopLeft });
          }
          // strongly colored pixels keep their color in the file (on a page that has colors: the fish page has, since 2026-12-11, one for each fish)
          if (held && pageColored > 100) {
            const input = new MB.Input({ formats: MB.ALL_FORMATS, source: new MB.BufferSource(made.buffer) });
            const s = await new MB.VideoSampleSink(await input.getPrimaryVideoTrack()).getSample(0);
            const c = document.createElement("canvas"); c.width = made.width; c.height = made.height;
            const cg = c.getContext("2d", { willReadFrequently: true });
            s.draw(cg, 0, 0, c.width, c.height); s.close(); input.dispose();
            const dec = cg.getImageData(0, 0, c.width, c.height).data;
            let sum = 0, cnt = 0;
            for (let i = 0; i < dec.length; i += 4) {
              if (Math.max(saved0[i], saved0[i + 1], saved0[i + 2]) - Math.min(saved0[i], saved0[i + 1], saved0[i + 2]) < 100) continue;
              sum += (Math.abs(dec[i] - saved0[i]) + Math.abs(dec[i + 1] - saved0[i + 1]) + Math.abs(dec[i + 2] - saved0[i + 2])) / 3; cnt++;
            }
            check("colored pixels keep their color in the file", cnt > 100 && sum / cnt < 30, { pixels: cnt, meanDifference: cnt ? +(sum / cnt).toFixed(1) : null });
          }
        }
        // lane data thrown away in the middle of a clip: the next frame waits for it (a still picture: only the line
        // moves from one frame to the next)
        if (Traces.debug.list.some((t) => t.raw || t.spec)) {
          const empty = () => { for (const t of Traces.debug.list) { if (t.raw) t.raw.cache.clear(); if (t.spec) { t.cache.clear(); t.key = null; t.shown = null; } } };
          cfg.speed = 0.2; show(mid + 19.4, mid + 20.6); Sonify.setLoop(mid + 19.6, mid + 20.35); render();
          await sleep(2000);                 // the pieces arrive, without asking the code under test whether they have
          const rects = () => Traces.debug.lanes.map((l) => [px(layout.x), px(layout.traceY + l.R.y) + 1, px(layout.w), px(l.R.h) - 2]);
          const crops = (c) => rects().map((r) => c.getContext("2d").getImageData(...r).data);
          let first = null, changed = null;
          await make(async (k, t, canvas) => {
            if (k === 1) { first = crops(canvas); empty(); }
            if (k === 2) changed = crops(canvas).map((c, i) => { let n = 0; for (let q = 0; q < c.length; q += 4) if (off(first[i], c, q)) n++; return n / rects()[i][3]; });
          });
          check("lane data thrown away in the middle of a clip: the next frame waits for it", !!changed && changed.every((n) => n < 4 + 4 * window.devicePixelRatio), { changedPixelsPerRow: changed });
        }
        // a save that fails part way leaves nothing behind; a layout change (as a zoom makes) stops a save
        {
          cfg.speed = 1; show(mid - 0.6, mid + 0.6); Sonify.setLoop(mid - 0.1, mid + 0.1);
          const v0 = [state.t0, state.t1];
          let failed = "", again = "";
          try { await make(async (k) => { if (k === 2) throw new Error("made to fail"); }); } catch (err) { failed = err.message; }
          const left = { cover: !!document.getElementById("vsaving"), posing: Sonify.posing, busy, stage: stage.style.height };
          again = await refusal();
          check("a save that fails part way leaves no cover, no pose and no held size, and the next save works",
                failed === "made to fail" && !left.cover && !left.posing && !left.busy && !left.stage && again === "" && Math.abs(state.t0 - v0[0]) < 1e-9,
                { failed, left, again });
          const block0 = state.block;
          let changed = "";
          try { await make(async (k) => { if (k === 1) { state.block = block0 + 1; computeLayout(); render(); } }); } catch (err) { changed = err.message; }
          state.block = block0; computeLayout(); render();
          check("a layout change while saving stops the save and says so", /layout changed/.test(changed), { changed });
        }
        // after a scrolling clip the page is as before: no shift left on the units, keys and the wheel work, the video
        // panel follows the pointer
        {
          cfg.speed = 1; show(mid - 0.25, mid + 0.25); Sonify.setLoop(mid - 0.5, mid + 0.7);
          await make();
          const gl = document.getElementById("gl"), t0 = state.t0;
          document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
          const key = state.t0 !== t0, t1 = state.t0, r = stage.getBoundingClientRect();
          stage.dispatchEvent(new WheelEvent("wheel", { clientX: r.left + layout.x + layout.w / 2, clientY: r.top + layout.axisY - 5, deltaY: -300, bubbles: true, cancelable: true }));
          await sleep(100);
          let panel = true;
          if (VISOND.video) {
            const el = VideoPanel.element, target = mid + 1.5, f = VISOND.video.fps;
            VideoPanel.hover(target);
            for (let i = 0; i < 100 && Math.abs(el.currentTime - videoAt(target)) > 0.5 / f; i++) await sleep(50);
            panel = Math.abs(el.currentTime - videoAt(target)) <= 0.5 / f;
            VideoPanel.hover(null);
          }
          check("after saving: no shift is left on the units, an arrow key and the wheel work, and the video panel follows the pointer",
                !gl.style.transform && !gl.style.clipPath && key && state.t0 !== t1 && panel, { transform: gl.style.transform, key, wheel: state.t0 !== t1, panel });
        }
      }
      // 11. the sound: three marks (Claves) put at known times, one after the first second of the clip's sound (which
      // goes into the file a second at a time), everything else off
      {
        const ml = VISOND.events.find((e) => e.grows), marksWere = ml.times_s.slice();
        // should this browser's clips have sound? asked of the browser itself, not of canSound
        const sounds = await wanted();
        const evOn = (e) => `ev_${e.key}_on`, evWere = VISOND.events.map((e) => cfg[evOn(e)]);
        const cfgWere = { spikesOn: cfg.spikesOn, sniffOn: cfg.sniffOn, vol: cfg.vol, rollOn: cfg.rollOn.slice(), songOn: cfg.songOn, songVol: cfg.songVol };
        const only = (marks) => {
          cfg.spikesOn = false; cfg.sniffOn = false; cfg.songOn = false; cfg.rollOn.fill(false);
          VISOND.events.forEach((e) => { cfg[evOn(e)] = marks && !!e.grows; });
        };
        try {
          const a = mid - 0.2, tm = [mid - 0.04, mid + 0.21, mid + 0.36];
          cfg.speed = 0.5; show(mid - 0.6, mid + 0.6); Sonify.setLoop(a, mid + 0.4); cfg.vol = 0.7;
          ml.times_s.splice(0, ml.times_s.length, ...tm); Traces.grow(ml);
          only(true);
          const lineAt = [];                       // the recording time of the line in each frame
          const made = await make(async (k, t) => { lineAt[k] = t; });
          const A = await readSound(made.buffer);
          if (!sounds) {
            check("sound: a browser that can encode neither AAC nor Opus saves the picture only, with no sound track", A === null && made.sound === null, { track: !!A });
          } else {
            const want = made.sound.channels, R = 48000, n = want[0].length;
            let power = 0, best = 0, bestErr = Infinity;
            for (const w of want) for (let i = 0; i < n; i++) power += w[i] * w[i];
            for (let lag = -480; lag <= 480; lag++) {            // the shift at which the file's sound matches best
              let err = 0;
              want.forEach((w, c) => { const got = A.all[c] || []; for (let i = 0; i < n; i++) { const d = (got[i + lag] || 0) - w[i]; err += d * d; } });
              if (err < bestErr) { bestErr = err; best = lag; }
            }
            check(`sound: a track of ${sounds === "aac" ? "AAC" : "Opus"} (what this browser makes), 48 kHz stereo, as long as the picture, holding the rendered sound (both channels) with no shift`,
                  A.codec === sounds && made.sound.codec === sounds && A.rate === R && A.channels === 2 && Math.abs(A.duration - made.seconds) < 0.05 && power > 0 &&
                  best === 0 && 10 * Math.log10(power / bestErr) > 20,
                  { codec: A.codec, rate: A.rate, channels: A.channels, duration: A.duration, seconds: made.seconds, shiftSamples: best,
                    signalOverErrorDb: +(10 * Math.log10(power / bestErr)).toFixed(1) });
            const peak = A.samples.reduce((m, v) => Math.max(m, Math.abs(v)), 0), onsets = [];
            for (let i = 0, last = -R; i < A.samples.length; i++) if (Math.abs(A.samples[i]) > 0.15 * peak) { if (i - last > 0.1 * R) onsets.push(i / R); last = i; }
            const frames = tm.map((t) => { let k = 0; while (k + 1 < lineAt.length && lineAt[k + 1] <= t + 1e-9) k++; return k; });
            check("sound: each mark is heard during the frame in which the line crosses it (to 5 ms), at its own time",
                  peak > 0.01 && onsets.length === 3 && onsets.every((s, j) => s >= frames[j] / 30 - 0.005 && s <= (frames[j] + 1) / 30 + 0.005 &&
                  Math.abs(s - (tm[j] - a) / 0.5) < 0.005), { onsets: onsets.map((s) => +s.toFixed(4)), wanted: tm.map((t) => +((t - a) / 0.5).toFixed(4)), frames });
            only(false);
            const mute = await make(), M = await readSound(mute.buffer);
            check("sound: with everything switched off the clip's sound is silent", !!M && mute.sound.notes === 0 && !mute.sound.song && M.samples.every((v) => Math.abs(v) < 1e-4),
                  { notes: mute.sound && mute.sound.notes, song: mute.sound && mute.sound.song });
            if (VISOND.audio) {                  // the recording alone: in the file when Song is checked
              only(false); cfg.songOn = true; cfg.songVol = 0.7;
              const song = await make(), G = await readSound(song.buffer), want = song.sound.channels;
              let power = 0, err = 0;
              want.forEach((w, c) => { for (let i = 0; i < w.length; i++) { const d = (G.all[c][i] || 0) - w[i]; power += w[i] * w[i]; err += d * d; } });
              check("sound: with Song checked and every note off, the file holds the recording's sound",
                    song.sound.song && song.sound.notes === 0 && power > 0 && 10 * Math.log10(power / err) > 10,
                    { song: song.sound.song, signalOverErrorDb: +(10 * Math.log10(power / err)).toFixed(1) });
            }
            only(true);
            const sf = VISOND.soundfont, url = sf.url, parts = sf.parts;
            sf.url = "no-such-instruments.sf2"; delete sf.parts;
            const why = await refusal();
            sf.url = url; if (parts) sf.parts = parts;
            const left = { cover: !!document.getElementById("vsaving"), posing: Sonify.posing, busy };
            const again = await refusal();
            check("sound: instruments that cannot load stop the clip and say why, nothing is left over the page, and the next clip works",
                  /404/.test(why) && !left.cover && !left.posing && !left.busy && again === "", { why, left, again });
          }
        } finally {
          ml.times_s.splice(0, ml.times_s.length, ...marksWere); Traces.grow(ml);
          Object.assign(cfg, cfgWere); VISOND.events.forEach((e, i) => { cfg[evOn(e)] = evWere[i]; });
        }
      }
      check("the window kept its size while the test ran (if not, checks above that failed are to be run again)", sizeNow() === size0,
            { atStart: size0, atEnd: sizeNow() });
    } catch (err) {
      check("the clip checks ran", false, err.stack || err.message);
    } finally {
      cfg.speed = was.speed;
      if (was.loop) Sonify.setLoop(was.loop.a, was.loop.b); else Sonify.clearLoop();
      state.t0 = was.view[0]; state.t1 = was.view[1]; clampView(); computeLayout(); requestRender();
    }
    return result();
  }

  return { setup, save, make, plan, fileName, test, addLayer, get busy() { return busy; } };
})();
