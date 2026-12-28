// Play button: plays the selected fish's short voice preview (assets/audio/preview-<id>.mp3). Tap again to stop.
// Needs app.js loaded first (uses its `sel` and `track`).
(() => {
  const btn = document.getElementById("play");
  if (!btn) return;
  const PLAY = '<svg viewBox="0 0 24 24"><path d="M6 4l14 8-14 8z" fill="currentColor"/></svg>';
  const PAUSE = '<svg viewBox="0 0 24 24"><path d="M6 4h4v16H6zM14 4h4v16h-4z" fill="currentColor"/></svg>';
  let audio = null, playingId = null;

  function ui(on) {
    btn.innerHTML = on ? PAUSE : PLAY;
    btn.setAttribute("aria-label", on ? "Stop preview" : "Play preview");
    btn.classList.toggle("playing", on);
  }
  function stop() {
    if (audio) { audio.pause(); audio.onended = audio.onerror = null; audio = null; }
    playingId = null; ui(false);
  }
  function start() {
    const id = sel;
    const a = new Audio(`assets/audio/preview-${id}.mp3`);
    audio = a; playingId = id; ui(true);
    a.onended = a.onerror = () => { if (audio === a) stop(); };
    const r = a.play();
    if (r && r.catch) r.catch(() => { if (audio === a) stop(); });  // autoplay blocked or file missing: stay quiet
    try { track("select_content", { content_type: "preview", item_id: id }); } catch (e) {}
  }
  btn.onclick = () => { if (audio) stop(); else start(); };

  // stop when the visitor switches fish (the name heading changes on every switch)
  const name = document.getElementById("name");
  if (name) new MutationObserver(() => { if (audio && playingId !== sel) stop(); })
    .observe(name, { childList: true, characterData: true, subtree: true });
})();
