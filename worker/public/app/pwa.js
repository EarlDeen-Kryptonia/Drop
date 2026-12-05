/* DROP web app: install to Home Screen, offline notice and update prompt.
 * Loaded before app.js; it never blocks the app. Everything is optional: if any browser feature is missing, the app runs as before. */
(function () {
  "use strict";
  var root = document.documentElement;
  var deferred = null;           // the browser's install prompt (Chrome, Edge, Samsung Internet)
  var cfg = { install_prompt: true, name: "DROP" };
  var KEY = "drop.install.dismissed";
  var DAYS = 14;

  function store(get, v) {
    try { return get ? window.localStorage.getItem(KEY) : window.localStorage.setItem(KEY, v); } catch (_) { return null; }
  }
  function standalone() {
    return (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) ||
           (window.matchMedia && window.matchMedia("(display-mode: fullscreen)").matches) ||
           window.navigator.standalone === true;
  }
  function isIos() {
    var ua = window.navigator.userAgent || "";
    return /iphone|ipad|ipod/i.test(ua) || (/Macintosh/i.test(ua) && window.navigator.maxTouchPoints > 1);
  }
  // On iPhone only Safari can add to the Home Screen; in-app browsers and other iOS browsers get no Share-sheet entry.
  function iosSafari() {
    var ua = window.navigator.userAgent || "";
    return isIos() && /safari/i.test(ua) && !/crios|fxios|edgios|opios|gsa|fban|fbav|instagram|line\//i.test(ua);
  }
  function recentlyDismissed() {
    var t = Number(store(true));
    return t && Date.now() - t < DAYS * 86400000;
  }

  if (standalone()) root.classList.add("is-standalone");
  if (window.matchMedia) {
    var mq = window.matchMedia("(display-mode: standalone)");
    var onMode = function () { root.classList.toggle("is-standalone", standalone()); refreshInstallCard(); };
    if (mq.addEventListener) mq.addEventListener("change", onMode); else if (mq.addListener) mq.addListener(onMode);
  }

  // ---- small helpers for the floating notices -----------------------------
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; }
  function snack(id, title, body, actions) {
    var old = document.getElementById(id); if (old) old.remove();
    var box = el("div", "pwa-snack"); box.id = id; box.setAttribute("role", "status");
    var text = el("div", "pwa-snack-text"); text.appendChild(el("strong", "", title)); if (body) text.appendChild(el("span", "", body));
    box.appendChild(text);
    var row = el("div", "pwa-snack-actions");
    actions.forEach(function (a) {
      var b = el("button", "pwa-btn" + (a.primary ? " pwa-btn-primary" : ""), a.label); b.type = "button";
      b.addEventListener("click", a.run); row.appendChild(b);
    });
    box.appendChild(row);
    document.body.appendChild(box);
    return box;
  }
  function close(id) { var n = document.getElementById(id); if (n) n.remove(); }

  // ---- install ------------------------------------------------------------
  function dismiss() { store(false, String(Date.now())); close("pwaInstall"); }

  function doInstall() {
    if (!deferred) return Promise.resolve(false);
    var p = deferred; deferred = null; close("pwaInstall");
    p.prompt();
    return p.userChoice.then(function (c) { if (c && c.outcome !== "accepted") store(false, String(Date.now())); refreshInstallCard(); return c && c.outcome === "accepted"; }).catch(function () { return false; });
  }

  function iosSteps() {
    var steps = el("ol", "pwa-steps");
    ["Tap the Share button at the bottom of Safari.", "Scroll down and tap “Add to Home Screen”.", "Tap “Add”. DROP now opens like an app."].forEach(function (s) { steps.appendChild(el("li", "", s)); });
    return steps;
  }

  function showInvite() {
    if (standalone() || recentlyDismissed() || !cfg.install_prompt) return;
    if (deferred) {
      snack("pwaInstall", "Install " + cfg.name, "Open it from your Home Screen, full screen and faster.", [
        { label: "Not now", run: dismiss }, { label: "Install", primary: true, run: doInstall },
      ]);
    } else if (iosSafari()) {
      var box = snack("pwaInstall", "Add " + cfg.name + " to your Home Screen", "", [{ label: "Got it", primary: true, run: dismiss }]);
      box.querySelector(".pwa-snack-text").appendChild(iosSteps());
    }
  }

  window.addEventListener("beforeinstallprompt", function (e) {
    e.preventDefault(); deferred = e; refreshInstallCard();
    // Wait a moment so the invitation does not cover the sign-in form the instant the page opens.
    window.setTimeout(showInvite, 8000);
  });
  window.addEventListener("appinstalled", function () {
    deferred = null; close("pwaInstall"); root.classList.add("is-standalone"); refreshInstallCard();
  });
  if (iosSafari()) window.setTimeout(showInvite, 12000);

  // The Help screens carry a permanent "Install the app" card, so the person can install later at any time.
  function refreshInstallCard() {
    var cards = document.querySelectorAll("[data-install-card]");
    for (var i = 0; i < cards.length; i++) {
      var card = cards[i], status = card.querySelector("[data-install-status]"), btn = card.querySelector("[data-install-btn]"), how = card.querySelector("[data-install-how]");
      if (standalone()) { status.textContent = "DROP is installed on this device."; btn.hidden = true; how.hidden = true; continue; }
      if (deferred) { status.textContent = "Add DROP to your Home Screen to open it full screen, like an app."; btn.hidden = false; how.hidden = true; }
      else if (iosSafari()) { status.textContent = "On iPhone and iPad, add DROP from Safari:"; btn.hidden = true; how.hidden = false; }
      else if (isIos()) { status.textContent = "Open this page in Safari to add DROP to your Home Screen."; btn.hidden = true; how.hidden = true; }
      else { status.textContent = "In your browser menu, choose “Install app” or “Add to Home screen”."; btn.hidden = true; how.hidden = true; }
    }
  }
  document.addEventListener("click", function (ev) {
    var t = ev.target && ev.target.closest ? ev.target.closest("[data-install-btn]") : null;
    if (t) { ev.preventDefault(); doInstall(); }
  });
  function buildCards() {
    var hosts = document.querySelectorAll("[data-install-card]");
    for (var i = 0; i < hosts.length; i++) {
      var h = hosts[i]; if (h.getAttribute("data-built")) continue; h.setAttribute("data-built", "1");
      h.appendChild(el("strong", "", "Install the app"));
      var s = el("p", ""); s.setAttribute("data-install-status", ""); h.appendChild(s);
      var how = el("div", ""); how.setAttribute("data-install-how", ""); how.hidden = true; how.appendChild(iosSteps()); h.appendChild(how);
      var b = el("button", "pwa-btn pwa-btn-primary", "Install"); b.type = "button"; b.hidden = true; b.setAttribute("data-install-btn", ""); h.appendChild(b);
    }
    refreshInstallCard();
  }

  // ---- offline notice -----------------------------------------------------
  function netState() {
    var off = window.navigator.onLine === false;
    var n = document.getElementById("pwaOffline");
    if (off && !n) { n = el("div", "pwa-offline", "You are offline. Some things will not work until you reconnect."); n.id = "pwaOffline"; n.setAttribute("role", "status"); document.body.appendChild(n); }
    if (!off && n) n.remove();
  }
  window.addEventListener("online", netState); window.addEventListener("offline", netState);

  // ---- service worker + updates ------------------------------------------
  function register() {
    if (!("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/app/sw.js", { scope: "/app/" }).then(function (reg) {
      function waiting(w) {
        snack("pwaUpdate", "A new version of " + cfg.name + " is ready", "", [{ label: "Refresh", primary: true, run: function () { w.postMessage("skip-waiting"); } }]);
      }
      if (reg.waiting && navigator.serviceWorker.controller) waiting(reg.waiting);
      reg.addEventListener("updatefound", function () {
        var w = reg.installing; if (!w) return;
        w.addEventListener("statechange", function () { if (w.state === "installed" && navigator.serviceWorker.controller) waiting(w); });
      });
    }).catch(function () { /* the app works without it */ });
    var reloaded = false;
    navigator.serviceWorker.addEventListener("controllerchange", function () { if (reloaded) return; reloaded = true; window.location.reload(); });
  }

  // ---- brand from Admin ---------------------------------------------------
  function applyBrand() {
    if (!window.fetch) return;
    fetch("/api/brand", { credentials: "omit" }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      var d = j && j.data; if (!d) return;
      cfg.install_prompt = d.install_prompt !== false; cfg.name = d.short_name || d.name || cfg.name;
      var meta = document.querySelector('meta[name="theme-color"]'); if (meta && d.theme_color) meta.setAttribute("content", d.theme_color);
      var apple = document.querySelector('link[rel="apple-touch-icon"]'); if (apple && d.icons && d.icons.apple_180) apple.setAttribute("href", d.icons.apple_180);
      var title = document.querySelector('meta[name="apple-mobile-web-app-title"]'); if (title && d.short_name) title.setAttribute("content", d.short_name);
    }).catch(function () { /* defaults already in the page */ });
  }

  function start() { buildCards(); netState(); applyBrand(); register(); }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
})();
