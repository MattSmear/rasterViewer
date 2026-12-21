// browser_visond: the Save menu (Matt, 2026-12-12; first, 2026-12-08, as Save clip): save the loop as a video clip with the
// notes' sound, or the video alone, or the sound alone (a WAV file), or the notes as a MIDI file; any of them, ticked in the menu.
//
// What is saved: the plot area as on screen (video, lanes and their names, units, axes, color bar, the line), without
// the menu bar, the panels, the status line, readouts or the loop's own lines, at the screen's pixels (trimmed to even
// numbers, as H.264 needs). 30 frames a second; frame k stands for recording time a + k x speed / 30 in the loop
// [a, b), so the clip is (b - a) / speed long, at most 1800 s (Matt, 2026-12-20: "30 minutes"; 2026-12-12: "expand the max length of a Visond save to 5 min"; it was 60 s). The sound is one pass of the loop as Play sounds it: the
// notes, instruments, volumes and limiter of Sound settings, and the recording's own sound only when Song is checked.
//
// How: each frame is drawn by the page's own drawing (visond_player.js pose: the picture holds still or scrolls as
// Play does), after any lane data it needs has arrived. The video frame under it is read from the video file itself,
// decoded in order, the one the video panel's own rule gives for that time (video_panel.js videoTime). The two are
// put together as they are stacked on screen and written as H.264 in MP4 (Mediabunny, vendor/), with the sound
// (rendered off line by visond_player.js renderSound) as AAC, or as Opus where the browser cannot make AAC (Firefox;
// Matt, 2026-12-08: "Use Opus"), held in memory and then saved by the browser to its downloads. Play stops, and the
// page takes no clicks or keys while saving. ?cliptest=1 checks it; ?cliptest=coded also reads the coded frame numbers
// of the made-up test video; ?cliptest=long adds a real 300 s clip, ?cliptest=longest one of the longest a save may be (MAX_S).
//
// Zoom in first (Matt, 2026-12-14: "before playback starts you are all the way zoomed out, and then zoom in to the
// specified window over a user selectable duration"): ticked in the menu, the video starts with 1 s on the whole
// recording and all units, zooms in over the chosen seconds to the view the loop's playback opens with, then plays. No
// line and no sound until it plays; the sound and MIDI files saved with it start with the same silence. The first frame,
// zoomed all the way out, is also stored as the file's cover picture, so that it is the still shown before the video
// plays (Matt, 2026-12-14: "I want the thumbnail image to be the all-the-way-zoomed-out frame").
//
// Other drawing over the picture (addLayer; spiral_sound.js, the rotating waves' dot, wheel and key, Matt, 2026-12-11:
// "it's saving out without the lookup table & the dot"): each layer is given the frame's recording time, draws itself for
// it on a canvas of its own and says where that canvas goes ({ canvas, x, y, w, h }, stage CSS px); it is put over the
// frame after the lanes, as it is over the picture on screen.
"use strict";

