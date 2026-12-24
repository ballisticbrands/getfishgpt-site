// FishGPT page: pick a fish (tap or swipe), see its costume slide in. Same behaviour as the phone app.
const FISH = [
 {
  "id": "big-earl",
  "name": "Big Earl",
  "tagline": "The sarcastic bass who's been on your wall since 1987.",
  "description": "A sarcastic old largemouth bass who's hung on your wall since 1987. Dry humor, wildly exaggerated fishing stories, and constant complaints about the wall."
 },
 {
  "id": "chad-thunderfin",
  "name": "Chad Thunderfin",
  "tagline": "The greatest bass who ever lived. Biceps of DOOM. He knows it.",
  "description": "The greatest bass who ever lived, and he knows it. Calm, huge swagger, short punchy answers, and everything somehow ends up being about him."
 },
 {
  "id": "donald-j-trout",
  "name": "Donald J. Trout",
  "tagline": "The greatest fish of all time. Tremendous scales. Believe me.",
  "description": "A golden-haired parody tycoon trout. Everything is tremendous, the best, nobody's ever seen anything like it. Rally speeches in miniature."
 },
 {
  "id": "king-leonibass",
  "name": "King Leonibass",
  "tagline": "A Spartan warrior-king guarding your fridge. Tonight, you dine on broccoli.",
  "description": "A bass who believes he's a Spartan warrior-king guarding your fridge. Epic battlefield speeches about broccoli and carbs. PG-13."
 },
 {
  "id": "salmon-claus",
  "name": "Salmon Claus",
  "tagline": "Santa Claus, downloaded into a fish. Checking your list. Twice.",
  "description": "Santa Claus, downloaded into a fish. Jolly, a little posh, and very serious about the naughty list."
 }
];
const OVERLAYS = new Set(["chad-thunderfin", "donald-j-trout", "king-leonibass", "salmon-claus"]);
const NAME = "FishGPT";
const track = window.track || (() => {});  // assets/track.js (buffered GA4 + Meta)
const $ = (id) => document.getElementById(id);
let sel = (FISH.find((f) => "#" + f.id === location.hash) || FISH[0]).id;
let ovId = null, ovEl = null, ovDir = 1, first = true;

// ---- the fish: our own photo (frame 0376) with the FishGPT plate painted over the original nameplate ----
const canvas = $("fish"), g = canvas.getContext("2d");
function drawPlate(P) {
  const { cx, cy, rx, ry } = P, [bx, by, br] = P.btn;
  g.save();
  g.fillStyle = "rgba(0,0,0,.35)"; g.beginPath(); g.ellipse(cx + 2, cy + 4, rx + 2, ry + 2, 0, 0, 7); g.fill();
  const brass = g.createLinearGradient(0, cy - ry, 0, cy + ry);
  brass.addColorStop(0, "#f4ecd2"); brass.addColorStop(0.5, "#d9c690"); brass.addColorStop(1, "#a88f55");
  g.fillStyle = brass; g.beginPath(); g.ellipse(cx, cy, rx, ry, 0, 0, 7); g.fill();
  g.strokeStyle = "#7c6a3f"; g.lineWidth = 1.5; g.stroke();
  g.globalAlpha = 0.18; g.strokeStyle = "#fff"; g.lineWidth = 1;
  for (let y = cy - ry + 4; y < cy + ry; y += 3) { const dx = rx * Math.sqrt(Math.max(0, 1 - ((y - cy) / ry) ** 2)); g.beginPath(); g.moveTo(cx - dx + 3, y); g.lineTo(cx + dx - 3, y); g.stroke(); }
  g.globalAlpha = 1;
  g.strokeStyle = "rgba(255,255,255,.5)"; g.lineWidth = 1; g.beginPath(); g.ellipse(cx, cy, rx - 5, ry - 4, 0, 0, 7); g.stroke();
  g.fillStyle = "#4a3c1c"; g.font = `900 ${Math.round(rx * 0.24)}px "Cooper Black","Rockwell Extra Bold",Rockwell,Georgia,serif`;
  g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(NAME, cx, cy + ry * 0.42);
  g.fillStyle = "#2a0a0a"; g.beginPath(); g.ellipse(bx, by + 2, br + 3, (br + 3) * 0.72, 0, 0, 7); g.fill();
  const red = g.createRadialGradient(bx - 4, by - 4, 1, bx, by, br + 2);
  red.addColorStop(0, "#ff8a8a"); red.addColorStop(0.5, "#d4141c"); red.addColorStop(1, "#6d070b");
  g.fillStyle = red; g.beginPath(); g.ellipse(bx, by, br, br * 0.8, 0, 0, 7); g.fill();
  g.fillStyle = "rgba(255,255,255,.7)"; g.beginPath(); g.ellipse(bx - 3.5, by - 3.5, 3.6, 2, -0.3, 0, 7); g.fill();
  g.restore();
}
fetch("assets/fish/frames.json").then((r) => r.json()).then((spec) => {
  const im = new Image();
  im.onload = () => { canvas.width = spec.size[0]; canvas.height = spec.size[1]; g.drawImage(im, 0, 0); drawPlate(spec.plate); };
  im.src = "assets/fish/0376.webp";
});

