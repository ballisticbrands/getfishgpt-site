// "Press to talk": a live conversation with the fish server over a WebSocket (talking-heads tech/server/ws_bridge.py).
// Speaks the firmware protocol, byte for byte (see tech/server/fish_server.py):
//   browser -> server: [uint16 LE length][PCM16 16 kHz mono]; 0xFFFE = start a conversation, 0xFFFF = end it
//   server -> browser: audio frames (same framing); 0xFFFD thinking, 0 = your turn (start the mic),
//                      0xFFFF = conversation over, 0xFFFC + 4 bytes = movement cue (ignored: the photo has no motors)
// Half duplex like the real fish: the mic is only streamed in "your turn", never while he talks.
// First frame on every connection is a JSON hello {type:"hello", id:"web-<random>", kind:"web", personality, v:1};
// the id is made once and kept in localStorage. A later {type:"personality", personality} text frame changes the character.
// Close codes from the server: 4001 busy, 4002 offline, 4003 rate limited (this visitor's hourly budget used; reason "rate limited;retry=<secs>" -> come-back popup),
// 4004 daily limit (today's budget spent), 4005 bad hello, 4006 replaced (same id opened elsewhere), 4007 time limit.
// Public API: window.FishTalk.toggle(personalityId), .setPersonality(id)  (app.js calls them).
(() => {
  "use strict";
  const WS_URL_CFG = "wss://fish.getfishgpt.com/fish";       // site.json FISH_WS_URL; empty = no public server yet
  const RATE = 16000, FRAME = 512;            // samples per mic frame, like the firmware
  const CONVO_START = 0xFFFE, CONVO_END = 0xFFFF, THINKING = 0xFFFD, MOVE = 0xFFFC;
  const MAX_SECONDS = 150;                    // our own cap per conversation (the server also has one)
  const CONNECT_TIMEOUT = 8000, STALL_TIMEOUT = 25000;
  const IDLE_LABEL = "PRESS TO TALK";

  const $ = (id) => document.getElementById(id);
  const btn = $("talk"), label = btn.querySelector("span"), stage = $("stage");
  const msgEl = document.createElement("p");
  msgEl.id = "talkmsg"; msgEl.setAttribute("role", "status"); msgEl.setAttribute("aria-live", "polite");
  msgEl.style.cssText = "margin:6px auto 0;min-height:1.3em;max-width:34em;text-align:center;font-size:.95rem;line-height:1.35;color:inherit;opacity:.85";
  btn.insertAdjacentElement("afterend", msgEl);

  const track = (name, p) => { try { window.gtag && window.gtag("event", name, p || {}); } catch (e) {} };

  // ---- where the server lives ----
  function fishId() {
    let id = "";
    try { id = localStorage.getItem("fishgpt-id") || ""; } catch (e) {}
    if (!/^web-[a-z0-9]{6,32}$/.test(id)) {
      const b = new Uint8Array(6); (window.crypto || window.msCrypto).getRandomValues(b);
      id = "web-" + Array.from(b, (x) => (x % 36).toString(36)).join("");
      try { localStorage.setItem("fishgpt-id", id); } catch (e) {}
    }
    return id;
  }
  // what to tell the visitor for each close code from the server (null = no special message)
  const CLOSE_MSG = {
    4001: "He's talking to someone else. Try again in a minute.",
    4003: "You've used your talks with him for now. Come back in a little while.",
    4004: "He's out of voice for today. Come back tomorrow.",
    4006: "He's already talking in another tab of yours.",
    4007: "That's the time limit for the demo. Press to talk again.",
  };
  // ---- "come back later" popup (close code 4003: this visitor's hourly budget is used up) ----
  // The server's close reason is "rate limited;retry=<seconds>". Shared with live.js via window.FishComeBack.
  function comeBack(reason) {
    const m = /retry=(\d+)/.exec(reason || "");
    const secs = m ? +m[1] : 30 * 60;
    const at = new Date(Date.now() + secs * 1000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    const mins = Math.ceil(secs / 60);
    const inAbout = mins <= 2 ? "in a minute or two" : mins >= 55 ? "in about an hour" : `in about ${mins} minutes`;
    let scrim = document.getElementById("cbscrim"), modal = document.getElementById("cbmodal");
    if (!modal) {
      scrim = document.createElement("div"); scrim.className = "scrim"; scrim.id = "cbscrim";
      modal = document.createElement("div"); modal.className = "modal"; modal.id = "cbmodal";
      modal.setAttribute("role", "dialog"); modal.setAttribute("aria-modal", "true"); modal.setAttribute("aria-labelledby", "cbh");
      modal.innerHTML = '<div class="box"><button class="x" aria-label="Close">&times;</button>' +
        '<h2 id="cbh">Time for a little fish break</h2>' +
        '<p>You\'ve had a lot of fun with the fish this hour. He needs to rest his voice for a bit.</p>' +
        '<p>Come back at <b id="cbat"></b> (<span id="cbin"></span>) and he\'ll be ready to talk again.</p>' +
        '<button class="ok">OK, see you then</button></div>';
      document.body.append(scrim, modal);
      const close = () => { scrim.classList.remove("on"); modal.classList.remove("on"); };
      modal.querySelector(".x").onclick = close; modal.querySelector(".ok").onclick = close;
      scrim.onclick = close;
      modal.addEventListener("click", (e) => { if (e.target === modal) close(); });
      document.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
    }
    modal.querySelector("#cbat").textContent = at;
    modal.querySelector("#cbin").textContent = inAbout;
    scrim.classList.add("on"); modal.classList.add("on");
    modal.querySelector(".ok").focus();
    track("fish_talk_limit", { minutes: mins });
    return `Fish break: come back at ${at} to talk again.`;
  }
  window.FishComeBack = comeBack;

  function wsUrl() {
    const q = new URLSearchParams(location.search).get("server");
    let u = q || (WS_URL_CFG.startsWith("__") ? "" : WS_URL_CFG);
    if (!u && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) u = "ws://localhost:8766/fish";  // local testing
    if (!u) return "";
    return u;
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
  const idle = (note) => setState("idle", IDLE_LABEL, note || "");

  // ---- audio ----
  let ctx = null, analyser = null, nextTime = 0, sources = [], rafId = 0;
  function ensureCtx() {
    if (!ctx) {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      analyser = ctx.createAnalyser(); analyser.fftSize = 512;
      analyser.connect(ctx.destination);
    }
    if (ctx.state !== "running") ctx.resume();
  }
  function stopPlayback() {
    for (const s of sources) { try { s.stop(); } catch (e) {} }
    sources = []; nextTime = 0;
  }
  // The photo has no jaw: the fish bobs with the loudness of his voice instead.
  const tbuf = new Uint8Array(512);
  function animate() {
    let lvl = 0;
    if (analyser && state === "talking") {
      analyser.getByteTimeDomainData(tbuf);
      let sum = 0; for (let i = 0; i < tbuf.length; i++) { const v = (tbuf[i] - 128) / 128; sum += v * v; }
      lvl = Math.min(1, Math.sqrt(sum / tbuf.length) * 5);
    }
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
      stage.style.transform = lvl > 0.02 ? `translateY(${(-lvl * 5).toFixed(2)}px) rotate(${(-lvl * 0.8).toFixed(2)}deg)` : "";
    rafId = state === "idle" ? 0 : requestAnimationFrame(animate);
    if (!rafId) stage.style.transform = "";
  }
  function schedule(pcm) {
    const now = ctx.currentTime;
    if (nextTime < now + 0.02) nextTime = now + 0.15;      // jitter buffer before the first sound / after a gap
    const buf = ctx.createBuffer(1, pcm.length, RATE), ch = buf.getChannelData(0);
    for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 32768;
    const src = ctx.createBufferSource(); src.buffer = buf; src.connect(analyser); src.start(nextTime);
    sources.push(src); src.onended = () => { sources = sources.filter((s) => s !== src); };
    nextTime += pcm.length / RATE;
  }

  // ---- microphone: getUserMedia + AudioWorklet, box-filter down to 16 kHz, 512-sample frames ----
  let micStream = null, micNode = null, micOn = false, micCarry = new Float32Array(0), micPos = 0, micAcc = [];
  async function startMic() {
    if (micNode) return;
    micStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    ensureCtx();
    const code = "class C extends AudioWorkletProcessor{process(i){const c=i[0]&&i[0][0];if(c)this.port.postMessage(c.slice(0));return true}}registerProcessor('fish-cap',C)";
    const url = URL.createObjectURL(new Blob([code], { type: "application/javascript" }));
    await ctx.audioWorklet.addModule(url); URL.revokeObjectURL(url);
    const src = ctx.createMediaStreamSource(micStream);
    micNode = new AudioWorkletNode(ctx, "fish-cap");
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
    while (micAcc.length >= FRAME) sendFrame(Int16Array.from(micAcc.splice(0, FRAME)));
  }

  // ---- websocket + frame parser ----
  let ws = null, inbuf = new Uint8Array(0), session = 0, deadline = 0, stallTimer = 0, capTimer = 0;
  const open = () => ws && ws.readyState === 1;
  function sendMarker(v) { if (open()) ws.send(new Uint8Array([v & 0xff, v >> 8])); }
  function sendFrame(pcm16) {
    if (!open()) return;
    const out = new Uint8Array(2 + pcm16.byteLength);
    out[0] = pcm16.byteLength & 0xff; out[1] = pcm16.byteLength >> 8;
    out.set(new Uint8Array(pcm16.buffer, pcm16.byteOffset, pcm16.byteLength), 2);
    ws.send(out);
  }
  function parse(bytes, onFrame) {
    const b = new Uint8Array(inbuf.length + bytes.length); b.set(inbuf); b.set(bytes, inbuf.length); inbuf = b;
    let p = 0;
    for (;;) {
      if (inbuf.length - p < 2) break;
      const n = inbuf[p] | (inbuf[p + 1] << 8);
      if (n === MOVE) { if (inbuf.length - p < 6) break; onFrame({ n }); p += 6; }
      else if (n === 0 || n === THINKING || n === CONVO_END || n === CONVO_START) { onFrame({ n }); p += 2; }
      else {
        if (inbuf.length - p < 2 + n) break;
        onFrame({ n, pcm: new Int16Array(inbuf.slice(p + 2, p + 2 + n).buffer) }); p += 2 + n;
      }
    }
    inbuf = inbuf.slice(p);
  }

  // the end: tidy up everything, show a message
  function finish(note, mySession) {
    if (mySession !== undefined && mySession !== session) return;
    session++;                                    // invalidates any pending timers of this conversation
    clearTimeout(stallTimer); clearTimeout(capTimer);
    stopMic();
    if (ws) { const w = ws; ws = null; w.onmessage = w.onclose = w.onerror = null; try { w.close(); } catch (e) {} }
    // let the last words play out before the label resets
    const wait = ctx ? Math.max(0, (nextTime - ctx.currentTime) * 1000) : 0;
    const my = session;
    setTimeout(() => { if (my === session && state !== "idle") { stopPlayback(); idle(note); } }, Math.min(wait, 20000));
    if (!wait) { stopPlayback(); idle(note); }
  }
  function hangUp(note) {
    sendMarker(CONVO_END);
    stopPlayback();
    const w = ws; ws = null; session++;
    clearTimeout(stallTimer); clearTimeout(capTimer); stopMic();
    if (w) { w.onmessage = w.onclose = w.onerror = null; setTimeout(() => { try { w.close(); } catch (e) {} }, 150); }
    idle(note);
  }
  const bumpStall = (my) => { clearTimeout(stallTimer); stallTimer = setTimeout(() => finish("He went quiet. Press to try again.", my), STALL_TIMEOUT); };

  async function start(personality) {
    const url = wsUrl();
    if (!url) { setState("idle", IDLE_LABEL, "The fish is offline right now. Come back soon."); return; }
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
    track("fish_talk_start", { item_id: personality });

    let opened = false, gotAny = false;
    inbuf = new Uint8Array(0);
    try { ws = new WebSocket(url); } catch (e) { stopMic(); idle("The fish is offline right now. Come back soon."); return; }
    ws.binaryType = "arraybuffer";
    const connTimer = setTimeout(() => { if (!opened && my === session) { stopMic(); try { ws.close(); } catch (e) {} ws = null; session++; idle("The fish is offline right now. Come back soon."); } }, CONNECT_TIMEOUT);
    ws.onopen = () => {
      opened = true; clearTimeout(connTimer);
      ws.send(JSON.stringify({ type: "hello", id: fishId(), kind: "web", personality, v: 1 }));
      sendMarker(CONVO_START);
      bumpStall(my);
      capTimer = setTimeout(() => { if (my === session) { sendMarker(CONVO_END); finish("That's the time limit for the demo. Press to talk again.", my); } }, MAX_SECONDS * 1000);
    };
    ws.onclose = (e) => {
      clearTimeout(connTimer);
      if (my !== session) return;
      if (e.code === 4003) { const note = comeBack(e.reason); if (!opened) { stopMic(); ws = null; session++; idle(note); return; } return finish(note, my); }
      if (!opened) { stopMic(); ws = null; session++; idle(CLOSE_MSG[e.code] || "The fish is offline right now. Come back soon."); return; }
      if (CLOSE_MSG[e.code]) return finish(CLOSE_MSG[e.code], my);
      finish(gotAny ? "" : "The fish is offline right now. Come back soon.", my);
    };
    ws.onerror = () => {};
    ws.onmessage = (e) => {
      if (my !== session || !(e.data instanceof ArrayBuffer)) return;
      parse(new Uint8Array(e.data), (f) => {
        gotAny = true; bumpStall(my);
        if (f.n === MOVE) return;
        if (f.n === THINKING) { micOn = false; setState("thinking", "THINKING…"); return; }
        if (f.n === CONVO_END) { micOn = false; finish("", my); return; }
        if (f.n === 0) {                            // your turn: wait for the last words, drop ~150 ms of echo, then stream the mic
          micOn = false;
          const wait = Math.max(0, (nextTime - ctx.currentTime) * 1000) + 150;
          const turn = my;
          setTimeout(() => { if (turn === session && open()) { micAcc = []; micPos = 0; micCarry = new Float32Array(0); micOn = true; setState("listening", "LISTENING… TALK NOW", "Press again to hang up."); } }, wait);
          return;
        }
        // audio
        micOn = false;
        if (state !== "talking") setState("talking", "TALKING… (PRESS TO HANG UP)", "");
        schedule(f.pcm);
      });
    };
    if (!rafId) rafId = requestAnimationFrame(animate);
  }

  let current = "big-earl";
  function setPersonality(id) {                   // the visitor picked another fish while a conversation is running
    current = id || current;
    if (open()) ws.send(JSON.stringify({ type: "personality", personality: current }));
  }
  function toggle(personality) {
    if (state !== "idle") { hangUp(""); return; }
    current = personality || current;
    start(current);
  }
  window.FishTalk = { toggle, setPersonality, get state() { return state; }, get analyser() { return analyser; } };
  btn.setAttribute("aria-pressed", "false");
  window.addEventListener("pagehide", () => { if (state !== "idle") hangUp(""); });
})();
