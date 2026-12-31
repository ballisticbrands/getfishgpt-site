// The one place this site talks to GA4, Clarity and the Meta pixel.
// Analytics loads AFTER the page is interactive (idle, a 2 s ceiling, or the first
// tap/key/scroll, whichever comes first): gtag.js + clarity.js + fbevents.js on the
// critical path cost mobile Lighthouse ~20 points on sibling sites.
// Events fired before the loaders exist are buffered and replayed, otherwise
// view_item (fired at load) would always lose the race and read zero.
// Never send emails or any other personal data through here.
(function () {
  var GA4_ID = "G-NH4WW6GKJH", CLARITY_ID = "zxt20oq1jd", META_PIXEL_ID = "2431878550974478";
  var w = window, d = document;

  // gtag shim, defined now so calls queue. It MUST push the `arguments` object:
  // gtag.js silently ignores a pushed array (zero hits, not even page_view).
  w.dataLayer = w.dataLayer || [];
  w.gtag = w.gtag || function () { w.dataLayer.push(arguments); };

  // ---- our own browsers: no analytics at all (same switch as WaitHowMuch) ----
  // getfishgpt.com/?internal=1 -> this browser is excluded and remembered (localStorage, per browser and device);
  // ?internal=0 -> counted again; ?internal=auto -> forget. With nothing stored, any host that isn't production
  // (localhost previews) is excluded. Excluded = no GA4, no Clarity, no Meta pixel is loaded, so nothing is sent.
  // Why not GA4's IP-based "internal traffic" rule: a home IP rotates and the rule silently stops matching.
  function isInternal() {
    var KEY = "fishgpt_internal", PROD = { "getfishgpt.com": 1, "www.getfishgpt.com": 1 };
    var st; try { st = w.localStorage; } catch (e) {}
    var q = new URLSearchParams(location.search).get("internal");
    if (q !== null) {
      try { if (q === "auto") st.removeItem(KEY); else st.setItem(KEY, q === "0" || q === "false" ? "0" : "1"); } catch (e) {}
      if (q !== "auto") return !(q === "0" || q === "false");
    } else {
      var v; try { v = st && st.getItem(KEY); } catch (e) {}
      if (v === "1") return true;
      if (v === "0") return false;
    }
    return !PROD[location.hostname];
  }
  if (isInternal()) {
    console.info("[fishgpt] analytics DISABLED for this browser (getfishgpt.com/?internal=0 to undo)");
    w.track = function () {};
    var showBadge = function () {
      var b = d.createElement("div");
      b.textContent = "analytics off";
      b.title = "Your visits aren't counted. Open getfishgpt.com/?internal=0 to undo.";
      b.style.cssText = "position:fixed;right:10px;bottom:10px;z-index:99;padding:3px 9px;border-radius:9px;" +
        "background:rgba(11,58,82,.75);color:#fff;font:12px system-ui;pointer-events:none";
      d.body.appendChild(b);
    };
    if (d.body) showBadge(); else d.addEventListener("DOMContentLoaded", showBadge);
    return;
  }

  function addScript(src) {
    var s = d.createElement("script"); s.async = true; s.src = src; d.head.appendChild(s);
  }
  function loadGa4() {
    if (!GA4_ID) return;
    addScript("https://www.googletagmanager.com/gtag/js?id=" + encodeURIComponent(GA4_ID));
    w.gtag("js", new Date());
    w.gtag("config", GA4_ID);  // sends the initial page_view
  }
  function loadClarity() {
    if (!CLARITY_ID) return;
    w.clarity = w.clarity || function () { (w.clarity.q = w.clarity.q || []).push(arguments); };
    addScript("https://www.clarity.ms/tag/" + encodeURIComponent(CLARITY_ID));
  }
  function loadMeta() {
    if (!META_PIXEL_ID || w.fbq) return;  // never init twice: it double-counts
    // Meta's base snippet: fbq is a queueing stub until fbevents.js drains fbq.queue.
    var n = w.fbq = function () { n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments); };
    if (!w._fbq) w._fbq = n;
    n.push = n; n.loaded = true; n.version = "2.0"; n.queue = [];
    addScript("https://connect.facebook.net/en_US/fbevents.js");
    n("init", META_PIXEL_ID);
    n("track", "PageView");  // the initial page view
  }

  // ---- buffered events ----
  var ready = false, pending = [], PENDING_MAX = 20;  // bounded: loaders may never come (ad blockers)
  var META_STANDARD = { AddPaymentInfo: 1, AddToCart: 1, AddToWishlist: 1, CompleteRegistration: 1, Contact: 1,
    CustomizeProduct: 1, Donate: 1, FindLocation: 1, InitiateCheckout: 1, Lead: 1, PageView: 1, Purchase: 1,
    Schedule: 1, Search: 1, StartTrial: 1, SubmitApplication: 1, Subscribe: 1, ViewContent: 1 };
  function send(gaEvent, params, metaEvent, metaParams) {
    if (gaEvent && GA4_ID) w.gtag("event", gaEvent, params || {});
    // Standard names go through 'track', never 'trackCustom' (that forfeits Meta's optimisation and AEM slot).
    if (metaEvent && w.fbq) w.fbq(META_STANDARD[metaEvent] ? "track" : "trackCustom", metaEvent, metaParams || {});
  }
  // track(gaEvent, params, metaEvent?, metaParams?): GA4 event + optional Meta event.
  w.track = function (gaEvent, params, metaEvent, metaParams) {
    if (ready) send(gaEvent, params, metaEvent, metaParams);
    else if (pending.length < PENDING_MAX) pending.push([gaEvent, params, metaEvent, metaParams]);
  };

  var started = false;
  function start() {
    if (started) return;
    started = true;
    loadGa4(); loadClarity(); loadMeta();
    ready = true;
    while (pending.length) send.apply(null, pending.shift());
  }
  var opts = { once: true, passive: true };
  ["pointerdown", "keydown", "scroll"].forEach(function (e) { w.addEventListener(e, start, opts); });
  // Safari has no requestIdleCallback, so the setTimeout is the real path there.
  if (w.requestIdleCallback) w.requestIdleCallback(start, { timeout: 2000 }); else setTimeout(start, 2000);

  // The product page view, once (through the buffer). Page views come from the loaders.
  var PRODUCT = { item_id: "fishgpt", item_name: "FishGPT" };
  w.track("view_item", { items: [PRODUCT] }, "ViewContent", { content_type: "product", content_ids: [PRODUCT.item_id], content_name: PRODUCT.item_name });
})();
