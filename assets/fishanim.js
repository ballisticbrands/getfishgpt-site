// FishAnim: the Billy-style fish, animated with Billy-B-Assistant's movement logic (application/core/movements.py,
// audio.py): mouth flaps from loudness, head swings out/in, tail flaps, random idle "interlude".
// Layers (all from real frames of one fixed camera, so seams are invisible): base body+plaque, head variants (left part,
// feathered at x~830-900), tail variants (right part, feathered at x~930-1000). Public API at the bottom.
(() => {
  "use strict";
  const W = 1200, H = 670, CHUNK_MS = 40;
  const HEAD_SEQ = ["P0", "X2", "X3", "X1", "H"];          // head turning out: profile -> blurred mid-turn frames -> facing us
  const TAIL_WAG = ["Tmid", "Tup", "T2", "Tup", "Tmid", "Tdn", "Tmid"];   // one tail flap, as a pose sequence
  const MOUTH = ["P0", "P1", "P2"];                          // profile pose: closed / slightly open / wide open
  const HMOUTH = ["H", "H2b", "H2"];                         // head-out pose: closed / half open / wide open (real talking frames)
  const CORNERS = { tl: [187, 176, 167], tr: [202, 197, 194], bl: [157, 147, 141], br: [181, 177, 173] };

  function load(src) { return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; }); }
  const interp = (x, xs, ys) => x <= xs[0] ? ys[0] : x >= xs[1] ? ys[1] : ys[0] + (ys[1] - ys[0]) * (x - xs[0]) / (xs[1] - xs[0]);
  const rnd = (a, b) => a + Math.random() * (b - a);

  async function create(canvas, opts) {
    opts = opts || {};
    const dir = opts.dir || "";
    const articulation = opts.articulation == null ? 5 : opts.articulation;   // BBA MOUTH_ARTICULATION 0..10
    const [base, ...rest] = await Promise.all([load(dir + "base.webp"),
      ...["P0", "P1", "P2", "X1", "X2", "X3", "H", "H2b", "H2"].map((k) => load(dir + "head_" + k + ".webp")),
      ...["Tmid", "Tup", "T2", "Tdn"].map((k) => load(dir + "tail_" + k + ".webp"))]);
    const headImg = {}, tailImg = {};
    ["P0", "P1", "P2", "X1", "X2", "X3", "H", "H2b", "H2"].forEach((k, i) => (headImg[k] = rest[i]));
    ["Tmid", "Tup", "T2", "Tdn"].forEach((k, i) => (tailImg[k] = rest[9 + i]));
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext("2d");
    // page-wall backdrop: bilinear blend of the four corner colours of the video wall
    const bg = document.createElement("canvas"); bg.width = W; bg.height = H;
    { const g = bg.getContext("2d"), d = g.createImageData(W, H);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const u = x / (W - 1), v = y / (H - 1), o = (y * W + x) * 4;
        for (let c = 0; c < 3; c++) d.data[o + c] = (CORNERS.tl[c] * (1 - u) + CORNERS.tr[c] * u) * (1 - v) + (CORNERS.bl[c] * (1 - u) + CORNERS.br[c] * u) * v;
        d.data[o + 3] = 255; }
      g.putImageData(d, 0, 0); }
    // edge fade mask (so the crop melts into the wall colour)
    const mask = document.createElement("canvas"); mask.width = W; mask.height = H;
    { const g = mask.getContext("2d"), d = g.createImageData(W, H), F = 34;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const e = Math.min(x, W - 1 - x, y, H - 1 - y), o = (y * W + x) * 4;
        d.data[o] = d.data[o + 1] = d.data[o + 2] = 255; d.data[o + 3] = 255 * Math.min(1, e / F); }
      g.putImageData(d, 0, 0); }
    const off = document.createElement("canvas"); off.width = W; off.height = H; const og = off.getContext("2d");

    // ---------- state (names follow BBA) ----------
    const S = { headOut: false, headPos: 0 /* 0 = in/profile .. 1 = out/facing */, tailPose: 0 /* index into TAIL_WAG, 0 = rest */,
      mouthOpenUntil: 0, lastFlap: 0, mouthLevel: 0, talking: false, wagTimer: null, interludeBusy: false, lastActive: performance.now(),
      nextInterlude: performance.now() + rnd(4000, 8000), idleInterlude: opts.idleInterlude !== false, log: opts.log || (() => {}) };
    const now = () => performance.now() / 1000;

    // BBA movements.py move_head(): head swings out over ~0.5 s (80% power, then 100%) / back in
    function headOut(on) { S.headOut = !!on; S.log(on ? "head OUT" : "head in"); }
    // BBA move_tail(duration): one tail flap
    function tailFlap(duration) {
      if (S.wagTimer) return;
      const step = Math.max(35, (duration || 0.3) * 1000 / (TAIL_WAG.length - 1)); let i = 0;
      S.log("tail flap");
      S.wagTimer = setInterval(() => { S.tailPose = ++i; if (i >= TAIL_WAG.length - 1) { clearInterval(S.wagTimer); S.wagTimer = null; S.tailPose = 0; } }, step);
    }
    // BBA movements.py _interlude_routine(): head in, 1-3 tail flaps, then (90 %) head out for 5 s, then back
    async function interlude() {
      if (S.interludeBusy || S.talking) return; S.interludeBusy = true; S.log("interlude");
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      try {
        headOut(false); await sleep(rnd(200, 2000));
        for (let n = Math.floor(rnd(1, 4)); n > 0; n--) { tailFlap(0.3); await sleep(rnd(250, 900) + 300); }
        if (Math.random() < 0.9) { headOut(true); await sleep(5000); headOut(false); }
      } finally { S.interludeBusy = false; S.nextInterlude = performance.now() + rnd(4000, 8000); }
    }
    // BBA movements.py flap_from_pcm_chunk(): `rms` on the int16 scale (0..32768), one call per 40 ms chunk
    function flapFromRms(rms) {
      const t = now(), threshold = 1500, minGap = 0.15;
      if (rms < threshold / 2 && t >= S.mouthOpenUntil) { S.mouthLevel = 0; return; }
      if (rms <= threshold || (t - S.lastFlap) < minGap) return;
      const norm = Math.min(1, rms / 32768);
      const speed = Math.min(100, Math.max(25, interp(norm, [0.005, 0.15], [25, 100])));
      let dur = Math.min(CHUNK_MS, Math.max(15, interp(norm, [0.005, 0.15], [15, 70]))) / 1000;
      dur *= 1 + Math.min(10, Math.max(0, articulation)) * 0.5;                    // _articulation_level_to_multiplier
      S.lastFlap = t; S.mouthOpenUntil = t + dur; S.mouthLevel = speed >= 62 ? 2 : 1;
      S.lastActive = performance.now();
    }

    // ---------- audio hookup ----------
    let analyser = null, buf = null;
    function listen(a) { analyser = a; buf = new Float32Array(a.fftSize); }
    function sampleAudio() {
      if (!analyser) return;
      analyser.getFloatTimeDomainData(buf); let s = 0; for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
      const rms = Math.sqrt(s / buf.length) * 32768 * (opts.gain || 1);
      flapFromRms(rms); S.talking = S.mouthLevel > 0 || t_now() < S.mouthOpenUntil + 0.4;
    }
    const t_now = now;

    // ---------- render ----------
    let key = "";
    function render() {
      // head pose follows headOut with a ~0.5 s ramp
      const target = S.headOut ? 1 : 0; S.headPos += Math.sign(target - S.headPos) * Math.min(Math.abs(target - S.headPos), 1 / 30);
      let head = "P0";
      if (S.headPos >= 0.999) head = HMOUTH[S.mouthLevel];
      else if (S.headPos > 0.04) head = HEAD_SEQ[Math.min(HEAD_SEQ.length - 2, Math.round(S.headPos * (HEAD_SEQ.length - 1)))];
      else head = MOUTH[S.mouthLevel];
      const tail = TAIL_WAG[S.tailPose];
      const k = head + "|" + tail;
      if (k !== key) { key = k;
        og.clearRect(0, 0, W, H); og.globalCompositeOperation = "source-over";
        og.drawImage(base, 0, 0); og.drawImage(headImg[head], 0, 0); og.drawImage(tailImg[tail], 930, 0);
        og.globalCompositeOperation = "destination-in"; og.drawImage(mask, 0, 0); og.globalCompositeOperation = "source-over";
        ctx.drawImage(bg, 0, 0); ctx.drawImage(off, 0, 0); }
    }
    function frame() {
      sampleAudio();
      if (S.idleInterlude && performance.now() > S.nextInterlude && !S.talking && !S.interludeBusy && performance.now() - S.lastActive > 3000) interlude();
      render(); requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
    return { listen, headOut, tailFlap, interlude, flapFromRms, state: S };
  }
  window.FishAnim = { create };
})();
