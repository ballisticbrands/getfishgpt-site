// Email signups ("Order" reminder + coupon, "Create your own"): POST to a Google Apps Script web app that appends to a Google Sheet.
(() => {
  const fmt = () => { const d = new Date(window.ORDER_OPENS + "T12:00:00"); return isNaN(d) ? "soon" : d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }); };
  const od = document.getElementById("odate"); if (od) od.textContent = fmt();
  document.querySelectorAll("form.sf").forEach((f) => {
    f.addEventListener("submit", async (e) => {
      e.preventDefault();
      const msg = f.querySelector(".msg"), btn = f.querySelector("button[type=submit]"), email = f.email.value.trim();
      msg.className = "fine2 msg";
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { msg.textContent = "Please enter a valid email address."; msg.classList.add("err"); return; }
      if (!window.SIGNUP_URL) { msg.textContent = "Signups aren't open yet, please try again soon."; msg.classList.add("err"); return; }
      btn.disabled = true; msg.textContent = "Saving…";
      try {
        const body = new URLSearchParams({ email, source: f.dataset.source, page: location.pathname, website: f.website.value });
        await fetch(window.SIGNUP_URL, { method: "POST", mode: "no-cors", body });   // opaque response: a network error throws, otherwise assume saved
        msg.textContent = f.dataset.source === "order" ? "You're on the list! We'll email your 17% coupon and a reminder." : "You're on the list! We'll let you know.";
        f.email.value = ""; btn.textContent = "Done ✓";
        if (window.track) window.track("generate_lead", { method: f.dataset.source });
      } catch (err) { msg.textContent = "Couldn't save that, please try again."; msg.classList.add("err"); btn.disabled = false; }
    });
  });
})();
