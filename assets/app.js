// FishGPT page: pick a fish (tap or swipe), see its costume slide in. Same behaviour as the phone app.
const FISH = [
 {
  "id": "big-earl",
  "name": "Billy",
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
const COSTUMES = new Set(["chad-thunderfin", "donald-j-trout", "king-leonibass", "salmon-claus"]);
const OVERLAYS = window.NO_OVERLAYS ? new Set() : new Set(["chad-thunderfin", "donald-j-trout", "king-leonibass", "salmon-claus"]);
const NAME = "FishGPT";
const track = window.track || (() => {});  // assets/track.js (buffered GA4 + Meta)
const $ = (id) => document.getElementById(id);
let sel = (FISH.find((f) => "#" + f.id === location.hash) || FISH[0]).id;
let ovId = null, ovEl = null, ovDir = 1, first = true;

// ---- costume overlays: old one slides off, new one slides in from the other side, at constant speed ----
// All costumes live in the stage from the start (decoded, parked off to the right, clipped by the stage), so a
// slide never waits on a download. Out = to the side you swiped towards, in = from the other side.
const OV = {};
for (const id of OVERLAYS) {
  const el = document.createElement("img");
  el.className = "ov"; el.src = `assets/overlays/${id}.svg`; el.alt = ""; el.decoding = "async";
  $("stage").appendChild(el); OV[id] = el;
}
function setOverlay(id, animate, dir) {
  const want = OVERLAYS.has(id) ? id : null;
  if (want === ovId) return;
  if (ovEl) ovEl.style.transform = animate ? `translateX(${-dir * 108}%)` : "translateX(108%)";
  ovId = want; ovEl = want ? OV[want] : null;
  if (!ovEl) return;
  const el = ovEl;
  if (!animate) { el.style.transition = "none"; el.style.transform = "translateX(0)"; void el.offsetWidth; el.style.transition = ""; return; }
  el.style.transition = "none"; el.style.transform = `translateX(${dir * 108}%)`; void el.offsetWidth;  // jump to the start side
  el.style.transition = ""; el.style.transform = "translateX(0)";
}

function fitName() {  // keep the name on one line: shrink until it fits
  const h = $("name"); let size = window.innerWidth >= 900 ? 80 : 56; h.style.fontSize = size + "px";
  while (h.scrollWidth > h.clientWidth && size > 16) h.style.fontSize = (size -= 2) + "px";
}

function render() {
  const p = FISH.find((x) => x.id === sel);
  $("name").textContent = p.name; fitName();
  $("tagline").textContent = p.tagline; $("desc").textContent = p.description;
  setOverlay(sel, !first, ovDir); first = false;
  window.costumeId = COSTUMES.has(sel) ? sel : null; if (window.onCostume) window.onCostume(window.costumeId);
  $("chips").innerHTML = "";
  for (const x of FISH) {
    const b = document.createElement("button");
    b.className = "chip" + (x.id === sel ? " sel" : ""); b.textContent = x.name;
    b.onclick = () => choose(x.id);
    $("chips").appendChild(b);
    if (x.id === sel) setTimeout(() => b.scrollIntoView({ inline: "center", block: "nearest", behavior: "smooth" }), 0);
  }
  addCreateChip();
}
const showCreate = (on) => { $("scrim").classList.toggle("on", on); $("cmodal").classList.toggle("on", on); };
function addCreateChip() {
  const b = document.createElement("button");
  b.className = "chip create"; b.textContent = "✨ Create your own";
  b.onclick = () => { showCreate(true); track("select_content", { content_type: "create_own", item_id: "create-your-own" }); };
  $("chips").appendChild(b);
}
function choose(id) {
  if (id === sel) return;
  ovDir = FISH.findIndex((y) => y.id === id) > FISH.findIndex((y) => y.id === sel) ? 1 : -1;
  sel = id; render();
  track("select_content", { content_type: "personality", item_id: id });
  // a running conversation: live mode (salmon-claus) ends if you switch to another fish, and a classic one ends if you switch to the live fish
  if (window.FishLive && window.FishLive.state !== "idle" && !window.FishLive.handles(id)) window.FishLive.stop();
  else if (window.FishTalk && window.FishLive && window.FishLive.handles(id) && window.FishTalk.state !== "idle") window.FishTalk.toggle(id);
  else if (window.FishTalk && !(window.FishLive && window.FishLive.state !== "idle")) window.FishTalk.setPersonality(id);  // changes the character of a running conversation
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
// ($("play") preview audio: see assets/preview.js)
// salmon-claus uses the live (full-duplex) client, assets/live.js; every other fish the classic one, assets/talk.js. A running conversation is always ended by its own client.
const pressTalk = () => {
  const L = window.FishLive, T = window.FishTalk;
  if (L && L.state !== "idle") return L.toggle(sel);
  if (T && T.state !== "idle") return T.toggle(sel);
  if (L && L.handles(sel)) return L.toggle(sel);
  if (T) T.toggle(sel);
};
$("talk").onclick = pressTalk;
$("stage").onclick = pressTalk;  // clicking anywhere on the fish does the same  // "PRESS TO TALK": live conversation, see assets/talk.js

// "Order" opens the honest popup: not shipping yet, nothing charged
const showModal = (on) => { $("scrim").classList.toggle("on", on); $("modal").classList.toggle("on", on); };
$("order").onclick = () => {
  showModal(true);
  track("add_to_cart", { items: [{ item_id: "fishgpt", item_name: NAME, item_variant: sel }] }, "AddToCart",
    { content_type: "product", content_ids: ["fishgpt"], content_name: NAME });
};
$("scrim").onclick = $("mx").onclick = () => { showModal(false); showCreate(false); };
$("cx").onclick = () => showCreate(false);
document.addEventListener("keydown", (e) => { if (e.key === "Escape") { showModal(false); showCreate(false); } });

document.addEventListener("keydown", (e) => { if (e.key === "ArrowRight") go(1); if (e.key === "ArrowLeft") go(-1); });
window.addEventListener("resize", () => { fitName(); });
render();
if (document.fonts) document.fonts.ready.then(() => { fitName(); });