// ---- costume overlays: old one slides off, new one slides in from the other side, at constant speed ----
function setOverlay(id, animate, dir) {
  const want = OVERLAYS.has(id) ? id : null;
  if (want === ovId) return;
  const dist = window.innerWidth;
  if (ovEl) {
    const old = ovEl;
    if (animate) { old.style.transform = `translateX(${-dir * dist}px)`; setTimeout(() => old.remove(), 600); } else old.remove();
  }
  ovId = want; ovEl = null;
  if (!want) return;
  const el = document.createElement("img");
  el.className = "ov"; el.src = `assets/overlays/${want}.svg`; el.alt = "";
  if (animate) el.style.transform = `translateX(${dir * dist}px)`;
  $("stage").appendChild(el);
  if (animate) { void el.offsetWidth; el.style.transform = "translateX(0)"; }
  ovEl = el;
}

function fitName() {  // keep the name on one line: shrink until it fits
  const h = $("name"); let size = window.innerWidth >= 900 ? 80 : 56; h.style.fontSize = size + "px";
  while (h.scrollWidth > h.clientWidth && size > 16) h.style.fontSize = (size -= 2) + "px";
}
function fitBrand() {  // "getFishGPT.com" spans the screen width with a margin
  const b = $("brand"); b.style.fontSize = "100px";
  b.style.fontSize = Math.min(54, Math.floor(100 * ($("brand").parentElement.clientWidth - 70) / b.getBoundingClientRect().width)) + "px";
}

function render() {
  const p = FISH.find((x) => x.id === sel);
  $("name").textContent = p.name; fitName();
  $("tagline").textContent = p.tagline; $("desc").textContent = p.description;
  setOverlay(sel, !first, ovDir); first = false;
  $("chips").innerHTML = "";
  for (const x of FISH) {
    const b = document.createElement("button");
    b.className = "chip" + (x.id === sel ? " sel" : ""); b.textContent = x.name;
    b.onclick = () => choose(x.id);
    $("chips").appendChild(b);
    if (x.id === sel) setTimeout(() => b.scrollIntoView({ inline: "center", block: "nearest", behavior: "smooth" }), 0);
  }
}
function choose(id) {
  if (id === sel) return;
  ovDir = FISH.findIndex((y) => y.id === id) > FISH.findIndex((y) => y.id === sel) ? 1 : -1;
  sel = id; render();
  track("select_content", { content_type: "personality", item_id: id });
}
function go(step) { const i = FISH.findIndex((x) => x.id === sel); choose(FISH[(i + step + FISH.length) % FISH.length].id); }

let sx = null, sy = null;
document.addEventListener("touchstart", (e) => { sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
document.addEventListener("touchend", (e) => {
  if (sx === null) return;
  const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy; sx = null;
  if (Math.abs(dx) > 50 && Math.abs(dx) > 1.5 * Math.abs(dy)) go(dx < 0 ? 1 : -1);
}, { passive: true });

// play button (voice preview) and "Press to talk" (conversation with the fish): not built yet
$("play").onclick = () => {};
$("talk").onclick = () => {};  // starts the conversation with the fish: not built yet

// "Order" opens the honest popup: not shipping yet, nothing charged
const showModal = (on) => { $("scrim").classList.toggle("on", on); $("modal").classList.toggle("on", on); };
$("order").onclick = () => {
  showModal(true);
  track("add_to_cart", { items: [{ item_id: "fishgpt", item_name: NAME, item_variant: sel }] }, "AddToCart",
    { content_type: "product", content_ids: ["fishgpt"], content_name: NAME });
};
$("scrim").onclick = $("mx").onclick = $("mok").onclick = () => showModal(false);
document.addEventListener("keydown", (e) => { if (e.key === "Escape") showModal(false); });

document.addEventListener("keydown", (e) => { if (e.key === "ArrowRight") go(1); if (e.key === "ArrowLeft") go(-1); });
window.addEventListener("resize", () => { fitName(); fitBrand(); });
render(); fitBrand();
if (document.fonts) document.fonts.ready.then(() => { fitBrand(); fitName(); });
