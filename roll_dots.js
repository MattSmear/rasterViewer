// roll_dots.js -- a dot on the video for each pulse of a piano-roll lane that has a place for it, in the lane's color.
//
// Matt, 2026-12-11, of the electric fish: "color code the fish and visually assign each pulse ... place a dot on the fish's
// head keypoint each time they emit, in the same color code. maybe have a fade out on it. during the fade it would keep
// the same position where it was emitted."
//
// The session (player.json "rolls"): a lane with `color` ("#rrggbb") has its marks drawn in it (traces.js makeRoll); with
// `dot_x` and `dot_y` as well (the video's own pixels, one for each of its notes, null where there is none) each of its
// notes also puts a dot on the picture at that place, in that color. The dot is opaque when its note plays and fades
// away over `fade` seconds of RECORDING time (the lanes' time, so that a slower Speed keeps it longer on the screen), and
// it stays where it was put.
//
// The time it is drawn for is the one the picture shows: the playhead's while playing (Sonify.headT), else the frame's
// (VideoPanel.shownT: the pointer's, else the view's middle). The dot of a lane that is hidden (right-click) is hidden.
// The drawing is a canvas of its own over the video (as spiral_sound.js's dot is) and goes into a saved clip as a layer
// of it (Clip.addLayer). The settings (Sound settings, Dots) are saved in the address through a source of the player
// that makes no sound.
//
// ?dottest=1 checks it (see test()).
"use strict";

