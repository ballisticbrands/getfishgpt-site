// FishGPT: the virtual fish. A port of the real fish's firmware (talking-heads tech/firmware/src/main.cpp)
// to the browser, talking to the same fish_server.py through tech/server/ws_bridge.py.
// Same protocol, same conversation loop, same motor logic; only the motors are drawn instead of driven.
//   fish -> server: [uint16 LE length][PCM16 16 kHz mono]; 0xFFFE start, 0xFFFF end
//   server -> fish: audio frames; 0xFFFD thinking, 0 your turn, 0xFFFF conversation over,
//                   0xFFFC + 4 bytes movement cue [part 0 mouth/1 body][mode 0 set/1 auto][int16 value]
(() => {
  'use strict';
  const RATE = 16000;
  const CONVO_START = 0xFFFE, CONVO_END = 0xFFFF, THINKING = 0xFFFD, MOVE = 0xFFFC;
  const MOUTH_OPEN_RMS = 2500, MOUTH_CLOSE_RMS = 1200;    // firmware: reply loudness thresholds (hysteresis)
  const MOUTH_MAX_OPEN = 0.22, MOUTH_MIN_CLOSED = 0.09;    // firmware: long vowels become flaps (s)
  const HEAD_HOLD_DUTY = 160;
  const LEAD = 0.15;                                      // jitter buffer before the first sound of a reply (s)

  const $ = (s) => document.querySelector(s);
  const btn = $('#redbtn'), statusEl = $('#status');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function wsUrl() {
    const q = new URLSearchParams(location.search).get('server');
    if (q) return q;
    const meta = document.querySelector('meta[name=fish-ws]').content;
    if (meta && !meta.startsWith('__')) return meta;
    return (location.protocol === 'https:' ? 'wss://' : 'ws://') + (location.hostname || 'localhost') + ':8766/fish';
  }

  // ---------- the motors (drawn from real frames of the toy) ----------
  // Commands are the firmware's: mouth drive 0..255 (open), body drive -255..255 (+ head out, - tail).
  // Each part moves at the speed our fish does (measured from our 30 fps shoot): the head turns all the way
  // out in ~0.3 s and its spring brings it back in ~0.2 s; the jaw opens in ~0.14 s and snaps shut in
  // ~0.07 s; the tail flicks out in ~0.1 s. The picture is the frame of the real toy at that position.
  const motor = { mouth: 0, body: 0 };
  const pos = { jaw: 0, head: 0, tail: 0 };
  const canvas = $('#fish'), g = canvas.getContext('2d');
  let spec = null, imgs = {}, lastT = performance.now(), lastKey = '', btnDownUntil = 0;
  fetch('assets/fish/frames.json').then((r) => r.json()).then(async (s) => {
    const ids = new Set(); for (const k of ['head', 'mouth', 'restMouth', 'tail']) for (const [i] of (s[k] || [])) ids.add(i);
    await Promise.all([...ids].map((i) => new Promise((res) => {
      const im = new Image(); im.onload = im.onerror = () => res(); im.src = `assets/fish/${String(i).padStart(4, '0')}.webp`; imgs[i] = im;
    })));
    // size the stage, the button hotspot and its ring from the frames
    const [W, H] = s.size, P = s.plate, st = $('#stage').style;
    canvas.width = W; canvas.height = H;
    st.setProperty('--ar', `${W} / ${H}`);
    st.setProperty('--px', (P.cx - P.rx) / W * 100 + '%'); st.setProperty('--py', (P.cy - P.ry) / H * 100 + '%');
    st.setProperty('--pw', 2 * P.rx / W * 100 + '%'); st.setProperty('--ph', 2 * P.ry / H * 100 + '%');
    st.setProperty('--bx', P.btn[0] / W * 100 + '%'); st.setProperty('--by', P.btn[1] / H * 100 + '%');
    st.setProperty('--bw', 2.2 * P.btn[2] / W * 100 + '%');
    spec = s; lastKey = '';
  });
  function move(cur, target, dt, secUp, secDown) {
    const step = dt / (target > cur ? secUp : secDown);
    return Math.abs(target - cur) <= step ? target : cur + Math.sign(target - cur) * step;
  }
  // Which frames to show: [[frame, weight], ...] (two neighbours on a path, blended by how far between them).
  function pick(path, v) {
    for (let k = 0; k < path.length - 1; k++) {
      const [a, pa] = path[k], [b, pb] = path[k + 1];
      if (v <= pb) { const f = pb > pa ? (v - pa) / (pb - pa) : 1; return [[a, 1], [b, Math.max(0, Math.min(1, f))]]; }
    }
    return [[path[path.length - 1][0], 1]];
  }
  function drawPlate(P, down) {
    const { cx, cy, rx, ry } = P, [bx, by, br] = P.btn;
    g.save();
    g.fillStyle = 'rgba(0,0,0,.35)'; g.beginPath(); g.ellipse(cx + 2, cy + 4, rx + 2, ry + 2, 0, 0, 7); g.fill();
    const brass = g.createLinearGradient(0, cy - ry, 0, cy + ry);
    brass.addColorStop(0, '#f4ecd2'); brass.addColorStop(0.5, '#d9c690'); brass.addColorStop(1, '#a88f55');
    g.fillStyle = brass; g.beginPath(); g.ellipse(cx, cy, rx, ry, 0, 0, 7); g.fill();
    g.strokeStyle = '#7c6a3f'; g.lineWidth = 1.5; g.stroke();
    g.globalAlpha = 0.18; g.strokeStyle = '#fff'; g.lineWidth = 1; for (let y = cy - ry + 4; y < cy + ry; y += 3) { const dx = rx * Math.sqrt(Math.max(0, 1 - ((y - cy) / ry) ** 2)); g.beginPath(); g.moveTo(cx - dx + 3, y); g.lineTo(cx + dx - 3, y); g.stroke(); } g.globalAlpha = 1;  // brushed metal
    g.strokeStyle = 'rgba(255,255,255,.5)'; g.lineWidth = 1; g.beginPath(); g.ellipse(cx, cy, rx - 5, ry - 4, 0, 0, 7); g.stroke();
    g.fillStyle = '#4a3c1c'; g.font = `900 ${Math.round(rx * 0.24)}px "Cooper Black","Rockwell Extra Bold",Rockwell,Georgia,serif`;
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(NAME, cx, cy + ry * 0.42);
    // the red button (a dome; it sinks a little when pressed)
    const d = down ? 1.5 : 0;
    g.fillStyle = '#2a0a0a'; g.beginPath(); g.ellipse(bx, by + 2, br + 3, (br + 3) * 0.72, 0, 0, 7); g.fill();
    const red = g.createRadialGradient(bx - 4, by - 4 + d, 1, bx, by + d, br + 2);
    red.addColorStop(0, down ? '#e14a4a' : '#ff8a8a'); red.addColorStop(0.5, '#d4141c'); red.addColorStop(1, '#6d070b');
    g.fillStyle = red; g.beginPath(); g.ellipse(bx, by + d, br, br * 0.8, 0, 0, 7); g.fill();
    g.fillStyle = 'rgba(255,255,255,.7)'; g.beginPath(); g.ellipse(bx - 3.5, by - 3.5 + d, 3.6, 2, -0.3, 0, 7); g.fill();
    g.restore();
  }
  const NAME = (document.title.split(':')[0] || 'FishGPT').trim();
  function draw(now) {
    const dt = Math.min(0.05, (now - lastT) / 1000); lastT = now;
    runTimeline();
    const jawT = motor.mouth / 255;
    const headT = motor.body > 0 ? Math.min(1, motor.body / 150) : 0;
    const tailT = motor.body < 0 ? Math.min(1, -motor.body / 150) : 0;
    pos.jaw = move(pos.jaw, jawT, dt, 0.14, 0.07);
    pos.head = move(pos.head, headT, dt, 0.3, 0.2);
    pos.tail = move(pos.tail, tailT, dt, 0.1, 0.12);
    if (spec) {
      let layers;
      if (pos.tail > 0.01 && pos.tail >= pos.head) layers = pick(spec.tail, pos.tail);
      else if (pos.head < 0.01 && pos.jaw > 0.01 && spec.restMouth) layers = pick(spec.restMouth, pos.jaw);  // head back, talking
      else if (pos.head < 0.995) layers = pick(spec.head, pos.head);
      else layers = pick(spec.mouth, pos.jaw);           // head all the way out: the jaw frames
      const down = now < btnDownUntil;
      const key = layers.map(([i, w]) => i + ':' + w.toFixed(2)).join(',') + down;
      if (key !== lastKey) {
        lastKey = key;
        g.clearRect(0, 0, canvas.width, canvas.height);
        g.globalAlpha = 1; g.drawImage(imgs[layers[0][0]], 0, 0);
        if (layers[1] && layers[1][1] > 0.01) { g.globalAlpha = layers[1][1]; g.drawImage(imgs[layers[1][0]], 0, 0); g.globalAlpha = 1; }
        drawPlate(spec.plate, down);
      }
    }
    requestAnimationFrame(draw);
  }
  requestAnimationFrame(draw);

  // Motor commands scheduled on the audio clock (so they happen where they sit in the sound).
  let timeline = [];
  function at(t, fn) { timeline.push({ t, fn }); }
  function runTimeline() {
    if (!timeline.length || !ctx) return;
    const now = ctx.currentTime;
    timeline.sort((a, b) => a.t - b.t);
    while (timeline.length && timeline[0].t <= now) timeline.shift().fn();
  }
  const mouth = (open) => { motor.mouth = open ? 255 : 0; };
  const drive = (v) => { motor.body = v; };
  async function headOut() { drive(110); await sleep(40); drive(180); await sleep(40); drive(255); }
  async function tailFlaps(n) {
    for (let i = 0; i < n; i++) { drive(-140); await sleep(40); drive(-255); await sleep(180); drive(0); await sleep(180); }
  }

  // ---------- UI ----------
  function setState(s, text) {
    document.body.className = s;
    if (text !== undefined) statusEl.textContent = text;
  }
  let pressedFlag = false, pressWaiter = null;
  function buttonPressed() { const p = pressedFlag; pressedFlag = false; return p; }

  // ---------- audio ----------
  let ctx = null, nextTime = 0, sources = [];
  function ensureAudio() {
    if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state !== 'running') ctx.resume();
  }
  function stopAudio() {
    for (const s of sources) { try { s.stop(); } catch (e) {} }
    sources = []; timeline = []; nextTime = 0;
  }

  // ---------- connection + frame reader ----------
  let ws = null, inbuf = new Uint8Array(0), frames = [], frameWaiter = null, closed = true, closeCode = 0;
  function connect() {
    return new Promise((resolve) => {
      closed = false; closeCode = 0; inbuf = new Uint8Array(0); frames = [];
      try { ws = new WebSocket(wsUrl()); } catch (e) { closed = true; return resolve(false); }
      ws.binaryType = 'arraybuffer';
      let opened = false;
      ws.onopen = () => { opened = true; resolve(true); };
      ws.onmessage = (e) => { if (e.data instanceof ArrayBuffer) { feed(new Uint8Array(e.data)); } };
      ws.onclose = (e) => { closed = true; closeCode = e.code; wake(); if (!opened) resolve(false); };
      ws.onerror = () => {};
      setTimeout(() => { if (!opened) { try { ws.close(); } catch (e) {} resolve(false); } }, 8000);
    });
  }
  function feed(bytes) {
    const b = new Uint8Array(inbuf.length + bytes.length); b.set(inbuf); b.set(bytes, inbuf.length); inbuf = b;
    let p = 0;
    for (;;) {
      if (inbuf.length - p < 2) break;
      const n = inbuf[p] | (inbuf[p + 1] << 8);
      if (n === MOVE) {
        if (inbuf.length - p < 6) break;
        const m = inbuf.slice(p + 2, p + 6); frames.push({ n, m }); p += 6;
      } else if (n === 0 || n === THINKING || n === CONVO_END || n === CONVO_START) {
        frames.push({ n }); p += 2;
      } else {
        if (inbuf.length - p < 2 + n) break;
        frames.push({ n, pcm: new Int16Array(inbuf.slice(p + 2, p + 2 + n).buffer) }); p += 2 + n;
      }
    }
    inbuf = inbuf.slice(p);
    wake();
  }
  function wake() { if (frameWaiter) { const w = frameWaiter; frameWaiter = null; w(); } }
  // Next frame, or 'press' / 'timeout' / 'closed' (the firmware's wait loop, which watches the button).
  async function nextFrame(timeoutMs) {
    const t0 = performance.now();
    for (;;) {
      if (buttonPressed()) return 'press';
      if (frames.length) return frames.shift();
      if (closed) return 'closed';
      const left = timeoutMs - (performance.now() - t0);
      if (left <= 0) return 'timeout';
      await new Promise((r) => { frameWaiter = r; pressWaiter = r; setTimeout(r, Math.min(left, 250)); });
      frameWaiter = null;
    }
  }
  // Wait until the audio clock reaches t (the sound has been heard), watching the button.
  async function untilAudio(t) {
    while (ctx && ctx.currentTime < t) {
      if (buttonPressed()) return false;
      await sleep(15);
    }
    return true;
  }
  function sendMarker(v) {
    if (ws && ws.readyState === 1) ws.send(new Uint8Array([v & 0xff, v >> 8]));
  }
  function sendFrame(pcm16) {
    if (!ws || ws.readyState !== 1) return false;
    const out = new Uint8Array(2 + pcm16.byteLength);
    out[0] = pcm16.byteLength & 0xff; out[1] = pcm16.byteLength >> 8;
    out.set(new Uint8Array(pcm16.buffer, pcm16.byteOffset, pcm16.byteLength), 2);
    ws.send(out);
    return true;
  }

  // ---------- firmware: hangUp / playReply / listen / conversation ----------
  async function hangUp() {
    stopAudio(); mouth(false); drive(0);
    sendMarker(CONVO_END);
    const t0 = performance.now();
    while (performance.now() - t0 < 15000) {
      const f = await nextFrame(15000 - (performance.now() - t0));
      if (f === 'closed' || f === 'timeout') break;
      if (f === 'press') continue;
      if (f.n === CONVO_END) return CONVO_END;
    }
    try { ws.close(); } catch (e) {}
    return CONVO_END;
  }

  // Play what the server sends until it hands the turn back: 0 = your turn, CONVO_END = over, 1 = problem.
  async function playReply(flapAfter = true) {
    let talking = false, open = false, mouthManual = false, bodyManual = false, bodyWasManual = false;
    let talkStart = 0, mouthChanged = -1;
    const applyMove = (m, t) => {   // decided in stream order, the motor moves at its place in the audio
      const v = (m[2] | (m[3] << 8)) << 16 >> 16, toAuto = m[1] === 1;
      if (m[0] === 0) {
        mouthManual = !toAuto; open = false; mouthChanged = t;
        const d = toAuto ? 0 : Math.max(0, Math.min(255, v));
        at(t, () => { motor.mouth = d; });
      } else if (m[0] === 1) {
        bodyManual = !toAuto;
        if (!toAuto) { bodyWasManual = true; const d = Math.max(-255, Math.min(255, v)); at(t, () => drive(d)); }
        else if (talking) at(t, () => drive(HEAD_HOLD_DUTY));
        else at(t, () => drive(0));
      }
    };
    const stopTalking = async () => {
      if (!(await untilAudio(nextTime))) return false;  // let the last words play out
      mouth(false);
      if (bodyWasManual) drive(0);                  // the server choreographed this reply: no auto ending
      else if (talking) {
        await untilAudio(talkStart + 1.0);            // short clips ("Huh?"): keep looking at you for 1 s
        drive(0); await sleep(150); if (flapAfter) await tailFlaps(2);
      }
      talking = false; open = false;
      return true;
    };
    for (;;) {
      const f = await nextFrame(20000);
      if (f === 'press') return hangUp();
      if (f === 'closed' || f === 'timeout') { stopAudio(); mouth(false); drive(0); return 1; }
      if (f.n === THINKING) { setState('busy thinking', 'Thinking…'); continue; }
      if (f.n === MOVE) { applyMove(f.m, Math.max(nextTime, ctx.currentTime)); continue; }
      if (f.n === 0 || f.n === CONVO_END) {
        if (!(await stopTalking())) return hangUp();
        return f.n;
      }
      // audio
      const now = ctx.currentTime;
      if (nextTime < now + 0.02) nextTime = now + (talking ? 0.06 : LEAD);  // first sound, or it ran dry
      const t0 = nextTime, pcm = f.pcm;
      if (!talking) {
        talking = true; talkStart = t0;
        at(t0, () => setState('busy talking', 'Talking… (press to hang up)'));
        if (!bodyManual) { at(t0, () => drive(110)); at(t0 + 0.04, () => drive(180)); at(t0 + 0.08, () => drive(255)); }
      } else if (!bodyManual && t0 - talkStart > 0.4) {
        at(t0, () => drive(HEAD_HOLD_DUTY));          // then hold it gently
      }
      // Lip sync, as on the fish: 8 ms pieces; open the jaw on loud pieces, the spring closes it on quiet ones.
      for (let i = 0; i < pcm.length; i += 128) {
        const k = Math.min(128, pcm.length - i);
        let sum = 0;
        for (let j = 0; j < k; j++) sum += pcm[i + j] * pcm[i + j];
        const rms = Math.sqrt(sum / k), tp = t0 + i / RATE;
        if (mouthManual) {
          // the server is moving the jaw
        } else if (!open && rms > MOUTH_OPEN_RMS && tp - mouthChanged >= MOUTH_MIN_CLOSED) {
          open = true; mouthChanged = tp; at(tp, () => mouth(true));
        } else if (open && (rms < MOUTH_CLOSE_RMS || tp - mouthChanged > MOUTH_MAX_OPEN)) {
          open = false; mouthChanged = tp; at(tp, () => mouth(false));
        }
      }
      const buf = ctx.createBuffer(1, pcm.length, RATE), ch = buf.getChannelData(0);
      for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 32768;
      const src = ctx.createBufferSource(); src.buffer = buf; src.connect(ctx.destination); src.start(t0);
      sources.push(src); src.onended = () => { sources = sources.filter((s) => s !== src); };
      nextTime = t0 + pcm.length / RATE;
    }
  }

  // ---------- microphone ----------
  let micStream = null, micNode = null, micOn = false, micDropUntil = 0, micAcc = [], micPos = 0;
  async function startMic() {
    if (micNode) return true;
    try {
      micStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    } catch (e) { return false; }
    const code = "class C extends AudioWorkletProcessor{process(i){const c=i[0]&&i[0][0];if(c)this.port.postMessage(c.slice(0));return true}}registerProcessor('cap',C)";
    await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: 'application/javascript' })));
    const srcNode = ctx.createMediaStreamSource(micStream);
    micNode = new AudioWorkletNode(ctx, 'cap');
    const mute = ctx.createGain(); mute.gain.value = 0;
    srcNode.connect(micNode); micNode.connect(mute); mute.connect(ctx.destination);
    micNode.port.onmessage = (e) => onMic(e.data);
    return true;
  }
  // Downsample to 16 kHz (box filter), send in 512-sample frames like the fish.
  let micCarry = new Float32Array(0);
  function onMic(chunk) {
    if (!micOn || ctx.currentTime < micDropUntil) { micPos = 0; micAcc = []; micCarry = new Float32Array(0); return; }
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
    while (micAcc.length >= 512) {
      if (!sendFrame(Int16Array.from(micAcc.splice(0, 512)))) break;
    }
  }

  // Stream the mic until the server takes the turn (any frame arrives) or the button is pressed.
  // Returns true if the button ended the conversation.
  async function listen() {
    micDropUntil = ctx.currentTime + 0.15;           // the fish drops ~150 ms of mic after talking
    micOn = true; micAcc = []; micPos = 0; micCarry = new Float32Array(0);
    setState('listening', micStream ? 'Your turn: talk to him' : 'He can\u2019t hear you: allow the microphone');
    for (;;) {
      if (buttonPressed()) { micOn = false; sendMarker(CONVO_END); return true; }
      if (frames.length || closed) { micOn = false; return false; }
      await new Promise((r) => { frameWaiter = r; pressWaiter = r; setTimeout(r, 100); });
      frameWaiter = null;
    }
  }

  async function conversation() {
    sendMarker(CONVO_START);                          // the server answers with "Huh?"
    await tailFlaps(1);                               // "I'm awake" (the "Huh?" waits in the socket)
    await headOut();                                  // turn the head to you...
    await sleep(500);                                 // ...all the way, then say "Huh?"
    let first = true;
    for (;;) {
      let r = await playReply(!first);
      if (first) drive(0);
      first = false;
      if (r === CONVO_END) return 'over';
      if (r !== 0) return 'lost';
      if (await listen()) {
        while ((r = await playReply()) === 0) {}
        return 'over';
      }
      if (closed) return 'lost';
    }
  }

  // ---------- the red button ----------
  let running = false;
  async function press() {
    btnDownUntil = performance.now() + 160;
    ensureAudio();
    if (running) { pressedFlag = true; if (pressWaiter) { const w = pressWaiter; pressWaiter = null; w(); } return; }
    running = true;
    try {
      if (window.gtag) gtag('event', 'fish_press');
      setState('busy', 'Waking him up…');
      const micReady = startMic();                    // ask for the mic now (needs the click); he talks first anyway
      if (closed || !ws || ws.readyState !== 1) {
        if (!(await connect())) {
          setState('', closeCode === 4001 ? 'He\u2019s talking to someone else. Try again in a minute.'
                                          : 'He\u2019s asleep right now (server offline). Try again later.');
          return;
        }
        await sleep(50);
        if (closed) {
          setState('', closeCode === 4001 ? 'He\u2019s talking to someone else. Try again in a minute.'
                                          : 'He\u2019s asleep right now (server offline). Try again later.');
          return;
        }
      }
      pressedFlag = false; frames = [];
      micReady.then((ok) => { if (!ok && document.body.classList.contains('listening')) statusEl.textContent = 'He can\u2019t hear you: allow the microphone'; });
      const how = await conversation();
      stopAudio(); mouth(false); drive(0); micOn = false;
      setState('', how === 'lost' ? 'Lost him. Press the red button to try again.' : 'Press the red button');
    } finally {
      running = false; pressedFlag = false;
    }
  }
  btn.addEventListener('pointerdown', (e) => { e.preventDefault(); press(); });
  btn.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); press(); } });

})();
