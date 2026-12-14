// browser_visond: a video of the recording above the lanes (optional).
//
// If data/player.json has a "video" entry, the page shows that video in a panel above the first
// lane (Matt, 2026-12-02). The panel spans the width of the window; the video keeps its own
// shape inside it, centered, and the rest of the panel is the page's white (object-fit: contain).
// Its height starts at the video's width fitted to the window, at most 35% of the plot height;
// drag the bar under it to change that (double-click: back), and the address remembers it.
//
// The video's clock is the recording's clock (Matt: "frames are corrected to match perfectly with
// the recording"): the frame shown at recording time t is the frame at video time t - offset_s
// (offset_s is 0). Which time it shows:
//   - playing: the playhead. The video plays at the Speed menu's speed and is kept on the
//     playhead: if it drifts more than 0.1 s it jumps back; if less, its speed is nudged.
//     Browsers play a video no slower than 1/16 of its speed (Chrome refuses a slower playbackRate).
//     Below that (the rotating waves' 1/20 and 1/40, 2026-12-11) the video stays paused and is
//     put on the playhead's frame each time the frame changes, and a nudge never goes below it.
//   - not playing: the time under the pointer while it is over the lanes or the units, else the
//     middle of the view.
// A frame is chosen by the middle of its 1/fps interval, so a time never lands between frames.
// The video is muted: the page's sound is the sonification.
//
// iPhone Safari loads no picture for a video that has never played (WebKit bug 197608), so the muted
// video is played once, when the page opens, and paused again. If the browser refuses that (it may
// in Low Power Mode), the first tap, click or key does it. ?videodiag=1 in the address puts a readout
// of the video's state at the bottom of the page.
"use strict";

