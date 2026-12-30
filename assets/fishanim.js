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
      ...["Tmid", "Tup", "T2", "Tdn"].map((k) => load(dir + "tail_" + k + ".webp")),
      load(dir + "mask_base.webp"),
      ...["P0", "P1", "P2", "X1", "X2", "X3", "H", "H2b", "H2"].map((k) => load(dir + "mask_head_" + k + ".webp")),
      ...["Tmid", "Tup", "T2", "Tdn"].map((k) => load(dir + "mask_tail_" + k + ".webp"))]);
    const headImg = {}, tailImg = {};
    ["P0", "P1", "P2", "X1", "X2", "X3", "H", "H2b", "H2"].forEach((k, i) => (headImg[k] = rest[i]));
    ["Tmid", "Tup", "T2", "Tdn"].forEach((k, i) => (tailImg[k] = rest[9 + i]));
    const mBase = rest[13], mHead = {}, mTail = {};
    ["P0", "P1", "P2", "X1", "X2", "X3", "H", "H2b", "H2"].forEach((k, i) => (mHead[k] = rest[14 + i]));
    ["Tmid", "Tup", "T2", "Tdn"].forEach((k, i) => (mTail[k] = rest[23 + i]));
    const X0 = 30, Y0 = 48, CW = 1150, CH = 596;      // visible crop: tight around plaque + fish so it fills the stage
    canvas.width = CW; canvas.height = CH;
    const ctx = canvas.getContext("2d");
    const mk = document.createElement("canvas"); mk.width = W; mk.height = H; const mg = mk.getContext("2d");
    const off = document.createElement("canvas"); off.width = W; off.height = H; const og = off.getContext("2d");

    // ---------- state (names follow BBA) ----------
    const S = { headOut: false, forced: false, talkUntil: 0, headPos: 0 /* 0 = in/profile .. 1 = out/facing */, tailPose: 0 /* index into TAIL_WAG, 0 = rest */,
      mouthOpenUntil: 0, lastFlap: 0, mouthLevel: 0, talking: false, wagTimer: null, interludeBusy: false, lastActive: performance.now(),
      suppress: false, nextInterlude: performance.now() + 1200, idleInterlude: opts.idleInterlude !== false, log: opts.log || (() => {}) };
    const now = () => performance.now() / 1000;

    // BBA movements.py move_head(): head swings out over ~0.5 s (80% power, then 100%) / back in
    function headOut(on) { S.forced = !!on; S.log(on ? "head OUT" : "head in"); }
    // BBA move_tail(duration): one tail flap
    function tailFlap(duration) {
      if (S.wagTimer) return;
      const step = Math.max(35, (duration || 0.3) * 1000 / (TAIL_WAG.length - 1)); let i = 0;
      S.log("tail flap");
      S.wagTimer = setInterval(() => { S.tailPose = ++i; if (i >= TAIL_WAG.length - 1) { clearInterval(S.wagTimer); S.wagTimer = null; S.tailPose = 0; } }, step);
    }
    // BBA movements.py _interlude_routine(): head in, 1-3 tail flaps, then (90 %) head out for 5 s, then back
    async function interlude() {
      if (S.interludeBusy || S.talking || S.suppress) return; S.interludeBusy = true; S.log("interlude");
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      try {
        headOut(false);
        for (let n = Math.floor(rnd(1, 3)); n > 0; n--) { tailFlap(0.3); await sleep(rnd(250, 900) + 300); }
        if (!S.suppress) { headOut(true); await sleep(rnd(2500, 4000)); if (!S.suppress) headOut(false); }
      } finally { S.interludeBusy = false; S.nextInterlude = performance.now() + rnd(2500, 5000); }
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
      S.lastFlap = t; S.mouthOpenUntil = t + dur; S.talkUntil = t + 1.2; S.mouthLevel = speed >= 62 ? 2 : 1;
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
      S.headOut = S.forced || now() < S.talkUntil; const target = S.headOut ? 1 : 0; S.headPos += Math.sign(target - S.headPos) * Math.min(Math.abs(target - S.headPos), 1 / 30);
      let head = "P0";
      if (S.headPos >= 0.999) head = HMOUTH[S.mouthLevel];
      else if (S.headPos > 0.04) head = HEAD_SEQ[Math.min(HEAD_SEQ.length - 2, Math.round(S.headPos * (HEAD_SEQ.length - 1)))];
      else head = MOUTH[S.mouthLevel];
      const tail = TAIL_WAG[S.tailPose];
      const k = head + "|" + tail;
      if (k !== key) { key = k;
        og.clearRect(0, 0, W, H); og.globalCompositeOperation = "source-over";
        og.drawImage(base, 0, 0); og.drawImage(headImg[head], 0, 0); og.drawImage(tailImg[tail], 930, 0);
        mg.clearRect(0, 0, W, H); mg.drawImage(mBase, 0, 0); mg.drawImage(mHead[head], 0, 0); mg.drawImage(mTail[tail], 930, 0);
        og.globalCompositeOperation = "destination-in"; og.drawImage(mk, 0, 0); og.globalCompositeOperation = "source-over";
        ctx.clearRect(0, 0, CW, CH); ctx.drawImage(off, -X0, -Y0); }
    }
    function frame() {
      sampleAudio();
      if (S.idleInterlude && performance.now() > S.nextInterlude && !S.talking && !S.suppress && !S.interludeBusy && performance.now() - S.lastActive > 1500) interlude();
      render(); requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
    return { suppress: (b) => { S.suppress = !!b; }, listen, headOut, tailFlap, interlude, flapFromRms, state: S };
  }
  window.FishAnim = { create };
})();
