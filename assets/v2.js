// /v2: the animated fish (real frames, Billy-B-Assistant movement logic) driven by whichever voice client is running.
(() => {
  const c = document.getElementById("fish");
  FishAnim.create(c, { dir: "assets/fishanim/", idleInterlude: false, gain: 1.6 }).then((fish) => {
    window.fishAnim = fish;
    const stage = document.getElementById("stage");
    let cur = null, was = "idle";
    (function tick() {
      const L = window.FishLive, T = window.FishTalk;
      const m = L && L.state !== "idle" ? L : T && T.state !== "idle" ? T : null;
      if (m !== cur) { cur = m; if (m && m.analyser) fish.listen(m.analyser); }
      if (m && !m.analyser) cur = null;               // analyser appears once audio starts: retry
      const S = fish.state; stage.classList.toggle("fishout", S.headOut || S.headPos > 0.02);   // costumes hide while he talks
      const st = m ? m.state : "idle";
      if (st !== was) {
        const busy = st === "talking" || st === "thinking";
        fish.suppress(busy); fish.headOut(busy);
        if (st === "thinking") fish.tailFlap(0.35);
        was = st;
      }
      requestAnimationFrame(tick);
    })();
  }).catch((e) => console.error("fish animation failed", e));
})();