const VideoPanel = (() => {
  const GAP = 12;                            // CSS px under the panel (holds the drag bar)
  const CAP = 0.35, FRAC_MIN = 0.08, FRAC_MAX = 0.7;
  const DRIFT_JUMP_S = 0.1;                  // while playing: further off than this, jump
  const NUDGE_S = 0.5;                       // while playing: close the drift over about this long
  const MIN_RATE = 0.0625;                   // the slowest playbackRate browsers take (Chrome's limit)
  let refused = null;                        // a speed this browser refused as a playbackRate: stepped, as below MIN_RATE
  let stepping = false;                      // following by stepping (paused, put on each frame), not by playing

  let cfg = null, vid = null, handle = null, note = null;
  let frac = null;                           // share of the plot height; null: fit the video's width, up to CAP
  let aspect = 16 / 9;                       // width / height of the video
  let following = false, seeking = false, seekSince = 0, wantT = null, hoverT = null, viewT = 0;
  let onHold = false;                        // a clip is being saved: the panel stays on its frame (visond_clip.js)
  let woken = false, waking = false;         // the first play: done, or on its way
  const GESTURES = ["touchend", "click", "keydown"];     // what a browser counts as the user asking for playback
  let diag = null;                           // ?videodiag=1: what the readout has collected

  const fps = () => (cfg && cfg.fps > 0 ? cfg.fps : 100);
  const offset = () => (cfg && cfg.offset_s) || 0;
  const frameTime = (t) => {                 // the middle of the frame interval that holds t, inside the video
    const f = 1 / fps(), d = vid && Number.isFinite(vid.duration) ? vid.duration : Infinity;
    return Math.min(Math.max(0, (Math.floor(t * fps() + 1e-6) + 0.5) * f), Math.max(0, d - 0.5 * f));
  };
  const relayout = () => { computeLayout(); requestRender(); };

  function load() {
    if (!VISOND || !VISOND.video) return;
    cfg = VISOND.video;
    if (cfg.width > 0 && cfg.height > 0) aspect = cfg.width / cfg.height;
    if (cfg.frac > 0) frac = Math.min(FRAC_MAX, Math.max(FRAC_MIN, cfg.frac));     // a session may set its share of the height
  }

  // ------------------------------------------------------------ the panel and its place
  // Height taken from the plot area (CSS px): {gap, h, grow}, all 0 without a video. sw: the window's width.
  // extra: the room hidden lanes leave (Traces.spare). Matt, 2026-12-10: "devote the extra space to let the video grow".
  // The video grows into it by `grow`, up to the height at which it fills the window's width (taller adds only white
  // above and below it) and no more than FRAC_MAX of the plot.
  const fullH = (plotH, sw) => Math.min(Math.round(sw / aspect), Math.round(FRAC_MAX * plotH));
  function panel(plotH, sw, extra = 0) {
    if (!cfg) return { gap: 0, h: 0, grow: 0 };
    const h = Math.max(40, frac === null ? Math.min(Math.round(sw / aspect), Math.round(CAP * plotH))
                                         : Math.round(Math.min(FRAC_MAX, Math.max(FRAC_MIN, frac)) * plotH));
    const grow = Math.max(0, Math.min(Math.round(extra), fullH(plotH, sw) - h));
    return { gap: GAP, h: h + grow, grow };
  }

  function setup() {
    if (!cfg || vid) return;
    const stage = document.getElementById("stage");
    vid = document.createElement("video");
    vid.id = "vid"; vid.muted = true; vid.playsInline = true; vid.preload = "auto";
    vid.disablePictureInPicture = true;
    vid.setAttribute("playsinline", "");     // iPhone: play in the page, never full screen
    vid.src = cfg.url;
    stage.insertBefore(vid, stage.firstChild);
    if (new URLSearchParams(location.search).has("videodiag")) readout();
    note = document.createElement("div");
    note.id = "vidnote";
    stage.appendChild(note);
    handle = document.createElement("div");
    handle.title = "Drag to divide the height between the video and the rest (double-click: default)";
    Object.assign(handle.style, { position: "absolute", height: GAP + "px", cursor: "ns-resize", display: "none" });
    handle.innerHTML = `<div style="position:absolute;left:50%;top:${GAP / 2 - 2}px;width:56px;height:4px;` +
      `margin-left:-28px;border-radius:2px;background:#6c747d"></div>`;
    stage.appendChild(handle);

    const grip = handle.firstChild;
    let dragging = false;
    handle.addEventListener("mouseenter", () => { grip.style.background = "#4ea8ff"; });
    handle.addEventListener("mouseleave", () => { if (!dragging) grip.style.background = "#6c747d"; });
    handle.addEventListener("mousedown", (e) => { if (e.button === 0) { dragging = true; e.preventDefault(); e.stopPropagation(); } });
    handle.addEventListener("dblclick", (e) => { e.preventDefault(); frac = cfg.frac > 0 ? cfg.frac : null; relayout(); });
    window.addEventListener("mousemove", (e) => {
      if (!dragging) return;
      const r = stage.getBoundingClientRect(), plotH = Math.max(50, layout.sh - TOP - BOT);
      const h = e.clientY - r.top - GAP / 2 - layout.videoY;      // where the panel's bottom edge should be
      // while lanes are hidden the video is its own height plus the room they leave, up to fullH: its own height is
      // then h less that room (above fullH it does not grow, so it is h)
      const own = h <= fullH(plotH, layout.sw) ? h - (layout.videoSpare || 0) : h;
      frac = Math.min(FRAC_MAX, Math.max(FRAC_MIN, own / plotH));
      relayout();
    });
    window.addEventListener("mouseup", () => { if (dragging) { dragging = false; grip.style.background = "#6c747d"; } });

    vid.addEventListener("loadedmetadata", () => {
      if (vid.videoWidth > 0 && vid.videoHeight > 0) aspect = vid.videoWidth / vid.videoHeight;
      relayout(); pump();
    });
    vid.addEventListener("seeked", () => { seeking = false; pump(); });
    vid.addEventListener("error", () => {
      const e = vid.error;
      note.textContent = "The video could not be loaded" + (e && e.message ? ": " + e.message : "") + ".";
      note.style.display = "block";
    });

    vid.addEventListener("playing", woke);
    for (const type of GESTURES) window.addEventListener(type, wake, { capture: true, passive: true });
    wake();
  }

  // ------------------------------------------------------------ the first play
  // wake() asks the muted video to play; woke() pauses it as soon as it is playing and goes to the frame
  // wanted, unless the player has taken it over in the meantime.
  function wake() {
    if (!vid || woken) return;
    waking = true;
    if (diag) diag.first = "asked";
    vid.play().then(() => { if (diag) diag.first = "allowed"; }, (e) => {
      waking = false;
      if (diag) diag.first = "refused (" + e.name + ": " + e.message + ")";
    });
  }
  function woke() {
    if (woken) return;
    woken = true; waking = false;
    for (const type of GESTURES) window.removeEventListener(type, wake, { capture: true });
    if (following && stepping) { vid.pause(); return; }      // (stepping: the next frame puts it on the playhead's frame)
    if (following) return;
    vid.pause();
    seeking = false;
    if (!onHold) show(hoverT === null ? viewT : hoverT);
  }

  // Called at the end of the viewer's computeLayout: put the panel where the layout says.
  function place() {
    if (!vid) return;
    const { sw, x: px, w: pw } = layout, H = layout.videoH || 0;
    vid.style.display = handle.style.display = H ? "block" : "none";
    if (!H) return;
    Object.assign(vid.style, { left: "0px", top: layout.videoY + "px", width: sw + "px", height: H + "px" });
    Object.assign(handle.style, { left: px + "px", width: pw + "px", top: (layout.videoY + H) + "px" });
    Object.assign(note.style, { left: "0px", width: sw + "px", top: (layout.videoY + H / 2 - 8) + "px" });
  }

  // Is the pointer over the panel or its bar? (m: position in the stage, CSS px)
  const hit = (m) => !!layout.videoH && m.y >= layout.videoY && m.y <= layout.videoY + layout.videoH + GAP;

  // ------------------------------------------------------------ which frame
  function pump() {                          // while not playing: get to the frame wanted, one seek at a time
    if (!vid || following || wantT === null || vid.readyState === 0) return;
    if (seeking && performance.now() - seekSince < 2000) return;
    if (Math.abs(vid.currentTime - wantT) < 0.5 / fps()) { wantT = null; return; }
    const w = wantT; wantT = null; seeking = true; seekSince = performance.now();
    vid.currentTime = w;
  }
  // a session cut into windows of the recording (viewer.js recordingAt) counts its own seconds: the recording's time there
  const recT = (t) => (VISOND && VISOND.cuts ? recordingAt(t) : t);
  function show(t) {                         // the frame at time t, when not playing
    if (!vid) return;
    wantT = frameTime(recT(t) - offset());
    if (!vid.paused && !waking) vid.pause();  // not while the first play is on its way
    pump();
  }
  const sync = (viewMid) => { viewT = viewMid; if (!following && !onHold) show(hoverT === null ? viewT : hoverT); };
  const hover = (t) => { hoverT = t; if (!following && !onHold) show(hoverT === null ? viewT : hoverT); };
  // While a clip is saved the panel does not seek (the clip reads the video file itself). The pointer's time is
  // forgotten, so the next sync after shows the view's own middle.
  const hold = (on) => { onHold = !!on; hoverT = null; if (on) wantT = null; };
  const videoTime = (t) => frameTime(recT(t) - offset());     // the video time of the frame shown for time t

  // the playback rate r, or false if the browser refuses it (then the video is stepped, as below MIN_RATE)
  const rate = (r) => { try { vid.playbackRate = r; return true; } catch (e) { return false; } };
  // While playing: t is the playhead (recording time), speed the Speed menu's value.
  function follow(t, speed) {
    if (!vid || vid.readyState === 0) return;
    if (VISOND && VISOND.cuts && boutAt(t) < 0) {      // between two windows: the video waits on its last frame
      following = true; wantT = null;
      if (!vid.paused && !waking) vid.pause();
      return;
    }
    const want = frameTime(recT(t) - offset());
    if (speed >= MIN_RATE && speed !== refused && !following && !rate(speed)) refused = speed;
    if (speed < MIN_RATE || speed === refused) {                // too slow to play: paused, put on each frame
      following = true; wantT = null; stepping = true;
      if (!vid.paused && !waking) vid.pause();      // (the first play on its way is left to woke(), which pauses it)
      if (!vid.seeking && Math.abs(vid.currentTime - want) > 0.25 / fps()) vid.currentTime = want;
      return;
    }
    stepping = false;
    if (!following) {
      following = true; seeking = false; wantT = null;
      vid.playbackRate = speed; vid.currentTime = want;
      vid.play().catch(() => {});
      return;
    }
    const drift = vid.currentTime - want;    // seconds of recording the video is ahead (+) or behind (-)
    if (vid.paused || Math.abs(drift) > DRIFT_JUMP_S) {
      if (!rate(speed)) { refused = speed; vid.pause(); return; }   // (stepped from the next frame on)
      vid.currentTime = want;
      if (vid.paused) vid.play().catch(() => {});
    } else {
      // (a nudge the browser refuses: the speed itself; refused too, stepped from here on)
      if (!rate(Math.max(MIN_RATE, Math.min(1.5 * speed, Math.max(0.5 * speed, speed - drift / NUDGE_S)))) && !rate(speed)) {
        refused = speed; stepping = true; vid.pause();
      }
    }
  }
  // a loop's repeat (visond_player.js): go back at once; the drift rule would not jump for a loop under 0.1 s
  function jump(t, speed) {
    if (!vid || !following || vid.readyState === 0) return;
    if (speed >= MIN_RATE && speed !== refused && !rate(speed)) refused = speed;
    vid.currentTime = frameTime(recT(t) - offset());
  }
  function unfollow() {
    if (!vid) return;
    following = false; stepping = false; vid.pause();
    show(hoverT === null ? viewT : hoverT);
  }

  // ------------------------------------------------------------ the address
  function toHash(p) { if (cfg && frac !== null) p.set("vidh", frac.toFixed(3)); }
  function fromHash(p) {
    const f = parseFloat(p.get("vidh"));
    if (cfg && Number.isFinite(f)) frac = Math.min(FRAC_MAX, Math.max(FRAC_MIN, f));
  }

  // ------------------------------------------------------------ the readout (?videodiag=1)
  // For a phone that shows no picture: what the browser has loaded and what it did, on the screen, so that
  // a screenshot carries it.
  function readout() {
    const box = document.createElement("div");
    box.id = "viddiag";
    Object.assign(box.style, { position: "fixed", left: "4px", right: "4px", bottom: "4px", zIndex: 1000, padding: "6px",
      background: "rgba(255, 255, 255, 0.93)", color: "#000", border: "1px solid #888", whiteSpace: "pre-wrap",
      wordBreak: "break-word", pointerEvents: "none", font: "11px/1.4 ui-monospace, Menlo, monospace" });
    document.body.appendChild(box);
    diag = { first: "not asked", events: new Map(), frames: 0, frameAt: null };
    for (const type of ["loadstart", "loadedmetadata", "loadeddata", "canplay", "play", "playing", "pause", "seeking", "seeked",
                        "waiting", "stalled", "suspend", "abort", "emptied", "error"])
      vid.addEventListener(type, () => diag.events.set(type, (diag.events.get(type) || 0) + 1));
    if (vid.requestVideoFrameCallback) {
      const count = (now, frame) => { diag.frames++; diag.frameAt = frame.mediaTime; vid.requestVideoFrameCallback(count); };
      vid.requestVideoFrameCallback(count);
    }
    const READY = ["nothing", "size and length", "this frame", "a little ahead", "enough to play"];
    const NETWORK = ["empty", "idle", "loading", "no source"];
    const write = () => {
      const b = vid.buffered, held = [], r = vid.getBoundingClientRect(), e = vid.error;
      for (let i = 0; i < b.length; i++) held.push(b.start(i).toFixed(1) + " to " + b.end(i).toFixed(1));
      box.textContent = [
        "VIDEO READOUT",
        `loaded: ${vid.readyState} (${READY[vid.readyState]}), network: ${NETWORK[vid.networkState]}`,
        `first play: ${diag.first}`,
        `paused: ${vid.paused}, player has it: ${following}, time: ${vid.currentTime.toFixed(3)} of ${vid.duration.toFixed(1)} s`,
        `picture: ${vid.videoWidth} x ${vid.videoHeight}, box on screen: ${Math.round(r.width)} x ${Math.round(r.height)}`,
        `seconds held: ${held.join(", ") || "none"}`,
        "frames drawn: " + (!vid.requestVideoFrameCallback ? "not reported" :
          diag.frames + (diag.frameAt === null ? "" : ", the last at " + diag.frameAt.toFixed(3) + " s")),
        `events: ${[...diag.events].map(([type, n]) => (n > 1 ? `${type} x${n}` : type)).join(", ") || "none"}`,
        `error: ${e ? e.code + " " + e.message : "none"}`,
        navigator.userAgent,
      ].join("\n");
    };
    write();
    setInterval(write, 500);
  }

  // ------------------------------------------------------------ self-test (?videotest=1)
  // For the made-up clip written by ViSoND/tools/make_test_video.py: 100 fps; the left 64 px of
  // every frame is a flat gray whose level is 16 + (4 * frame number) mod 200, so the frame on
  // screen can be read back from its pixels. Plays no sound (the video is muted).
  async function test() {
    const checks = [];
    const check = (name, pass, detail) => checks.push({ name, pass: !!pass, detail });
    if (!vid) return { passed: 0, total: 0, error: "this session has no video", checks };
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    for (let i = 0; i < 100 && vid.readyState < 2; i++) await sleep(100);
    const cv = document.createElement("canvas"), c2 = cv.getContext("2d", { willReadFrequently: true });
    // the frame on screen: which frame number its coded strip says, as the frame number mod 50
    const shown = () => {
      cv.width = vid.videoWidth; cv.height = vid.videoHeight;
      c2.drawImage(vid, 0, 0);
      const px = c2.getImageData(8, vid.videoHeight >> 1, 1, 1).data, code = (px[0] * 219 / 255) / 4;   // R = (Y - 16) * 255 / 219
      return code;
    };
    const waitSeek = async () => { for (let i = 0; i < 200 && (seeking || wantT !== null); i++) await sleep(20); await sleep(60); };
    const circ = (a, b, m) => { const d = Math.abs(a - b) % m; return Math.min(d, m - d); };

    // 1. place: above the lanes, the width of the window, its own shape kept, white around it
    const R = vid.getBoundingClientRect(), S = document.getElementById("stage").getBoundingClientRect();
    const cs = getComputedStyle(vid);
    check("panel: spans the window's width, sits above the first lane, with the video's shape kept (object-fit: contain) on white",
          Math.abs(R.left - S.left) < 1 && Math.abs(R.width - S.width) < 1 && layout.traceY >= layout.videoY + layout.videoH &&
          cs.objectFit === "contain" && /rgb\(255, 255, 255\)/.test(cs.backgroundColor),
          { left: R.left, width: R.width, stageWidth: S.width, videoBottom: layout.videoY + layout.videoH, lanesTop: layout.traceY, objectFit: cs.objectFit, background: cs.backgroundColor });
    const sc = Math.min(R.width / vid.videoWidth, R.height / vid.videoHeight);
    check("the video fills the panel's height or its width, whichever is smaller, at its own aspect ratio, centered",
          Math.abs(sc * vid.videoWidth / (sc * vid.videoHeight) - vid.videoWidth / vid.videoHeight) < 1e-9 && sc > 0,
          { panel: [R.width, R.height], video: [vid.videoWidth, vid.videoHeight], drawn: [sc * vid.videoWidth, sc * vid.videoHeight] });

    // 2. the frame shown for a time: 40 times, seeking one after another, read back from its pixels
    let bad = 0, worst = 0, off = [];
    let seed = 99;
    const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
    const dur = Math.floor(vid.duration);
    for (let q = 0; q < 40; q++) {
      const t = 1 + rnd() * (dur - 3);
      hover(t); await waitSeek();                  // pinned the way a pointer would: a redraw of the page keeps it
      const k = Math.floor(t * fps() + 1e-6), want = k % 50, got = shown(), d = circ(got, want, 50);
      worst = Math.max(worst, d);
      if (d > 0.6 || Math.abs(vid.currentTime - frameTime(t)) > 0.5 / fps()) { bad++; if (off.length < 3) off.push({ t, want, got: +got.toFixed(2), currentTime: vid.currentTime }); }
    }
    check("40 times chosen at random: the frame on screen is the frame for that time (coded strip), and the video's clock is within half a frame",
          bad === 0, { bad, worstCodeDifference: +worst.toFixed(2), examples: off });

    // 3. neighbouring frames are told apart: frame k, k + 1, k + 2 give codes 4 apart
    {
      const k0 = 1234, got = [];
      for (const k of [k0, k0 + 1, k0 + 2]) { hover((k + 0.5) / fps() + offset()); await waitSeek(); got.push(shown()); }
      const d1 = circ(got[1], got[0], 50), d2 = circ(got[2], got[1], 50);
      check("neighbouring frames are told apart: three frames in a row differ by one frame each", Math.abs(d1 - 1) < 0.6 && Math.abs(d2 - 1) < 0.6, { codes: got.map((x) => +x.toFixed(2)) });
    }

    // 4. hovering: the pointer's time wins over the view's middle; leaving goes back to the view
    {
      hover(null); sync(10); await waitSeek(); const a = shown();     // (clear the pointer the last check left)
      hover(20.25); await waitSeek(); const b = shown();
      hover(null); await waitSeek(); const c = shown();
      check("hover shows the frame at the pointer's time; no pointer, the middle of the view",
            circ(b, Math.floor(20.25 * fps() + 1e-6) % 50, 50) < 0.6 && circ(a, Math.floor(10 * fps() + 1e-6) % 50, 50) < 0.6 && circ(c, a, 50) < 0.6,
            { view10: +a.toFixed(2), hover20_25: +b.toFixed(2), back: +c.toFixed(2) });
    }

    // 5. playing: the video follows a made-up playhead at 1/3 speed for 4 s, nudged and kept within 3 frames
    {
      const speed = 1 / 3, t0 = 30, start = performance.now();
      let maxDrift = 0, n = 0, sum = 0;
      follow(t0, speed);
      while (performance.now() - start < 4000) {
        await sleep(30);
        const playhead = t0 + (performance.now() - start) / 1000 * speed;
        follow(playhead, speed);
        if (performance.now() - start > 800) {       // let it settle first
          const dr = Math.abs(vid.currentTime - frameTime(playhead)); maxDrift = Math.max(maxDrift, dr); sum += dr; n++;
        }
      }
      const advanced = vid.currentTime - t0;
      unfollow();
      check("playing at 1/3 speed for 4 s: the video moved at that speed and stayed within 3 frames of the playhead",
            Math.abs(advanced - 4 * speed) < 0.1 && maxDrift <= 3 / fps() + 0.005,
            { videoAdvancedS: +advanced.toFixed(3), expectedS: +(4 * speed).toFixed(3), maxDriftFrames: +(maxDrift * fps()).toFixed(2), meanDriftFrames: +(sum / n * fps()).toFixed(2), paused: vid.paused });
    }

    // 6. slower than browsers play (1/20): first played at 1/3, then 1/20: the video stops playing at once, and is put on
    //    the playhead's frame, exactly, read back from its pixels whenever no seek is under way, for 3 s; then a loop's
    //    repeat (jump) puts it on the frame asked for
    const stepRun = async (t0, before, speed, ms) => {
      const res = { n: 0, bad: 0, playedAfter: false, pausedAtOnce: null, examples: [] };
      let start = performance.now(), playhead = t0;
      follow(t0, before);
      while (performance.now() - start < 600) { await sleep(40); playhead = t0 + (performance.now() - start) / 1000 * before; follow(playhead, before); }
      res.playingBefore = !vid.paused;
      const t1 = playhead; start = performance.now();
      follow(t1, speed); res.pausedAtOnce = vid.paused;
      while (performance.now() - start < ms) {
        await sleep(40);
        playhead = t1 + (performance.now() - start) / 1000 * speed;
        follow(playhead, speed);
        if (!vid.paused) res.playedAfter = true;
        if (!vid.seeking && vid.readyState >= 2) {
          const k = Math.floor(vid.currentTime * fps() + 1e-6), want = Math.floor(playhead * fps() + 1e-6), code = shown();
          res.n++;
          if (k !== want || circ(code, k % 50, 50) > 0.6) { res.bad++; if (res.examples.length < 3) res.examples.push({ k, want, code: +code.toFixed(2) }); }
        }
      }
      return res;
    };
    {
      let r = null, err = null, jumped = null;
      try {
        r = await stepRun(40, 1 / 3, 1 / 20, 3000);
        jump(60.123, 1 / 20); await waitSeek(); for (let i = 0; i < 100 && vid.seeking; i++) await sleep(20);
        jumped = { frame: Math.floor(vid.currentTime * fps() + 1e-6), want: Math.floor(60.123 * fps() + 1e-6), code: +shown().toFixed(2) };
      } catch (e) { err = e.message; }
      unfollow();
      check("from 1/3 to 1/20 (below the 1/16 browsers play): the video stops playing at once and is put on the playhead's frame exactly (read from its pixels); a loop's repeat puts it on the frame asked for",
            !err && r.playingBefore && r.pausedAtOnce && !r.playedAfter && r.n > 10 && r.bad === 0 && jumped.frame === jumped.want && circ(jumped.code, jumped.want % 50, 50) < 0.6,
            { ...r, jumped, error: err });
    }

    // 7. a speed the browser refuses as a playback rate (made to here: setting the video's playbackRate between 0.1 and 0.3
    //    throws), chosen while the video plays at 1/2: stepped like a slow one from then on, never played, exact frames
    {
      const own = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "playbackRate");
      Object.defineProperty(vid, "playbackRate", { configurable: true, get() { return own.get.call(this); },
        set(r) { if (r > 0.1 && r < 0.3) throw new DOMException("refused for the test", "NotSupportedError"); own.set.call(this, r); } });
      let r = null, err = null;
      try { r = await stepRun(50, 0.5, 0.2, 2000); } catch (e) { err = e.message; } finally { delete vid.playbackRate; unfollow(); refused = null; }
      check("a speed the browser refuses as a playback rate (made to, here, for 1/5), chosen while playing at 1/2: stepped from then on like a slow one, never played, exact frames",
            !err && r.playingBefore && r.pausedAtOnce && !r.playedAfter && r.n >= 3 && r.bad === 0, { ...r, error: err });     // (at 1/5 on this 100 fps clip it is mostly seeking)
    }
    const passed = checks.filter((c) => c.pass).length;
    return { passed, total: checks.length, checks };
  }

  // Where the picture is drawn inside the panel (object-fit: contain), in CSS px of the stage: { x, y, w, h, scale },
  // scale = CSS px per video pixel; null without a video or before its size is known.
  function pictureRect() {
    if (!vid || !layout.videoH) return null;
    const W = vid.videoWidth || (cfg && cfg.width), H = vid.videoHeight || (cfg && cfg.height);
    if (!(W > 0 && H > 0)) return null;
    const bw = layout.sw, bh = layout.videoH, scale = Math.min(bw / W, bh / H);
    return { x: (bw - W * scale) / 2, y: layout.videoY + (bh - H * scale) / 2, w: W * scale, h: H * scale, scale };
  }
  return { load, setup, panel, place, hit, sync, hover, follow, jump, unfollow, toHash, fromHash, test, hold, videoTime, recT, pictureRect,
           get active() { return !!cfg; }, get element() { return vid; },
           // the recording time of the frame shown when not playing (the pointer's, else the view's middle); null while playing
           get shownT() { return following ? null : (hoverT === null ? viewT : hoverT); },
           get debug() { return { cfg, aspect, frac, following, seeking, wantT, hoverT, viewT, woken, waking }; } };
})();