const Clip = (() => {
  const FPS = 30, MAX_S = 1800, MAX_MIDI_S = 4 * 3600, SOUND_BITRATE = 192000;
  // The picture and the sound of a clip are made in the tab's memory (the sound as 48 kHz stereo floats, about 23 MB a minute, held
  // twice while it is cut for the encoder): a browser that cannot give it more says so in words, not as a RangeError.
  const noMemory = (err) => !!err && /Array buffer allocation failed|out of memory|allocation size overflow|Invalid array length/i.test(String((err && err.message) || err));
  const memoryError = (err, seconds) => (noMemory(err) ? new Error(`this browser ran out of memory making a clip of ${seconds.toFixed(0)} s (the picture and the sound are made in the tab's memory): shorten the loop or raise the Speed`) : err);
  const HOLD_S = 1, MAX_ZOOM_S = 30;       // a zoom in: HOLD_S on the whole recording, then the zoom (at most MAX_ZOOM_S)
  const zoomLead = (zoom) => (zoom > 0 ? HOLD_S + Math.min(MAX_ZOOM_S, zoom) : 0);        // s before the loop plays
  // the stretch shown at share u (0 to 1) of the way from stretch a to stretch b inside it: the span shrinks by the same
  // factor each moment, so the zoom looks even, about the one point that stays where it is on screen
  function between([a0, a1], [b0, b1], u) {
    const sa = a1 - a0, sb = b1 - b0;
    if (sa - sb < 1e-9 * sa) return [a0 + (b0 - a0) * u, a1 + (b1 - a1) * u];
    const s = sa * (sb / sa) ** u, x = a0 + (b0 - a0) * (sa - s) / (sa - sb);
    return [x, x + s];
  }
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
  // each thing the menu saves has its own ending: the ViSoND clip (video and sound), the video alone, the sound, the MIDI file
  const ENDING = { mp4: ".mp4", video: "_video.mp4", sound: "_sound.wav", midi: ".mid" };
  const fileName = (a, b, speed, kind = "mp4") => `${sessionName()}_${a.toFixed(3)}-${b.toFixed(3)}s_x${+speed.toFixed(3)}${ENDING[kind]}`;

  // ------------------------------------------------------------ one frame
  // Where the video's picture sits in its panel: the video element's own fit (object-fit: contain), in screen pixels.
  function videoRect(vw, vh) {
    const { dpr, sw, videoY, videoH } = layout, s = Math.min(sw / vw, videoH / vh);
    return { x: (sw - vw * s) / 2 * dpr, y: (videoY + (videoH - vh * s) / 2) * dpr, w: vw * s * dpr, h: vh * s * dpr };
  }
  // The page's canvases put together as they are stacked on screen, over the video's frame, on white.
  function composite(g, sample, rect, t) {
    const { dpr } = layout, px = (v) => Math.round(v * dpr);
    g.fillStyle = THEME.paper || "#ffffff"; g.fillRect(0, 0, g.canvas.width, g.canvas.height);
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

  async function drawView(view) {       // a frame of the zoom in: that view, once its lanes' data has arrived
    Sonify.poseView(view);
    for (let again = 0; await laneData(); again++) {
      if (again >= 20) throw new Error("a lane's data kept being asked for again");
      Sonify.poseView(view);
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
    // The file is started by its first frame, so that a cover picture can be made from that frame first (the library
    // takes a cover only before it starts). cover: the canvas as it is now, kept in the file as its cover picture, which
    // a file browser shows before the video plays; without one, macOS shows a picture from some seconds in.
    let started = false;
    const start = async (cover = false) => {
      if (started) return;
      started = true;
      if (cover) {
        const png = await new Promise((r) => canvas.toBlob(r, "image/png"));       // without loss: it is looked at and talked over
        if (!png) throw new Error("the video's cover picture could not be made");
        output.setMetadataTags({ images: [{ data: new Uint8Array(await png.arrayBuffer()), mimeType: "image/png", kind: "coverFront" }] });
      }
      await output.start();
    };
    const add = async (k) => {
      await start();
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
    return { canvas, g, output, start, add, addSound };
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
  // opts.sound: false makes the video alone (no sound is rendered, no sound track); opts.keepSound renders the sound even where
  // this browser cannot put it in the file (it is then in `rendered`, and `sound` stays null), for a WAV file made at the same time.
  async function make(look = null, opts = {}) {
    if (busy) throw new Error("a clip is being saved");
    const lp = Sonify.loop;
    if (!lp) throw new Error("make a loop first (Shift + drag): the Save menu saves the loop");
    const speed = Sonify.speed, P = plan(lp.a, lp.b, speed), withSound = opts.sound !== false;
    const intro = Math.round(zoomLead(+opts.zoom) * FPS), total = P.n + intro;      // frames before the loop plays, and in all
    if (total > MAX_S * FPS) throw new Error(`a clip is at most ${MAX_S} s long: this loop at this speed${intro ? ", with its zoom in," : ""} would be ${(total / FPS).toFixed(total < (MAX_S + 1) * FPS ? 2 : 1)} s`);
    if (typeof VideoEncoder === "undefined") throw new Error("this browser cannot encode video");
    busy = true;
    holdSize(true);                  // before Play stops: its button's new word can move the menu bar
    Sonify.setSaving(true);
    block(true);
    Traces.retry();                  // what could not be loaded before is asked for again
    Sonify.say(`saving a clip of ${total} frames…`, 3600000);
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
      let sound = null, rendered = null;
      const codec = withSound ? await soundCodec(MB) : null;
      if (withSound && (codec || opts.keepSound)) {
        Sonify.say("saving a clip: making its sound…", 3600000);
        rendered = await Sonify.renderSound(lp.a, lp.b, speed, P.seconds);
        if (intro) rendered = { ...rendered, channels: rendered.channels.map((x) => {       // silent until the loop plays
          const y = new Float32Array(Math.round(intro / FPS * rendered.rate) + x.length); y.set(x, y.length - x.length); return y; }) };
        if (codec) sound = { ...rendered, codec };
        Sonify.say(`saving a clip of ${total} frames…`, 3600000);
      }
      const file = await writer(MB, W, H, sound), { canvas, g } = file;
      output = file.output;
      const rect = video && layout.videoH ? videoRect(video.el.videoWidth, video.el.videoHeight) : null;
      // the zoom in goes from the whole recording and all units to the view the loop's playback opens with
      let to = null;
      if (intro) { await drawAt(P.time(0)); to = [state.t0, state.t1, state.n0, state.n1]; }
      const times = Array.from({ length: total }, (_, k) => P.time(Math.max(0, k - intro)));      // (the video waits on the loop's start)
      const hold = intro ? Math.round(HOLD_S * FPS) : 0;
      // the video's frames for the clip's frames, in order (before the file's first picture, that one, as the page
      // shows); without a video, nothing under the page
      const frames = video ? video.sink.samplesAtTimestamps(times.map((t) => Math.max(video.first, VideoPanel.videoTime(t)))) : times.map(() => null);
      let k = 0;
      for await (const sample of frames) {
        try {
          if (video && !sample) throw new Error(`the video file has no frame for ${times[k].toFixed(3)} s`);
          if (k < intro) {
            const r = k < hold ? 0 : (k - hold) / (intro - hold), u = r * r * (3 - 2 * r);       // starts and ends gently
            await drawView([...between([TS, TE], [to[0], to[1]], u), ...between([0, lay().Y], [to[2], to[3]], u)]);
          } else {
            if (intro && k === intro) { Sonify.poseEnd(); if (!Sonify.poseStart()) throw new Error("the loop could not be drawn"); }
            await drawAt(times[k]);
          }
          if (layoutKey() !== key) throw new Error("the page's layout changed while saving (zoom, or another display)");
          composite(g, sample, rect, times[k]);
          if (look) await look(k, times[k], canvas, rect);
        } finally { if (sample) sample.close(); }
        if (k === 0 && intro) await file.start(true);      // zoomed all the way out: the file's picture before it plays
        await file.add(k);
        k++;
        await file.addSound(k / FPS);
        if (k % 60 === 0) Sonify.say(`saving a clip: ${Math.round(100 * k / total)}% (${k} of ${total} frames)…`, 3600000);
      }
      if (k !== total) throw new Error(`${k} frames were drawn, ${total} were wanted`);
      await file.addSound(Infinity);
      await output.finalize();
      done = true;
      return { buffer: output.target.buffer, name: fileName(lp.a, lp.b, speed, withSound ? "mp4" : "video"), frames: k, seconds: k / FPS, width: W, height: H, sound, rendered, withSound };
    } catch (err) {
      throw memoryError(err, total / FPS);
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

  // The sound alone, in memory, for the Sound only box: { channels, rate, notes, song, name, seconds }, the sound a clip would
  // hold (renderSound), under the same rules (a loop, at most MAX_S s). Play has stopped and the page takes no clicks meanwhile.
  async function makeSound() {
    if (busy) throw new Error("a clip is being saved");
    const lp = Sonify.loop;
    if (!lp) throw new Error("make a loop first (Shift + drag): the Save menu saves the loop");
    const speed = Sonify.speed, P = plan(lp.a, lp.b, speed);
    if (P.n > MAX_S * FPS) throw new Error(`a clip is at most ${MAX_S} s long: this loop at this speed would be ${P.seconds.toFixed(P.seconds < MAX_S + 1 ? 2 : 1)} s`);
    busy = true;
    Sonify.setSaving(true);
    block(true);
    Sonify.say("saving the sound: making it…", 3600000);
    try {
      const s = await Sonify.renderSound(lp.a, lp.b, speed, P.seconds);
      return { ...s, name: fileName(lp.a, lp.b, speed, "sound"), seconds: P.seconds };
    } catch (err) {
      throw memoryError(err, P.seconds);
    } finally { block(false); Sonify.setSaving(false); busy = false; Sonify.say("", 0); }
  }
  // The notes of the loop as a MIDI file, for the MIDI file box: { bytes, name, notes, tracks, seconds, skipped }. The notes are the
  // ones the sound is made of (Sonify.midiOf), at the Speed chosen, one track for each instrument with notes. Nothing is
  // drawn or played, so it needs no cover; it has no MAX_S limit (a MIDI file of the notes is small), only MAX_MIDI_S.
  function makeMidi(lead = 0) {       // lead: s of silence before the notes (the zoom in of a video saved with it)
    const lp = Sonify.loop;
    if (!lp) throw new Error("make a loop first (Shift + drag): the Save menu saves the loop");
    const speed = Sonify.speed, seconds = (lp.b - lp.a) / speed;
    if (seconds > MAX_MIDI_S) throw new Error(`a MIDI file is at most ${MAX_MIDI_S / 3600} hours long: this loop at this speed would be ${(seconds / 3600).toFixed(1)}`);
    const m = Sonify.midiOf(lp.a, lp.b, speed, seconds);
    if (!m.notes.length) throw new Error("no note is sounded in this loop with these settings, so there is no MIDI file");
    if (lead) m.notes = m.notes.map(([from, to, ch, pitch, velocity]) => [from + lead, to + lead, ch, pitch, velocity]);
    const f = SaveFiles.midi({ name: `${sessionName()} ${lp.a.toFixed(3)}-${lp.b.toFixed(3)} s at ${+speed.toFixed(3)} x real time`,
      text: `browser_visond: recording time ${lp.a.toFixed(3)} to ${lp.b.toFixed(3)} s, played ${+speed.toFixed(3)} x real time, as the page sounds it; 1920 ticks a second`,
      channels: m.channels, notes: m.notes });
    return { bytes: f.bytes, name: fileName(lp.a, lp.b, speed, "midi"), notes: f.notes, tracks: f.tracks - 1, seconds: seconds + lead, skipped: m.skipped };
  }
  // The file of a clip without its sound track, made from the file itself: the picture's packets are copied, not encoded again.
  async function withoutSound(buffer) {
    const MB = await lib();
    const input = new MB.Input({ formats: MB.ALL_FORMATS, source: new MB.BufferSource(buffer) });
    const output = new MB.Output({ format: new MB.Mp4OutputFormat(), target: new MB.BufferTarget() });
    try {
      const conversion = await MB.Conversion.init({ input, output, audio: { discard: true } });
      await conversion.execute();
      return output.target.buffer;
    } finally { input.dispose(); }
  }

  const MIME = { mp4: "video/mp4", video: "video/mp4", sound: "audio/wav", midi: "audio/midi" };
  function download(data, name, kind = "mp4") {
    const url = URL.createObjectURL(new Blob([data], { type: MIME[kind] })), a = document.createElement("a");
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  // What the status line says of each thing saved (the ViSoND clip's words are the ones Save clip had).
  const bytesText = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} kB`);
  // Saves what is ticked: `want` is { vis, video, sound, midi }. The picture is drawn once for the ViSoND clip and the video
  // alone, the sound rendered once for the clip and the sound file; each thing that cannot be made says why and the others
  // are still saved. Returns what was saved ([name, kind]) and what was not ([kind, reason]).
  let lastSave = Promise.resolve({ saved: [], failed: [] });        // the last saving, for a test to wait for
  function saveWays(want = { vis: true }) { return (lastSave = saveNow(want)); }
  async function saveNow(want) {
    if (busy) return { saved: [], failed: [] };
    const saved = [], failed = [], said = [];
    const fail = (kind, err) => { console.error("save:", kind, err); failed.push([kind, err.message]); };
    const zoom = want.vis || want.video ? +want.zoom || 0 : 0;         // a zoom in only where a video is saved
    if (want.midi) {
      try {
        const m = makeMidi(zoomLead(zoom));
        download(m.bytes, m.name, "midi"); saved.push([m.name, "midi"]);
        const left = [m.skipped.notes ? `${m.skipped.notes} drum-sample notes left out (a sample is not a MIDI note)` : "",
                      m.skipped.sources ? "the rotating waves' own sound is not in it" : "", m.skipped.song ? "the recording's own sound is not in it" : ""].filter(Boolean);
        said.push(`MIDI file ${m.name} (${m.notes.toLocaleString("en-US")} notes on ${m.tracks} track${m.tracks === 1 ? "" : "s"}, ${m.seconds.toFixed(1)} s, ${bytesText(m.bytes.length)}${left.length ? "; " + left.join("; ") : ""})`);
      } catch (err) { fail("midi", err); }
    }
    const picture = want.vis || want.video, soundRender = want.vis || want.sound;
    let c = null;
    if (picture) {
      try { c = await make(null, { sound: soundRender, keepSound: want.sound, zoom }); } catch (err) { if (want.vis) fail("vis", err); if (want.video) fail("video", err); }
    }
    if (c) {
      if (want.vis) {
        download(c.buffer, c.name, "mp4"); saved.push([c.name, "mp4"]);
        const heard = !c.sound ? "" : c.sound.song ? ", with sound, the recording's own included" : ", with sound";
        const left = c.sound ? "" : "; no sound: this browser cannot make AAC or Opus sound";
        said.push(`${c.name} (${c.seconds.toFixed(1)} s, ${c.width} × ${c.height}${heard}, ${bytesText(c.buffer.byteLength)})${left}`);
      }
      if (want.video) {
        try {
          const alone = c.sound ? await withoutSound(c.buffer) : c.buffer;
          const name = fileName(Sonify.loop.a, Sonify.loop.b, Sonify.speed, "video");
          download(alone, name, "video"); saved.push([name, "video"]);
          said.push(`${name} (the picture alone, ${c.seconds.toFixed(1)} s, ${bytesText(alone.byteLength)})`);
        } catch (err) { fail("video", err); }
      }
    }
    if (want.sound) {
      try {
        const s = (c && c.rendered) || (picture && !c ? null : await makeSound());
        if (!s) throw new Error("the picture could not be made, and the sound is made with it");
        const lp = Sonify.loop, name = fileName(lp.a, lp.b, Sonify.speed, "sound"), wavBytes = SaveFiles.wav(s.channels, s.rate);
        download(wavBytes, name, "sound"); saved.push([name, "sound"]);
        said.push(`${name} (the sound alone, WAV, ${s.rate / 1000} kHz stereo, ${(s.channels[0].length / s.rate).toFixed(1)} s, ${bytesText(wavBytes.length)}${s.song ? ", the recording's own included" : ""})`);
      } catch (err) { fail("sound", err); }
    }
    const lead = saved.length === 1 && saved[0][1] === "mp4" ? "clip saved to the browser's downloads: " : "saved to the browser's downloads: ";
    const bad = failed.length ? `${saved.length ? " · " : ""}not saved: ${failed.map(([k, why]) => `${{ vis: "the ViSoND clip", video: "the video", sound: "the sound", midi: "the MIDI file" }[k]} (${why})`).join("; ")}` : "";
    Sonify.say((saved.length ? lead + said.join(" · ") : "") + (saved.length ? bad : (failed.length ? "nothing saved: " + bad : "")), 12000);
    return { saved, failed };
  }

  // ------------------------------------------------------------ the Save menu
  // Opens at the upper left of the window, under the menu bar (Matt, 2026-12-12: "When clicked it opens in the upperleft corner of
  // the window"), with a box for each thing it saves, and Save.
  const WAYS = [["vis", "ViSoND (video + sound)", "The loop as a video file with the sound Play makes, at the Speed chosen (MP4)."],
                ["video", "Video only", "The same picture, without the sound (MP4)."],
                ["sound", "Sound only", "The sound alone, as a WAV file (16 bits, 48 kHz, stereo)."],
                ["midi", "MIDI file", "The notes as a MIDI file, one track for each instrument, at the Speed chosen."]];
  const choose = { vis: true, video: false, sound: false, midi: false };       // what is ticked (it opens on the clip Save clip made)
  let menu = null, menuNote = null, menuGo = null;
  let zoomOn = false, zoomS = 5;                   // Zoom in first: ticked, and over how many seconds
  const speedWords = () => { const s = document.querySelector('#bar [data-key="speed"]'); return s && s.selectedOptions[0] ? s.selectedOptions[0].textContent : `${+Sonify.speed.toFixed(3)} × real time`; };
  function refreshMenu() {
    if (!menu) return;
    const lp = Sonify.loop, speed = Sonify.speed, s = lp ? (lp.b - lp.a) / speed : 0;
    const canVideo = typeof VideoEncoder !== "undefined";
    for (const [key] of WAYS) {
      const el = menu.querySelector(`[data-way="${key}"]`);
      el.checked = !!choose[key];
      const off = (key === "vis" || key === "video") && !canVideo;
      el.disabled = off;
      el.parentElement.title = (off ? "This browser cannot encode video. " : "") + WAYS.find((w) => w[0] === key)[2];
      el.parentElement.style.opacity = off ? "0.5" : "";
    }
    const zoomed = zoomOn && (choose.vis || choose.video) ? zoomLead(zoomS) : 0;
    menu.querySelector("[data-zoom]").checked = zoomOn;
    menu.querySelector("[data-zooms]").value = zoomS;
    const tooLong = lp && s + zoomed > MAX_S, pictureTicked = choose.vis || choose.video || choose.sound;
    menuNote.textContent = !lp ? "Shift + drag across the lanes to choose the loop to save."
      : `Loop ${lp.a.toFixed(3)} to ${lp.b.toFixed(3)} s at ${speedWords()}: ${s.toFixed(1)} s long.` +
        (zoomed ? ` With the zoom in: ${(s + zoomed).toFixed(1)} s, silent until the loop plays.` : "") +
        (tooLong && pictureTicked ? ` Video and sound are at most ${MAX_S / 60} minutes (${MAX_S} s): shorten the loop or raise the Speed.` : "") +
        (WAYS.filter(([k]) => choose[k]).length > 1 ? " Several files: the browser may ask once to allow several downloads; choose Allow." : "");
    menuNote.style.color = !lp || (tooLong && pictureTicked) ? "#b45309" : "";
    menuGo.disabled = busy;
  }
  function closeMenu() {
    if (!menu || menu.style.display === "none") return;
    menu.style.display = "none";
    window.removeEventListener("keydown", menuKey, true);
  }
  function menuKey(e) { if (e.key === "Escape" && !busy) { e.stopPropagation(); closeMenu(); } }
  function openMenu() {
    if (!menu) buildMenu();
    refreshMenu();
    menu.style.display = "block";
    window.addEventListener("keydown", menuKey, true);
  }
  function buildMenu() {
    const style = document.createElement("style");
    style.textContent = "#vsavemenu{position:fixed;left:8px;top:calc(var(--barh,44px) + 8px);width:292px;z-index:50;background:var(--bg,#fff);color:var(--ink,#111827);" +
      "border:1px solid var(--line,#d1d5db);border-radius:8px;box-shadow:0 4px 18px rgba(0,0,0,.18);padding:10px 14px 12px;font-size:13px;display:none}" +
      "#vsavemenu .vshead{display:flex;align-items:center;justify-content:space-between;margin-bottom:6px}" +
      "#vsavemenu label{display:flex;align-items:center;gap:8px;margin:5px 0;cursor:pointer}#vsavemenu .vsnote{margin:8px 0 8px;line-height:1.35;color:var(--ink2,#4b5563)}" +
      "#vsavemenu .vsclose{border:none;background:none;font-size:20px;line-height:1;cursor:pointer;padding:0 2px;color:inherit}";
    document.head.appendChild(style);
    menu = document.createElement("div");
    menu.id = "vsavemenu"; menu.setAttribute("role", "dialog"); menu.setAttribute("aria-label", "Save menu");
    const head = document.createElement("div"); head.className = "vshead";
    const title = document.createElement("b"); title.textContent = "Save the loop";
    const x = document.createElement("button"); x.className = "vsclose"; x.type = "button"; x.textContent = "×"; x.setAttribute("aria-label", "Close the Save menu");
    x.addEventListener("click", closeMenu);
    head.append(title, x); menu.appendChild(head);
    for (const [key, text] of WAYS) {
      const label = document.createElement("label"), box = document.createElement("input");
      box.type = "checkbox"; box.dataset.way = key; box.checked = !!choose[key];
      box.addEventListener("change", () => { choose[key] = box.checked; refreshMenu(); scheduleHash(); });
      label.append(box, document.createTextNode(text)); menu.appendChild(label);
    }
    const zoom = document.createElement("label"), tick = document.createElement("input"), secs = document.createElement("input");
    tick.type = "checkbox"; tick.dataset.zoom = "1";
    secs.type = "number"; secs.dataset.zooms = "1"; secs.min = 0.5; secs.max = MAX_ZOOM_S; secs.step = 0.5; secs.style.width = "52px";
    zoom.title = `The video starts with ${HOLD_S} s on the whole recording, then zooms in to the view you have over these seconds, then plays the loop.`;
    tick.addEventListener("change", () => { zoomOn = tick.checked; refreshMenu(); scheduleHash(); });
    secs.addEventListener("change", () => {
      const x = parseFloat(secs.value);
      if (x > 0) { zoomS = Math.min(MAX_ZOOM_S, x); zoomOn = true; }
      refreshMenu(); scheduleHash();
    });
    zoom.append(tick, document.createTextNode("Zoom in first, over"), secs, document.createTextNode("s"));
    zoom.style.marginTop = "9px";
    menu.appendChild(zoom);
    menuNote = document.createElement("div"); menuNote.className = "vsnote"; menu.appendChild(menuNote);
    menuGo = document.createElement("button"); menuGo.type = "button"; menuGo.className = "vsgo"; menuGo.textContent = "Save";
    menuGo.addEventListener("click", () => {
      if (busy) return;
      if (!WAYS.some(([k]) => choose[k])) { Sonify.say("the Save menu: tick what to save", 6000); return; }
      const x = parseFloat(menu.querySelector("[data-zooms]").value);      // (a number typed and not yet left)
      if (x > 0) zoomS = Math.min(MAX_ZOOM_S, x);
      closeMenu(); saveWays({ ...choose, zoom: zoomOn ? zoomS : 0 });
    });
    menu.appendChild(menuGo);
    document.body.appendChild(menu);
  }
  const toggleMenu = () => (menu && menu.style.display === "block" ? closeMenu() : openMenu());
  // what is ticked is in the address (vsaveOn: ViSoND, Video, Sound, MIDI)
  const ORDER = WAYS.map((w) => w[0]);
  function toHash(p) { p.set("vsaveOn", ORDER.map((k) => +choose[k]).join("")); p.set("vsaveZoom", zoomOn ? zoomS : 0); }
  function fromHash(p) {
    const on = p.get("vsaveOn") || "";
    if (/^[01]{4}$/.test(on)) ORDER.forEach((k, i) => { choose[k] = on[i] === "1"; });
    const x = parseFloat(p.get("vsaveZoom"));
    if (x > 0 && x <= MAX_ZOOM_S) { zoomOn = true; zoomS = x; } else if (x === 0) zoomOn = false;
  }

  function setup() {
    const play = document.getElementById("sonify");
    if (!play || button) return;
    button = document.createElement("button");
    button.id = "vclip"; button.textContent = "Save menu";
    button.title = `Open the Save menu: the loop (Shift + drag) as video with sound, video only, sound only or a MIDI file, at the Speed chosen. Video and sound at most ${MAX_S / 60} minutes.`;
    // in a narrow window (a phone) it is behind View, so that layout is as before; a page of lanes only has no View
    // button there (visond_mode.js applyLanesOnly), so there it stays in the bar
    button.className = VISOND.raster === false ? "" : "vmore";
    button.addEventListener("click", () => { button.blur(); toggleMenu(); });
    play.after(button);
    fromHash(new URLSearchParams(location.hash.slice(1)));
    Sonify.addSource({ reset() {}, schedule() {}, end() {}, toHash });
  }

  // ------------------------------------------------------------ self-test (?cliptest=1, ?cliptest=coded)
  // Makes clips in memory (nothing is downloaded or heard), reads them back with the same library, and compares what
  // is in the file with the page. coded: the video is tools/make_test_video.py's, whose left strip codes each frame.
  // The self-test reads pixels as a white page draws them (a saved frame's lines, bar and margins), so it runs on the light theme whatever
  // the page opens on (a session may open black: player.json "black_default"); the page's own theme is put back after.
  async function test(mode) {
    const was = THEME;
    THEME = THEMES.light;
    try { return await runTest(mode); } finally { THEME = was; requestRender(); }
  }
  async function runTest(mode) {
    const checks = [];
    const check = (name, pass, detail) => checks.push({ name, pass: !!pass, detail });
    const result = (error) => ({ passed: checks.filter((c) => c.pass).length, total: checks.length, checks, ...(error ? { error } : {}) });
    if (!VISOND) return result("not a ViSoND session");
    if (typeof VideoEncoder === "undefined") return result("this browser has no video encoder");
    const MB = await lib();
    const cfg = Sonify.debug.cfg;
    const was = { view: [state.t0, state.t1], loop: Sonify.loop, speed: cfg.speed };
    const waveSet = typeof SpiralSound !== "undefined" ? SpiralSound.debug.set : null, drawWas = waveSet && waveSet.draw;
    if (waveSet) waveSet.draw = false;      // the dots and the color wheel are not the video's (?wavesoundtest=1 checks them in a clip)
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
      // the line is looked for between the units' own edges: with no lanes the row is inside the units' box, and the box's outline
      // (one screen pixel, drawn by viewer.js just outside the units on each side) crosses it as two marks that are not the line
      const xi0 = px(layout.x), xi1 = px(layout.x + layout.w);
      const info = await read(made.buffer, (k, g) => {
        const f = frames[k];
        f.head = darkRuns(g.getImageData(xi0, headY, xi1 - xi0, 1).data).map((r) => ({ x: r.x + xi0, n: r.n }));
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
        return Math.min(Math.max(0, (Math.floor((VideoPanel.recT(t) - (VISOND.video.offset_s || 0)) * f + 1e-6) + 0.5) / f), (Number.isFinite(d) ? d : Infinity) - 0.5 / f);
      };
      // 0. the button can be reached in this window: shown, or behind a View button that is shown
      {
        const view = document.getElementById("vviewbtn"), seen = (el) => !!el && el.isConnected && getComputedStyle(el).display !== "none";
        const afterPlay = !!button && button.isConnected && !!button.previousElementSibling && button.previousElementSibling.id === "sonify";
        check("the Save menu button is next to Play and can be reached: shown, or behind View with the View button shown",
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
      const end = Math.min(TE, VISOND.video && VISOND.video.duration_s ? (VISOND.video.offset_s || 0) + VISOND.video.duration_s : TE);
      const blinks = ((VISOND.events || []).find((e) => e.key === "blink") || {}).times_s || [];
      let mid = blinks.find((t) => t > Math.min(600, TS + 0.3 * (end - TS)) && t < end - 2) ?? TS + 0.3 * (end - TS);
      // a session cut into windows (in any order): the window nearest that moment of the recording, so that the video
      // there is the one the whole recording's test sees, kept away from the view's ends for the long loops
      if (VISOND.cuts && VISOND.video) {
        const room = Math.min(600, 0.2 * (TE - TS));
        let best = null;
        for (const c of VISOND.cuts)
          if (c[0] >= TS + room && c[0] <= TE - room && (!best || Math.abs(c[1] - mid) < Math.abs(best[1] - mid))) best = c;
        if (best) mid = best[0] + (VISOND.cut_zero_s || 0);
      }
      // 2. refusals change nothing
      {
        // (at speed 1/100, the lowest the address takes, a loop of 18 s is a clip of 1,800 s: the session need not be 3 hours long)
        const sp = 0.01, loopCap = MAX_S * sp, frames = MAX_S * FPS;
        Sonify.clearLoop(); show(mid - 1, mid + 1);
        const none = await refusal();
        cfg.speed = sp; Sonify.setLoop(mid - (loopCap + 0.5) / 2, mid + (loopCap + 0.5) / 2);
        const before = [state.t0, state.t1].join(), long = await refusal();
        Sonify.setLoop(mid - loopCap / 2, mid + loopCap / 2 + 0.00015);
        const before2 = [state.t0, state.t1].join(), justOver = await refusal();
        const exact = plan(0, loopCap, sp), over = plan(0, loopCap + 0.00015, sp);
        check(`no loop, or a clip over ${MAX_S} s (${MAX_S + 50} s, and just over): refused with the reason, and nothing changes; ${MAX_S} s exactly (${frames.toLocaleString("en-US")} frames) is not over`,
              /loop/.test(none) && new RegExp(`at most ${MAX_S} s`).test(long) && new RegExp(`${MAX_S + 50}\\.0 s`).test(long) && new RegExp(`${MAX_S}\\.03 s`).test(justOver) && [state.t0, state.t1].join() === before2 &&
              before === [state.t0, state.t1].join() && !Sonify.playing && !document.getElementById("vsaving") && exact.n === frames && exact.seconds === MAX_S && over.n === frames + 1,
              { none, long, justOver, exact: exact.n, over: over.n });
      }
      // 2b. a clip the browser has no memory for is refused in words, and the page is left as it was
      {
        cfg.speed = 0.2; show(mid - 0.6, mid + 0.6); Sonify.setLoop(mid - 0.4, mid + 0.35);
        let said = "";
        try { await make(() => { throw new RangeError("Array buffer allocation failed"); }); } catch (err) { said = err.message; }
        check("a clip the browser has no memory for is refused in words (not as a RangeError), and nothing is left over the page",
              /ran out of memory/.test(said) && /shorten the loop or raise the Speed/.test(said) && !document.getElementById("vsaving") && !Sonify.posing && !busy && !Sonify.playing, { said });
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
          const want = Math.floor((VideoPanel.recT(P.time(k)) - (VISOND.video.offset_s || 0)) * fps + 1e-6) % 50, d = circ(E.codes[k], want);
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
          E.made.sound.channels.every((x, c) => x.length === E2.made.sound.channels[c].length && x.every((v, i) => Math.abs(v - E2.made.sound.channels[c][i]) <= 1e-6));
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
      // 7. the Save menu: what is ticked is saved, each thing as a file of its own (caught here, so nothing is saved)
      {
        const got = [], chooseWas = { ...Clip.choose };
        const tickOnly = (keys) => { for (const k of Object.keys(Clip.choose)) Clip.choose[k] = keys.includes(k); Clip.refreshMenu(); };
        HTMLAnchorElement.prototype.click = function () { got.push({ name: this.download, href: this.href }); };
        // the button opens the menu, its Save saves; the test waits for the whole saving and reads every file handed over
        const press = async () => {
          got.length = 0; Sonify.say("", 0);
          if (!Clip.menuOpen) button.click();
          Clip.menu.querySelector(".vsgo").click();
          await Clip.last;
          const out = [];
          for (const g of got) out.push({ name: g.name, bytes: new Uint8Array(await (await fetch(g.href)).arrayBuffer()) });
          return out;
        };
        const shortLoop = () => { cfg.speed = 1; show(mid - 0.6, mid + 0.6); Sonify.setLoop(mid - 0.1, mid + 0.1); };
        try {
          // (a) the menu: its place and boxes, how it closes, and the address
          Clip.closeMenu(); tickOnly(["vis"]); button.click();
          const m = Clip.menu, r = m.getBoundingClientRect(), bar = document.getElementById("bar").getBoundingClientRect();
          const labels = [...m.querySelectorAll("label")].filter((l) => l.querySelector("[data-way]")).map((l) => l.textContent), ticks = [...m.querySelectorAll("input[data-way]")].map((b) => b.checked);
          check("the Save menu opens at the upper left of the window, under the menu bar (8 px from the left, 8 px under the bar, all inside the window), with four boxes in order, ViSoND (video + sound), Video only, Sound only, MIDI file, Zoom in first under them (unticked, 5 s), and Save; only ViSoND ticked",
                Clip.menuOpen && Math.abs(r.left - 8) <= 1 && Math.abs(r.top - (bar.bottom + 8)) <= 3 && r.right <= innerWidth && r.bottom <= innerHeight &&
                JSON.stringify(labels) === JSON.stringify(["ViSoND (video + sound)", "Video only", "Sound only", "MIDI file"]) && JSON.stringify(ticks) === "[true,false,false,false]" && !!m.querySelector(".vsgo") &&
                !m.querySelector("[data-zoom]").checked && m.querySelector("[data-zooms]").value === "5",
                { left: r.left, top: r.top, barBottom: bar.bottom, right: r.right, windowWidth: innerWidth, labels, ticks });
          m.querySelector(".vsclose").click(); const byX = !Clip.menuOpen;
          button.click(); window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); const byEscape = !Clip.menuOpen;
          button.click(); button.click(); const byButton = !Clip.menuOpen;
          check("the Save menu is closed by its ×, by Escape and by the button again", byX && byEscape && byButton, { byX, byEscape, byButton });
          tickOnly(["sound", "midi"]); await sleep(700);
          const q = new URLSearchParams(); Clip.toHash(q);
          Clip.fromHash(new URLSearchParams("vsaveOn=0100")); const readBack = JSON.stringify(Object.values(Clip.choose));
          Clip.fromHash(new URLSearchParams("vsaveOn=02x1")); const refused = JSON.stringify(Object.values(Clip.choose));
          check("what is ticked is in the address (vsaveOn, in the menu's order: 0011 for Sound and MIDI), is read from it, and an address that says anything else is not taken",
                q.get("vsaveOn") === "0011" && /vsaveOn=0011/.test(location.hash) && readBack === "[false,true,false,false]" && refused === readBack,
                { hash: q.get("vsaveOn"), inAddress: /vsaveOn=0011/.test(location.hash), readBack, refused });
          // (b) nothing ticked, no loop, a loop too long for video and sound
          tickOnly([]); button.click(); got.length = 0; Sonify.say("", 0); Clip.menu.querySelector(".vsgo").click(); await sleep(60);
          check("Save with nothing ticked saves nothing, says to tick something and leaves the menu open", got.length === 0 && /tick what to save/.test(Sonify.status()) && Clip.menuOpen, { status: Sonify.status() });
          Clip.closeMenu();
          Sonify.clearLoop(); tickOnly(["vis", "sound", "midi"]);
          let files = await press(); const none = Sonify.status();
          button.click(); const shown = Clip.menu.querySelector(".vsnote").textContent; Clip.closeMenu();
          check("with no loop nothing is saved: the status line says nothing was saved and to make a loop, and the menu itself says to Shift + drag",
                files.length === 0 && /nothing saved/.test(none) && /make a loop first/.test(none) && /Shift \+ drag/.test(shown), { none, shown });
          const tooLongS = MAX_S + 50, tooLongSpeed = 0.01;      // (a loop of 18.5 s at 1/100 speed: 1,850 s)
          cfg.speed = tooLongSpeed; Sonify.setLoop(mid - tooLongS * tooLongSpeed / 2, mid + tooLongS * tooLongSpeed / 2); tickOnly(["vis", "video", "sound", "midi"]);
          files = await press(); const longSaid = Sonify.status();
          check(`a loop too long for video and sound (${tooLongS} s) still saves the MIDI file, and the status line says which are not saved and why`,
                (Sonify.midiOf(Sonify.loop.a, Sonify.loop.b, tooLongSpeed, tooLongS).notes.length ? files.length === 1 && /\.mid$/.test(files[0].name) : files.length === 0 && /the MIDI file \(no note is sounded/.test(longSaid)) && new RegExp(`the ViSoND clip \\(a clip is at most ${MAX_S} s long`).test(longSaid) && /the video \(/.test(longSaid) && /the sound \(/.test(longSaid),
                { files: files.map((f) => f.name), longSaid });
          // (c) each thing alone, then together
          shortLoop();
          const lp0 = { ...Sonify.loop }, sounds = await wanted();
          tickOnly(["vis", "midi"]); const noteTwo = Clip.menu.querySelector(".vsnote").textContent;
          tickOnly(["midi"]); const noteOne = Clip.menu.querySelector(".vsnote").textContent;
          check("the menu's note tells that the browser may ask to allow several downloads when more than one thing is ticked, and not when one is",
                /may ask once to allow several downloads/.test(noteTwo) && !/several downloads/.test(noteOne) && /^Loop /.test(noteOne), { noteTwo, noteOne });
          tickOnly(["vis"]); files = await press();
          const mp4 = files[0], stat = Sonify.status();
          check("with only ViSoND ticked the menu saves one MP4 under the name made for the window, and says in the status line that it did, with its sound or why not",
                files.length === 1 && mp4.name === fileName(lp0.a, lp0.b, 1) && mp4.bytes.length > 1000 && /clip saved/.test(stat) &&
                (sounds ? /with sound/ : /no sound: this browser cannot make AAC or Opus sound/).test(stat) && !Clip.menuOpen,
                { name: mp4 && mp4.name, bytes: mp4 && mp4.bytes.length, status: stat, sounds });
          const pic = async (bytes) => {
            const frames = [], info = await read(bytes.buffer, (k, g) => frames.push(g.getImageData(0, 0, g.canvas.width, g.canvas.height).data));
            return { info, frames, sound: await readSound(bytes.buffer) };
          };
          const A = await pic(mp4.bytes);
          tickOnly(["video"]); files = await press();
          const V = files[0] ? await pic(files[0].bytes) : null;
          check("with only Video ticked: one MP4 ending _video, with as many frames at the same times as the ViSoND clip, and no sound track",
                files.length === 1 && files[0].name === fileName(lp0.a, lp0.b, 1, "video") && V && V.sound === null && V.info.times.length === A.info.times.length &&
                V.info.times.every((t, k) => Math.abs(t - A.info.times[k]) < 1e-4) && /saved to the browser's downloads: .*_video\.mp4/.test(Sonify.status()),
                { name: files[0] && files[0].name, hasSound: V && V.sound !== null, frames: V && V.info.times.length, wanted: A.info.times.length });
          tickOnly(["vis", "video"]); files = await press();
          const P1 = files.find((f) => !/_video/.test(f.name)), P2 = files.find((f) => /_video/.test(f.name));
          const B1 = P1 && (await pic(P1.bytes)), B2 = P2 && (await pic(P2.bytes));
          const same = !!B1 && !!B2 && B1.frames.length === B2.frames.length && B1.frames.every((f, k) => meanDiff(f, B2.frames[k], 1) === 0);
          check("ViSoND and Video ticked together: two files, the second the first without its sound track and its pictures identical to the first's, frame for frame (the picture is copied, not encoded again)",
                files.length === 2 && !!P1 && !!P2 && same && B2.sound === null && (sounds ? B1.sound !== null : B1.sound === null) && P2.bytes.length <= P1.bytes.length && B1.info.times.length === B2.info.times.length,
                { names: files.map((f) => f.name), same, sizes: files.map((f) => f.bytes.length), sound: [!!B1 && B1.sound !== null, !!B2 && B2.sound !== null] });
          tickOnly(["sound"]); files = await press();
          const wv = files[0] ? SaveFiles.readWav(files[0].bytes) : null, secs = plan(lp0.a, lp0.b, 1).seconds;
          const ref = await Sonify.renderSound(lp0.a, lp0.b, 1, secs);
          let worstWav = 0;
          if (wv && wv.channels[0].length === ref.channels[0].length) ref.channels.forEach((x, c) => { for (let i = 0; i < x.length; i++) worstWav = Math.max(worstWav, Math.abs(wv.channels[c][i] - Math.max(-1, Math.min(1, x[i])))); });
          else worstWav = Infinity;
          const peak = ref.channels[0].reduce((mx, v) => Math.max(mx, Math.abs(v)), 0);
          check("with only Sound ticked: one WAV file (16 bits, 48 kHz, stereo) as long as the clip, holding the sound a clip makes for the loop, to within 1.5 steps of 16 bits",
                files.length === 1 && files[0].name === fileName(lp0.a, lp0.b, 1, "sound") && !!wv && wv.nch === 2 && wv.rate === 48000 && wv.bits === 16 && wv.channels[0].length === Math.round(secs * 48000) &&
                worstWav <= 1.5 / 32768 + 1e-9 && /sound alone/.test(Sonify.status()) && (peak > 0 || ref.notes === 0),
                { name: files[0] && files[0].name, nch: wv && wv.nch, rate: wv && wv.rate, length: wv && wv.channels[0].length, wanted: Math.round(secs * 48000), worstWav, peak });
          // (d) the MIDI file, against the notes the session's own data give. A loop that sounds no note has no MIDI file (a file of
          // silence is not saved), as on a page with few marks: the first thing is that refusal, then the loop moves to the first note.
          const rolls = VISOND.rolls || [], pitchOf = Sonify.debug.rollPitch;
          const noteCount = (lp) => Sonify.midiOf(lp.a, lp.b, 1, lp.b - lp.a).notes.length;
          const silentLoop = noteCount(lp0) === 0;
          let lpM = lp0;
          if (silentLoop) {
            tickOnly(["midi"]); files = await press();
            check("with only MIDI ticked in a loop that sounds no note: no file is made, and the status line says why",
                  files.length === 0 && /nothing saved/.test(Sonify.status()) && /no note is sounded in this loop/.test(Sonify.status()), { files: files.map((f) => f.name), status: Sonify.status() });
            let first = null;                                                 // the first note of any lane that is on
            rolls.forEach((rl, l) => { if (cfg.rollOn[l]) for (let k = 0; k < rl.times_s.length; k++) if (pitchOf[l][rl.rows[k]] >= 0 && (first === null || rl.times_s[k] < first)) first = rl.times_s[k]; });
            if (first !== null) { lpM = { a: Math.max(0, first - 0.05), b: first + 0.6 }; Sonify.setLoop(lpM.a, lpM.b); }
          }
          let mf = null;
          if (noteCount(lpM)) { tickOnly(["midi"]); files = await press(); mf = files[0] ? SaveFiles.readMidi(files[0].bytes) : null; }
          if (!noteCount(lpM)) console.info("clip test: no loop with a note was found on this page; the MIDI file's contents are not tried");
          else if (mf && rolls.length && !(VISOND.events || []).some((e) => cfg[`ev_${e.key}_on`] && e.times_s.some((t) => t >= lpM.a && t < lpM.b))) {
            const TPS = 1920, hasUnits = VISOND.raster !== false, nTr = VISOND.tracks.length, chOf = (i) => (i < 9 ? i : i + 1), wantOn = [], wantOff = [], lanes = [];
            rolls.forEach((rl, l) => {
              if (!cfg.rollOn[l]) return;
              const ch = chOf((hasUnits ? nTr + 1 : 0) + l);
              let n = 0;
              for (let k = 0; k < rl.times_s.length; k++) {
                const t = rl.times_s[k], p = pitchOf[l][rl.rows[k]];
                if (!(t >= lpM.a && t < lpM.b && p >= 0)) continue;
                const on = Math.round((t - lpM.a) * TPS), off = Math.max(on + 1, Math.round((t - lpM.a + rl.dur_ms[k] / 1000) * TPS));
                wantOn.push(`${ch}/${p}/${on}/${rl.velocity[k]}`); wantOff.push(`${ch}/${p}/${off}`); n++;
              }
              if (n) lanes.push({ name: rl.label, ch, program: cfg.rollProg[l], cc: { 7: cfg.rollVol ? cfg.rollVol[l] : rl.volume_cc, 10: rl.pan_cc, 72: cfg.ring } });
            });
            const gotOn = [], gotOff = [], tracks = mf.tracks.slice(1);
            tracks.forEach((t) => t.events.forEach((e) => { if (e.kind === "on") gotOn.push(`${e.ch}/${e.a}/${e.tick}/${e.b}`); else if (e.kind === "off") gotOff.push(`${e.ch}/${e.a}/${e.tick}`); }));
            const setupOk = lanes.length === tracks.length && lanes.every((ln, i) => tracks[i] && tracks[i].name === ln.name &&
              tracks[i].events.some((e) => e.kind === "program" && e.ch === ln.ch && e.a === ln.program && e.tick === 0) &&
              Object.entries(ln.cc).every(([c, v]) => tracks[i].events.some((e) => e.kind === "cc" && e.ch === ln.ch && e.a === +c && e.b === v && e.tick === 0)));
            check(`with only MIDI ticked: one .mid file, format 1, 960 ticks a quarter note at 120 a minute, one track for each fish with its name, instrument, volume, pan and release, and every note the session's data give in the loop (${wantOn.length}): channel, pitch, velocity, start and end each to a tick`,
                  files.length === 1 && files[0].name === fileName(lpM.a, lpM.b, 1, "midi") && mf.format === 1 && mf.ppq === 960 && mf.tempoUs === 500000 && wantOn.length > 0 && setupOk &&
                  JSON.stringify(gotOn.sort()) === JSON.stringify(wantOn.sort()) && JSON.stringify(gotOff.sort()) === JSON.stringify(wantOff.sort()) && /MIDI file .* notes on \d+ track/.test(Sonify.status()),
                  { name: files[0] && files[0].name, tracks: tracks.map((t) => t.name), wantTracks: lanes.map((l) => l.name), notes: [gotOn.length, wantOn.length], setupOk, status: Sonify.status() });
          } else if (mf) {
            check("with only MIDI ticked: one .mid file that reads back as format 1 with at least one track of notes", files.length === 1 && mf.format === 1 && mf.tracks.length >= 2 && mf.tracks.slice(1).some((t) => t.events.some((e) => e.kind === "on")),
                  { tracks: mf.tracks.length, name: files[0] && files[0].name });
          } else check("with only MIDI ticked: one .mid file is saved", false, { files: files.map((f) => f.name), status: Sonify.status() });
          if (lpM !== lp0) { Sonify.setLoop(lp0.a, lp0.b); render(); }
          // (e) all four at once: one rendering of the sound serves the clip and the sound file
          const renders = [], realRender = Sonify.renderSound;
          Sonify.renderSound = function (...args) { renders.push(args); return realRender.apply(this, args); };
          try { tickOnly(["vis", "video", "sound", "midi"]); files = await press(); } finally { Sonify.renderSound = realRender; }
          const ends = files.map((f) => f.name.replace(/^.*?s_x\d+(?:\.\d+)?/, "")).sort().join("|");
          const wantEnds = silentLoop ? [".mp4", "_sound.wav", "_video.mp4"] : [".mid", ".mp4", "_sound.wav", "_video.mp4"];
          check(`all four ticked: ${silentLoop ? "three files (no .mid: the loop sounds no note, and the status line says so)" : "four files"}, each ending as its kind (${wantEnds.join(", ")}), and the sound is rendered once for the clip and the sound file together`,
                files.length === wantEnds.length && ends === wantEnds.join("|") && renders.length === 1 && /saved to the browser's downloads/.test(Sonify.status()) &&
                (!silentLoop || /not saved: the MIDI file \(no note is sounded/.test(Sonify.status())), { ends, renders: renders.length, status: Sonify.status() });
          // (f) each fish's volume slider: in the sound, in the MIDI file and in the address
          if (VISOND.lane_volume && rolls.length) {
            const sl = document.querySelector('#vsound [data-key="rollVol"][data-i="0"]'), was = cfg.rollVol[0], rollWas = cfg.rollOn.slice(), r0 = rolls[0];
            let a2 = null;
            for (let k = 0; k + 3 < r0.times_s.length && a2 === null; k++) if (r0.times_s[k + 3] - r0.times_s[k] < 0.45 && pitchOf[0][r0.rows[k]] >= 0) a2 = r0.times_s[k] - 0.01;
            const rms = (ch) => Math.sqrt(ch.reduce((s, v) => s + v * v, 0) / ch.length);
            const move = (v) => { sl.value = String(v); sl.dispatchEvent(new Event("input", { bubbles: true })); };
            try {
              cfg.rollOn = rolls.map((_, l) => l === 0);              // the first fish alone, 0.5 s of its own notes
              move(127); const full = await Sonify.renderSound(a2, a2 + 0.5, 1, 0.5);
              move(64); await sleep(700); const half = await Sonify.renderSound(a2, a2 + 0.5, 1, 0.5);
              const dB = 20 * Math.log10(rms(half.channels[0]) / rms(full.channels[0]));
              const inAddress = /vrollVol=64\./.test(location.hash), titled = /volume 64 of 127/.test(sl.title);
              cfg.rollOn = rollWas; Sonify.setLoop(Math.max(0, a2 - 0.05), a2 + 0.6); tickOnly(["midi"]); files = await press();     // a loop with the first fish's own notes
              const mm = files[0] ? SaveFiles.readMidi(files[0].bytes) : null, t0 = mm && mm.tracks.find((t) => t.name === r0.label);
              check(`each fish has a volume slider (0 to 127, starting on its own level): set to 64 it is in cfg.rollVol, in the address and in the slider's title, it is the volume (controller 7) of that fish's track in the MIDI file, and the sound of that fish alone is ${dB.toFixed(1)} dB (40 log10(64 / 127) = -11.9)`,
                    sl && sl.min === "0" && sl.max === "127" && cfg.rollVol[0] === 64 && inAddress && titled && !!t0 && t0.events.some((e) => e.kind === "cc" && e.a === 7 && e.b === 64) && dB < -10.4 && dB > -13.4,
                    { min: sl && sl.min, max: sl && sl.max, value: cfg.rollVol[0], inAddress, titled, midiVolume: t0 && t0.events.filter((e) => e.kind === "cc" && e.a === 7).map((e) => e.b), dB: +dB.toFixed(2), a2 });
            } finally { cfg.rollOn = rollWas; move(was); }
          }
        } finally { delete HTMLAnchorElement.prototype.click; Object.assign(Clip.choose, chooseWas); Clip.closeMenu(); }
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
          let q = mid, last = TS;              // the middle of a second with no wave, on a session with the waves' own sound
          for (const w of (waveSet && SpiralSound.debug.W ? SpiralSound.debug.W.waves : [])) { if (last > TS && w.t0 - last >= 1) { q = last + 0.5; break; } last = Math.max(last, w.t1); }
          const a = q - 0.2, tm = [q - 0.04, q + 0.21, q + 0.36];
          cfg.speed = 0.5; show(q - 0.6, q + 0.6); Sonify.setLoop(a, q + 0.4); cfg.vol = 0.7;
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
      if (mode === "long" || mode === "longest") {
        // A long clip, with its sound, made for real and read back. long: 30 s of the recording at 1/10 speed, 300 s, 9,000 frames (the
        // longest a save was from 2026-12-12 to 2026-12-20). longest: the longest a save may be (Matt, 2026-12-20: "30 minutes"), MAX_S s,
        // 54,000 frames: 30 minutes of the recording at its own speed where the session is that long, else the loop that fits at the
        // speed that makes MAX_S s (1/100 at the slowest). Minutes of work and gigabytes of memory: only with ?cliptest=long or longest.
        const secs = mode === "longest" ? MAX_S : 300, want = secs * FPS;
        const sp = mode === "longest" ? Math.max(0.01, Math.min(1, (TE - TS - 2) / secs)) : 0.1, len = secs * sp;
        const a0 = mode === "longest" ? Math.min(Math.max(TS + 1, mid - len / 2), TE - 1 - len) : mid - len / 2;
        cfg.speed = sp; show(a0 - 5, a0 + 35); Sonify.setLoop(a0, a0 + len);
        const heap = () => (performance.memory ? performance.memory.usedJSHeapSize : 0);
        let peak = heap(), why = "", made = null, frames = 0, lastT = 0, sampleCount = 0;
        const watch = setInterval(() => { peak = Math.max(peak, heap()); }, 500), t0 = performance.now();
        try { made = await make(); } catch (err) { why = err.message; }
        clearInterval(watch);
        const took = (performance.now() - t0) / 1000;
        let info = null, snd = null, counted = 0;
        if (made) {
          const input = new MB.Input({ formats: MB.ALL_FORMATS, source: new MB.BufferSource(made.buffer) });
          const track = await input.getPrimaryVideoTrack();
          counted = (await track.computePacketStats()).packetCount;
          if (mode === "longest") {         // the frames are counted from the file's packets: decoding 54,000 of them would take minutes more
            frames = counted; lastT = (await track.computeDuration()) - 1 / FPS;
          } else for await (const s of new MB.VideoSampleSink(track).samples()) { frames++; lastT = s.timestamp; s.close(); }
          info = { duration: await track.computeDuration(), codec: await track.getCodec(), width: await track.getDisplayWidth(), height: await track.getDisplayHeight() };
          const at = await input.getPrimaryAudioTrack();
          if (at) snd = { codec: await at.getCodec(), duration: await at.computeDuration(), rate: await at.getSampleRate() };
          input.dispose();
        }
        const sounds = await wanted();
        check(`${mode === "longest" ? "the longest clip" : "a long clip"}: ${+len.toFixed(2)} s of the recording at ${+sp.toFixed(4)} × real time makes a ${secs} s clip, ${want.toLocaleString("en-US")} frames at 30 a second, H.264 in MP4, with its sound as long as the picture (made in ${took.toFixed(0)} s, ${made ? (made.buffer.byteLength / 1e6).toFixed(0) : "?"} MB file, JS heap peak ${(peak / 1e6).toFixed(0)} MB)`,
              !!made && made.frames === want && frames === want && counted === want && Math.abs(info.duration - secs) <= 1 / 30 + 1e-3 && info.codec === "avc" && Math.abs(lastT - want / 30 + 1 / 30) < 1e-3 &&
              (sounds ? !!snd && Math.abs(snd.duration - secs) < 0.1 : !snd), { why, tookS: +took.toFixed(1), bytes: made && made.buffer.byteLength, heapPeakMB: Math.round(peak / 1e6), frames, counted, info, snd, size: made && [made.width, made.height] });
      }
      // Zoom in first: a 1 s zoom before a short loop. The picture's frames are told by the view each was drawn with.
      {
        cfg.speed = 1; show(mid - 0.6, mid + 0.6); Sonify.setLoop(mid - 0.3, mid + 0.3);
        const seen = (into) => () => { into.push([state.t0, state.t1, state.n0, state.n1]); };
        const before = [state.t0, state.t1, state.n0, state.n1].join(), plain = [], zoomed = [];
        let drawn0 = null;          // the zoomed video's first frame as drawn
        const a = await make(seen(plain), { sound: false }), z = await make((k, t, canvas) => {
          seen(zoomed)();
          if (k === 0) drawn0 = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
        }, { zoom: 1, keepSound: true });
        const n = Math.round(zoomLead(1) * FPS), hold = Math.round(HOLD_S * FPS), spans = zoomed.slice(0, n).map((v) => v[1] - v[0]);
        const whole = [TS, TE, 0, lay().Y], same = (u, v, tol) => u.every((x, i) => Math.abs(x - v[i]) <= tol);
        const quiet = z.rendered ? z.rendered.channels.every((x) => x.subarray(0, Math.round(zoomLead(1) * z.rendered.rate)).every((v) => v === 0)) : true;
        check("zoom in first: 2 s more, 1 s on the whole recording and all units, then ever closer to the view the loop opens with, silent until it plays; the view is as before after",
              z.frames === a.frames + n && zoomed.slice(0, hold).every((v) => same(v, whole, 1e-6)) &&
              spans.every((s, i) => i === 0 || s <= spans[i - 1] + 1e-9) && spans[n - 1] < 1.2 * (plain[0][1] - plain[0][0]) &&
              same(zoomed[n], plain[0], 1e-6) && quiet && [state.t0, state.t1, state.n0, state.n1].join() === before,
              { frames: [a.frames, z.frames], first: zoomed[0], lastOfZoom: zoomed[n - 1], opens: plain[0], quiet });
        // the cover pictures a file holds
        const covers = async (buffer) => {
          const input = new MB.Input({ formats: MB.ALL_FORMATS, source: new MB.BufferSource(buffer) });
          const tags = await input.getMetadataTags(); input.dispose();
          return (tags.images || []).filter((i) => i.kind === "coverFront");
        };
        const mine = await covers(z.buffer), alone = await covers(await withoutSound(z.buffer)), unzoomed = await covers(a.buffer);
        let diff = Infinity, size = null;
        if (mine.length === 1) {
          const picture = await createImageBitmap(new Blob([mine[0].data], { type: mine[0].mimeType }));
          const c = document.createElement("canvas"); c.width = picture.width; c.height = picture.height;
          const cg = c.getContext("2d", { willReadFrequently: true }); cg.drawImage(picture, 0, 0);
          size = [picture.width, picture.height];
          if (picture.width === z.width && picture.height === z.height) diff = +meanDiff(drawn0, cg.getImageData(0, 0, c.width, c.height).data).toFixed(2);
        }
        check("zoom in first: the file's cover picture, shown before the video plays, is its first frame, on the whole recording; the video without sound keeps it, and a video saved without the zoom has none",
              mine.length === 1 && diff === 0 && alone.length === 1 && unzoomed.length === 0,
              { covers: mine.length, size, meanDifference: diff, withoutSound: alone.length, withoutZoom: unzoomed.length });
      }
      check("the window kept its size while the test ran (if not, checks above that failed are to be run again)", sizeNow() === size0,
            { atStart: size0, atEnd: sizeNow() });
    } catch (err) {
      check("the clip checks ran", false, err.stack || err.message);
    } finally {
      cfg.speed = was.speed;
      if (waveSet) waveSet.draw = drawWas;
      if (was.loop) Sonify.setLoop(was.loop.a, was.loop.b); else Sonify.clearLoop();
      state.t0 = was.view[0]; state.t1 = was.view[1]; clampView(); computeLayout(); requestRender();
    }
    return result();
  }

  return { setup, save: saveWays, saveWays, make, makeSound, makeMidi, withoutSound, plan, fileName, test, addLayer, openMenu, closeMenu, refreshMenu,
           toHash, fromHash, get last() { return lastSave; }, get menu() { return menu; }, get menuOpen() { return !!menu && menu.style.display === "block"; }, choose, MAX_S, get busy() { return busy; } };
})();