const RollDots = (() => {
  // Matt, 2026-12-11, of the first dots (radius 6.5 px, a black rim, a 1 s fade): "your dots on the fish suck. make them much
  // smaller, no black outline and they should fade much more quickly. don't follow the fish. appear where you appear, and then
  // fade". So: a small plain dot, and a fade of a tenth of a second of the recording.
  // Matt, 2026-12-12: "default dot size should be 5, top of the range should be 8". So the dot opens at 5 px and the menu runs to 8.
  const DEF = { on: true, fade: 0.1, size: 5 };        // fade: seconds of recording; size: the dot's radius, CSS px
  const FADES = [0.05, 0.1, 0.2, 0.5, 1, 2];
  const SIZES = [1.5, 2, 2.5, 3, 4, 5, 6, 8];
  const set = { ...DEF };
  let lanes = [], cv = null, g = null, drawnKey = "", ui = null, clipLayer = null;

  const hexRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const lowerBound = (a, v) => { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] < v) lo = m + 1; else hi = m; } return lo; };
  const upperBound = (a, v) => { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] <= v) lo = m + 1; else hi = m; } return lo; };

  // The lanes that have dots: { key, name, color, css, t, x, y } (x and y NaN where the note has none).
  function prepare(rolls) {
    return (rolls || []).filter((r) => r.color && Array.isArray(r.dot_x) && Array.isArray(r.dot_y) && r.dot_x.length === r.times_s.length &&
                                       r.dot_y.length === r.times_s.length)
      .map((r) => ({ key: r.key, name: "roll_" + r.key, color: hexRgb(r.color), css: r.color, t: Float64Array.from(r.times_s),
                     x: Float32Array.from(r.dot_x, (v) => (v === null ? NaN : v)), y: Float32Array.from(r.dot_y, (v) => (v === null ? NaN : v)) }));
  }

  // The dots alive at recording time T: the notes in (T - fade, T] that have a place, oldest first, each with its opacity,
  // 1 at its time and 0 at T - fade. `shown(lane)`: false for a lane whose dots are not to be drawn (hidden).
  function dotsAt(list, T, fade, shown = () => true) {
    const out = [];
    if (T === null || T === undefined || !(fade > 0)) return out;
    list.forEach((L, l) => {
      if (!shown(L)) return;
      for (let i = upperBound(L.t, T - fade); i < L.t.length && L.t[i] <= T; i++) {
        if (Number.isFinite(L.x[i]) && Number.isFinite(L.y[i])) out.push({ lane: l, i, t: L.t[i], x: L.x[i], y: L.y[i], a: 1 - (T - L.t[i]) / fade });
      }
    });
    return out.sort((p, q) => p.t - q.t || p.lane - q.lane);
  }

  // The dots into the context ctx, in the stage's CSS px, for the picture R (VideoPanel.pictureRect: { x, y, scale }): video
  // pixel (x, y) is at (R.x + x * R.scale, R.y + y * R.scale).
  function paint(ctx, R, list, dots, radius = set.size) {
    for (const d of dots) {
      ctx.globalAlpha = d.a;
      ctx.beginPath(); ctx.arc(R.x + d.x * R.scale, R.y + d.y * R.scale, radius, 0, 2 * Math.PI);
      ctx.fillStyle = list[d.lane].css; ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  const shownTime = () => (Sonify.playing ? Sonify.headT : VideoPanel.shownT);
  const laneShown = (L) => !(typeof Traces !== "undefined" && Traces.laneHidden && Traces.laneHidden(L.name));
  // the canvas covers the whole video panel (the picture and the white beside it)
  const panelBox = () => ({ x: 0, y: layout.videoY, w: layout.sw, h: layout.videoH });
  function placeCanvas(B) {
    const dpr = window.devicePixelRatio || 1;
    Object.assign(cv.style, { left: B.x + "px", top: B.y + "px", width: B.w + "px", height: B.h + "px", display: set.on ? "block" : "none" });
    const w = Math.round(B.w * dpr), h = Math.round(B.h * dpr);
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    return dpr;
  }
  function draw(tAt = undefined) {
    const R = VideoPanel.pictureRect();
    const t = tAt === undefined ? shownTime() : tAt;
    if (!R || !cv) { if (cv) cv.style.display = "none"; drawnKey = ""; return; }
    const hidden = lanes.map((L) => !laneShown(L) ? 1 : 0).join("");
    const key = [R.x, R.y, R.w, R.h, layout.sw, layout.videoY, t, set.on, set.fade, set.size, hidden, window.devicePixelRatio].join(",");
    if (key === drawnKey) return;
    drawnKey = key;
    const B = panelBox(), dpr = placeCanvas(B);
    g.setTransform(dpr, 0, 0, dpr, -B.x * dpr, -B.y * dpr);       // draw in stage CSS px
    g.clearRect(B.x, B.y, B.w, B.h);
    if (!set.on) return;
    paint(g, R, lanes, dotsAt(lanes, t, set.fade, laneShown));
  }
  function loop() { requestAnimationFrame(loop); draw(); }

  // ------------------------------------------------------------ settings, and the address
  // (the names are new since the dots' first version, whose addresses held vdots and vdotfade=1: they must not keep its 1 s)
  function toHash(p) { p.set("vdotsOn", set.on ? 1 : 0); p.set("vdotsFade", set.fade); p.set("vdotsSize", set.size); }
  function fromHash(p) {
    if (p.has("vdotsOn")) set.on = p.get("vdotsOn") !== "0";
    const f = parseFloat(p.get("vdotsFade")); if (FADES.includes(f)) set.fade = f;
    const z = parseFloat(p.get("vdotsSize")); if (SIZES.includes(z)) set.size = z;
  }
  function settingsUI() {
    const panel = document.getElementById("vsound");
    if (!panel) return;
    const head = document.createElement("b"); head.textContent = "Dots";
    const row = (label, ...els) => {
      const r = document.createElement("div"); r.className = "vrow";
      const l = document.createElement("span"); l.textContent = label; r.appendChild(l);
      els.forEach((e) => r.appendChild(e)); return r;
    };
    const box = document.createElement("input"); box.type = "checkbox"; box.checked = set.on;
    box.title = "A dot on the video at each pulse, in its fish's color, fading where it was put";
    box.addEventListener("change", () => { set.on = box.checked; box.blur(); drawnKey = ""; draw(); scheduleHash(); });
    const sel = document.createElement("select");
    sel.title = "How long a dot takes to fade away, in seconds of the recording (a slower Speed shows it longer)";
    for (const f of FADES) { const o = document.createElement("option"); o.value = f; o.textContent = f + " s"; sel.appendChild(o); }
    sel.value = String(set.fade);
    sel.addEventListener("change", () => { set.fade = +sel.value; sel.blur(); drawnKey = ""; draw(); scheduleHash(); });
    const size = document.createElement("select");
    size.title = "The dot's radius, in screen pixels";
    for (const z of SIZES) { const o = document.createElement("option"); o.value = z; o.textContent = z + " px"; size.appendChild(o); }
    size.value = String(set.size);
    size.addEventListener("change", () => { set.size = +size.value; size.blur(); drawnKey = ""; draw(); scheduleHash(); });
    ui = { box, sel, size };
    const parts = [head, row("Show", box), row("Fade", sel), row("Size", size)];
    // before the player's Drums heading, which holds the Marks drum (Matt, 2026-12-11: "put marks on the bottom")
    const drums = [...panel.children].find((el) => el.tagName === "B" && el.textContent === "Drums");
    for (const el of parts) panel.insertBefore(el, drums || null);
  }

  function setup() {
    lanes = prepare(VISOND && VISOND.rolls);
    if (!lanes.length) return;
    fromHash(new URLSearchParams(location.hash.slice(1)));
    const stage = document.getElementById("stage");
    cv = document.createElement("canvas"); cv.id = "dotcv";
    Object.assign(cv.style, { position: "absolute", pointerEvents: "none", display: "none" });
    stage.appendChild(cv);
    g = cv.getContext("2d");
    // the settings reach the address through a source of the player, which makes no sound and is not copied into a clip's sound
    Sonify.addSource({ reset() {}, schedule() {}, end() {}, toHash });
    // Save clip puts the dots over each frame, drawn for the frame's time (as it does the waves' dot)
    clipLayer = (t) => {
      if (!set.on || !cv) return null;
      draw(t);
      if (cv.style.display === "none") return null;
      const B = panelBox();
      return { canvas: cv, x: B.x, y: B.y, w: B.w, h: B.h };
    };
    if (typeof Clip !== "undefined" && Clip.addLayer) Clip.addLayer(clipLayer);
    settingsUI();
    requestAnimationFrame(loop);
  }

  // ------------------------------------------------------------ self-test (?dottest=1)
  // Draws on canvases of its own, plays nothing. On planted lanes with known answers, then on the session's own.
  async function test() {
    const checks = [], ok = (name, pass, detail = "") => checks.push({ name, pass: !!pass, detail: typeof detail === "string" ? detail : JSON.stringify(detail) });
    const roll = (key, color, t, x, y) => ({ key, color, times_s: t, dot_x: x, dot_y: y });
    const P = prepare([
      roll("a", "#C990D4", [1.0, 1.4, 1.9, 2.0, 2.05, 3.0], [10, 60, 110, 160, 210, 260], [100, 110, 120, 130, 140, 150]),
      roll("b", "#395A7D", [1.5, 1.95, 2.0], [300, null, 350], [300, 310, 320]),
      { key: "c", times_s: [1.5], dot_x: [1], dot_y: [1] },                    // no color: no dots
      { key: "d", color: "#6BB36A", times_s: [1.5, 1.6] }]);                   // no places: no dots
    ok("lanes with a color and a place for every note have dots, and no others", P.length === 2 && P[0].key === "a" && P[1].key === "b" && P[1].x[1] !== P[1].x[1]);
    ok("each note keeps its own x and its own y (not swapped, not moved to a neighbour), in the lane's order, NaN for a null",
       P[0].x.join() === "10,60,110,160,210,260" && P[0].y.join() === "100,110,120,130,140,150" && P[1].x[0] === 300 && P[1].y[0] === 300 &&
       P[1].x[2] === 350 && P[1].y[2] === 320 && Number.isNaN(P[1].x[1]) && P[1].y[1] === 310);
    const near = (a, b) => Math.abs(a - b) < 1e-9;
    let d = dotsAt(P, 2.0, 1.0);
    ok("the dots alive at T are the notes in (T - fade, T]: not the one at T - fade, not those after T; a note with no place has none",
       d.map((q) => `${P[q.lane].key}${q.i}`).join() === "a1,b0,a2,a3,b2", d.map((q) => `${P[q.lane].key}${q.i}`).join());
    ok("each is opaque at its time and fades linearly to nothing at T - fade, oldest first",
       d.every((q) => near(q.a, 1 - (2.0 - q.t))) && near(d[d.length - 1].a, 1) && d.every((q, i) => i === 0 || d[i - 1].t <= q.t), d.map((q) => q.a.toFixed(2)).join());
    const later = dotsAt(P, 2.4, 1.0);
    const a2 = later.find((q) => q.lane === 0 && q.i === 2), a2was = d.find((q) => q.lane === 0 && q.i === 2);
    ok("while it fades a dot keeps the place where it was put, and its opacity falls with the time",
       a2 && a2was && a2.x === a2was.x && a2.y === a2was.y && near(a2.a, 0.5) && near(a2was.a, 0.9) && !later.some((q) => q.lane === 0 && q.i === 1), `${a2 && a2.a}`);
    ok("a longer fade keeps more dots, a shorter one fewer", dotsAt(P, 2.0, 2.0).length === 6 && dotsAt(P, 2.0, 0.25).length === 3 && dotsAt(P, 2.0, 0.05).length === 2);
    ok("the opacity is 1 - age / fade at any fade: at 2 s, at 0.25 s and at 0.05 s",
       dotsAt(P, 2.0, 2.0).every((q) => near(q.a, 1 - (2.0 - q.t) / 2.0)) && dotsAt(P, 2.0, 0.25).every((q) => near(q.a, 1 - (2.0 - q.t) / 0.25)) &&
       dotsAt(P, 2.0, 0.05).every((q) => near(q.a, 1 - (2.0 - q.t) / 0.05)) && dotsAt(P, 2.0, 0.25).some((q) => near(q.a, 0.6)) && dotsAt(P, 2.0, 4.0).every((q) => q.a > 0 && q.a <= 1));
    ok("a lane that is hidden has none, and no time (null) has none", dotsAt(P, 2.0, 1.0, (L) => L.key !== "a").every((q) => P[q.lane].key === "b") &&
       dotsAt(P, null, 1.0).length === 0 && dotsAt(P, 2.0, 0).length === 0);
    // the drawing: a canvas of known size, the picture 912 px wide drawn at half size and moved by (30, 20)
    const R = { x: 30, y: 20, scale: 0.5 }, cx = document.createElement("canvas");
    cx.width = 600; cx.height = 600;
    const c2 = cx.getContext("2d", { willReadFrequently: true });
    const rad = 4;
    paint(c2, R, P, dotsAt(P, 2.0, 1.0), rad);
    const px = (X, Y) => Array.from(c2.getImageData(Math.round(X), Math.round(Y), 1, 1).data);
    const at = (q) => px(R.x + q.x * R.scale, R.y + q.y * R.scale);
    const top = d.find((q) => q.lane === 0 && q.i === 3), mid = d.find((q) => q.lane === 0 && q.i === 2);
    const pt = at(top), pm = at(mid), far = px(300, 400);
    ok("a dot is drawn at its video pixel, in its lane's color, opaque at its time", Math.abs(pt[0] - 0xC9) <= 1 && Math.abs(pt[1] - 0x90) <= 1 && Math.abs(pt[2] - 0xD4) <= 1 && pt[3] === 255, pt);
    const blue = at(d.find((q) => q.lane === 1 && q.i === 2));
    ok("each lane's dots are in that lane's own color (the other lane's: #395A7D), not the first lane's", Math.abs(blue[0] - 0x39) <= 1 && Math.abs(blue[1] - 0x5A) <= 1 && Math.abs(blue[2] - 0x7D) <= 1 && blue[3] === 255 && Math.abs(blue[0] - pt[0]) > 50, blue);
    ok("a fading dot is the same color, less opaque; away from the dots the canvas is empty", Math.abs(pm[0] - 0xC9) <= 1 && Math.abs(pm[3] - Math.round(255 * 0.9)) <= 2 && far[3] === 0, { pm, far });
    ok("a dot has no outline: its color runs to its edge (the radius asked for), and just outside it the canvas is empty", (() => {
      const cx0 = R.x + top.x * R.scale, cy0 = R.y + top.y * R.scale, inside = px(cx0 + rad - 2.5, cy0), outside = px(cx0 + rad + 1.5, cy0);
      return inside[3] === 255 && Math.abs(inside[0] - 0xC9) <= 1 && Math.abs(inside[1] - 0x90) <= 1 && Math.abs(inside[2] - 0xD4) <= 1 && outside[3] === 0;
    })());
    ok("the defaults are a plain dot (radius 5 px) and a fade of 0.1 s of the recording, both in the menus, and the Size menu runs up to 8 px", DEF.size === 5 && DEF.fade === 0.1 && SIZES.includes(DEF.size) && FADES.includes(DEF.fade) &&
       Math.max(...SIZES) === 8 && SIZES.every((z, k) => k === 0 || z > SIZES[k - 1]));
    // the session's own
    const own = lanes;
    if (own.length && VISOND && VISOND.rolls) {
      ok("every lane of the session with dots has its color on its marks (traces.js) and the color of its dots", own.every((L) => {
        const tr = Traces.debug.list.find((x) => x.name === L.name);
        return tr && tr.style.line.toLowerCase() === L.css.toLowerCase();
      }));
      let T = 0, best = -1;                                  // the busiest second of the recording
      for (const probe of [100, 200, 300, 400, 500, 600, 700, 800, 900, 1000]) { const n = dotsAt(own, probe, 1).length; if (n > best) { best = n; T = probe; } }
      const naive = own.reduce((n, L) => { let c = 0; for (let i = 0; i < L.t.length; i++) if (L.t[i] > T - 1 && L.t[i] <= T && Number.isFinite(L.x[i]) && Number.isFinite(L.y[i])) c++; return n + c; }, 0);
      const real = dotsAt(own, T, 1);
      ok(`at ${T} s the dots alive are those a plain scan of every lane finds (${naive})`, naive > 0 && real.length === naive, { naive, found: real.length });
      const pic = VideoPanel.pictureRect(), w0 = (VISOND.video && VISOND.video.width) || 912;
      ok("every dot's place is inside the picture (the video's pixels)", real.every((q) => q.x >= 0 && q.x <= w0 && q.y >= 0 && q.y <= w0), `${real.length} dots, picture ${pic ? Math.round(pic.w) : "?"} px`);
      ok("the Show box and the Fade menu are in Sound settings, before the Drums", !!ui && !!document.querySelector("#vsound") && [...document.querySelectorAll("#vsound > b")].map((b) => b.textContent).join("|").includes("Dots|") &&
         (() => { const bs = [...document.querySelectorAll("#vsound > b")].map((b) => b.textContent); return bs.indexOf("Dots") < bs.indexOf("Drums"); })());
      {
        const saved = { ...set }, tr0 = Traces.debug.list.find((x) => x.name === own[0].name), R1 = VideoPanel.pictureRect(), B1 = panelBox(), dpr1 = window.devicePixelRatio || 1;
        Object.assign(set, { on: true, fade: 1, size: 2.5 }); drawnKey = ""; draw(T);
        const newest = dotsAt(own, T, 1, laneShown).filter((q) => q.lane === 0).reduce((m, q) => (!m || q.a > m.a ? q : m), null);
        const pix = (q) => { const i = Math.round((R1.x + q.x * R1.scale - B1.x) * dpr1), j = Math.round((R1.y + q.y * R1.scale - B1.y) * dpr1); return Array.from(g.getImageData(i, j, 1, 1).data); };
        const c0 = own[0].color, lit = (p) => p[3] > 0 && Math.abs(p[0] - c0[0]) <= 4 && Math.abs(p[1] - c0[1]) <= 4 && Math.abs(p[2] - c0[2]) <= 4;
        const drawn = newest ? pix(newest) : [0, 0, 0, 0];
        tr0.hidden = true; draw(T); const hid = pix(newest);                 // (no reset of the memo: it has to see the lane go)
        tr0.hidden = false; draw(T); const back = pix(newest);
        set.on = false; draw(T); const off = pix(newest);
        set.on = true; set.fade = 0.05; draw(T); const brief = dotsAt(own, T, 0.05, laneShown).length;
        Object.assign(set, saved); tr0.hidden = false; drawnKey = ""; draw();
        ok("the page's own drawing (draw at a time) puts the lane's newest dot on the canvas in its color, takes it away when the lane is hidden (without a reset of the memo), brings it back, and clears with Show off",
           !!newest && lit(drawn) && hid[3] === 0 && lit(back) && off[3] === 0 && brief < dotsAt(own, T, 1, laneShown).length, { drawn, hid, back, off, brief });
      }
      {
        const saved = { ...set }, fire = (el, v) => { if (el.type === "checkbox") el.checked = v; else el.value = String(v); el.dispatchEvent(new Event("change")); };
        fire(ui.sel, 0.5); fire(ui.size, 4); fire(ui.box, false);
        const moved = { ...set };
        fire(ui.sel, saved.fade); fire(ui.size, saved.size); fire(ui.box, saved.on);
        ok("the Show box, the Fade menu and the Size menu change the settings, and put them back", moved.fade === 0.5 && moved.size === 4 && moved.on === false &&
           set.fade === saved.fade && set.size === saved.size && set.on === saved.on, moved);
      }
      const keep = { ...set };
      const q = new URLSearchParams(); set.on = false; set.fade = 2; set.size = 8; toHash(q); set.on = true; set.fade = 0.1; set.size = 2.5; fromHash(q);
      const back = { ...set }; Object.assign(set, keep);
      const old = new URLSearchParams("vdots=1&vdotfade=1"), kept = { ...set }; fromHash(old);
      ok("the settings go to the address and come back; an address of the first version's names (1 s fade) changes none", q.get("vdotsOn") === "0" && q.get("vdotsFade") === "2" && q.get("vdotsSize") === "8" &&
         back.on === false && back.fade === 2 && back.size === 8 && set.fade === kept.fade && set.size === kept.size, [...q.entries()]);
      if (clipLayer) {
        const lay = clipLayer(T);
        ok("Save clip has the dots as a layer: a canvas the size of the video panel, drawn for the frame's time", !!lay && lay.canvas === cv && lay.w === layout.sw && lay.h === layout.videoH, lay && { x: lay.x, y: lay.y, w: lay.w, h: lay.h });
        drawnKey = ""; draw();
      }
      // Save clip's picture has the dots: a clip of 0.2 s at real time that starts at the very time of a pulse (6 frames), so that
      // the first frame holds that pulse's dot, opaque: every fully opaque pixel of the page's own drawing for that frame is the
      // same pixel in the clip's frame, and the dot's centre is its fish's color
      {
        const spSel = document.querySelector('[data-key="speed"]'), keepSp = spSel ? spSel.value : null, L0 = own[0];
        const canEncode = typeof VideoEncoder !== "undefined";
        let i0 = lowerBound(L0.t, 100); while (i0 < L0.t.length && !Number.isFinite(L0.x[i0])) i0++;
        const res = { frames: 0, opaque: 0, wrong: 0, centre: 0, centreWrong: 0 };
        let err = null;
        if (!canEncode) res.skipped = "this browser cannot encode video";
        else if (!spSel) err = "no speed menu";
        else if (typeof Clip === "undefined" || !Clip.make) err = "no Clip";
        else if (!VideoPanel.pictureRect()) err = "no picture";
        else if (i0 >= L0.t.length) err = "no pulse to start at";
        else {
          const a = L0.t[i0];
          spSel.value = "1"; spSel.dispatchEvent(new Event("change"));
          Sonify.setLoop(a, a + 0.2);
          try {
            await Clip.make(async (k, t, canvas) => {
              if (k > 0) return;
              const gc = canvas.getContext("2d"), dpr = layout.dpr, B = panelBox(), ox = Math.round(B.x * dpr), oy = Math.round(B.y * dpr);
              if (cv.width !== Math.round(B.w * dpr)) { err = "the page's canvas is not at the clip's scale"; return; }
              const all = cv.getContext("2d").getImageData(0, 0, cv.width, cv.height).data, clipPx = gc.getImageData(ox, oy, cv.width, cv.height).data;
              res.frames++;
              for (let j = 0; j < cv.height; j++) for (let i = 0; i < cv.width; i++) {
                const o = (j * cv.width + i) * 4;
                if (all[o + 3] !== 255) continue;
                res.opaque++;
                if (Math.abs(all[o] - clipPx[o]) > 2 || Math.abs(all[o + 1] - clipPx[o + 1]) > 2 || Math.abs(all[o + 2] - clipPx[o + 2]) > 2) res.wrong++;
              }
              const R0 = VideoPanel.pictureRect();
              for (const d of dotsAt(own, t, set.fade, laneShown)) {
                if (d.a < 0.999) continue;
                const i = Math.round((R0.x + d.x * R0.scale - B.x) * dpr), j = Math.round((R0.y + d.y * R0.scale - B.y) * dpr);
                if (i < 0 || j < 0 || i >= cv.width || j >= cv.height) continue;
                res.centre++;
                const o = (j * cv.width + i) * 4, c = own[d.lane].color;
                if (Math.abs(clipPx[o] - c[0]) > 3 || Math.abs(clipPx[o + 1] - c[1]) > 3 || Math.abs(clipPx[o + 2] - c[2]) > 3) res.centreWrong++;
              }
            });
          } catch (e) { err = String(e && e.message || e); }
          Sonify.clearLoop();
          spSel.value = keepSp; spSel.dispatchEvent(new Event("change"));
        }
        ok("Save clip's picture has the dots: every fully opaque pixel of the page's drawing for the clip's first frame is the same in the clip's frame, and the dot at that time has its fish's color at its centre",
           !err && (res.skipped || (res.frames === 1 && res.opaque > 4 && res.wrong === 0 && res.centre >= 1 && res.centreWrong === 0)), { ...res, err });
        drawnKey = ""; draw();
      }
    }
    const passed = checks.filter((c) => c.pass).length;
    return { passed, total: checks.length, checks };
  }

  return { setup, test, prepare, dotsAt, paint, toHash, fromHash,
           get set() { return set; }, get lanes() { return lanes; }, get canvas() { return cv; } };
})();
