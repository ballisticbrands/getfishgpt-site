// Cart in localStorage + waitlist submit. No payment of any kind.
var PRICE = Number("89"), ENDPOINT = "https://script.google.com/macros/s/AKfycbxrHz7tiE2LJxgJyPFmuoUGR8FJSZfxf3oBrx5be32W3EImjlGPk1aqD0Fc6itTjXUc/exec";
var Cart = {
  get: function () { try { return JSON.parse(localStorage.getItem("cart") || "null"); } catch (e) { return null; } },
  set: function (c) { localStorage.setItem("cart", JSON.stringify(c)); Cart.render(); },
  clear: function () { localStorage.removeItem("cart"); Cart.render(); },
  item: function (c) { return { item_id: "fish-1", item_name: "FishGPT", item_variant: c.character, price: PRICE, quantity: c.qty }; },
  render: function () {
    var c = Cart.get(), n = c ? c.qty : 0;
    document.querySelectorAll("[data-cart-count]").forEach(function (el) { el.textContent = n; el.hidden = !n; });
    var body = document.querySelector("[data-cart-body]");
    if (!body) return;
    if (!c) { body.innerHTML = '<p class="muted">Your cart is empty.</p>'; return; }
    body.innerHTML =
      '<div class="line"><div class="thumb" aria-hidden="true">🐟</div><div><b>FishGPT</b><br><span class="muted">Personality: ' + esc(c.character) + '</span>' +
      '<div class="qty"><button type="button" data-q="-1" aria-label="Less">−</button><span>' + c.qty + '</span><button type="button" data-q="1" aria-label="More">+</button></div></div>' +
      '<div class="right"><s class="muted">$' + (99 * c.qty) + '</s><br><b>$' + (PRICE * c.qty) + '</b></div></div>' +
      '<a class="btn big" href="checkout.html">Checkout</a><p class="fine">Early-bird price. Taxes calculated at checkout.</p>';
    body.querySelectorAll("[data-q]").forEach(function (b) {
      b.onclick = function () { var c = Cart.get(); c.qty = Math.max(0, Math.min(5, c.qty + Number(b.dataset.q))); c.qty ? Cart.set(c) : Cart.clear(); };
    });
  }
};
function esc(s) { return String(s).replace(/[&<>"]/g, function (m) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[m]; }); }
function saveEmail(email, step) {
  var c = Cart.get() || {}, a = {};
  try { a = JSON.parse(localStorage.getItem("attr") || "{}"); } catch (e) {}
  var body = new URLSearchParams(Object.assign({ email: email, step: step, character: c.character || "", qty: c.qty || "", page: location.pathname }, a));
  track("generate_lead", { step: step, currency: "USD", value: PRICE * (c.qty || 1) });
  if (!ENDPOINT) { console.warn("WAITLIST_ENDPOINT not set; email not stored"); return Promise.resolve(); }
  return fetch(ENDPOINT, { method: "POST", mode: "no-cors", body: body }).catch(function () {});
}
document.addEventListener("DOMContentLoaded", Cart.render);
