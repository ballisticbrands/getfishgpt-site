// Analytics loaders + track(). Empty IDs = no-op. Never pass PII (emails) to track().
(function () {
  var GA4 = "G-NH4WW6GKJH", CLARITY = "", PIXEL = "";
  window.dataLayer = window.dataLayer || [];
  // Must push the arguments object, not an array (gtag ignores arrays).
  window.gtag = function () { dataLayer.push(arguments); };
  function load(src) { var s = document.createElement("script"); s.async = true; s.src = src; document.head.appendChild(s); }
  function boot() {
    if (GA4) { load("https://www.googletagmanager.com/gtag/js?id=" + GA4); gtag("js", new Date()); gtag("config", GA4); }
    if (CLARITY) { (function (c, l, a, r, i) { c[a] = c[a] || function () { (c[a].q = c[a].q || []).push(arguments); }; load("https://www.clarity.ms/tag/" + i); })(window, document, "clarity", "script", CLARITY); }
    if (PIXEL) {
      !function (f, b, e, v, n) { if (f.fbq) return; n = f.fbq = function () { n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments); }; if (!f._fbq) f._fbq = n; n.push = n; n.loaded = !0; n.version = "2.0"; n.queue = []; load(v); }(window, document, "script", "https://connect.facebook.net/en_US/fbevents.js");
      fbq("init", PIXEL); fbq("track", "PageView");
    }
  }
  // Defer third-party loaders so they don't block render (Lighthouse).
  if (document.readyState === "complete") setTimeout(boot, 0); else addEventListener("load", function () { setTimeout(boot, 0); });

  var META = { view_item: "ViewContent", add_to_cart: "AddToCart", begin_checkout: "InitiateCheckout", add_payment_info: "AddPaymentInfo", generate_lead: "Lead" };
  window.track = function (name, params) {
    params = params || {};
    gtag("event", name, params);
    if (META[name] && window.fbq) fbq("track", META[name], { value: params.value, currency: params.currency, content_name: params.item_variant });
    if (window.clarity) clarity("event", name);
  };

  // Keep UTM / gclid for the waitlist sheet (first touch wins).
  try {
    var q = new URLSearchParams(location.search), keep = ["utm_source", "utm_campaign", "utm_term", "gclid"], a = JSON.parse(localStorage.getItem("attr") || "{}");
    keep.forEach(function (k) { if (q.get(k) && !a[k]) a[k] = q.get(k); });
    localStorage.setItem("attr", JSON.stringify(a));
  } catch (e) {}
})();
