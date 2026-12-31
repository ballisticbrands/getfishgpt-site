// "Press to talk", live mode (full duplex): used only for the personality in LIVE_IDS (salmon-claus). Everything else uses talk.js.
// Endpoint: the same host as the fish server, path /live instead of /fish.
//   browser -> server: first a JSON text hello {type:"hello", id:"web-<random>", kind:"web", personality, v:1}, then (after
//                      {"type":"ready"}) the microphone continuously as binary PCM16 LE, 24 kHz mono, 2400 samples (100 ms) per frame
//   server -> browser: binary = PCM16 LE 24 kHz mono audio; text JSON = ready | transcript {role,delta} | flush | tool {name,text,ok}
//                      | mood {label} | end
// The AI does the turn-taking and interruptions: no half-duplex gating here (the browser's echo cancellation keeps the fish out of the mic).
// Close codes: 4001 busy, 4002 offline, 4003 rate limited, 4004 daily limit, 4005 bad hello, 4006 replaced, 4007 time limit.
// Public API: window.FishLive.toggle(personalityId), .stop(), .handles(id), .state
(() => {
  "use strict";
  const WS_URL_CFG = "wss://fish.getfishgpt.com/fish";       // site.json FISH_WS_URL; empty = no public server yet
  const LIVE_IDS = new Set(["salmon-claus"]);
  const RATE = 24000, FRAME = 2400;           // 100 ms mic frames
  const MAX_SECONDS = 150;                    // our own cap per conversation (the server also has one)
  const CONNECT_TIMEOUT = 8000, READY_TIMEOUT = 20000;
  const IDLE_LABEL = "PRESS TO TALK";

  const $ = (id) => document.getElementById(id);
  const btn = $("talk"), label = btn.querySelector("span"), stage = $("stage");
  // status line: shared with talk.js (it creates #talkmsg first); create it here if missing
  let msgEl = $("talkmsg");
  if (!msgEl) {
    msgEl = document.createElement("p");
    msgEl.id = "talkmsg"; msgEl.setAttribute("role", "status"); msgEl.setAttribute("aria-live", "polite");
    msgEl.style.cssText = "margin:6px auto 0;min-height:1.3em;max-width:34em;text-align:center;font-size:.95rem;line-height:1.35;color:inherit;opacity:.85";
    btn.insertAdjacentElement("afterend", msgEl);
  }
  const capEl = document.createElement("p");   // the fish's latest words
  capEl.id = "livecaption";
  capEl.style.cssText = "margin:2px auto 0;min-height:1.2em;max-width:34em;text-align:center;font-size:.9rem;font-style:italic;line-height:1.35;opacity:0;transition:opacity .6s";
  msgEl.insertAdjacentElement("afterend", capEl);
  const youEl = document.createElement("p");   // what the visitor said (shown above the fish's reply)
  youEl.id = "liveyou";
  youEl.style.cssText = "margin:2px auto 0;min-height:1.2em;max-width:34em;text-align:center;font-size:.9rem;line-height:1.35;opacity:0;transition:opacity .6s";
  msgEl.insertAdjacentElement("afterend", youEl);
  let youText = "", youTimer = 0;
  const fishcol = stage.parentElement;
  if (getComputedStyle(fishcol).position === "static") fishcol.style.position = "relative";
  const toasts = document.createElement("div");  // tool results ("Kitchen lights turned on")
  toasts.style.cssText = "position:absolute;top:8px;right:8px;z-index:5;display:flex;flex-direction:column;align-items:flex-end;gap:6px;max-width:80%;pointer-events:none";
  const chip = document.createElement("div");    // mood chip
  chip.setAttribute("role", "status");
  chip.style.cssText = "position:absolute;top:8px;left:8px;z-index:5;display:none;padding:3px 10px;border-radius:999px;background:#0b3a52;color:#f3d98a;font:700 .8rem/1.3 system-ui,sans-serif;pointer-events:none";
  fishcol.append(toasts, chip);

  const track = (name, p) => { try { window.gtag && window.gtag("event", name, p || {}); } catch (e) {} };

  function fishId() {                            // same id as talk.js
    let id = "";
    try { id = localStorage.getItem("fishgpt-id") || ""; } catch (e) {}
    if (!/^web-[a-z0-9]{6,32}$/.test(id)) {
      const b = new Uint8Array(6); (window.crypto || window.msCrypto).getRandomValues(b);
      id = "web-" + Array.from(b, (x) => (x % 36).toString(36)).join("");
      try { localStorage.setItem("fishgpt-id", id); } catch (e) {}
    }
    return id;
  }
  const OFFLINE = "The fish is offline right now. Come back soon.";
  const CLOSE_MSG = {
    4001: "He's talking to someone else. Try again in a minute.",
    4002: OFFLINE,
    4003: "You've used your talks with him for now. Come back in a little while.",
    4004: "He's out of voice for today. Come back tomorrow.",
    4005: OFFLINE,
    4006: "He's already talking in another tab of yours.",
    4007: "That's the time limit for the demo. Press to talk again.",
  };
  function wsUrl() {
    const q = new URLSearchParams(location.search).get("server");
    let u = q || (WS_URL_CFG.startsWith("__") ? "" : WS_URL_CFG);
    if (!u && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) u = "ws://localhost:8766/fish";  // local testing
    if (!u) return "";
    return u.replace(/\/fish\/?$/, "/live");
  }

  // ---- UI state: idle | connecting | listening | thinking | talking ----
  let state = "idle";
  function setState(s, text, note) {
    state = s;
    label.textContent = text;
    document.body.dataset.talk = s;
    btn.setAttribute("aria-pressed", s === "idle" ? "false" : "true");
    if (note !== undefined) msgEl.textContent = note;
  }
  const idle = (note) => { setState("idle", IDLE_LABEL, note || ""); clearUi(); };
  const listening = () => setState("listening", "LISTENING… TALK NOW", "Press again to hang up.");

  // ---- caption, toasts, mood ----
  let capText = "", capRole = "", capTimer = 0, thinkTimer = 0;
  function caption(role, delta) {
    if (role === "user") {
      if (capRole !== "user") youText = "";
      youText = (youText + delta).slice(-160);
      youEl.textContent = "You: " + youText.trim(); youEl.style.opacity = "0.7";
      clearTimeout(youTimer); youTimer = setTimeout(() => { youEl.style.opacity = "0"; }, 10000);
    }
    if (role === "fish") {
      if (capRole !== "fish") capText = "";
      capText = (capText + delta).slice(-160);
      capEl.textContent = capText; capEl.style.opacity = "0.85";
      clearTimeout(capTimer); capTimer = setTimeout(() => { capEl.style.opacity = "0"; }, 6000);
    }
    capRole = role;
  }
  function toast(text, ok) {
    const t = document.createElement("div");
    t.setAttribute("role", "status");
    t.textContent = String(text || "");
    t.style.cssText = "padding:8px 14px;border-radius:12px;font:700 .9rem/1.3 system-ui,sans-serif;box-shadow:0 4px 14px rgba(0,0,0,.3);transition:opacity .4s;" +
      (ok === false ? "background:#5a6470;color:#e8ecf0;border:2px solid #8b95a1" : "background:#f3d98a;color:#0b3a52;border:2px solid #0b3a52");
    toasts.appendChild(t);
    while (toasts.children.length > 3) toasts.firstChild.remove();
    setTimeout(() => { t.style.opacity = "0"; setTimeout(() => t.remove(), 450); }, 4000);
  }
  function mood(labelText) {
    const s = String(labelText || "");
    chip.textContent = s; chip.style.display = s ? "block" : "none";
  }
  function clearUi() {
    clearTimeout(capTimer); clearTimeout(thinkTimer);
    capEl.style.opacity = "0"; capText = ""; capRole = ""; clearTimeout(youTimer); youEl.style.opacity = "0"; youText = "";
    toasts.textContent = ""; mood("");
  }

  // ---- playback ----
  let ctx = null, analyser = null, nextTime = 0, sources = [], rafId = 0, oddByte = -1;
  function ensureCtx() {
    if (!ctx) {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      analyser = ctx.createAnalyser(); analyser.fftSize = 512;
      analyser.connect(ctx.destination);
    }
    if (ctx.state !== "running") ctx.resume();
  }
  function stopPlayback() {
    for (const s of sources) { try { s.onended = null; s.stop(); } catch (e) {} }
    sources = []; nextTime = 0; oddByte = -1;
  }
  const tbuf = new Uint8Array(512);
  function animate() {
    let lvl = 0;
    if (analyser && state === "talking") {
      if (ctx.currentTime > nextTime + 0.05) listening();      // queue drained: back to listening
      else {
        analyser.getByteTimeDomainData(tbuf);
        let sum = 0; for (let i = 0; i < tbuf.length; i++) { const v = (tbuf[i] - 128) / 128; sum += v * v; }
        lvl = Math.min(1, Math.sqrt(sum / tbuf.length) * 5);
      }
    }
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
      stage.style.transform = lvl > 0.02 ? `translateY(${(-lvl * 5).toFixed(2)}px) rotate(${(-lvl * 0.8).toFixed(2)}deg)` : "";
    rafId = state === "idle" ? 0 : requestAnimationFrame(animate);
    if (!rafId) stage.style.transform = "";
  }
  function playBytes(bytes) {                    // binary frame: PCM16 LE; keep a stray odd byte for the next frame
    let u = bytes;
    if (oddByte >= 0) { u = new Uint8Array(bytes.length + 1); u[0] = oddByte; u.set(bytes, 1); oddByte = -1; }
    if (u.length & 1) { oddByte = u[u.length - 1]; u = u.subarray(0, u.length - 1); }
    const n = u.length >> 1; if (!n) return;
    const dv = new DataView(u.buffer, u.byteOffset, u.length);
    const now = ctx.currentTime;
    if (nextTime < now + 0.02) nextTime = now + 0.15;        // jitter buffer before the first sound / after a gap
    const buf = ctx.createBuffer(1, n, RATE), ch = buf.getChannelData(0);
    for (let i = 0; i < n; i++) ch[i] = dv.getInt16(i * 2, true) / 32768;
    const src = ctx.createBufferSource(); src.buffer = buf; src.connect(analyser); src.start(nextTime);
    sources.push(src); src.onended = () => { sources = sources.filter((s) => s !== src); };
    nextTime += n / RATE;
  }

  // ---- microphone: getUserMedia + AudioWorklet, box-filter down to 24 kHz, 2400-sample frames, streamed continuously ----
  let micStream = null, micNode = null, micOn = false, micCarry = new Float32Array(0), micPos = 0, micAcc = [];
  async function startMic() {
    if (micNode) return;
    micStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    ensureCtx();
    const code = "class C extends AudioWorkletProcessor{process(i){const c=i[0]&&i[0][0];if(c)this.port.postMessage(c.slice(0));return true}}registerProcessor('fish-live-cap',C)";
    const url = URL.createObjectURL(new Blob([code], { type: "application/javascript" }));
    await ctx.audioWorklet.addModule(url); URL.revokeObjectURL(url);
    const src = ctx.createMediaStreamSource(micStream);
    micNode = new AudioWorkletNode(ctx, "fish-live-cap");
    const mute = ctx.createGain(); mute.gain.value = 0;      // keeps the graph pulling, never plays the mic
    src.connect(micNode); micNode.connect(mute); mute.connect(ctx.destination);
    micNode.port.onmessage = (e) => onMic(e.data);
  }
  function stopMic() {
    micOn = false;
    if (micStream) micStream.getTracks().forEach((t) => t.stop());
    if (micNode) { try { micNode.disconnect(); } catch (e) {} micNode.port.onmessage = null; }
    micStream = micNode = null;
  }
  function onMic(chunk) {
    if (!micOn) { micCarry = new Float32Array(0); micPos = 0; micAcc = []; return; }
    const ratio = ctx.sampleRate / RATE;
    const x = new Float32Array(micCarry.length + chunk.length); x.set(micCarry); x.set(chunk, micCarry.length);
    let p = micPos;
    for (;;) {
      const a = Math.floor(p), b = Math.max(a + 1, Math.floor(p + ratio));
      if (b > x.length) break;
      let s = 0; for (let i = a; i < b; i++) s += x[i];
      micAcc.push(Math.max(-32768, Math.min(32767, Math.round((s / (b - a)) * 32767))));
      p += ratio;
    }
    const keep = Math.floor(p);
    micCarry = x.slice(keep); micPos = p - keep;
    while (micAcc.length >= FRAME) {
      const pcm = Int16Array.from(micAcc.splice(0, FRAME));
      if (open() && ws.bufferedAmount < 1e6) ws.send(pcm.buffer);   // little-endian on every browser platform
    }
  }

  // ---- websocket ----
  let ws = null, session = 0, capTimerCall = 0, readyTimer = 0;
  const open = () => ws && ws.readyState === 1;
  function teardown() {
    clearTimeout(capTimerCall); clearTimeout(readyTimer); stopMic();
    if (ws) { const w = ws; ws = null; w.onmessage = w.onclose = w.onerror = w.onopen = null; try { w.close(); } catch (e) {} }
  }
  // server ended / closed: let the last words play out, then reset
  function finish(note, mySession) {
    if (mySession !== undefined && mySession !== session) return;
    session++; teardown();
    const wait = ctx ? Math.max(0, (nextTime - ctx.currentTime) * 1000) : 0;
    const my = session;
    if (!wait) { stopPlayback(); idle(note); return; }
    setTimeout(() => { if (my === session && state !== "idle") { stopPlayback(); idle(note); } }, Math.min(wait, 20000));
  }
  function hangUp(note) {
    session++; teardown(); stopPlayback(); idle(note);
  }

  async function start(personality) {
    const url = wsUrl();
    if (!url) { setState("idle", IDLE_LABEL, OFFLINE); return; }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !(window.AudioContext || window.webkitAudioContext) || !window.WebSocket) {
      setState("idle", IDLE_LABEL, "This browser can't do voice chat. Try Chrome, Safari or Firefox on a recent phone or computer."); return;
    }
    const my = ++session;
    setState("connecting", "WAKING HIM UP…", "Your voice is sent to the fish's AI (speech-to-text and a language model) so he can answer. He's an AI character, not a person.");
    ensureCtx();                                   // inside the click: unlocks audio on iOS/Safari
    try { await startMic(); }
    catch (e) {
      if (my !== session) return;
      const denied = e && (e.name === "NotAllowedError" || e.name === "SecurityError");
      const none = e && (e.name === "NotFoundError" || e.name === "OverconstrainedError");
      idle(denied ? "He can't hear you without the microphone. Allow it in your browser's site settings, then press again."
           : none ? "No microphone found. Plug one in and press again."
           : "Couldn't start the microphone. Press to try again.");
      return;
    }
    if (my !== session) { stopMic(); return; }
    track("fish_talk_start", { item_id: personality, mode: "live" });

    let opened = false, gotAny = false;
    try { ws = new WebSocket(url); } catch (e) { stopMic(); idle(OFFLINE); return; }
    ws.binaryType = "arraybuffer";
    const connTimer = setTimeout(() => { if (!opened && my === session) { hangUp(OFFLINE); } }, CONNECT_TIMEOUT);
    ws.onopen = () => {
      opened = true; clearTimeout(connTimer);
      ws.send(JSON.stringify({ type: "hello", id: fishId(), kind: "web", personality, v: 1 }));
      readyTimer = setTimeout(() => { if (my === session && state === "connecting") hangUp(OFFLINE); }, READY_TIMEOUT);
      capTimerCall = setTimeout(() => { if (my === session) finish(CLOSE_MSG[4007], my); }, MAX_SECONDS * 1000);
    };
    ws.onclose = (e) => {
      clearTimeout(connTimer);
      if (my !== session) return;
      if (e.code === 4003 && window.FishComeBack) {  // hourly budget used: popup with when to come back (talk.js)
        const note = window.FishComeBack(e.reason);
        if (!opened) { session++; teardown(); idle(note); return; }
        return finish(note, my);
      }
      if (!opened) { session++; teardown(); idle(CLOSE_MSG[e.code] || OFFLINE); return; }
      if (CLOSE_MSG[e.code]) return finish(CLOSE_MSG[e.code], my);
      finish(gotAny ? "" : OFFLINE, my);
    };
    ws.onerror = () => {};
    ws.onmessage = (e) => {
      if (my !== session) return;
      gotAny = true;
      if (e.data instanceof ArrayBuffer) {         // audio
        clearTimeout(thinkTimer);
        if (state === "connecting") return;        // not ready yet: ignore stray audio
        if (state !== "talking") setState("talking", "TALKING… (PRESS TO HANG UP)", "Press again to hang up.");
        playBytes(new Uint8Array(e.data));
        return;
      }
      let m; try { m = JSON.parse(e.data); } catch (err) { return; }
      if (!m || typeof m !== "object") return;
      switch (m.type) {
        case "ready":
          clearTimeout(readyTimer);
          micAcc = []; micPos = 0; micCarry = new Float32Array(0); micOn = true;
          listening(); break;
        case "transcript":
          if (typeof m.delta !== "string") break;
          caption(m.role, m.delta);
          if (m.role === "user" && state === "listening") {   // he heard you, an answer is coming
            setState("thinking", "THINKING…");
            clearTimeout(thinkTimer); thinkTimer = setTimeout(() => { if (my === session && state === "thinking") listening(); }, 4000);
          }
          break;
        case "flush":                              // the visitor interrupted: drop everything queued
          stopPlayback(); clearTimeout(thinkTimer);
          if (state === "talking" || state === "thinking") listening();
          break;
        case "tool": toast(m.text, m.ok); break;
        case "mood": mood(m.label); break;
        case "end": finish("", my); break;
      }
    };
    if (!rafId) rafId = requestAnimationFrame(animate);
  }

  function toggle(personality) {
    if (state !== "idle") { hangUp(""); return; }
    start(personality || "salmon-claus");
  }
  window.FishLive = { toggle, stop: () => { if (state !== "idle") hangUp(""); }, handles: (id) => LIVE_IDS.has(id), get state() { return state; }, get analyser() { return analyser; } };
  window.addEventListener("pagehide", () => { if (state !== "idle") hangUp(""); });
})();
