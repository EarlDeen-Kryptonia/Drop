/* DROP browser sign-in — Phase 1 (shared authentication only).
 *
 * Same account as the unified Flutter app: the session secret travels only in
 * the HttpOnly `drop_session` cookie, which JavaScript can never read. The only
 * token this script ever sees is the CSRF token, which is not a credential:
 * it is useless without the cookie, and the cookie is never exposed here.
 * Nothing is stored in localStorage.
 */
"use strict";
(function () {
  var CSRF_HEADER = "x-csrf-token";

  // CSRF token for authed mutations (POST /web/mode, /web/logout). Kept only
  // in memory: a reload re-fetches it from GET /web/me. Never persisted.
  var csrfToken = null;
  var currentUser = null;
  var accountType = "rider";

  function $(id) { return document.getElementById(id); }

  var viewLoading = $("view-loading");
  var viewAuth = $("view-auth");
  var viewHome = $("view-home");

  function show(view) {
    viewLoading.hidden = view !== "loading";
    viewAuth.hidden = view !== "auth";
    viewHome.hidden = view !== "home";
  }

  function setMsg(el, text, kind) {
    el.textContent = text || "";
    el.className = "msg" + (kind ? " " + kind : "");
  }

  function firstError(body, fallback) {
    if (body && body.errors && typeof body.errors === "object") {
      var keys = Object.keys(body.errors);
      if (keys.length && body.errors[keys[0]] && body.errors[keys[0]][0]) {
        return body.errors[keys[0]][0];
      }
    }
    if (body && typeof body.message === "string" && body.message) return body.message;
    return fallback;
  }

  function readJson(res) {
    return res.json().catch(function () { return {}; });
  }

  // GET /api/web/csrf: readable drop_csrf cookie + JSON body (double submit).
  // POSTs send the JSON value back as X-CSRF-Token; the browser attaches the
  // cookie automatically. Same-origin fetch only — no credentials cross-site.
  function preAuthHeaders(token) {
    var h = { "Content-Type": "application/json" };
    h[CSRF_HEADER] = token;
    return h;
  }

  function authedHeaders() {
    var h = { "Content-Type": "application/json" };
    h[CSRF_HEADER] = csrfToken || "";
    return h;
  }

  function fetchPreAuthCsrf() {
    return fetch("/api/web/csrf", { credentials: "same-origin" })
      .then(function (res) { return readJson(res); })
      .then(function (body) {
        if (!body || !body.csrf_token) throw new Error("csrf");
        return body.csrf_token;
      });
  }

  function checkSession() {
    show("loading");
    var controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    var timeout = controller ? setTimeout(function () { controller.abort(); }, 12000) : null;
    var options = { credentials: "same-origin", cache: "no-store" };
    if (controller) options.signal = controller.signal;
    fetch("/api/web/me", options)
      .then(function (res) { return readJson(res).then(function (b) { return { status: res.status, body: b }; }); })
      .then(function (r) {
        if (r.status === 503) {
          show("auth");
          setMsg($("loginMsg"), "Web sign-in is not configured yet. Please try again later.", "err");
          return;
        }
        if (r.status >= 500) {
          show("auth");
          setMsg($("loginMsg"), "DROP could not verify your session right now. Please try again.", "err");
          return;
        }
        if (r.body && r.body.signed_in && r.body.data) {
          csrfToken = r.body.csrf_token || null;
          renderHome(r.body.data);
        } else {
          show("auth");
        }
      })
      .catch(function (err) {
        show("auth");
        setMsg($("loginMsg"), err && err.name === "AbortError"
          ? "The session check took too long. Check your connection and try again."
          : "Could not reach the server. Check your connection and try again.", "err");
      })
      .finally(function () { if (timeout !== null) clearTimeout(timeout); });
  }

  // ---- tabs + role picker -------------------------------------------------
  function selectTab(which) {
    var login = which === "login";
    $("tab-login").setAttribute("aria-selected", login ? "true" : "false");
    $("tab-register").setAttribute("aria-selected", login ? "false" : "true");
    $("panel-login").hidden = !login;
    $("panel-register").hidden = login;
  }
  $("tab-login").addEventListener("click", function () { selectTab("login"); });
  $("tab-register").addEventListener("click", function () { selectTab("register"); });

  function selectRole(which) {
    accountType = which;
    $("role-rider").setAttribute("aria-checked", which === "rider" ? "true" : "false");
    $("role-driver").setAttribute("aria-checked", which === "driver" ? "true" : "false");
  }
  $("role-rider").addEventListener("click", function () { selectRole("rider"); });
  $("role-driver").addEventListener("click", function () { selectRole("driver"); });

  // Homepage deep links: /app/?register=1 and /app/?register=1&role=driver.
  // The same authentication form is used; the role is only a registration choice.
  try {
    var entry = new URLSearchParams(window.location.search);
    if (entry.get("register") === "1") {
      selectTab("register");
      if (entry.get("role") === "driver") selectRole("driver");
    }
  } catch (_) { /* Keep the normal sign-in default if URL parsing is unavailable. */ }

  // ---- login --------------------------------------------------------------
  $("loginForm").addEventListener("submit", function (ev) {
    ev.preventDefault();
    var msg = $("loginMsg");
    var btn = $("loginBtn");
    var identifier = $("login-identifier").value.trim();
    var password = $("login-password").value;
    if (!identifier) { setMsg(msg, "Enter your phone number or username.", "err"); return; }
    if (!password) { setMsg(msg, "Enter your password.", "err"); return; }
    btn.disabled = true;
    setMsg(msg, "Signing in…");
    fetchPreAuthCsrf()
      .then(function (token) {
        return fetch("/api/web/login", {
          method: "POST",
          credentials: "same-origin",
          headers: preAuthHeaders(token),
          body: JSON.stringify({ identifier: identifier, password: password }),
        });
      })
      .then(function (res) { return readJson(res).then(function (b) { return { status: res.status, body: b }; }); })
      .then(function (r) {
        if (r.status === 403) {
          setMsg(msg, "Request could not be verified. Please reload the page and try again.", "err");
          return;
        }
        if (r.status === 422) {
          setMsg(msg, firstError(r.body, "Check the details and try again."), "err");
          return;
        }
        if (r.body && r.body.status === true && r.body.data) {
          csrfToken = r.body.csrf_token || null;
          renderHome(r.body.data);
          return;
        }
        // 200 with status:false (wrong credentials, banned) — same as the app.
        setMsg(msg, (r.body && r.body.message) || "These credentials do not match our records.", "err");
      })
      .catch(function () {
        setMsg(msg, "Could not reach the server. Check your connection and try again.", "err");
      })
      .finally(function () { btn.disabled = false; });
  });

  // ---- register -----------------------------------------------------------
  $("registerForm").addEventListener("submit", function (ev) {
    ev.preventDefault();
    var msg = $("registerMsg");
    var btn = $("registerBtn");
    var payload = {
      first_name: $("reg-first").value.trim(),
      last_name: $("reg-last").value.trim(),
      email: $("reg-email").value.trim() || null,
      username: $("reg-username").value.trim() || null,
      password: $("reg-password").value,
      user_type: accountType,
      country_code: $("reg-cc").value.trim() || null,
      contact_number: $("reg-phone").value.trim() || null,
      gender: $("reg-gender").value || null,
    };
    if (!payload.first_name || !payload.last_name) {
      setMsg(msg, "Enter your first and last name.", "err");
      return;
    }
    if (!payload.email && !payload.contact_number) {
      setMsg(msg, "Enter your phone number.", "err");
      return;
    }
    if (!payload.password || payload.password.length < 8) {
      setMsg(msg, "The password must be at least 8 characters.", "err");
      return;
    }
    btn.disabled = true;
    setMsg(msg, "Creating your account…");
    fetchPreAuthCsrf()
      .then(function (token) {
        return fetch("/api/web/register", {
          method: "POST",
          credentials: "same-origin",
          headers: preAuthHeaders(token),
          body: JSON.stringify(payload),
        });
      })
      .then(function (res) { return readJson(res).then(function (b) { return { status: res.status, body: b }; }); })
      .then(function (r) {
        if (r.status === 403) {
          setMsg(msg, "Request could not be verified. Please reload the page and try again.", "err");
          return;
        }
        if (r.status === 422) {
          setMsg(msg, firstError(r.body, "Check the details and try again."), "err");
          return;
        }
        if (r.body && r.body.status === true && r.body.data) {
          csrfToken = r.body.csrf_token || null;
          renderHome(r.body.data, r.body.message);
          return;
        }
        setMsg(msg, (r.body && r.body.message) || "Could not create the account. Try again.", "err");
      })
      .catch(function () {
        setMsg(msg, "Could not reach the server. Check your connection and try again.", "err");
      })
      .finally(function () { btn.disabled = false; });
  });

  // ---- signed-in home -----------------------------------------------------
  function isDriver(user) {
    var roles = user && user.roles ? user.roles : [];
    return roles.indexOf("driver") !== -1;
  }

  function renderHome(user, notice) {
    currentUser = user;
    var name = user.display_name || ((user.first_name || "") + " " + (user.last_name || "")).trim() || "there";
    $("hello").textContent = "Welcome, " + name;
    var contact = user.contact_number
      ? (user.country_code || "") + " " + user.contact_number
      : (user.email || user.username || "");
    $("whoLine").textContent = contact ? ("Signed in as " + contact) : "Signed in.";

    var badges = [];
    badges.push({ t: user.user_type === "driver" ? "Driver account" : "Passenger account", on: true });
    badges.push({ t: "Mode: " + (user.active_mode === "driver" ? "Driver" : "Passenger"), on: true });
    if (isDriver(user)) {
      var ds = user.driver_status;
      badges.push({
        t: !ds ? "Driver application: not submitted"
          : ds === "approved" ? "Driver: approved"
          : ds === "submitted" ? "Driver: under review"
          : "Driver: " + ds,
        on: ds === "approved",
      });
    }
    if (user.status && user.status !== "active") {
      badges.push({ t: "Account: " + user.status, on: false });
    }
    $("badges").innerHTML = "";
    badges.forEach(function (b) {
      var s = document.createElement("span");
      s.className = "badge" + (b.on ? " on" : "");
      s.textContent = b.t;
      $("badges").appendChild(s);
    });

    // Driver-mode eligibility mirrors the server's driverModeBlock: only
    // approved drivers in good standing may switch. The server still decides.
    var note = $("driverNote");
    var canDrive = isDriver(user) && user.driver_status === "approved" && user.status === "active";
    if (!isDriver(user)) {
      note.hidden = true;
    } else if (canDrive) {
      note.hidden = true;
    } else {
      note.hidden = false;
      note.textContent = !user.driver_status
        ? "Driver mode unlocks after you apply and DROP approves your application (in the app)."
        : user.driver_status === "submitted"
          ? "Your driver application is still being reviewed. You can use passenger mode meanwhile."
          : user.driver_status === "suspended"
            ? "Your driver account is suspended. Contact support."
            : user.driver_status === "rejected"
              ? "Your driver application was not approved."
              : "Driver mode is not available for this account right now.";
    }

    $("modeRow").hidden = !isDriver(user); // passenger-only accounts have nothing to switch to
    var riderBtn = $("modeRider");
    var driverBtn = $("modeDriver");
    riderBtn.setAttribute("aria-pressed", user.active_mode === "driver" ? "false" : "true");
    driverBtn.setAttribute("aria-pressed", user.active_mode === "driver" ? "true" : "false");
    driverBtn.disabled = !canDrive && user.active_mode !== "driver";

    var homeMsg = $("homeMsg");
    if (notice) setMsg(homeMsg, notice, "ok");
    else setMsg(homeMsg, "");

    // showWorkspaces() selects the passenger/driver workspace and
    // activateAppScreen() hides the driver application unless it is opened
    // explicitly from Profile.
    showWorkspaces(user);

    show("home");
  }

  function switchMode(mode) {
    var homeMsg = $("homeMsg");
    if (!csrfToken) {
      setMsg(homeMsg, "Your session is not valid. Please log in again.", "err");
      return;
    }
    setMsg(homeMsg, "Switching…");
    fetch("/api/web/mode", {
      method: "POST",
      credentials: "same-origin",
      headers: authedHeaders(),
      body: JSON.stringify({ mode: mode }),
    })
      .then(function (res) { return readJson(res).then(function (b) { return { status: res.status, body: b }; }); })
      .then(function (r) {
        if (r.status === 401) {
          csrfToken = null;
          show("auth");
          setMsg($("loginMsg"), "Your session is not valid. Please log in again.", "err");
          return;
        }
        if (r.status === 422) {
          setMsg(homeMsg, firstError(r.body, "Check and try again."), "err");
          return;
        }
        if (r.body && r.body.status === true && r.body.data) {
          renderHome(r.body.data, mode === "driver" ? "Driver mode on." : "Passenger mode on.");
          return;
        }
        setMsg(homeMsg, (r.body && r.body.message) || "Could not switch mode.", "err");
      })
      .catch(function () {
        setMsg(homeMsg, "Could not reach the server. Check your connection and try again.", "err");
      });
  }

  $("modeRider").addEventListener("click", function () { switchMode("rider"); });
  $("modeDriver").addEventListener("click", function () { switchMode("driver"); });

  $("logoutBtn").addEventListener("click", function () {
    var homeMsg = $("homeMsg");
    var btn = $("logoutBtn");
    btn.disabled = true;
    fetch("/api/web/logout", {
      method: "POST",
      credentials: "same-origin",
      headers: authedHeaders(),
      body: "{}",
    })
      .then(function () {
        csrfToken = null;
        currentUser = null;
        if (driverPollTimer) clearInterval(driverPollTimer);
        if (passengerPollTimer) clearInterval(passengerPollTimer);
        driverPollTimer = null; passengerPollTimer = null;
        daReq = null; daApp = null; daLoadedFor = null;
        routeStops.forEach(function (stop) { if (stop.marker) removeMapMarker(stop.marker); });
        routeStops = []; maxRouteStops = 0;
        $("routeStops").innerHTML = ""; $("addRouteStop").disabled = true; $("routeStopLimit").textContent = "Loading stop limit…";
        $("driverApp").hidden = true;
        $("login-password").value = "";
        show("auth");
        selectTab("login");
        setMsg($("loginMsg"), "Signed out.", "ok");
      })
      .catch(function () {
        setMsg(homeMsg, "Could not reach the server. Try again.", "err");
      })
      .finally(function () { btn.disabled = false; });
  });

  // ---- driver application -------------------------------------------------
  // Same backend as the unified Flutter app (GET/PUT/POST /api/driver/*).
  // Cookie session + X-CSRF-Token, exactly like mode/logout above. Document
  // and photo uploads send the raw file bytes in the request body (never
  // multipart). Document previews link to the auth-protected
  // GET /api/driver/documents/:id/file endpoint, so private files never leak
  // publicly. There is no photo retrieval endpoint in the backend — the API
  // only reports has_photo — so the photo section shows upload status only,
  // never a preview. No public or guessed URLs are used here.
  var daReq = null; // GET /api/driver/requirements
  var daApp = null; // GET /api/driver/application
  var daLoadedFor = null; // user id the forms were loaded for

  var DA_STATUS_LABEL = {
    not_started: "Not started",
    draft: "Draft — in progress",
    needs_changes: "Needs changes",
    submitted: "Submitted — under review",
    approved: "Approved",
    rejected: "Rejected",
    suspended: "Suspended"
  };

  // File + expiry choices the driver picked but has not uploaded yet,
  // keyed by document_id. Survives the document-list re-render that happens
  // when the vehicle type changes; cleared on upload success and fresh load.
  var daPending = {};

  // Submit is only possible while the backend lets this application move.
  function canSubmitNow() {
    return !!daApp && !!daApp.editable &&
      (daApp.status === "draft" || daApp.status === "needs_changes" || daApp.status === "not_started");
  }

  function daReqDocById(id) {
    var docs = (daReq && daReq.documents) || [];
    for (var i = 0; i < docs.length; i++) if (Number(docs[i].id) === Number(id)) return docs[i];
    return null;
  }

  // Service currently picked in the vehicle form. The unsaved choice wins so
  // the document list always matches what the driver sees, not just what is
  // saved on the server.
  function selectedServiceId() {
    var sel = $("da-service");
    if (sel && sel.value) return Number(sel.value);
    return (daApp && daApp.vehicle && daApp.vehicle.service_id) || null;
  }

  // Requirements documents with empty service_ids apply to every ride type;
  // documents naming specific services only apply to the selected type.
  // Unknown ids default to visible — the server is authoritative on submit.
  function docApplies(d) {
    var req = daReqDocById(d.document_id != null ? d.document_id : d.id);
    var ids = (req && req.service_ids) || [];
    if (!ids.length) return true;
    var sel = selectedServiceId();
    if (!sel) return true;
    for (var i = 0; i < ids.length; i++) if (Number(ids[i]) === sel) return true;
    return false;
  }

  // Application documents when the profile exists; otherwise the requirements
  // list shaped like application documents, so a new driver sees upfront
  // what will be needed (requirements docs carry `id`, application docs
  // carry `document_id`).
  function displayDocs() {
    var docs = (daApp && daApp.documents) || [];
    var base = docs.length ? docs : ((daApp && daApp.status === "not_started" && daReq && daReq.documents) || []).map(function (r) {
      return { document_id: r.id, name: r.name, required: r.required, has_expiry_date: r.has_expiry_date, uploaded: false, expire_date: null, status: "missing", requested: false, request_note: null, note: null };
    });
    return base.filter(docApplies);
  }

  // Remember unsaved file/expiry choices before the list is rebuilt.
  function stashPendingDocs() {
    var box = $("daDocs");
    if (!box) return;
    var cards = box.children;
    for (var i = 0; i < cards.length; i++) {
      var getAttr = cards[i].getAttribute && cards[i].getAttribute("data-doc");
      if (!getAttr) continue;
      var fileInput = cards[i].querySelector('input[type="file"]');
      var expInput = cards[i].querySelector('input[type="date"]');
      var entry = daPending[getAttr] || {};
      if (fileInput && fileInput.files && fileInput.files[0]) entry.file = fileInput.files[0];
      if (expInput) entry.expire = expInput.value || null;
      if (entry.file || entry.expire) daPending[getAttr] = entry;
      else delete daPending[getAttr];
    }
  }

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function sessionExpired() {
    csrfToken = null; currentUser = null;
    daReq = null; daApp = null; daLoadedFor = null;
    $("driverApp").hidden = true;
    show("auth");
    selectTab("login");
    setMsg($("loginMsg"), "Your session is not valid. Please log in again.", "err");
  }

  // Authenticated JSON call. Returns null after handling an expired session
  // so callers can simply stop; 403 CSRF failures are reported, never retried.
  function daFetch(path, opts) {
    opts = opts || {};
    opts.credentials = "same-origin";
    if (!opts.headers) opts.headers = authedHeaders();
    return fetch(path, opts).then(function (res) {
      return readJson(res).then(function (b) { return { status: res.status, body: b }; });
    }).then(function (r) {
      if (r.status === 401) { sessionExpired(); return null; }
      return r;
    });
  }

  function daFailMessage(r, fallback) {
    if (!r) return fallback;
    if (r.status === 403) return "Request could not be verified. Please reload the page and try again.";
    if (r.status === 409) return (r.body && r.body.message) || "This application is locked right now.";
    if (r.status === 413) return "That file is too large.";
    if (r.status === 415) return (r.body && r.body.message) || "That file type is not accepted.";
    if (r.status === 503) return (r.body && r.body.message) || "File uploads are not set up yet. Try again later.";
    if (r.status === 422) return firstError(r.body, fallback);
    return firstError(r.body, fallback);
  }

  function todayStr() {
    var d = new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }

  function docById(id) {
    var docs = (daApp && daApp.documents) || [];
    for (var i = 0; i < docs.length; i++) if (Number(docs[i].document_id) === Number(id)) return docs[i];
    return null;
  }

  function missingLabel(m) {
    if (m === "name") return "Your first and last name";
    if (m === "photo") return "Profile photo";
    if (m === "personal") return "Personal information";
    if (m === "vehicle") return "Vehicle details";
    if (m === "date_of_birth") return "Date of birth";
    if (m === "age") return "Minimum age requirement";
    if (m === "vehicle_type") return "Vehicle type";
    if (m === "licence_years") return "Licence experience (years)";
    if (m.indexOf("vehicle_") === 0) return "Vehicle " + m.slice(8).replace(/_/g, " ");
    if (m.indexOf("document_expiry:") === 0) {
      var d1 = docById(m.slice("document_expiry:".length));
      return "Valid expiry date for " + (d1 ? d1.name : "a document");
    }
    if (m.indexOf("document:") === 0) {
      var d2 = docById(m.slice("document:".length));
      return "Upload " + (d2 ? d2.name : "a required document");
    }
    return m;
  }

  // Sections used for the progress bar: personal, photo, vehicle, documents.
  function daSectionState() {
    var p = (daApp && daApp.personal) || {};
    var v = (daApp && daApp.vehicle) || {};
    var personal = !!(p.first_name && p.last_name && p.date_of_birth);
    var photo = !!p.has_photo;
    var vehicle = !!(v.service_id && v.licence_years != null && v.make && v.model && v.year && v.colour && v.plate && v.seats != null);
    // Filtered to the selected vehicle type, matching the visible document
    // list. The server re-checks against the saved service on submit.
    var docs = displayDocs();
    var reqDocs = docs.filter(function (d) { return d.required; });
    var documents = reqDocs.length > 0 && reqDocs.every(function (d) {
      return d.uploaded && d.status !== "rejected" && (!d.has_expiry_date || (d.expire_date && d.expire_date > todayStr()));
    });
    return [
      { key: "personal", done: personal, label: "Personal information" },
      { key: "photo", done: photo, label: "Profile photo" },
      { key: "vehicle", done: vehicle, label: "Vehicle details" },
      { key: "documents", done: documents, label: "Required documents" }
    ];
  }

  function showDriverApp(user) {
    $("driverApp").hidden = false;
    if (daLoadedFor === user.id && daReq && daApp) return;
    daLoadedFor = user.id;
    loadDriverApp();
  }

  function loadDriverApp() {
    daPending = {};
    var statusBox = $("daStatus");
    clear(statusBox);
    statusBox.appendChild(el("span", "badge", "Loading your application…"));
    setMsg($("daSubmitMsg"), "");
    Promise.all([
      daFetch("/api/driver/requirements"),
      daFetch("/api/driver/application")
    ]).then(function (rs) {
      var rq = rs[0], ap = rs[1];
      if (!rq || !ap) return; // session expiry already handled
      if (rq.status !== 200) {
        clear(statusBox);
        setMsg($("daSubmitMsg"), daFailMessage(rq, "Could not load the application. Try again."), "err");
        return;
      }
      if (ap.status !== 200) {
        clear(statusBox);
        setMsg($("daSubmitMsg"), daFailMessage(ap, "Could not load the application. Try again."), "err");
        return;
      }
      daReq = rq.body;
      daApp = ap.body;
      renderDriverApp();
    }).catch(function () {
      clear(statusBox);
      setMsg($("daSubmitMsg"), "Could not reach the server. Check your connection and try again.", "err");
    });
  }

  function renderDriverApp() {
    if (!daApp || !daReq) return;
    var editable = !!daApp.editable;
    var maxMb = daReq.max_upload_mb || 5;

    // Max-size hints.
    var hints = document.getElementsByClassName("da-maxmb");
    for (var hi = 0; hi < hints.length; hi++) hints[hi].textContent = String(maxMb);

    // Overview: status + lock state + requested-doc count.
    var statusBox = $("daStatus");
    clear(statusBox);
    statusBox.appendChild(el("span", "badge on", DA_STATUS_LABEL[daApp.status] || daApp.status));
    statusBox.appendChild(el("span", "badge", editable ? "Editable" : "Locked"));
    if (daApp.documents_requested) {
      statusBox.appendChild(el("span", "badge", daApp.documents_requested + " document" + (daApp.documents_requested === 1 ? "" : "s") + " requested by admin"));
    }

    // Admin review note.
    var note = $("daReviewNote");
    if (daApp.review_note) {
      note.hidden = false;
      note.textContent = "From DROP review: " + daApp.review_note;
    } else {
      note.hidden = true;
      note.textContent = "";
    }

    // Progress.
    var sections = daSectionState();
    var done = sections.filter(function (s) { return s.done; }).length;
    var pct = Math.round((done / sections.length) * 100);
    $("daBar").style.width = pct + "%";
    $("daProgressBar").setAttribute("aria-valuenow", String(pct));
    $("daProgressText").textContent = done === sections.length
      ? "Everything looks complete — review and submit below."
      : "Next: " + sections.filter(function (s) { return !s.done; }).map(function (s) { return s.label; }).join(", ") + ".";

    // Outstanding list (client view; the server's missing[] list appears here after a submit attempt).
    renderOutstanding(null);

    // Personal form.
    $("da-first").value = daApp.personal.first_name || "";
    $("da-last").value = daApp.personal.last_name || "";
    $("da-dob").value = daApp.personal.date_of_birth || "";
    $("da-first").disabled = !editable;
    $("da-last").disabled = !editable;
    $("da-dob").disabled = !editable;
    $("daPersonalBtn").disabled = !editable;
    setMsg($("daPersonalMsg"), "");

    // Photo.
    $("daPhotoState").textContent = daApp.personal.has_photo ? "Photo on file ✓" : "No photo yet.";
    $("daPhoto").disabled = !editable;
    $("daPhotoBtn").disabled = !editable;
    setMsg($("daPhotoMsg"), "");

    // Vehicle select options come from the server (region-filtered ride types).
    var svcSel = $("da-service");
    clear(svcSel);
    var placeholder = el("option", null, "Choose vehicle type");
    placeholder.value = "";
    svcSel.appendChild(placeholder);
    (daReq.vehicles || []).forEach(function (s) {
      var o = document.createElement("option");
      o.value = String(s.id);
      o.textContent = s.name + (s.capacity ? " · up to " + s.capacity + " seats" : "");
      if (daApp.vehicle && String(daApp.vehicle.service_id) === String(s.id)) o.selected = true;
      svcSel.appendChild(o);
    });
    var vv = daApp.vehicle || {};
    $("da-licence").value = vv.licence_years != null ? String(vv.licence_years) : "";
    $("da-make").value = vv.make || "";
    $("da-model").value = vv.model || "";
    $("da-year").value = vv.year || "";
    $("da-colour").value = vv.colour || "";
    $("da-plate").value = vv.plate || "";
    $("da-seats").value = vv.seats != null ? String(vv.seats) : "";
    applySeatCap();
    ["da-service", "da-licence", "da-make", "da-model", "da-year", "da-colour", "da-plate", "da-seats"].forEach(function (id) {
      $(id).disabled = !editable;
    });
    $("daVehicleBtn").disabled = !editable;
    setMsg($("daVehicleMsg"), "");

    // Documents.
    renderDocs(editable);

    // Submit.
    $("daSubmitBtn").disabled = !canSubmitNow();
    if (daApp.status === "rejected" && editable) {
      $("daSubmitHint").textContent = "Saving any change above reopens your application as a draft, then you can submit.";
    } else if (!editable) {
      $("daSubmitHint").textContent = "This application is locked while it is under review or approved.";
    } else {
      $("daSubmitHint").textContent = "When every section above is complete, submit your application.";
    }
  }

  function renderOutstanding(serverMissing) {
    var list = $("daMissing");
    clear(list);
    var items = [];
    if (serverMissing && serverMissing.length) {
      serverMissing.forEach(function (m) { items.push(missingLabel(m)); });
    } else {
      var sections = daSectionState();
      sections.forEach(function (s) { if (!s.done) items.push(s.label + " incomplete"); });
      // Only documents visible for the selected vehicle type. Requested and
    // rejected flags always come from the server, so nothing required can be
    // reported as fine, and nothing inapplicable is listed as outstanding.
    displayDocs().forEach(function (d) {
        if (d.requested) items.push(d.request_note ? d.name + ": " + d.request_note : d.name + " requested by admin");
        else if (d.uploaded && d.status === "rejected") items.push(d.name + " was rejected" + (d.note ? ": " + d.note : " — upload a new one"));
      });
    }
    items.forEach(function (t) { list.appendChild(el("li", null, t)); });
  }

  function applySeatCap() {
    var sel = $("da-service");
    var seats = $("da-seats");
    var chosen = (daReq.vehicles || []).filter(function (s) { return String(s.id) === sel.value; })[0];
    if (chosen && chosen.capacity) {
      seats.max = String(chosen.capacity);
      seats.title = "This vehicle type seats at most " + chosen.capacity + ".";
    } else {
      seats.max = "60";
      seats.title = "";
    }
  }

  // Changing the vehicle type re-filters the document list (documents bound
  // to other ride types hide); pending choices and saved vehicle fields stay.
  $("da-service").addEventListener("change", function () {
    applySeatCap();
    stashPendingDocs();
    renderDocs(!!(daApp && daApp.editable));
    renderOutstanding(null);
  });

  function renderDocs(editable) {
    var box = $("daDocs");
    clear(box);
    var docs = displayDocs();
    if (!docs.length) {
      box.appendChild(el("p", "muted small", "No documents are required for this vehicle type right now."));
      return;
    }
    docs.forEach(function (d) {
      var card = el("div", "doc" + (d.requested ? " requested" : ""));
      card.setAttribute("data-doc", String(d.document_id));
      var head = el("div", "doc-head");
      head.appendChild(el("strong", null, d.name + (d.required ? " *" : "")));
      var st = d.status === "approved" ? "Approved" : d.status === "rejected" ? "Rejected" : d.status === "pending" ? "Under review" : "Missing";
      head.appendChild(el("span", "badge" + (d.status === "approved" ? " on" : ""), st));
      card.appendChild(head);
      if (d.expire_date) card.appendChild(el("p", "muted small", "Expires: " + d.expire_date));
      if (d.requested) card.appendChild(el("p", "doc-note", d.request_note ? "Admin asked for this: " + d.request_note : "Admin asked for this document."));
      else if (d.note) card.appendChild(el("p", "doc-note", "Review note: " + d.note));
      if (d.uploaded) {
        var view = el("p", null, null);
        var a = document.createElement("a");
        a.className = "doc-view";
        a.href = "/api/driver/documents/" + d.document_id + "/file";
        a.target = "_blank";
        a.rel = "noopener";
        a.textContent = "View uploaded file";
        view.appendChild(a);
        card.appendChild(view);
      }
      var row = el("div", "doc-row");
      var file = document.createElement("input");
      file.type = "file";
      file.accept = ".jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf";
      file.setAttribute("aria-label", "File for " + d.name);
      var exp = null;
      if (d.has_expiry_date) {
        exp = document.createElement("input");
        exp.type = "date";
        exp.min = todayStr();
        exp.value = d.expire_date || "";
        exp.setAttribute("aria-label", "Expiry date for " + d.name);
        row.appendChild(exp);
      }
      row.appendChild(file);
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "small-btn";
      btn.textContent = d.uploaded ? "Replace" : "Upload";
      var mayUpload = editable || d.requested;
      var pend = daPending[String(d.document_id)];
      if (pend) {
        if (exp && pend.expire && !exp.value) exp.value = pend.expire;
        // A File object cannot be restored into an <input>; surface the
        // stashed choice so the driver knows it still needs uploading.
        if (pend.file && !(file.files && file.files[0])) {
          card.appendChild(el("p", "muted small", "Selected earlier: " + pend.file.name + " — choose it again and press " + btn.textContent + "."));
        }
      }
      file.disabled = !mayUpload;
      if (exp) exp.disabled = !mayUpload;
      btn.disabled = !mayUpload;
      btn.addEventListener("click", function () { uploadDoc(d, file, exp, btn); });
      row.appendChild(btn);
      card.appendChild(row);
      box.appendChild(card);
    });
  }

  function checkFile(file, isPhoto, maxMb) {
    if (!file) return "Choose a file first.";
    if (file.size === 0) return "That file is empty.";
    if (file.size > maxMb * 1024 * 1024) return "That file is too large (" + maxMb + " MB maximum).";
    var t = (file.type || "").toLowerCase();
    var okImage = t === "image/jpeg" || t === "image/png" || t === "image/webp";
    var okDoc = okImage || t === "application/pdf";
    if (isPhoto ? !okImage : !okDoc) {
      return isPhoto ? "The photo must be a JPG, PNG or WebP image." : "Upload a JPG, PNG, WebP or PDF file.";
    }
    return null;
  }

  function uploadDoc(d, fileInput, expInput, btn) {
    var msg = $("daDocsMsg");
    var files = fileInput.files;
    var file = files && files[0];
    var bad = checkFile(file, false, daReq.max_upload_mb || 5);
    if (bad) { setMsg(msg, bad, "err"); return; }
    if (d.has_expiry_date && (!expInput.value || expInput.value <= todayStr())) {
      setMsg(msg, "Enter the expiry date (it must be in the future).", "err");
      return;
    }
    btn.disabled = true;
    setMsg(msg, "Uploading " + d.name + "…");
    var path = "/api/driver/documents/" + d.document_id + (d.has_expiry_date ? "?expire_date=" + encodeURIComponent(expInput.value) : "");
    var h = authedHeaders();
    h["Content-Type"] = file.type || "application/octet-stream";
    daFetch(path, { method: "PUT", headers: h, body: file })
      .then(function (r) {
        if (!r) return;
        if (r.status !== 200) { setMsg(msg, daFailMessage(r, "Could not upload. Try again."), "err"); return; }
        setMsg(msg, d.name + " uploaded.", "ok");
        fileInput.value = "";
        delete daPending[String(d.document_id)];
        refreshAfterSave();
      }).catch(function () {
        setMsg(msg, "Could not reach the server. Check your connection and try again.", "err");
      }).finally(function () { btn.disabled = false; });
  }

  // Personal information: PUT /api/driver/application/personal
  $("daPersonalForm").addEventListener("submit", function (ev) {
    ev.preventDefault();
    var msg = $("daPersonalMsg");
    var btn = $("daPersonalBtn");
    var payload = {
      first_name: $("da-first").value.trim(),
      last_name: $("da-last").value.trim(),
      date_of_birth: $("da-dob").value
    };
    if (!payload.first_name || !payload.last_name) { setMsg(msg, "Enter your first and last name.", "err"); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(payload.date_of_birth)) { setMsg(msg, "Enter your date of birth.", "err"); return; }
    btn.disabled = true;
    setMsg(msg, "Saving…");
    var h = authedHeaders();
    h["Content-Type"] = "application/json";
    daFetch("/api/driver/application/personal", { method: "PUT", headers: h, body: JSON.stringify(payload) })
      .then(function (r) {
        if (!r) return;
        if (r.status !== 200) { setMsg(msg, daFailMessage(r, "Could not save. Try again."), "err"); return; }
        setMsg(msg, "Personal information saved.", "ok");
        refreshAfterSave();
      }).catch(function () {
        setMsg(msg, "Could not reach the server. Check your connection and try again.", "err");
      }).finally(function () { btn.disabled = !daApp || !daApp.editable; });
  });

  // Profile photo: PUT /api/driver/application/photo (raw image bytes)
  $("daPhotoBtn").addEventListener("click", function () {
    var msg = $("daPhotoMsg");
    var btn = $("daPhotoBtn");
    var files = $("daPhoto").files;
    var file = files && files[0];
    var bad = checkFile(file, true, daReq ? (daReq.max_upload_mb || 5) : 5);
    if (bad) { setMsg(msg, bad, "err"); return; }
    btn.disabled = true;
    setMsg(msg, "Uploading photo…");
    var h = authedHeaders();
    h["Content-Type"] = file.type || "application/octet-stream";
    daFetch("/api/driver/application/photo", { method: "PUT", headers: h, body: file })
      .then(function (r) {
        if (!r) return;
        if (r.status !== 200) { setMsg(msg, daFailMessage(r, "Could not upload. Try again."), "err"); return; }
        setMsg(msg, "Photo uploaded.", "ok");
        $("daPhoto").value = "";
        refreshAfterSave();
      }).catch(function () {
        setMsg(msg, "Could not reach the server. Check your connection and try again.", "err");
      }).finally(function () { btn.disabled = !daApp || !daApp.editable; });
  });

  // Vehicle: PUT /api/driver/application/vehicle
  $("daVehicleForm").addEventListener("submit", function (ev) {
    ev.preventDefault();
    var msg = $("daVehicleMsg");
    var btn = $("daVehicleBtn");
    var payload = {
      service_id: Number($("da-service").value),
      licence_years: Number($("da-licence").value),
      make: $("da-make").value.trim(),
      model: $("da-model").value.trim(),
      year: $("da-year").value.trim(),
      colour: $("da-colour").value.trim(),
      plate: $("da-plate").value.trim(),
      seats: Number($("da-seats").value)
    };
    if (!payload.service_id) { setMsg(msg, "Choose your vehicle type.", "err"); return; }
    if (!/^(19|20)\d{2}$/.test(payload.year)) { setMsg(msg, "Enter a valid vehicle year (e.g. 2019).", "err"); return; }
    if (!payload.make || !payload.model || !payload.colour || !payload.plate) {
      setMsg(msg, "Fill in the make, model, colour and plate number.", "err");
      return;
    }
    btn.disabled = true;
    setMsg(msg, "Saving…");
    var h = authedHeaders();
    h["Content-Type"] = "application/json";
    daFetch("/api/driver/application/vehicle", { method: "PUT", headers: h, body: JSON.stringify(payload) })
      .then(function (r) {
        if (!r) return;
        if (r.status !== 200) { setMsg(msg, daFailMessage(r, "Could not save. Try again."), "err"); return; }
        setMsg(msg, "Vehicle saved.", "ok");
        refreshAfterSave();
      }).catch(function () {
        setMsg(msg, "Could not reach the server. Check your connection and try again.", "err");
      }).finally(function () { btn.disabled = !daApp || !daApp.editable; });
  });

  // Submit: POST /api/driver/application/submit
  $("daSubmitBtn").addEventListener("click", function () {
    var msg = $("daSubmitMsg");
    var btn = $("daSubmitBtn");
    btn.disabled = true;
    setMsg(msg, "Submitting…");
    var h = authedHeaders();
    h["Content-Type"] = "application/json";
    daFetch("/api/driver/application/submit", { method: "POST", headers: h, body: "{}" })
      .then(function (r) {
        if (!r) return;
        if (r.status !== 200) {
          if (r.body && r.body.missing && r.body.missing.length) renderOutstanding(r.body.missing);
          setMsg(msg, daFailMessage(r, "Your application is not complete yet."), "err");
          return;
        }
        setMsg(msg, "Submitted — DROP will review your application.", "ok");
        refreshAfterSave();
        return;
      }).catch(function () {
        setMsg(msg, "Could not reach the server. Check your connection and try again.", "err");
      }).finally(function () { syncSubmitBtn(btn); });
  });

  // The submit button stays disabled while locked or after a successful
  // submit; it becomes usable again after failures. renderDriverApp owns the
  // steady state, so only restore from a stale snapshot when no reload is in
  // flight — otherwise refreshAfterSave's render decides.
  var daReloading = false;
  function syncSubmitBtn(btn) {
    if (daReloading) return;
    btn.disabled = !canSubmitNow();
  }

  // After a save/submit: reload the application (a rejected one reopens as
  // a draft server-side) and refresh the header badges from /web/me.
  function refreshAfterSave() {
    daReloading = true;
    daFetch("/api/driver/requirements").then(function (rq) {
      if (!rq || rq.status !== 200) return null;
      daReq = rq.body;
      return daFetch("/api/driver/application");
    }).then(function (ap) {
      if (!ap || ap.status !== 200) return;
      daApp = ap.body;
      renderDriverApp();
    }).catch(function () {
      setMsg($("daSubmitMsg"), "Saved, but the view could not refresh. Reload the page.", "err");
    }).finally(function () {
      daReloading = false;
      var sb = $("daSubmitBtn");
      if (sb) sb.disabled = !canSubmitNow();
    });
    fetch("/api/web/me", { credentials: "same-origin" })
      .then(function (res) { return readJson(res).then(function (b) { return { status: res.status, body: b }; }); })
      .then(function (r) {
        if (r.body && r.body.signed_in && r.body.data) {
          csrfToken = r.body.csrf_token || csrfToken;
          currentUser = r.body.data;
          renderBadges(currentUser);
        }
      }).catch(function () { /* badges stay as they are; the reload above is authoritative */ });
  }

  // Header badges shared with the sign-in flow, so approval shows up at once.
  function renderBadges(user) {
    var badges = [];
    badges.push({ t: user.user_type === "driver" ? "Driver account" : "Passenger account", on: true });
    badges.push({ t: "Mode: " + (user.active_mode === "driver" ? "Driver" : "Passenger"), on: true });
    if (isDriver(user)) {
      var ds = user.driver_status;
      badges.push({
        t: !ds ? "Driver application: not submitted"
          : ds === "approved" ? "Driver: approved"
          : ds === "submitted" ? "Driver: under review"
          : "Driver: " + ds,
        on: ds === "approved",
      });
    }
    if (user.status && user.status !== "active") {
      badges.push({ t: "Account: " + user.status, on: false });
    }
    var box = $("badges");
    clear(box);
    badges.forEach(function (b) {
      var s = document.createElement("span");
      s.className = "badge" + (b.on ? " on" : "");
      s.textContent = b.t;
      box.appendChild(s);
    });
  }


  // ---- passenger and driver web workspaces -------------------------------
  var rideMap = null, pickupPoint = null, dropoffPoint = null;
  var pickupMarker = null, dropoffMarker = null, driverMarker = null, selectedRideType = null, lastQuote = null;
  var routeStops = [], maxRouteStops = 0;
  var driverOnline = false, driverPollTimer = null, passengerPollTimer = null;
  function api(path, options) {
    options = options || {};
    options.credentials = "same-origin";
    options.headers = Object.assign({}, options.headers || {}, authedHeaders());
    if (options.contentType) { options.headers["Content-Type"] = options.contentType; delete options.contentType; }
    return fetch("/api" + path, options).then(function (res) {
      return readJson(res).then(function (body) {
        if (res.status === 401) {
          // A protected API may reject its own auth transport (for example,
          // a mobile-only Bearer route called by the cookie-authenticated web app).
          // Only sign the browser out if its actual web session is also invalid.
          fetch("/api/web/me", { credentials: "same-origin", cache: "no-store" })
            .then(function (sessionRes) { return readJson(sessionRes).then(function (sessionBody) {
              if (sessionRes.ok && sessionBody && sessionBody.signed_in === false) {
                csrfToken = null;
                if (viewAuth && viewHome) { show("auth"); setMsg($("loginMsg"), "Your session has expired. Please sign in again.", "err"); }
              }
            }); })
            .catch(function () {
              // A temporary verification/network failure is not proof of logout.
            });
        }
        return { status: res.status, body: body };
      });
    });
  }
  function money(value, currency) {
    var code = currency && (currency.code || currency.currency) || "NGN";
    try { return new Intl.NumberFormat("en-NG", { style: "currency", currency: code, maximumFractionDigits: 0 }).format(Number(value || 0)); }
    catch (_) { return code + " " + Number(value || 0).toLocaleString(); }
  }
  function setPassengerMessage(message, kind) { setMsg($("passengerMsg"), message, kind); }
  function pointLabel(p) { return p ? p.lat.toFixed(5) + ", " + p.lng.toFixed(5) : "Not selected"; }
  function clearAddressPoint(which) {
    if (which === "pickup") { pickupPoint = null; if (pickupMarker) removeMapMarker(pickupMarker); pickupMarker = null; }
    else if (which === "dropoff") { dropoffPoint = null; if (dropoffMarker) removeMapMarker(dropoffMarker); dropoffMarker = null; }
    else if (String(which).indexOf("stop:") === 0) {
      var stop = routeStops[Number(String(which).split(":")[1])];
      if (stop) { stop.point = null; if (stop.marker) removeMapMarker(stop.marker); stop.marker = null; }
    }
    updateSelectedCoords(); invalidateRideQuote();
  }
  function attachAddressAutocomplete(input, target, onChoose) {
    if (!input || input.dataset.autocompleteReady === "1") return;
    input.dataset.autocompleteReady = "1";
    var wrapper = document.createElement("div"); wrapper.className = "address-autocomplete";
    input.parentNode.insertBefore(wrapper, input); wrapper.appendChild(input);
    var list = document.createElement("div"); list.className = "address-suggestions"; list.hidden = true;
    list.setAttribute("role", "listbox"); wrapper.appendChild(list);
    var timer = null, requestNo = 0, lastSelected = "";
    function close() { list.hidden = true; list.innerHTML = ""; }
    function choose(hit) {
      var label = [hit.title, hit.subtitle].filter(Boolean).join(", ");
      input.value = label; lastSelected = label; input.dataset.selectedAddress = label;
      close();
      if (onChoose) onChoose(label);
      var key = typeof target === "function" ? target() : target;
      setPoint(key, { lat: Number(hit.lat), lng: Number(hit.lng) });
      if (rideMap && !(pickupPoint && dropoffPoint)) setMapView({ lat: Number(hit.lat), lng: Number(hit.lng) }, 16);
    }
    input.addEventListener("input", function () {
      var q = input.value.trim(), key = typeof target === "function" ? target() : target;
      if (q !== lastSelected) { lastSelected = ""; input.dataset.selectedAddress = ""; clearAddressPoint(key); if (onChoose) onChoose(""); }
      if (timer) clearTimeout(timer);
      close();
      var serial = ++requestNo;
      if (q.length < 3) return;
      timer = setTimeout(function () {
        var near = pickupPoint;
        var params = new URLSearchParams({ q: q });
        if (near) { params.set("lat", String(near.lat)); params.set("lng", String(near.lng)); }
        api("/places/search?" + params.toString()).then(function (r) {
          if (serial !== requestNo || input.value.trim() !== q) return;
          var hits = r.body && r.body.data || [];
          list.innerHTML = "";
          if (!Array.isArray(hits) || !hits.length) {
            var empty = document.createElement("div"); empty.className = "address-suggestion-empty"; empty.textContent = "No matching places. Try a nearby landmark or a more specific address."; list.appendChild(empty);
            var pinKey = typeof target === "function" ? target() : target, pin = pinKey === "dropoff" ? dropoffPoint : pinKey === "pickup" ? pickupPoint : null;
            var offer = document.createElement("button"); offer.type = "button"; offer.className = "address-suggestion";
            var offerTitle = document.createElement("strong"); offerTitle.textContent = pin ? "Name the place at my map pin \u201C" + q + "\u201D" : "Can\u2019t find it? Tap the map to pin it, then search again to name it";
            offer.appendChild(offerTitle);
            if (pin) {
              offer.addEventListener("mousedown", function (event) {
                event.preventDefault(); offerTitle.textContent = "Sending\u2026";
                api("/places/suggest", { method: "POST", contentType: "application/json", body: JSON.stringify({ name: q, kind: "other", lat: pin.lat, lng: pin.lng }) }).then(function (res) {
                  offerTitle.textContent = res.ok ? "Thanks! We will check it and add it to the map search." : ((res.body && res.body.message) || "We could not send that. Try again.");
                }).catch(function () { offerTitle.textContent = "We could not send that. Try again."; });
              });
            }
            list.appendChild(offer); list.hidden = false; return;
          }
          hits.slice(0, 8).forEach(function (hit) {
            var option = document.createElement("button"); option.type = "button"; option.className = "address-suggestion"; option.setAttribute("role", "option");
            var title = document.createElement("strong"); title.textContent = placeTitle(hit);
            var subtitle = document.createElement("small"); subtitle.textContent = hit.subtitle || "";
            option.append(title, subtitle);
            option.addEventListener("mousedown", function (event) { event.preventDefault(); choose(hit); });
            list.appendChild(option);
          });
          list.hidden = false;
        }).catch(function () {
          if (serial !== requestNo) return;
          list.innerHTML = ""; var err = document.createElement("div"); err.className = "address-suggestion-empty"; err.textContent = "Address search is temporarily unavailable. You can still choose the location on the map."; list.appendChild(err); list.hidden = false;
        });
      }, 350);
    });
    input.addEventListener("keydown", function (event) {
      if (event.key === "Escape") close();
      if (event.key === "ArrowDown" && !list.hidden) { var first = list.querySelector("button"); if (first) { event.preventDefault(); first.focus(); } }
    });
    input.addEventListener("blur", function () { setTimeout(close, 160); });
  }
  var PLACE_EMOJI = { hotel: "\uD83C\uDFE8", lounge: "\uD83C\uDF78", bar: "\uD83C\uDF7A", restaurant: "\uD83C\uDF7D\uFE0F", shop: "\uD83D\uDECD\uFE0F", business: "\uD83C\uDFEC", school: "\uD83C\uDF93", hospital: "\uD83C\uDFE5", church: "\u26EA", mosque: "\uD83D\uDD4C", market: "\uD83E\uDDFA", junction: "\uD83D\uDEA6", area: "\uD83D\uDDFA\uFE0F", landmark: "\uD83D\uDEA9", office: "\uD83C\uDFE2", other: "\uD83D\uDCCD" };
  function placeTitle(hit) { return (hit.kind && PLACE_EMOJI[hit.kind] ? PLACE_EMOJI[hit.kind] + " " : "") + (hit.title || hit.subtitle || "Place"); }
  function invalidateRideQuote() {
    lastQuote = null; selectedRideType = null;
    $("fareOptions").innerHTML = "";
    $("requestRideWrap").hidden = true;
    $("paxSummary").hidden = true;
    scheduleEstimate();
  }
  function renderRouteStops() {
    var box = $("routeStops");
    if (!box) return;
    box.innerHTML = "";
    routeStops.forEach(function (stop, index) {
      var row = document.createElement("div"); row.className = "pax-field pax-field-stop";
      var dot = document.createElement("span"); dot.className = "pax-dot pax-dot-stop"; dot.setAttribute("aria-hidden", "true");
      var fieldWrap = document.createElement("div"); fieldWrap.className = "pax-input";
      var input = document.createElement("input"); input.type = "text"; input.maxLength = 300; input.autocomplete = "off";
      input.placeholder = "Stop " + (index + 1); input.value = stop.address || "";
      input.setAttribute("aria-label", "Stop " + (index + 1) + " address");
      input.addEventListener("input", function () { stop.address = input.value; invalidateRideQuote(); });
      var radio = document.createElement("input"); radio.type = "radio"; radio.name = "mapTarget"; radio.value = "stop:" + index; radio.className = "sr-only";
      radio.setAttribute("aria-label", "Set stop " + (index + 1) + " on map");
      input.addEventListener("focus", function () { radio.checked = true; updateMapHint(); input.select(); });
      fieldWrap.append(input); // must be in the page before the autocomplete wraps it
      attachAddressAutocomplete(input, function () { return "stop:" + index; }, function (label) { stop.address = label; });
      var remove = document.createElement("button"); remove.type = "button"; remove.className = "pax-remove";
      remove.textContent = "\u2715"; remove.setAttribute("aria-label", "Remove stop " + (index + 1));
      remove.addEventListener("click", function () {
        if (stop.marker) removeMapMarker(stop.marker);
        routeStops.splice(index, 1);
        renderRouteStops(); updateSelectedCoords(); invalidateRideQuote();
      });
      row.append(dot, fieldWrap, radio, remove);
      box.appendChild(row);
    });
    $("addRouteStop").disabled = maxRouteStops < 1 || routeStops.length >= maxRouteStops;
    $("routeStopLimit").textContent = maxRouteStops > 0
      ? routeStops.length + " of " + maxRouteStops
      : "";
    $("addRouteStop").hidden = maxRouteStops < 1;
  }
  function updateSelectedCoords() {
    var stopText = routeStops.map(function (s, i) { return "Stop " + (i + 1) + ": " + pointLabel(s.point); }).join(" · ");
    $("selectedCoords").textContent = "Pickup: " + pointLabel(pickupPoint) +
      (stopText ? " · " + stopText : "") + " · Destination: " + pointLabel(dropoffPoint);
  }
  function loadRouteStopSettings() {
    api("/ride/stop-settings").then(function (r) {
      if (r.status === 200 && r.body && r.body.data) {
        maxRouteStops = Math.max(0, Math.min(20, Number(r.body.data.max_additional_stops) || 0));
        if (routeStops.length > maxRouteStops) {
          routeStops.slice(maxRouteStops).forEach(function (stop) { if (stop.marker) removeMapMarker(stop.marker); });
          routeStops = routeStops.slice(0, maxRouteStops);
        }
        renderRouteStops(); updateSelectedCoords();
      } else {
        $("routeStopLimit").textContent = "Could not load stop limit";
        $("addRouteStop").disabled = true;
      }
    }).catch(function () { $("routeStopLimit").textContent = "Could not load stop limit"; $("addRouteStop").disabled = true; });
  }
  function routeStopPayload() {
    var stops = [];
    for (var i = 0; i < routeStops.length; i++) {
      var stop = routeStops[i];
      if (!stop.point) {
        setPassengerMessage("Set Stop " + (i + 1) + " on the map before calculating the fare.", "err");
        return null;
      }
      stops.push({ lat: stop.point.lat, lng: stop.point.lng, address: stop.address.trim() });
    }
    return stops;
  }
  var mapProvider = null, mapConfig = null, passengerMarker = null, passengerWatchId = null;
  function markerElement(kind, iconUrl) {
    var el = document.createElement("div");
    el.className = "drop-map-marker drop-map-marker-" + kind;
    if (iconUrl) { var img = document.createElement("img"); img.src = iconUrl; img.alt = ""; el.appendChild(img); }
    else { var dot = document.createElement("span"); dot.className = "drop-map-dot"; el.appendChild(dot); }
    return el;
  }
  function createMapMarker(point, kind, iconUrl, rotation) {
    if (!rideMap || !point) return null;
    var el = markerElement(kind, iconUrl);
    if (rotation != null) el.style.setProperty("--marker-heading", rotation + "deg");
    if (mapProvider === "mapbox" && window.mapboxgl) return new mapboxgl.Marker({ element: el, anchor: "center", rotationAlignment: "map" }).setLngLat([point.lng, point.lat]).addTo(rideMap);
    if (window.L) return L.marker([point.lat, point.lng], { icon: L.divIcon({ className: "drop-leaflet-marker", html: el.outerHTML, iconSize: [42, 42], iconAnchor: [21, 21] }) }).addTo(rideMap);
    return null;
  }
  function moveMapMarker(marker, point, rotation) {
    if (!marker || !point) return;
    if (typeof marker.setLngLat === "function") marker.setLngLat([point.lng, point.lat]);
    else if (typeof marker.setLatLng === "function") marker.setLatLng([point.lat, point.lng]);
    if (rotation != null && marker.getElement) marker.getElement().style.setProperty("--marker-heading", rotation + "deg");
  }
  function removeMapMarker(marker) {
    if (!marker) return;
    if (typeof marker.remove === "function") marker.remove();
    else if (rideMap && typeof rideMap.removeLayer === "function") rideMap.removeLayer(marker);
  }
  // ---------- Nearby cars on the map (while choosing a ride) ----------
  var carMarkers = {}, carsBusy = false, carsOff = false;
  function bearing(a, b) {
    var r = Math.PI / 180, y = Math.sin((b.lng - a.lng) * r) * Math.cos(b.lat * r);
    var x = Math.cos(a.lat * r) * Math.sin(b.lat * r) - Math.sin(a.lat * r) * Math.cos(b.lat * r) * Math.cos((b.lng - a.lng) * r);
    return (Math.atan2(y, x) / r + 360) % 360;
  }
  function clearCars() { Object.keys(carMarkers).forEach(function (k) { if (carMarkers[k].raf) cancelAnimationFrame(carMarkers[k].raf); removeMapMarker(carMarkers[k].marker); }); carMarkers = {}; }
  function glideCar(c, to, rot) {
    if (c.raf) cancelAnimationFrame(c.raf);
    var from = c.at, t0 = performance.now(), ms = 4000;
    (function step(now) {
      var f = Math.min(1, (now - t0) / ms);
      c.at = { lat: from.lat + (to.lat - from.lat) * f, lng: from.lng + (to.lng - from.lng) * f };
      moveMapMarker(c.marker, c.at, rot);
      c.raf = f < 1 ? requestAnimationFrame(step) : 0;
    })(t0);
  }
  function showCars(list) {
    var seen = {};
    list.forEach(function (d) {
      var to = { lat: Number(d.lat), lng: Number(d.lng) };
      if (!Number.isFinite(to.lat) || !Number.isFinite(to.lng)) return;
      seen[d.id] = true;
      var c = carMarkers[d.id];
      if (c) {
        var moved = Math.abs(c.at.lat - to.lat) + Math.abs(c.at.lng - to.lng) > 0.00002;
        var rot = d.heading != null ? d.heading : (moved ? bearing(c.at, to) : c.rot);
        c.rot = rot; if (moved || d.heading != null) glideCar(c, to, rot);
      } else {
        var icon = mapConfig && mapConfig.vehicle_icons && mapConfig.vehicle_icons[d.map_icon];
        var m = createMapMarker(to, "car", icon, d.heading != null ? d.heading : 0);
        if (m) carMarkers[d.id] = { marker: m, at: to, rot: d.heading != null ? d.heading : 0, raf: 0 };
      }
    });
    Object.keys(carMarkers).forEach(function (k) { if (!seen[k]) { if (carMarkers[k].raf) cancelAnimationFrame(carMarkers[k].raf); removeMapMarker(carMarkers[k].marker); delete carMarkers[k]; } });
  }
  // ---------- The "Nearby area" ring while Finding your driver is showing ----------
  var searchRing = null, searchRingKey = "", searchRingFitted = null;
  function ringPolygon(c, meters, n) {
    var pts = [], R = 6378137, d = meters / R, lat = c.lat * Math.PI / 180;
    for (var i = 0; i <= n; i++) {
      var a = 2 * Math.PI * i / n;
      pts.push([c.lng + (d * Math.sin(a) / Math.cos(lat)) * 180 / Math.PI, c.lat + (d * Math.cos(a)) * 180 / Math.PI]);
    }
    return pts;
  }
  function clearSearchRing() {
    if (!searchRing) { searchRingKey = ""; return; }
    try {
      if (searchRing === "mapbox") { ["searchRingFill", "searchRingLine"].forEach(function (id) { if (rideMap.getLayer(id)) rideMap.removeLayer(id); }); if (rideMap.getSource("searchRing")) rideMap.removeSource("searchRing"); }
      else if (rideMap && rideMap.removeLayer) rideMap.removeLayer(searchRing);
    } catch (e) { /* the map may already be gone */ }
    searchRing = null; searchRingKey = "";
  }
  function drawSearchRing(center, meters, tripId) {
    if (!rideMap || !center || !(meters >= 200)) return;
    var key = center.lat.toFixed(5) + "," + center.lng.toFixed(5) + "," + Math.round(meters);
    if (key === searchRingKey) return;
    clearSearchRing(); searchRingKey = key;
    var poly = ringPolygon(center, meters, 72);
    if (mapProvider === "mapbox" && window.mapboxgl) {
      var add = function () {
        if (rideMap.getSource("searchRing")) return;
        rideMap.addSource("searchRing", { type: "geojson", data: { type: "Feature", geometry: { type: "Polygon", coordinates: [poly] } } });
        rideMap.addLayer({ id: "searchRingFill", type: "fill", source: "searchRing", paint: { "fill-color": "#e8470f", "fill-opacity": 0.1 } });
        rideMap.addLayer({ id: "searchRingLine", type: "line", source: "searchRing", paint: { "line-color": "#e8470f", "line-width": 2, "line-dasharray": [2, 2] } });
      };
      if (rideMap.isStyleLoaded()) add(); else rideMap.once("load", add);
      searchRing = "mapbox";
      if (searchRingFitted !== tripId) { searchRingFitted = tripId; var b = new mapboxgl.LngLatBounds(); poly.forEach(function (p) { b.extend(p); }); rideMap.fitBounds(b, { padding: 40, duration: 600 }); }
    } else if (window.L) {
      searchRing = L.circle([center.lat, center.lng], { radius: meters, color: "#e8470f", weight: 2, dashArray: "6 6", fillColor: "#e8470f", fillOpacity: 0.1, interactive: false }).addTo(rideMap);
      if (searchRingFitted !== tripId) { searchRingFitted = tripId; rideMap.fitBounds(searchRing.getBounds(), { padding: [40, 40] }); }
    }
  }
  function pollCars() {
    if (carsBusy || carsOff) return;
    // Cars show while planning, choosing and while "Finding your driver" is on screen; once a driver accepts they go.
    var searching = activeTrip && activeTrip.status === "searching" && activeTrip.pickup && activeTrip.pickup.lat != null;
    if (!searching) clearSearchRing();
    if ((activeTrip && !searching) || !rideMap || (!searching && !pickupPoint) || document.visibilityState !== "visible") { if (activeTrip && !searching) clearCars(); return; }
    carsBusy = true;
    var from = searching ? { lat: Number(activeTrip.pickup.lat), lng: Number(activeTrip.pickup.lng) } : pickupPoint;
    var sid = searching ? (activeTrip.service && activeTrip.service.id) : (selectedRideType && selectedRideType.id);
    var q = "?lat=" + from.lat + "&lng=" + from.lng + (sid ? "&service_id=" + sid : "");
    api("/ride/nearby-drivers" + q).then(function (r) {
      carsBusy = false;
      var b = r.body || {};
      if (!r.ok) return;
      if (b.enabled === false) { carsOff = true; clearCars(); clearSearchRing(); setTimeout(function () { carsOff = false; }, 120000); return; }
      if (searching) drawSearchRing(from, Number(b.radius_m) || 5000, activeTrip.id);
      showCars(b.drivers || []);
    }).catch(function () { carsBusy = false; });
  }
  setInterval(pollCars, 5000);

  function setPoint(which, latlng) {
    var p = { lat: Number(latlng.lat), lng: Number(latlng.lng) };
    if (!Number.isFinite(p.lat) || !Number.isFinite(p.lng)) return;
    if (which === "pickup") {
      pickupPoint = p;
      if (pickupMarker) moveMapMarker(pickupMarker, p); else pickupMarker = createMapMarker(p, "pickup");
      setTimeout(pollCars, 400);
    } else if (which === "dropoff") {
      dropoffPoint = p;
      if (dropoffMarker) moveMapMarker(dropoffMarker, p); else dropoffMarker = createMapMarker(p, "dropoff");
    } else if (String(which).indexOf("stop:") === 0) {
      var index = Number(String(which).split(":")[1]), stop = routeStops[index];
      if (!stop) return;
      stop.point = p;
      if (stop.marker) moveMapMarker(stop.marker, p); else stop.marker = createMapMarker(p, "stop");
      renderRouteStops();
    }
    updateSelectedCoords();
    fitRoute();
    invalidateRideQuote();
  }
  function fitRoute() {
    // Show the whole trip as soon as there are two points.
    fitTo([pickupPoint].concat(routeStops.map(function (st) { return st.point; })).concat([dropoffPoint]).filter(Boolean));
  }
  function fitTo(pts) {
    if (!rideMap || pts.length < 2) return;
    try {
      if (mapProvider === "mapbox" && window.mapboxgl) {
        var b = new mapboxgl.LngLatBounds();
        pts.forEach(function (q) { b.extend([q.lng, q.lat]); });
        rideMap.fitBounds(b, { padding: 70, maxZoom: 16, duration: 600 });
      } else if (window.L && rideMap.fitBounds) {
        rideMap.fitBounds(L.latLngBounds(pts.map(function (q) { return [q.lat, q.lng]; })), { padding: [50, 50], maxZoom: 16 });
      }
    } catch (_) {}
  }
  var PIN_LABEL = "Pinned on map";
  function mapPick(which, latlng) {
    if (activeTrip) return;
    var stop = String(which).indexOf("stop:") === 0 ? routeStops[Number(String(which).split(":")[1])] : null;
    if (stop && !stop.address) stop.address = PIN_LABEL;
    setPoint(which, latlng);
    // A tap has no street name; show a clear label so the field is never empty (typing replaces it).
    var input = which === "pickup" ? $("pickupAddress") : which === "dropoff" ? $("dropoffAddress") : null;
    if (input && !input.dataset.selectedAddress) { input.value = PIN_LABEL; }
    if (which === "pickup" && !dropoffPoint) selectMapTarget("dropoff");
    updateMapHint();
  }
  function selectMapTarget(which) {
    var radio = document.querySelector('input[name="mapTarget"][value="' + which + '"]');
    if (radio) radio.checked = true;
  }
  function updateMapHint() {
    if (activeTrip) { $("mapHint").hidden = true; return; }
    var t = document.querySelector('input[name="mapTarget"]:checked');
    var v = t ? t.value : "pickup";
    var label = v === "pickup" ? "your pickup" : v === "dropoff" ? "your destination" : "Stop " + (Number(v.split(":")[1]) + 1);
    $("mapHint").textContent = "Tap the map to set " + label;
    $("mapHint").hidden = !!(pickupPoint && dropoffPoint && v.indexOf("stop:") < 0 && document.activeElement && document.activeElement.tagName !== "INPUT");
  }
  function setMapView(point, zoom) {
    if (!rideMap) return;
    if (mapProvider === "mapbox" && rideMap.flyTo) rideMap.flyTo({ center: [point.lng, point.lat], zoom: zoom || 15, essential: true });
    else if (rideMap.setView) rideMap.setView([point.lat, point.lng], zoom || 15);
  }
  function watchPassengerLocation() {
    if (!navigator.geolocation || passengerWatchId !== null) return;
    passengerWatchId = navigator.geolocation.watchPosition(function (pos) {
      var p = { lat: pos.coords.latitude, lng: pos.coords.longitude }, heading = Number.isFinite(pos.coords.heading) ? pos.coords.heading : null;
      if (!passengerMarker) passengerMarker = createMapMarker(p, "passenger", null, heading);
      else moveMapMarker(passengerMarker, p, heading);
    }, function () {}, { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 });
  }
  function initRideMap() {
    if (rideMap || !$("rideMap")) return;
    fetch("/api/map-config", { credentials: "same-origin" }).then(readJson).then(function (cfg) {
      mapConfig = cfg || {}; mapProvider = mapConfig.provider || "osm";
      if (mapProvider === "mapbox") {
        if (!window.mapboxgl || !mapConfig.mapbox_public_token || !mapConfig.mapbox_style_uri) throw new Error("Mapbox is active in DROP Admin, but its web map assets or public configuration are unavailable.");
        mapboxgl.accessToken = mapConfig.mapbox_public_token;
        rideMap = new mapboxgl.Map({ container: "rideMap", style: mapConfig.mapbox_style_uri, center: [-7.4951, 9.0579], zoom: 12, attributionControl: true });
        rideMap.addControl(new mapboxgl.NavigationControl(), "top-right");
        rideMap.on("click", function (e) { var target = document.querySelector('input[name="mapTarget"]:checked'); mapPick(target ? target.value : "pickup", { lat: e.lngLat.lat, lng: e.lngLat.lng }); });
      } else if (mapProvider === "osm" || mapProvider === "auto") {
        if (!window.L) throw new Error("The OpenStreetMap web map library could not be loaded.");
        rideMap = L.map("rideMap").setView([9.0579, 7.4951], 12);
        L.tileLayer(mapConfig.osm_tile_url || "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: mapConfig.attribution || "© OpenStreetMap contributors" }).addTo(rideMap);
        rideMap.on("click", function (e) { var target = document.querySelector('input[name="mapTarget"]:checked'); mapPick(target ? target.value : "pickup", e.latlng); });
      } else throw new Error("The backend-selected map provider (" + mapProvider + ") is not configured for browser rendering. Configure its public web key before using it on web.");
      watchPassengerLocation();
      autoLocatePickup();
      setTimeout(function () { if (rideMap && rideMap.resize) rideMap.resize(); else if (rideMap && rideMap.invalidateSize) rideMap.invalidateSize(); }, 150);
    }).catch(function (err) { setPassengerMessage(err.message || "Could not load the map configuration.", "err"); });
  }
  function autoLocatePickup() {
    if (pickupPoint || !navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(function (pos) {
      if (pickupPoint) return;
      var ll = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      setPoint("pickup", ll);
      $("pickupAddress").value = "My current location";
      selectMapTarget("dropoff"); updateMapHint(); $("dropoffAddress").focus({ preventScroll: true });
      if (rideMap) setMapView(ll, 15);
    }, function () {}, { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 });
  }
  $("pickupAddress").addEventListener("focus", function () { selectMapTarget("pickup"); updateMapHint(); this.select(); });
  $("dropoffAddress").addEventListener("focus", function () { selectMapTarget("dropoff"); updateMapHint(); this.select(); });
  attachAddressAutocomplete($("pickupAddress"), "pickup");
  attachAddressAutocomplete($("dropoffAddress"), "dropoff");
  var activeAppScreen = "home";
  function activateAppScreen(screen) {
    var allowed = ["home", "trips", "wallet", "profile", "help", "driver-application"];
    if (allowed.indexOf(screen) < 0) screen = "home";
    activeAppScreen = screen;
    var driverMode = currentUser && currentUser.active_mode === "driver";
    var dashboard = driverMode ? $("driverDashboard") : $("passengerDashboard");
    if (!dashboard) return;
    dashboard.querySelectorAll("[data-screen-panel]").forEach(function (panel) {
      panel.hidden = panel.getAttribute("data-screen-panel") !== screen;
    });
    $("appNavigation").hidden = false;
    if ($("backToProfile")) $("backToProfile").addEventListener("click", function () { activateAppScreen("profile"); });
  $("appNavigation").querySelectorAll("[data-screen]").forEach(function (button) {
      var selected = button.getAttribute("data-screen") === screen;
      button.classList.toggle("active", selected);
      button.setAttribute("aria-current", selected ? "page" : "false");
    });
    $("appModeLabel").textContent = driverMode ? "Driver app" : "Passenger app";
    if (screen === "wallet") {
      if (driverMode) {
        renderDriverEarnings();
      } else {
        renderPassengerWallet();
      }
    }
    if (screen === "driver-application") {
      if (isDriver(currentUser)) showDriverApp(currentUser);
      else activateAppScreen("home");
    } else {
      $("driverApp").hidden = true;
    }
    if (screen === "profile") {
      if (driverMode) { renderDriverVehicle(); renderDriverPrefs(); renderDriverBank(); renderDriverDocs(); }
      var target = driverMode ? $("driverProfileContent") : $("passengerProfileContent");
      target.innerHTML = "";
      var photoBox = document.createElement("div");
      photoBox.className = "profile-photo-editor";
      photoBox.style.display = "flex";
      photoBox.style.alignItems = "center";
      photoBox.style.gap = "14px";
      photoBox.style.marginBottom = "20px";
      var avatar = document.createElement("img");
      avatar.alt = "Profile photo";
      avatar.width = 88; avatar.height = 88;
      avatar.style.borderRadius = "50%"; avatar.style.objectFit = "cover";
      avatar.style.background = "#eee";
      if (currentUser.profile_image) avatar.src = currentUser.profile_image;
      else avatar.style.display = "none";
      var photoActions = document.createElement("div");
      var photoLabel = el("strong", null, "Profile photo");
      var photoHint = el("p", "muted small", "JPG, PNG or WebP · maximum 5 MB");
      var photoInput = document.createElement("input");
      photoInput.type = "file"; photoInput.accept = "image/jpeg,image/png,image/webp";
      photoInput.setAttribute("aria-label", "Choose profile photo");
      var photoMsg = el("p", "msg", "");
      var removePhoto = document.createElement("button");
      removePhoto.type = "button"; removePhoto.className = "ghost"; removePhoto.textContent = "Remove photo";
      removePhoto.hidden = !currentUser.profile_image;
      photoInput.addEventListener("change", function () {
        var file = photoInput.files && photoInput.files[0];
        if (!file) return;
        if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size > 5 * 1024 * 1024) {
          photoMsg.textContent = "Choose a JPG, PNG or WebP image no larger than 5 MB.";
          photoInput.value = ""; return;
        }
        photoMsg.textContent = "Uploading…";
        fetch("/api/profile/photo", { method: "PUT", credentials: "same-origin",
          headers: { "Content-Type": file.type, [CSRF_HEADER]: csrfToken || "" }, body: file
        }).then(readJson).then(function (body) {
          if (!body || body.status !== true || !body.profile_image) throw new Error(body && body.message || "Upload failed.");
          currentUser.profile_image = body.profile_image;
          avatar.style.display = "block"; avatar.src = body.profile_image;
          removePhoto.hidden = false; photoMsg.textContent = "Photo saved.";
        }).catch(function (err) { photoMsg.textContent = err.message || "Could not upload photo."; });
      });
      removePhoto.addEventListener("click", function () {
        if (!window.confirm("Remove your profile photo?")) return;
        photoMsg.textContent = "Removing…";
        fetch("/api/profile/photo", { method: "DELETE", credentials: "same-origin",
          headers: { "Content-Type": "application/json", [CSRF_HEADER]: csrfToken || "" }, body: "{}"
        }).then(readJson).then(function (body) {
          if (!body || body.status !== true) throw new Error(body && body.message || "Could not remove photo.");
          currentUser.profile_image = null; avatar.removeAttribute("src");
          removePhoto.hidden = true; photoMsg.textContent = "Photo removed.";
        }).catch(function (err) { photoMsg.textContent = err.message || "Could not remove photo."; });
      });
      photoActions.append(photoLabel, photoHint, photoInput, removePhoto, photoMsg);
      photoBox.append(avatar, photoActions); target.appendChild(photoBox);
      var fields = [["Name", currentUser.display_name || [currentUser.first_name,currentUser.last_name].filter(Boolean).join(" ")],["Email",currentUser.email],["Phone", [currentUser.country_code,currentUser.contact_number].filter(Boolean).join(" ")],["Username",currentUser.username]];
      fields.forEach(function (field) {
        if (!field[1]) return;
        var row = document.createElement("div"); row.className = "profile-field";
        var label = document.createElement("span"); label.className = "muted small"; label.textContent = field[0];
        var value = document.createElement("strong"); value.textContent = field[1];
        row.append(label,value); target.appendChild(row);
      });
      if (!driverMode) { renderEditName(target); renderSavedPlacesSection(target); }
      if (isDriver(currentUser)) {
        var applicationLink = document.createElement("button");
        applicationLink.type = "button";
        applicationLink.className = "ghost driver-application-link";
        applicationLink.textContent = "Manage driver application";
        applicationLink.addEventListener("click", function () { activateAppScreen("driver-application"); });
        target.appendChild(applicationLink);
      }
    } else if (screen !== "driver-application") {
      $("driverApp").hidden = true;
    }
    if (screen === "trips") {
      if (driverMode) loadDriverHistory();
      else loadPassengerData();
    }
    try { history.replaceState(null, "", "#"+screen); } catch (_) {}
  }
  $("appNavigation").querySelectorAll("[data-screen]").forEach(function (button) {
    button.addEventListener("click", function () { activateAppScreen(button.getAttribute("data-screen")); });
  });
  window.addEventListener("popstate", function () {
    var screen = (window.location.hash || "#home").slice(1);
    activateAppScreen(screen);
  });

  function showWorkspaces(user) {
    var driverRole = isDriver(user);
    var approved = driverRole && user.driver_status === "approved" && user.status === "active";
    $("passengerDashboard").hidden = user.active_mode === "driver";
    $("driverDashboard").hidden = !(user.active_mode === "driver" && approved);
    $("appNavigation").hidden = false;
    if (user.active_mode !== "driver") {
      if (driverPollTimer) clearInterval(driverPollTimer);
      driverPollTimer = null;
      initRideMap();
      loadRouteStopSettings();
      loadSavedPlaces();
      loadPassengerData();
      if (!passengerPollTimer) passengerPollTimer = setInterval(loadCurrentRide, tripPollMs);
    } else {
      if (passengerPollTimer) clearInterval(passengerPollTimer);
      passengerPollTimer = null;
      if (approved) {
        loadDriverData();
        if (!driverPollTimer) driverPollTimer = setInterval(loadDriverRequests, 6000);
      }
    }
    activateAppScreen((window.location.hash || "#home").slice(1));
  }
  // ===== Live trip (stage 2): tracking, pickup code, cancel, rate, receipt =====
  var activeTrip = null, tripPollMs = 12000, tripMarkers = [], tripFitKey = "";
  var TRIP_COPY = {
    searching: ["Finding your driver…", "Hang tight. We are matching you with a nearby driver."],
    accepted: ["Your driver is on the way", "Share the pickup code when you meet."],
    arrived: ["Your driver has arrived", "Give the pickup code to your driver to start."],
    in_progress: ["Heading to your destination", "Sit back and enjoy the ride."]
  };
  function ratedIds() { try { return JSON.parse(localStorage.getItem("drop_rated_rides") || "[]"); } catch (_) { return []; } }
  function markRated(id) { try { var a = ratedIds(); if (a.indexOf(id) < 0) a.push(id); localStorage.setItem("drop_rated_rides", JSON.stringify(a.slice(-50))); } catch (_) {} }
  function setPassengerPoll(ms) {
    if (!passengerPollTimer || ms === tripPollMs) return;
    clearInterval(passengerPollTimer); tripPollMs = ms;
    passengerPollTimer = setInterval(loadCurrentRide, ms);
  }
  function setTripMessage(text, kind) { setMsg($("tripMsg"), text, kind); }
  var sheetCleanup = null, sheetLocked = false;
  function openTripSheet(build) {
    if (sheetCleanup) { var cu = sheetCleanup; sheetCleanup = null; cu(); }
    var host = $("tripSheetBody"); clear(host); build(host);
    $("tripSheet").hidden = false; document.body.classList.add("sheet-open");
    var f = host.querySelector("button:not([disabled]),textarea"); if (f) f.focus();
  }
  function closeTripSheet() { if (sheetCleanup) { var cu = sheetCleanup; sheetCleanup = null; cu(); } sheetLocked = false; $("tripSheet").hidden = true; document.body.classList.remove("sheet-open"); }
  function sheetTitle(text) { var h = el("h2", "pax-title", text); h.id = "tripSheetTitle"; return h; }
  $("tripSheet").addEventListener("click", function (e) { if (e.target === $("tripSheet") && !sheetLocked) closeTripSheet(); });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && !$("tripSheet").hidden && !sheetLocked) closeTripSheet(); });

  function etaText(trip) {
    var e = trip.eta; if (!e || !Number.isFinite(Number(e.minutes))) return "";
    var m = Number(e.minutes);
    var t = m <= 0 ? "Arriving now" : m + " min " + (e.target === "pickup" ? "away" : "to destination");
    return t + (e.stale ? " · location updating" : "");
  }
  function initials(name) { return String(name || "?").split(/\s+/).filter(Boolean).slice(0, 2).map(function (w) { return w[0].toUpperCase(); }).join("") || "?"; }
  function routeRow(kind, text, extra) {
    var row = el("div", "trip-stop trip-stop-" + kind);
    row.append(el("span", "pax-dot pax-dot-" + (kind === "pickup" ? "pickup" : "dropoff")), el("span", "trip-stop-text", text));
    if (extra) row.append(el("span", "trip-stop-state", extra));
    return row;
  }
  // "N drivers viewing": overlapping profile photos (two, then +N), a count and a live marker. Photos only, never names.
  function viewingCard(v) {
    var n = Math.max(0, Math.round(Number(v.count))), photos = Array.isArray(v.photos) ? v.photos : [];
    var card = el("div", "trip-viewing"), faces = el("div", "trip-faces");
    var shown = n > 3 ? 2 : Math.min(n, 3);
    for (var i = 0; i < shown; i++) {
      var face = el("span", "trip-face trip-face-" + (i % 3));
      if (photos[i]) {
        var img = el("img", ""); img.src = photos[i]; img.alt = "";
        img.onerror = function (ev) { ev.target.remove(); };
        face.append(img);
      }
      faces.append(face);
    }
    if (n > 3) faces.append(el("span", "trip-face trip-face-more", "+" + (n - 2)));
    var text = el("div", "trip-viewing-text");
    var head = el("div", "trip-viewing-head");
    if (n > 0) head.append(el("span", "trip-viewing-n", String(n)));
    head.append(el("span", "", n === 0 ? "Waiting for drivers" : n === 1 ? "driver viewing" : "drivers viewing"));
    text.append(head, el("span", "muted small", n === 0 ? "No driver has opened your request yet" : "They can see your trip"));
    card.append(faces, text, el("span", "trip-live", "Live"));
    card.setAttribute("role", "status");
    return card;
  }
  function renderTrip(trip) {
    var body = $("tripBody"); clear(body);
    var st = String(trip.status), copy = TRIP_COPY[st] || [String(st).replace(/_/g, " "), ""];
    body.append(el("h2", "pax-title", copy[0]));
    var sub = etaText(trip) || copy[1];
    if (sub) body.append(el("p", "trip-sub", sub));
    if (st === "searching") body.append(el("div", "trip-pulse"));
    if (st === "searching" && trip.viewers && Number.isFinite(Number(trip.viewers.count))) body.append(viewingCard(trip.viewers));
    if (trip.driver) {
      var d = trip.driver, card = el("div", "trip-driver"), av;
      if (d.profile_image) { av = el("img", "trip-avatar"); av.src = d.profile_image; av.alt = ""; av.onerror = function () { var f = el("span", "trip-avatar trip-avatar-i", initials(d.name)); av.replaceWith(f); }; }
      else av = el("span", "trip-avatar trip-avatar-i", initials(d.name));
      var info = el("div", "trip-driver-info"), v = d.vehicle || {};
      info.append(el("strong", "", d.name || "Your driver"), el("span", "muted small", [v.colour, v.make, v.model].filter(Boolean).join(" ")));
      card.append(av, info);
      if (v.plate) card.append(el("span", "trip-plate", v.plate));
      body.append(card);
      if (LIVE_STATUSES.indexOf(st) >= 0) { var acts = tripActions(trip); if (acts) body.append(acts); }
    }
    var pc = trip.pickup_code;
    if (pc && (st === "accepted" || st === "arrived")) {
      var box = el("div", "trip-code");
      if (pc.verified) box.append(el("p", "trip-code-ok", "✓ Pickup code confirmed"));
      else if (pc.code) {
        box.append(el("p", "trip-code-label", "Your pickup code"));
        var digits = el("div", "trip-code-digits"); digits.setAttribute("aria-label", "Pickup code " + String(pc.code).split("").join(" "));
        String(pc.code).split("").forEach(function (ch) { digits.append(el("span", "", ch)); });
        box.append(digits, el("p", "muted small", "Only share it with your driver."));
      }
      if (box.firstChild) body.append(box);
    }
    var route = el("div", "trip-route");
    route.append(routeRow("pickup", trip.pickup && trip.pickup.address || "Pickup"));
    (trip.stops || []).forEach(function (s) { route.append(routeRow("stop", s.address || "Stop", s.status && s.status !== "pending" ? String(s.status).replace(/_/g, " ") : "")); });
    route.append(routeRow("dropoff", trip.dropoff && trip.dropoff.address || "Destination"));
    body.append(route);
    var fare = el("div", "trip-fare");
    fare.append(el("span", "", (trip.service && trip.service.name || "Ride") + " · " + String(trip.payment_method || "cash")), el("strong", "", money(trip.fare, trip.currency)));
    body.append(fare);
    var safe = el("button", "ghost trip-safety", "Safety & share trip"); safe.type = "button"; safe.addEventListener("click", openSafetyCenter); body.append(safe);
    if (["searching", "accepted", "arrived"].indexOf(st) >= 0) {
      var cancel = el("button", "ghost trip-cancel", "Cancel ride"); cancel.type = "button";
      cancel.addEventListener("click", confirmCancel); body.append(cancel);
    }
  }
  // Reason picker shared by the passenger and driver cancel flows. Radio buttons, an optional note for "Other",
  // and an optional fee line. onConfirm gets {code, note}; the confirm button stays off until a reason is picked.
  function cancelPicker(opts) {
    var box = el("div", "cancel-picker");
    if (opts.feeNote) { var fn = el("p", "cancel-fee", opts.feeNote); fn.setAttribute("role", "note"); box.appendChild(fn); }
    var picked = null, note = null;
    var go = el("button", "primary", opts.confirmLabel); go.type = "button";
    var reasons = opts.reasons || [];
    go.disabled = reasons.length > 0;
    if (reasons.length) {
      var fs = el("fieldset", "cancel-reasons"); var lg = el("legend", "", "Why are you cancelling?"); fs.appendChild(lg);
      reasons.forEach(function (r) {
        var lab = el("label", "cancel-reason"); var inp = document.createElement("input"); inp.type = "radio"; inp.name = "cancelReason"; inp.value = r.code;
        inp.addEventListener("change", function () {
          picked = r.code; go.disabled = false;
          if (r.code === "other" && !note) { note = document.createElement("textarea"); note.maxLength = 200; note.rows = 2; note.placeholder = "Add a short note (optional)"; note.setAttribute("aria-label", "Note"); fs.appendChild(note); }
          else if (r.code !== "other" && note) { note.remove(); note = null; }
        });
        lab.append(inp, document.createTextNode(" " + r.label)); fs.appendChild(lab);
      });
      box.appendChild(fs);
    }
    var row = el("div", "sheet-actions");
    var keep = el("button", "ghost", opts.keepLabel); keep.type = "button"; keep.addEventListener("click", opts.onKeep);
    go.addEventListener("click", function () { go.disabled = true; opts.onConfirm({ code: picked, note: note ? note.value.trim() : "" }, go); });
    row.append(keep, go); box.appendChild(row);
    return box;
  }
  function feeLine(info, currency) {
    var fee = Number(info && info.fee || 0); if (!(fee > 0)) return "";
    var amt = money(fee, (info && info.currency) || currency);
    if (info.fee_applies_now) return "A cancellation fee of " + amt + " applies if you cancel now.";
    var left = Number(info.free_seconds_left || 0);
    if (left > 0) return "Free to cancel for another " + Math.floor(left / 60) + ":" + String(left % 60).padStart(2, "0") + ". After that a fee of " + amt + " applies.";
    return "";
  }
  function confirmCancel() {
    var trip = activeTrip; if (!trip) return;
    // Ask the server for the exact fee and the reasons; if that fails the passenger can still cancel.
    api("/ride/cancel-info").then(function (r) { return (r.body && r.body.status === true) ? r.body : {}; }, function () { return {}; }).then(function (info) {
      openTripSheet(function (h) {
        h.append(sheetTitle("Cancel this ride?"));
        h.append(el("p", "muted", trip.status === "searching" ? "We will stop looking for a driver. It is free." : "Your driver is on the way."));
        h.append(cancelPicker({
          reasons: info.reasons, feeNote: feeLine(info, trip.currency), keepLabel: "Keep ride", confirmLabel: "Yes, cancel", onKeep: closeTripSheet,
          onConfirm: function (choice, go) {
            api("/ride/cancel", { method: "POST", body: JSON.stringify({ reason_code: choice.code || undefined, note: choice.note || undefined }) }).then(function (r) {
              if (!r.body || r.body.status !== true) throw new Error(r.body && r.body.message || "Could not cancel this ride.");
              closeTripSheet();
              var fee = Number(r.body.cancellation_fee || 0);
              setPassengerMessage(r.body.fee_under_review ? "Ride cancelled. We are reviewing whether a cancellation fee applies and will not charge you until then." : fee > 0 ? "Ride cancelled. A fee of " + money(fee, trip.currency) + " was charged." : "Ride cancelled.", "ok");
              loadCurrentRide(); loadHistory();
            }).catch(function (e) { go.disabled = false; closeTripSheet(); setTripMessage(e.message, "err"); });
          }
        }));
      });
    });
  }
  function clearTripMarkers() { tripMarkers.forEach(removeMapMarker); tripMarkers = []; }
  function drawTripMap(trip) {
    if (!rideMap) return;
    if (trip.status !== "searching") clearCars();
    var pts = [];
    if (!pickupMarker && trip.pickup && trip.pickup.lat != null) { var a = createMapMarker({ lat: Number(trip.pickup.lat), lng: Number(trip.pickup.lng) }, "pickup"); if (a) tripMarkers.push(a); }
    if (!dropoffMarker && trip.dropoff && trip.dropoff.lat != null) { var b = createMapMarker({ lat: Number(trip.dropoff.lat), lng: Number(trip.dropoff.lng) }, "dropoff"); if (b) tripMarkers.push(b); }
    if (trip.pickup && trip.pickup.lat != null) pts.push({ lat: Number(trip.pickup.lat), lng: Number(trip.pickup.lng) });
    if (trip.dropoff && trip.dropoff.lat != null) pts.push({ lat: Number(trip.dropoff.lat), lng: Number(trip.dropoff.lng) });
    var loc = trip.driver && trip.driver.location;
    if (loc && Number.isFinite(Number(loc.lat)) && Number.isFinite(Number(loc.lng))) {
      var ll = { lat: Number(loc.lat), lng: Number(loc.lng) }, icon = mapConfig && mapConfig.vehicle_icons && trip.service && mapConfig.vehicle_icons[trip.service.map_icon];
      if (driverMarker) moveMapMarker(driverMarker, ll); else driverMarker = createMapMarker(ll, "driver", icon);
      pts.push(ll);
    } else if (driverMarker) { removeMapMarker(driverMarker); driverMarker = null; }
    var key = trip.id + ":" + trip.status;
    if (key !== tripFitKey) { tripFitKey = key; fitTo(pts.filter(function (p) { return Number.isFinite(p.lat) && Number.isFinite(p.lng); })); }
  }
  function resetBooking() {
    try {
      clearAddressPoint("pickup"); clearAddressPoint("dropoff");
      routeStops.forEach(function (s) { if (s.marker) removeMapMarker(s.marker); });
      routeStops.length = 0; renderRouteStops();
      $("pickupAddress").value = ""; $("dropoffAddress").value = ""; $("pickupAddress").dataset.selectedAddress = ""; $("dropoffAddress").dataset.selectedAddress = "";
      $("fareOptions").innerHTML = ""; $("paxSummary").hidden = true; $("requestRideWrap").hidden = true;
      selectMapTarget("pickup"); updateMapHint();
    } catch (_) {}
  }
  function tripEnded(prev) {
    chatUnread = 0; chatEnabled = true; callInfo.can_call = false; pollTick = 0;
    clearTripMarkers(); if (driverMarker) { removeMapMarker(driverMarker); driverMarker = null; } tripFitKey = "";
    resetBooking(); loadHistory(); loadScheduled();
    api("/ride/history").then(function (r) {
      var rows = r.body && r.body.data || [], t = rows.filter(function (x) { return Number(x.id) === Number(prev.id); })[0];
      if (!t) return;
      if (t.status === "completed") watchCash(t);
      if (t.status === "completed") { if (ratedIds().indexOf(Number(t.id)) < 0) showRating(Number(t.id), t); else showReceipt(Number(t.id)); }
      else setPassengerMessage("Your trip was " + t.status + ".", "err");
    }).catch(function () {});
  }
  var cashWatch = null;
  /** After a cash trip: a notice over the page says "Pay your driver" and flips to "Cash paid" when the driver confirms. */
  function watchCash(t) {
    if (cashWatch) { clearInterval(cashWatch.timer); if (cashWatch.node) cashWatch.node.remove(); cashWatch = null; }
    if (!t.cash || !t.cash.state || t.cash.state === "not_cash") return;
    var amount = money(t.cash_due != null ? t.cash_due : t.fare, t.currency);
    var node = el("div", "cash-toast"); node.setAttribute("role", "status"); node.setAttribute("aria-live", "polite");
    document.body.appendChild(node);
    var state = { node: node, timer: null, ticks: 0 };
    cashWatch = state;
    var drawWaiting = function () {
      node.className = "cash-toast waiting"; node.textContent = "";
      var text = el("div", "cash-toast-text"); text.append(el("strong", "", "Pay your driver " + amount + " in cash"), el("span", "", "This updates when your driver confirms they have received it."));
      var x = el("button", "cash-x", "\u00d7"); x.type = "button"; x.setAttribute("aria-label", "Hide"); x.addEventListener("click", function () { clearInterval(state.timer); node.remove(); });
      node.append(text, x);
    };
    var drawPaid = function () {
      clearInterval(state.timer);
      node.className = "cash-toast paid"; node.textContent = "";
      var text = el("div", "cash-toast-text"); text.append(el("strong", "", "Cash paid"), el("span", "", amount + " confirmed by your driver. Thank you!"));
      var x = el("button", "cash-x", "\u00d7"); x.type = "button"; x.setAttribute("aria-label", "Close"); x.addEventListener("click", function () { node.remove(); });
      node.append(cashBurst(), text, x);
      setTimeout(function () { if (node.parentNode) node.remove(); }, 9000);
    };
    if (t.cash && t.cash.state === "collected") { drawPaid(); return; }
    drawWaiting();
    state.timer = setInterval(function () {
      if (!node.parentNode || ++state.ticks > 600) { clearInterval(state.timer); return; }
      api("/ride/" + t.id + "/payment").then(function (r) {
        var c = r.body && r.body.data && r.body.data.cash;
        if (c && c.state === "collected") drawPaid();
      }).catch(function () {});
    }, 3000);
  }
  function showRating(rideId, info) {
    openTripSheet(function (h) {
      var chosen = 0;
      h.append(sheetTitle("How was your ride?"));
      var who = info && info.driver && info.driver.name; if (who) h.append(el("p", "muted", "Rate your trip with " + who + "."));
      var stars = el("div", "rate-stars"); stars.setAttribute("role", "radiogroup"); stars.setAttribute("aria-label", "Rating");
      var btns = [1, 2, 3, 4, 5].map(function (n) {
        var b = el("button", "rate-star", "★"); b.type = "button"; b.setAttribute("role", "radio"); b.setAttribute("aria-checked", "false"); b.setAttribute("aria-label", n + (n === 1 ? " star" : " stars"));
        b.addEventListener("click", function () { chosen = n; btns.forEach(function (x, i) { x.classList.toggle("on", i < n); x.setAttribute("aria-checked", String(i + 1 === n)); }); send.disabled = false; });
        stars.append(b); return b;
      });
      var comment = el("textarea", "rate-comment"); comment.maxLength = 500; comment.rows = 3; comment.placeholder = "Add a comment (optional)"; comment.setAttribute("aria-label", "Comment");
      var msg = el("p", "msg"); msg.setAttribute("aria-live", "polite");
      var row = el("div", "sheet-actions");
      var skip = el("button", "ghost", "Skip"); skip.type = "button"; skip.addEventListener("click", function () { markRated(rideId); showReceipt(rideId); });
      var send = el("button", "primary", "Submit"); send.type = "button"; send.disabled = true;
      send.addEventListener("click", function () {
        send.disabled = true;
        api("/ride/rating", { method: "POST", body: JSON.stringify({ ride_request_id: rideId, rating: chosen, comment: comment.value.trim() }) }).then(function (r) {
          if (!r.body || r.body.status !== true) throw new Error(r.body && r.body.message || "Could not send your rating.");
          markRated(rideId); showReceipt(rideId);
        }).catch(function (e) { send.disabled = false; setMsg(msg, e.message, "err"); });
      });
      row.append(skip, send); h.append(stars, comment, msg, row);
    });
  }
  function showReceipt(rideId) {
    api("/ride/" + rideId + "/receipt").then(function (r) {
      if (!r.body || r.body.status !== true) throw new Error(r.body && r.body.message || "No receipt for this trip yet.");
      var x = r.body.data, cur = x.currency;
      openTripSheet(function (h) {
        h.append(sheetTitle("Trip receipt"));
        h.append(el("p", "muted small", (x.number || "") + (x.issued_at ? " · " + new Date(x.issued_at).toLocaleString() : "")));
        var route = el("div", "trip-route"); route.append(routeRow("pickup", x.pickup || "Pickup"), routeRow("dropoff", x.dropoff || "Destination")); h.append(route);
        var lines = el("div", "receipt-lines");
        (x.lines || []).forEach(function (l) { var row = el("div", "receipt-line"); row.append(el("span", "", l.label), el("span", "", money(l.amount, cur))); lines.append(row); });
        var tot = el("div", "receipt-line receipt-total"); tot.append(el("strong", "", "Total"), el("strong", "", money(x.total, cur))); lines.append(tot);
        h.append(lines);
        if (x.paid_with) h.append(el("p", "muted small", "Paid with " + x.paid_with));
        if (x.driver) h.append(el("p", "muted small", "Driver: " + x.driver.name + (x.driver.vehicle ? " · " + x.driver.vehicle : "") + (x.driver.plate ? " · " + x.driver.plate : "")));
        var row = el("div", "sheet-actions");
        if (x.driver && ratedIds().indexOf(Number(rideId)) < 0) { var rate = el("button", "ghost", "Rate this trip"); rate.type = "button"; rate.addEventListener("click", function () { showRating(Number(rideId), { driver: x.driver }); }); row.append(rate); }
        var done = el("button", "primary", "Done"); done.type = "button"; done.addEventListener("click", closeTripSheet); row.append(done); h.append(row);
      });
    }).catch(function (e) { setPassengerMessage(e.message, "err"); });
  }
  // ===== Safety Center (stage 3): SOS, trip sharing, safety tips =====
  var LIVE_STATUSES = ["accepted", "arrived", "in_progress"];
  function getPosition() {
    return new Promise(function (resolve) {
      if (!navigator.geolocation) return resolve(null);
      navigator.geolocation.getCurrentPosition(function (p) { resolve({ lat: p.coords.latitude, lng: p.coords.longitude }); }, function () { resolve(null); }, { enableHighAccuracy: true, timeout: 7000, maximumAge: 20000 });
    });
  }
  function openSafetyCenter() {
    openTripSheet(function (h) {
      h.append(sheetTitle("Safety Center"));
      h.append(el("p", "muted", "Help is one tap away, on a trip or off it."));
      var sos = el("button", "safety-sos", "Emergency SOS"); sos.type = "button";
      sos.addEventListener("click", confirmSos); h.append(sos);
      h.append(el("p", "muted small", "Sends your location and trip details to the DROP safety team. If you are in immediate danger, also call your local emergency number (112 in Nigeria)."));
      var share = el("section", "safety-share"); share.append(el("h3", "safety-h", "Share my trip"));
      var live = activeTrip && LIVE_STATUSES.indexOf(String(activeTrip.status)) >= 0;
      if (!live) share.append(el("p", "muted small", "Available once a driver is on the way. Friends and family can follow the trip on a live map."));
      else {
        var go = el("button", "ghost", "Create a share link"); go.type = "button";
        var out = el("div", "safety-share-out"); var msg = el("p", "msg"); msg.setAttribute("aria-live", "polite");
        go.addEventListener("click", function () {
          go.disabled = true;
          api("/ride/share", { method: "POST", body: "{}" }).then(function (r) {
            if (r.status !== 200 || !r.body || !r.body.url) throw new Error(r.body && r.body.message || "Could not create a share link.");
            go.hidden = true; renderShareOut(out, r.body, msg);
          }).catch(function (e) { go.disabled = false; setMsg(msg, e.message, "err"); });
        });
        share.append(go, out, msg);
      }
      h.append(share);
      var tips = el("section", "safety-tips"); tips.append(el("h3", "safety-h", "Ride safely"));
      var ul = el("ul", "safety-list");
      ["Check the plate, car and driver photo before you get in.", "Ask your driver to say your name, and share the pickup code only with your driver.", "Share your trip with someone you trust.", "Sit in the back and keep your seat belt on."].forEach(function (t) { ul.append(el("li", "", t)); });
      tips.append(ul); h.append(tips);
      var close = el("button", "primary", "Close"); close.type = "button"; close.addEventListener("click", closeTripSheet); h.append(close);
    });
  }
  function renderShareOut(out, data, msg) {
    clear(out);
    var input = el("input", "safety-link"); input.type = "text"; input.readOnly = true; input.value = data.url; input.setAttribute("aria-label", "Share link");
    var row = el("div", "sheet-actions");
    var copy = el("button", "ghost", "Copy link"); copy.type = "button";
    copy.addEventListener("click", function () {
      var done = function () { setMsg(msg, "Link copied.", "ok"); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(data.url).then(done, function () { input.select(); setMsg(msg, "Press copy on your keyboard to copy the link.", "ok"); });
      else { input.select(); setMsg(msg, "Press copy on your keyboard to copy the link.", "ok"); }
    });
    row.append(copy);
    if (navigator.share) { var sh = el("button", "primary", "Share…"); sh.type = "button"; sh.addEventListener("click", function () { navigator.share({ text: data.message, url: data.url }).catch(function () {}); }); row.append(sh); }
    var stop = el("button", "ghost safety-stop", "Stop sharing"); stop.type = "button";
    stop.addEventListener("click", function () {
      stop.disabled = true;
      api("/ride/share/stop", { method: "POST", body: "{}" }).then(function (r) {
        if (r.status !== 200) throw new Error(r.body && r.body.message || "Could not stop sharing.");
        clear(out); setMsg(msg, "Sharing stopped. The link no longer works.", "ok");
      }).catch(function (e) { stop.disabled = false; setMsg(msg, e.message, "err"); });
    });
    out.append(input, row, stop);
  }
  function confirmSos() {
    openTripSheet(function (h) {
      h.append(sheetTitle("Send an emergency alert?"));
      h.append(el("p", "muted", "The DROP safety team will see your location and trip details and act on it straight away."));
      var note = el("textarea", "rate-comment"); note.maxLength = 500; note.rows = 2; note.placeholder = "What is happening? (optional)"; note.setAttribute("aria-label", "What is happening");
      var msg = el("p", "msg"); msg.setAttribute("aria-live", "polite");
      var row = el("div", "sheet-actions");
      var back = el("button", "ghost", "Not now"); back.type = "button"; back.addEventListener("click", closeTripSheet);
      var send = el("button", "safety-sos safety-sos-go", "Send SOS"); send.type = "button";
      send.addEventListener("click", function () {
        send.disabled = true; setMsg(msg, "Getting your location…", "ok");
        getPosition().then(function (pos) {
          var body = { message: note.value.trim() };
          if (activeTrip) body.ride_request_id = activeTrip.id;
          if (pos) { body.latitude = pos.lat; body.longitude = pos.lng; }
          return api("/sos/alert", { method: "POST", body: JSON.stringify(body) }).then(function (r) {
            if (!r.body || r.body.status !== true) throw new Error(r.body && r.body.message || "We could not send your alert. Call your local emergency number.");
            openTripSheet(function (h2) {
              h2.append(sheetTitle("Alert sent"));
              h2.append(el("p", "", r.body.message || "Your alert has been sent. Help is being arranged."));
              h2.append(el("p", "muted small", pos ? "Your location was shared." : "Your location could not be read, so none was shared. Tell the team where you are if they contact you."));
              h2.append(el("p", "muted small", "If you are in immediate danger, call your local emergency number (112 in Nigeria)."));
              var ok = el("button", "primary", "Done"); ok.type = "button"; ok.addEventListener("click", closeTripSheet); h2.append(ok);
            });
          });
        }).catch(function (e) { send.disabled = false; setMsg(msg, e.message, "err"); });
      });
      row.append(back, send); h.append(note, msg, row);
    });
  }
  $("openSafety").addEventListener("click", openSafetyCenter);
  // ===== Wallet and account (stage 4): wallet, add money, edit name, saved places =====
  var savedPlaces = [];
  function loadSavedPlaces() {
    return api("/places/saved").then(function (r) {
      if (r.status === 200 && r.body && Array.isArray(r.body.data)) savedPlaces = r.body.data;
      renderSavedChips(); return savedPlaces;
    }).catch(function () { return savedPlaces; });
  }
  function renderSavedChips() {
    var box = $("savedPlaces"); if (!box) return;
    clear(box); box.hidden = !savedPlaces.length;
    savedPlaces.forEach(function (p) {
      var b = el("button", "saved-chip", p.label || "Saved"); b.type = "button"; b.title = p.address;
      b.addEventListener("click", function () { useSavedPlace(p); }); box.append(b);
    });
  }
  function useSavedPlace(p) {
    if (activeTrip) return;
    var which = pickupPoint ? "dropoff" : "pickup"; // a saved place is usually the destination; it fills pickup only while pickup is empty
    var input = which === "pickup" ? $("pickupAddress") : $("dropoffAddress");
    input.value = p.address; input.dataset.selectedAddress = p.address;
    setPoint(which, { lat: Number(p.lat), lng: Number(p.lng) });
    if (rideMap) setMapView({ lat: Number(p.lat), lng: Number(p.lng) }, 15);
    if (which === "pickup" && !dropoffPoint) selectMapTarget("dropoff");
    updateMapHint();
  }
  /** A small place search in the shared sheet. Calls onPick({address, lat, lng}). */
  function pickPlaceSheet(title, onPick) {
    openTripSheet(function (h) {
      h.append(sheetTitle(title));
      var input = el("input", "place-search-input"); input.type = "text"; input.placeholder = "Search for a place or address"; input.setAttribute("aria-label", "Search for a place"); input.autocomplete = "off";
      var list = el("div", "place-search-list"); var msg = el("p", "msg"); msg.setAttribute("aria-live", "polite");
      var cancel = el("button", "ghost", "Cancel"); cancel.type = "button"; cancel.addEventListener("click", closeTripSheet);
      var timer = null, serial = 0;
      input.addEventListener("input", function () {
        var q = input.value.trim(); clear(list); setMsg(msg, "", "");
        if (timer) clearTimeout(timer); if (q.length < 3) return;
        var n = ++serial;
        timer = setTimeout(function () {
          api("/places/search?q=" + encodeURIComponent(q)).then(function (r) {
            if (n !== serial) return;
            var hits = r.body && r.body.data || []; clear(list);
            if (!hits.length) { setMsg(msg, "No matching places. Try a nearby landmark.", "err"); return; }
            hits.slice(0, 8).forEach(function (hit) {
              var b = el("button", "address-suggestion"); b.type = "button";
              b.append(el("strong", "", placeTitle(hit)), el("small", "", hit.subtitle || ""));
              b.addEventListener("click", function () { onPick({ address: [hit.title, hit.subtitle].filter(Boolean).join(", "), lat: Number(hit.lat), lng: Number(hit.lng) }); });
              list.append(b);
            });
          }).catch(function () { setMsg(msg, "Search is unavailable. Try again.", "err"); });
        }, 350);
      });
      h.append(input, list, msg, cancel); input.focus();
    });
  }
  function renderSavedPlacesSection(host) {
    var sec = el("section", "acct-section"); sec.append(el("h3", "safety-h", "Saved places"));
    var list = el("div", "saved-list"), msg = el("p", "msg"); msg.setAttribute("aria-live", "polite");
    function paint() {
      clear(list);
      ["home", "work"].forEach(function (kind) {
        var p = savedPlaces.filter(function (x) { return x.kind === kind; })[0];
        list.append(placeRow(kind === "home" ? "Home" : "Work", p, function () { setKind(kind); }, p && function () { remove(p); }));
      });
      savedPlaces.filter(function (x) { return x.kind === "other"; }).forEach(function (p) { list.append(placeRow(p.label, p, null, function () { remove(p); })); });
      var others = savedPlaces.filter(function (x) { return x.kind === "other"; }).length;
      if (others < 10) { var add = el("button", "ghost", "+ Add another place"); add.type = "button"; add.addEventListener("click", addOther); list.append(add); }
    }
    function placeRow(label, p, onSet, onRemove) {
      var row = el("div", "saved-row"), info = el("div", "saved-info");
      info.append(el("strong", "", label), el("span", "muted small", p ? p.address : "Not set"));
      row.append(info);
      if (onSet) { var b = el("button", "ghost", p ? "Change" : "Set"); b.type = "button"; b.addEventListener("click", onSet); row.append(b); }
      if (onRemove) { var d = el("button", "ghost", "Remove"); d.type = "button"; d.addEventListener("click", onRemove); row.append(d); }
      return row;
    }
    function save(req) {
      return req.then(function (r) {
        if (r.status !== 200) throw new Error(r.body && (r.body.message || r.body.errors && Object.values(r.body.errors)[0]) || "Could not save this place.");
        closeTripSheet(); return loadSavedPlaces().then(paint);
      }).catch(function (e) { setMsg(msg, String(e.message || e), "err"); closeTripSheet(); });
    }
    function setKind(kind) { pickPlaceSheet(kind === "home" ? "Set your home" : "Set your work", function (pl) { save(api("/places/saved/" + kind, { method: "PUT", body: JSON.stringify(pl) })); }); }
    function addOther() {
      pickPlaceSheet("Add a place", function (pl) {
        var name = window.prompt("Name this place", pl.address.split(",")[0].slice(0, 40)); if (name === null) { closeTripSheet(); return; }
        pl.label = name.trim().slice(0, 40); save(api("/places/saved", { method: "POST", body: JSON.stringify(pl) }));
      });
    }
    function remove(p) { api("/places/saved/" + p.id, { method: "DELETE" }).then(function () { return loadSavedPlaces().then(paint); }).catch(function () { setMsg(msg, "Could not remove this place.", "err"); }); }
    sec.append(list, msg); host.append(sec);
    loadSavedPlaces().then(paint); paint();
  }
  function renderEditName(host) {
    var sec = el("section", "acct-section"); sec.append(el("h3", "safety-h", "Your name"));
    var f = el("input", "acct-input"); f.type = "text"; f.maxLength = 100; f.value = currentUser.first_name || ""; f.placeholder = "First name"; f.setAttribute("aria-label", "First name"); f.autocomplete = "given-name";
    var l = el("input", "acct-input"); l.type = "text"; l.maxLength = 100; l.value = currentUser.last_name || ""; l.placeholder = "Last name"; l.setAttribute("aria-label", "Last name"); l.autocomplete = "family-name";
    var msg = el("p", "msg"); msg.setAttribute("aria-live", "polite");
    var save = el("button", "primary", "Save name"); save.type = "button";
    save.addEventListener("click", function () {
      if (!f.value.trim() || !l.value.trim()) { setMsg(msg, "Enter your first and last name.", "err"); return; }
      save.disabled = true;
      api("/update-profile", { method: "POST", body: JSON.stringify({ first_name: f.value.trim(), last_name: l.value.trim() }) }).then(function (r) {
        if (r.status !== 200 || !r.body || !r.body.data) throw new Error(r.body && (r.body.message || r.body.errors && Object.values(r.body.errors)[0]) || "Could not save your name.");
        currentUser.first_name = f.value.trim(); currentUser.last_name = l.value.trim(); currentUser.display_name = r.body.data.display_name || (f.value.trim() + " " + l.value.trim());
        setMsg(msg, "Name saved.", "ok");
      }).catch(function (e) { setMsg(msg, String(e.message || e), "err"); }).finally(function () { save.disabled = false; });
    });
    sec.append(f, l, save, msg); host.append(sec);
  }
  var TXN_LABEL = { topup: "Wallet top-up", ride_payment: "Ride payment", refund: "Refund", adjustment: "Adjustment", transfer_in: "Money received", transfer_out: "Money sent", withdrawal: "Withdrawal", commission: "Commission", ride_earning: "Ride earning", legacy_import: "Earlier balance" };
  function renderPassengerWallet() {
    var pw = $("passengerWalletContent"); pw.textContent = "Loading…";
    var cur = { code: "NGN" }, listBox = el("div", "history-list"), more = null;
    function rows(list) {
      list.forEach(function (x) {
        var credit = x.type === "credit", item = el("article", "history-item wallet-txn");
        var left = el("div", "wallet-txn-info");
        left.append(el("strong", "", x.description || TXN_LABEL[x.transaction_type] || String(x.transaction_type || "Transaction").replace(/_/g, " ")), el("span", "muted small", x.created_at ? new Date(x.created_at).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : ""));
        item.append(left, el("span", "wallet-amount " + (credit ? "credit" : "debit"), (credit ? "+" : "−") + money(x.amount, cur)));
        listBox.append(item);
      });
    }
    function page(n) {
      return api("/wallet-list?per_page=15&page=" + n).then(function (r) {
        if (r.status !== 200 || !r.body) throw new Error("Could not load your wallet. Try again.");
        var b = r.body; cur = { code: b.wallet_balance && b.wallet_balance.currency || "NGN" };
        if (n === 1) {
          clear(pw);
          var card = el("div", "wallet-card");
          card.append(el("p", "muted", "Wallet balance"), el("p", "wallet-balance", money(b.wallet_balance && b.wallet_balance.total_amount, cur)));
          var add = el("button", "primary", "Add money"); add.type = "button"; add.addEventListener("click", showAddMoney); card.append(add);
          pw.append(card, el("h3", "safety-h", "Activity"), listBox);
        }
        if (!(b.data || []).length && n === 1) listBox.append(el("p", "muted", "No wallet transactions yet."));
        rows(b.data || []);
        if (more) { more.remove(); more = null; }
        var pg = b.pagination || {};
        if (Number(pg.currentPage) < Number(pg.totalPages)) {
          more = el("button", "ghost wallet-more", "Load more"); more.type = "button"; more.addEventListener("click", function () { more.disabled = true; page(n + 1).catch(function () { more.disabled = false; }); });
          pw.append(more);
        }
      });
    }
    page(1).catch(function (e) { pw.textContent = e.message || "Could not load your wallet. Try again."; });
  }
  function showAddMoney() {
    openTripSheet(function (h) {
      h.append(sheetTitle("Add money"));
      var body = el("div", "addmoney-body"); body.append(el("p", "muted", "Getting your account number…"));
      var done = el("button", "primary", "Done"); done.type = "button"; done.addEventListener("click", closeTripSheet);
      h.append(body, done);
      api("/wallet/virtual-account").then(function (r) {
        if (r.status !== 200 || !r.body || !r.body.data) throw new Error(r.body && r.body.message || "Bank transfer top-up is not available right now.");
        var a = r.body.data; clear(body);
        body.append(el("p", "muted", "Transfer any amount from your bank app to this account. Your wallet is credited automatically, usually within a minute."));
        [["Bank", a.bank_name], ["Account number", a.account_number], ["Account name", a.account_name]].forEach(function (f) {
          var row = el("div", "receipt-line"); row.append(el("span", "muted", f[0]), el("strong", "", f[1] || ""));
          if (f[0] === "Account number") { var c = el("button", "ghost addmoney-copy", "Copy"); c.type = "button"; c.addEventListener("click", function () { if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(String(a.account_number)).then(function () { c.textContent = "Copied"; }, function () {}); }); row.append(c); }
          body.append(row);
        });
      }).catch(function (e) { clear(body); body.append(el("p", "msg err", e.message)); });
    });
  }
  // ===== Schedule a ride (stage 5): When picker, upcoming rides list, cancel =====
  var whenLater = false, schedSettings = null, scheduledCount = 0;
  var pad2 = function (n) { return String(n).padStart(2, "0"); };
  function localStr(d) { return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()) + "T" + pad2(d.getHours()) + ":" + pad2(d.getMinutes()); }
  function scheduledIso() {
    if (!whenLater) return null;
    var v = $("whenInput").value; if (!v) return null;
    var d = new Date(v); return isNaN(d.getTime()) ? null : d.toISOString();
  }
  function whenText(iso) { return new Date(iso).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }); }
  function applySchedSettings(s) { schedSettings = s || null; $("whenRow").hidden = !(s && s.enabled) || !!activeTrip; if (whenLater && !(s && s.enabled)) setWhen(false); }
  function setWhen(later) {
    whenLater = !!later;
    $("whenNow").classList.toggle("on", !later); $("whenNow").setAttribute("aria-checked", String(!later));
    $("whenLater").classList.toggle("on", later); $("whenLater").setAttribute("aria-checked", String(later));
    $("whenPickerWrap").hidden = !later;
    var input = $("whenInput"), note = $("whenNote");
    if (later) {
      var s = schedSettings || { min_notice_minutes: 30, max_days_ahead: 7 }, now = Date.now();
      input.min = localStr(new Date(now + (s.min_notice_minutes + 1) * 60000));
      input.max = localStr(new Date(now + s.max_days_ahead * 86400000));
      if (!input.value) { var d = new Date(now + Math.max(s.min_notice_minutes + 30, 60) * 60000); d.setMinutes(Math.ceil(d.getMinutes() / 5) * 5, 0, 0); input.value = localStr(d); }
      note.textContent = "Book at least " + s.min_notice_minutes + " min ahead, up to " + s.max_days_ahead + " day(s). Fare is priced for that time and paid at the end of the ride.";
    } else { input.value = ""; note.textContent = ""; }
    invalidateRideQuote();
  }
  function loadScheduled() {
    return api("/ride/scheduled").then(function (r) {
      if (r.status !== 200 || !r.body) return;
      applySchedSettings(r.body.settings);
      var rows = r.body.data || [], host = $("scheduledRides"), link = $("schedLink");
      scheduledCount = rows.length; link.hidden = !rows.length || !!activeTrip; link.textContent = rows.length + (rows.length === 1 ? " scheduled ride" : " scheduled rides") + " · view";
      clear(host); host.hidden = !rows.length; if (!rows.length) return;
      host.append(el("h3", "", "Upcoming rides"));
      rows.forEach(function (t) {
        var item = el("article", "history-item sched-item"), head = el("div", "history-head");
        head.append(el("strong", "", whenText(t.scheduled_at)), el("span", "history-badge " + (t.driver_claimed ? "history-completed" : ""), t.driver_claimed ? "Driver assigned" : "Looking for a driver"));
        var row = el("div", "sched-row"); row.append(el("span", "history-fare", (t.service && t.service.name ? t.service.name + " · " : "") + money(t.fare, t.currency)));
        var cancel = el("button", "ghost", "Cancel"); cancel.type = "button"; cancel.addEventListener("click", function () { confirmCancelScheduled(t); }); row.append(cancel);
        item.append(head, el("p", "", (t.pickup && t.pickup.address || "Pickup") + " → " + (t.dropoff && t.dropoff.address || "Destination")), row);
        host.append(item);
      });
    }).catch(function () {});
  }
  function confirmCancelScheduled(t) {
    openTripSheet(function (h) {
      h.append(sheetTitle("Cancel this scheduled ride?"));
      h.append(el("p", "muted", whenText(t.scheduled_at) + ". It has not started, so there is no charge."));
      var msg = el("p", "msg"); msg.setAttribute("aria-live", "polite");
      var row = el("div", "sheet-actions");
      var keep = el("button", "ghost", "Keep ride"); keep.type = "button"; keep.addEventListener("click", closeTripSheet);
      var go = el("button", "primary", "Yes, cancel"); go.type = "button";
      go.addEventListener("click", function () {
        go.disabled = true;
        api("/ride/scheduled/" + t.id + "/cancel", { method: "POST", body: "{}" }).then(function (r) {
          if (r.status !== 200 || !r.body || r.body.status === false) throw new Error(r.body && r.body.message || "Could not cancel this ride.");
          closeTripSheet(); setPassengerMessage("Scheduled ride cancelled.", "ok"); loadScheduled();
        }).catch(function (e) { go.disabled = false; setMsg(msg, e.message, "err"); });
      });
      row.append(keep, go); h.append(msg, row);
    });
  }
  $("whenNow").addEventListener("click", function () { if (whenLater) setWhen(false); });
  $("whenLater").addEventListener("click", function () { if (!whenLater) setWhen(true); });
  $("whenInput").addEventListener("change", function () { invalidateRideQuote(); });
  $("schedLink").addEventListener("click", function () { activateAppScreen("trips"); });
  // ===== Chat and call with the driver (stage 6) =====
  var chatUnread = 0, chatEnabled = true, callInfo = { can_call: false }, pollTick = 0, extrasBusy = false, incomingShown = 0, activeConn = null;
  var SDKS = {
    livekit: { url: "https://cdn.jsdelivr.net/npm/livekit-client@2.9.9/dist/livekit-client.umd.js", integrity: "sha384-RjBgsPF9bbl5Ic/cgmgY3iT/xyv6lmWflh97fxWh+PrhxUuphm1ADENeoDNx7KZm", g: "LivekitClient" },
    agora: { url: "https://cdn.jsdelivr.net/npm/agora-rtc-sdk-ng@4.23.4/AgoraRTC_N-production.js", integrity: "sha384-6FtBMebaaZXlGlWhXzo2bbQulZgxWQdXXwcq8LYeKn/nHi661pYCqFCPYR8zF2nP", g: "AgoraRTC" }
  };
  function updateChatBadge() {
    document.querySelectorAll(".trip-chat-badge").forEach(function (b) { b.textContent = chatUnread > 99 ? "99+" : String(chatUnread); b.hidden = chatUnread < 1; });
  }
  function tripActions(trip) {
    var row = el("div", "trip-actions");
    if (chatEnabled) {
      var m = el("button", "ghost trip-act", "Message"); m.type = "button";
      var badge = el("span", "trip-chat-badge", String(chatUnread)); badge.hidden = chatUnread < 1; m.append(badge);
      m.addEventListener("click", function () { openChat(trip); }); row.append(m);
    }
    if (callInfo.can_call) { var c = el("button", "ghost trip-act", "Call"); c.type = "button"; c.addEventListener("click", function () { startCall(trip); }); row.append(c); }
    return row.childNodes.length ? row : null;
  }
  function pollTripExtras(trip) {
    if (extrasBusy || !trip.driver || LIVE_STATUSES.indexOf(String(trip.status)) < 0) return;
    extrasBusy = true; pollTick++;
    var jobs = [];
    if (!$("tripSheet").hidden && $("tripSheetBody").querySelector(".chat-list")) { /* the open chat polls itself */ }
    else jobs.push(api("/ride/" + trip.id + "/chat?limit=1").then(function (r) {
      var d = r.status === 200 && r.body && r.body.data; if (!d) return;
      var want = !!d.enabled, n = Number(d.unread || 0);
      if (want !== chatEnabled || n !== chatUnread) { chatEnabled = want; chatUnread = n; if (activeTrip && activeTrip.id === trip.id) { renderTrip(activeTrip); } }
    }));
    if (pollTick % 2 === 1) jobs.push(api("/ride/" + trip.id + "/call/status").then(function (r) {
      var d = r.status === 200 && r.body && r.body.data; if (!d) return;
      var can = !!d.can_call; if (can !== callInfo.can_call) { callInfo.can_call = can; if (activeTrip && activeTrip.id === trip.id) renderTrip(activeTrip); }
    }));
    if (callInfo.can_call && !activeConn && !incomingShown) jobs.push(api("/calls/incoming").then(function (r) {
      var d = r.status === 200 && r.body && r.body.data; if (d && d.id && d.status === "ringing" && !activeConn && !incomingShown) showIncomingCall(d);
    }));
    jobs.push(api("/ride/extras/pending").then(function (r) { if (r.status === 200 && r.body && r.body.status) renderPaxExtras(r.body); }));
    Promise.all(jobs.map(function (p) { return p.catch(function () {}); })).then(function () { extrasBusy = false; });
  }
  function clock(sec) { sec = Math.max(0, Math.round(Number(sec) || 0)); return Math.floor(sec / 60) + ":" + pad2(sec % 60); }

  // ---- Chat ----
  function openChat(trip) {
    var name = trip.driver && trip.driver.name || "your driver", last = 0, seen = {}, alive = true, timer = null, audio = null;
    openTripSheet(function (h) {
      h.append(sheetTitle("Chat with " + name));
      var list = el("div", "chat-list"); list.setAttribute("aria-live", "polite");
      var note = el("p", "muted small chat-note");
      var form = el("div", "chat-form");
      var ta = el("textarea", "chat-input"); ta.rows = 1; ta.maxLength = 1000; ta.placeholder = "Message"; ta.setAttribute("aria-label", "Message");
      var send = el("button", "primary", "Send"); send.type = "button";
      form.append(ta, send);
      var close = el("button", "ghost chat-close", "Close"); close.type = "button"; close.addEventListener("click", closeTripSheet);
      h.append(list, note, form, close);
      function bubble(m) {
        var b = el("div", "chat-msg " + (m.mine ? "mine" : "theirs"));
        if (m.kind === "voice") {
          var p = el("button", "chat-voice", "▶ Voice message" + (m.seconds != null ? " · " + clock(m.seconds) : "")); p.type = "button";
          p.addEventListener("click", function () {
            if (audio) { audio.pause(); audio = null; }
            api("/ride/" + trip.id + "/chat/messages/" + m.id + "/audio-url").then(function (r) {
              if (!r.body || !r.body.data || !r.body.data.url) throw new Error("x");
              audio = new Audio(r.body.data.url); return audio.play();
            }).catch(function () { setMsg(msgEl, "Could not play this voice message.", "err"); });
          });
          b.append(p);
        } else b.append(el("span", "chat-text", m.body || ""));
        b.append(el("span", "chat-time", new Date(m.created_at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })));
        return b;
      }
      var msgEl = el("p", "msg"); note.after(msgEl);
      function paint(msgs) {
        var stick = list.scrollHeight - list.scrollTop - list.clientHeight < 60 || !list.childNodes.length;
        msgs.forEach(function (m) {
          if (seen[m.id]) return; seen[m.id] = 1; last = Math.max(last, m.id);
          var pend = list.querySelector('[data-cid="' + m.client_id + '"]'); if (pend) pend.remove();
          list.append(bubble(m));
        });
        if (stick) list.scrollTop = list.scrollHeight;
      }
      function poll() {
        api("/ride/" + trip.id + "/chat" + (last ? "?after=" + last : "?limit=50")).then(function (r) {
          var d = alive && r.status === 200 && r.body && r.body.data; if (!d) return;
          chatEnabled = !!d.enabled; chatUnread = 0;
          var fresh = (d.messages || []).some(function (m) { return !seen[m.id]; });
          paint(d.messages || []);
          if (fresh || !last) api("/ride/" + trip.id + "/chat/read", { method: "POST", body: "{}" }).catch(function () {});
          note.textContent = !d.enabled ? "Chat is switched off right now." : d.can_send ? "" : "This chat is closed. Messages can be sent only while the trip is open.";
          ta.disabled = !d.can_send; send.disabled = !d.can_send;
          if (!list.childNodes.length && d.can_send) note.textContent = "Say hello. Never share your pickup code in a message.";
        }).catch(function () {});
      }
      function doSend() {
        var body = ta.value.trim(); if (!body) return;
        var cid = "w" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
        var pend = bubble({ mine: true, kind: "text", body: body, created_at: new Date().toISOString() }); pend.dataset.cid = cid; pend.classList.add("pending"); list.append(pend); list.scrollTop = list.scrollHeight;
        ta.value = ""; setMsg(msgEl, "", "");
        api("/ride/" + trip.id + "/chat/messages", { method: "POST", body: JSON.stringify({ client_id: cid, body: body }) }).then(function (r) {
          if ((r.status !== 201 && r.status !== 200) || !r.body || !r.body.data) throw new Error(r.body && r.body.message || "Message not sent.");
          paint([r.body.data]);
        }).catch(function (e) { pend.classList.add("failed"); ta.value = body; setMsg(msgEl, String(e.message || e), "err"); });
      }
      send.addEventListener("click", doSend);
      ta.addEventListener("keydown", function (e) { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); doSend(); } });
      poll(); timer = setInterval(poll, 4000);
      sheetCleanup = function () { alive = false; clearInterval(timer); if (audio) { audio.pause(); audio = null; } };
      updateChatBadge();
    });
  }

  // ---- Calls (LiveKit or Agora, whichever the admin set up) ----
  function loadSdk(provider) {
    return new Promise(function (resolve, reject) {
      var s = SDKS[provider]; if (!s) return reject(new Error("Calling is not supported in this browser."));
      if (window[s.g]) return resolve(window[s.g]);
      var tag = document.createElement("script"); tag.src = s.url; tag.integrity = s.integrity; tag.crossOrigin = "anonymous";
      tag.onload = function () { window[s.g] ? resolve(window[s.g]) : reject(new Error("Could not load the calling component.")); };
      tag.onerror = function () { reject(new Error("Could not load the calling component. Check your connection.")); };
      document.head.append(tag);
    });
  }
  function connectCall(join) {
    return loadSdk(join.provider).then(function (sdk) {
      if (join.provider === "livekit") {
        var room = new sdk.Room();
        room.on(sdk.RoomEvent.TrackSubscribed, function (track) { if (track.kind === "audio") { var a = track.attach(); a.style.display = "none"; document.body.appendChild(a); } });
        room.on(sdk.RoomEvent.TrackUnsubscribed, function (track) { track.detach().forEach(function (x) { x.remove(); }); });
        return room.connect(join.url, join.token).then(function () { return room.localParticipant.setMicrophoneEnabled(true); })
          .then(function () { return { leave: function () { try { room.disconnect(); } catch (_) {} } }; })
          .catch(function (e) { try { room.disconnect(); } catch (_) {} throw e; });
      }
      var client = sdk.createClient({ mode: "rtc", codec: "vp8" }), mic = null;
      client.on("user-published", function (user, type) { client.subscribe(user, type).then(function () { if (type === "audio" && user.audioTrack) user.audioTrack.play(); }); });
      var leave = function () { try { if (mic) { mic.stop(); mic.close(); } client.leave(); } catch (_) {} };
      return client.join(join.app_id, join.room, join.token, join.uid).then(function () { return sdk.createMicrophoneAudioTrack(); })
        .then(function (t) { mic = t; return client.publish([t]); }).then(function () { return { leave: leave }; })
        .catch(function (e) { leave(); throw e; });
    });
  }
  var CALL_END = { ended: "Call ended", declined: "Call declined", cancelled: "Call cancelled", missed: "No answer", failed: "Call could not connect", expired: "No answer" };
  function runCall(call, join, peer, role) {
    var done = false, poll = null, tick = null, answeredAt = null, conn = null;
    openTripSheet(function (h) {
      sheetLocked = true;
      h.append(sheetTitle(peer));
      var status = el("p", "call-status", role === "caller" ? "Calling…" : "Connecting…"); status.setAttribute("aria-live", "polite");
      var action = el("button", "safety-sos call-end", role === "caller" ? "Cancel call" : "End call"); action.type = "button";
      h.append(status, action);
      function finish(text) {
        if (done) return; done = true; clearInterval(poll); clearInterval(tick);
        if (conn) conn.leave(); activeConn = null; sheetLocked = false; sheetCleanup = null;
        status.textContent = text; action.className = "primary"; action.textContent = "Close"; action.disabled = false;
        action.onclick = closeTripSheet;
      }
      var ringing = true;
      action.addEventListener("click", function () {
        if (done) return; action.disabled = true;
        api("/call/" + call.id + "/" + (ringing && role === "caller" ? "cancel" : "end"), { method: "POST", body: "{}" }).finally(function () { finish(ringing && role === "caller" ? "Call cancelled" : "Call ended"); });
      });
      activeConn = { leave: function () { if (conn) conn.leave(); } };
      connectCall(join).then(function (c) { if (done) { c.leave(); return; } conn = c; activeConn = c; }).catch(function (e) {
        api("/call/" + call.id + "/failed", { method: "POST", body: "{}" }).catch(function () {});
        var denied = e && (e.name === "NotAllowedError" || /permission|denied|NotAllowed/i.test(String(e.message || e)));
        finish(denied ? "Allow microphone access in your browser to make calls." : String(e && e.message || "Call could not connect."));
      });
      function check() {
        api("/call/" + call.id).then(function (r) {
          var d = r.status === 200 && r.body && r.body.data; if (!d || done) return;
          if (d.status === "active") {
            ringing = false; action.textContent = "End call"; action.disabled = false;
            if (!answeredAt) { answeredAt = d.answered_at ? new Date(d.answered_at).getTime() : Date.now(); tick = setInterval(function () { status.textContent = "Connected · " + clock((Date.now() - answeredAt) / 1000); }, 1000); }
          } else if (d.status !== "ringing") finish(CALL_END[d.status] || "Call ended");
        }).catch(function () {});
      }
      if (role === "callee") { ringing = false; }
      poll = setInterval(check, 2000);
      sheetCleanup = function () { if (!done) { api("/call/" + call.id + "/end", { method: "POST", body: "{}" }).catch(function () {}); finish("Call ended"); } };
    });
  }
  function startCall(trip) {
    setTripMessage("Starting your call…", "ok");
    api("/ride/" + trip.id + "/call", { method: "POST", body: "{}" }).then(function (r) {
      if (r.status !== 200 || !r.body || !r.body.data || !r.body.data.join) throw new Error(r.body && r.body.message || "Could not start the call.");
      setTripMessage("", ""); runCall(r.body.data.call, r.body.data.join, r.body.data.peer && r.body.data.peer.name || (trip.driver && trip.driver.name) || "Your driver", "caller");
    }).catch(function (e) { setTripMessage(String(e.message || e), "err"); });
  }
  function showIncomingCall(call) {
    incomingShown = call.id;
    var timer = null;
    openTripSheet(function (h) {
      sheetLocked = true;
      var who = call.caller_name || "Your driver";
      h.append(sheetTitle(who + " is calling"));
      var msg = el("p", "msg"); msg.setAttribute("aria-live", "polite");
      var row = el("div", "sheet-actions");
      var no = el("button", "ghost", "Decline"); no.type = "button";
      var yes = el("button", "primary", "Accept"); yes.type = "button";
      function leave(text) { clearInterval(timer); sheetLocked = false; sheetCleanup = null; incomingShown = 0; closeTripSheet(); if (text) setTripMessage(text, ""); }
      no.addEventListener("click", function () { no.disabled = yes.disabled = true; api("/call/" + call.id + "/decline", { method: "POST", body: "{}" }).finally(function () { leave(""); }); });
      yes.addEventListener("click", function () {
        no.disabled = yes.disabled = true;
        api("/call/" + call.id + "/accept", { method: "POST", body: "{}" }).then(function (r) {
          if (r.status !== 200 || !r.body || !r.body.data || !r.body.data.join) throw new Error(r.body && r.body.message || "This call has ended.");
          clearInterval(timer); sheetCleanup = null; incomingShown = 0; runCall(r.body.data.call, r.body.data.join, who, "callee");
        }).catch(function (e) { no.disabled = yes.disabled = false; setMsg(msg, String(e.message || e), "err"); });
      });
      row.append(no, yes); h.append(msg, row);
      timer = setInterval(function () {
        api("/call/" + call.id).then(function (r) { var d = r.status === 200 && r.body && r.body.data; if (d && d.status !== "ringing" && d.status !== "active") leave("Missed call from " + who + "."); }).catch(function () {});
      }, 2500);
      sheetCleanup = function () { clearInterval(timer); incomingShown = 0; };
    });
  }
  function loadHistory() {
    api("/ride/history").then(function (r) {
      if (r.status !== 200 || !r.body || r.body.status === false) return;
      var rows = r.body.data || [], host = $("rideHistory");
      host.innerHTML = "";
      if (!rows.length) { host.textContent = "No completed trips yet."; return; }
      rows.slice(0, 10).forEach(function (trip) {
        var item = document.createElement("article"); item.className = "history-item";
        var when = trip.completed_at || trip.created_at;
        var head = document.createElement("div"); head.className = "history-head";
        var title = document.createElement("strong"); title.textContent = (trip.service && trip.service.name || "Trip") + (when ? " · " + new Date(when).toLocaleDateString(undefined, { day: "numeric", month: "short" }) : "");
        var badge = document.createElement("span"); badge.className = "history-badge history-" + String(trip.status); badge.textContent = String(trip.status || "").replace(/_/g, " ");
        head.append(title, badge);
        var detail = document.createElement("p"); detail.textContent = (trip.pickup && trip.pickup.address || "Pickup") + " → " + (trip.dropoff && trip.dropoff.address || "Destination");
        var fare = document.createElement("span"); fare.className = "history-fare";
        fare.textContent = trip.status === "completed" ? money(trip.fare, trip.currency) : Number(trip.cancellation_fee) > 0 ? "Fee " + money(trip.cancellation_fee, trip.currency) : "No charge";
        item.append(head, detail, fare);
        if (trip.status === "completed") {
          item.classList.add("is-link"); item.tabIndex = 0; item.setAttribute("role", "button"); item.setAttribute("aria-label", "View receipt for trip " + trip.id);
          item.addEventListener("click", function () { showReceipt(Number(trip.id)); });
          item.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); showReceipt(Number(trip.id)); } });
        }
        host.appendChild(item);
      });
    }).catch(function () {});
  }
  function loadPassengerData() { loadCurrentRide(); loadHistory(); loadScheduled(); }
  function loadCurrentRide() {
    api("/ride/current").then(function (r) {
      if (r.status !== 200) return;
      var trip = r.body && r.body.data, prev = activeTrip;
      activeTrip = trip || null;
      $("currentRide").hidden = !trip; $("tripPanel").hidden = !trip; $("bookPanel").hidden = !!trip;
      setPassengerPoll(trip ? 5000 : 12000);
      if (trip) $("mapHint").hidden = true; else updateMapHint();
      if (!trip) { paxExtrasKey = ""; $("tripExtras").textContent = ""; if (prev) tripEnded(prev); return; }
      if (!prev || prev.id !== trip.id) closeTripSheet();
      renderTrip(trip); drawTripMap(trip); pollTripExtras(trip);
      var st = String(trip.status).replace(/_/g, " ");
      $("currentRideDetails").textContent = "Trip #" + trip.id + " · " + st + " · " + (trip.pickup && trip.pickup.address || "Pickup") + " → " + (trip.dropoff && trip.dropoff.address || "Destination") + " · " + money(trip.fare, trip.currency);
      $("cancelRide").hidden = ["searching", "accepted", "arrived"].indexOf(trip.status) < 0;
    }).catch(function () {});
  }
  $("addRouteStop").addEventListener("click", function () {
    if (routeStops.length >= maxRouteStops) return;
    routeStops.push({ point: null, address: "", marker: null });
    renderRouteStops(); updateSelectedCoords(); invalidateRideQuote();
    var radios = $("routeStops").querySelectorAll('input[name="mapTarget"]');
    if (radios.length) radios[radios.length - 1].checked = true;
    setPassengerMessage("Tap the map to place Stop " + routeStops.length + ".", "ok");
  });
  $("useMyLocation").addEventListener("click", function () {
    var msg = $("locationMsg");
    if (!navigator.geolocation) { msg.textContent = "Location is not supported by this browser."; return; }
    msg.textContent = "Getting your location…";
    navigator.geolocation.getCurrentPosition(function (pos) {
      var ll = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      setPoint("pickup", ll);
      $("pickupAddress").value = "My current location"; $("pickupAddress").dataset.selectedAddress = "";
      if (rideMap) setMapView(ll, 15);
      if (!dropoffPoint) { selectMapTarget("dropoff"); updateMapHint(); }
      msg.textContent = "Pickup set to your current location.";
    }, function () { msg.textContent = "Location permission was denied or unavailable. Tap the map to choose pickup."; }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 });
  });
  var estimateTimer = null, estimateSerial = 0;
  function scheduleEstimate() {
    if (estimateTimer) clearTimeout(estimateTimer);
    estimateTimer = null;
    var stopsReady = routeStops.every(function (st) { return !!st.point; });
    var ready = !!(pickupPoint && dropoffPoint && stopsReady);
    $("getEstimate").hidden = true;
    if (!ready) return;
    estimateTimer = setTimeout(runEstimate, 500);
  }
  function selectRideType(type, card) {
    selectedRideType = type; setTimeout(pollCars, 200);
    Array.prototype.forEach.call($("fareOptions").children, function (el) { el.classList.remove("selected"); el.setAttribute("aria-checked", "false"); });
    card.classList.add("selected"); card.setAttribute("aria-checked", "true");
    var payment = $("ridePayment"), chips = $("payChips"); payment.innerHTML = ""; chips.innerHTML = "";
    var methods = (type.payment_methods || []).filter(function (m) { return ["cash", "wallet"].includes(m); });
    methods.forEach(function (m, i) {
      var op = document.createElement("option"); op.value = m; op.textContent = m; payment.appendChild(op);
      var chip = document.createElement("button"); chip.type = "button"; chip.className = "pax-chip"; chip.setAttribute("role", "radio");
      chip.textContent = m === "wallet" ? "DROP wallet" : m.charAt(0).toUpperCase() + m.slice(1);
      chip.addEventListener("click", function () {
        payment.value = m;
        Array.prototype.forEach.call(chips.children, function (c) { c.setAttribute("aria-checked", c === chip ? "true" : "false"); c.classList.toggle("on", c === chip); });
      });
      chips.appendChild(chip);
      if (i === 0) chip.click();
    });
    $("requestRide").textContent = (whenLater ? "Schedule " : "Request ") + type.name + " \u00B7 " + money(type.fare, lastQuote.currency);
    $("requestRideWrap").hidden = !methods.length;
    if (!methods.length) setPassengerMessage("This ride type has no payment method available on web.", "err");
    else { setPassengerMessage(""); $("requestRideWrap").scrollIntoView({ block: "nearest", behavior: "smooth" }); }
  }
  function runEstimate() {
    if (!pickupPoint || !dropoffPoint) { setPassengerMessage("Choose both pickup and destination first.", "err"); return; }
    if (whenLater && !scheduledIso()) { setPassengerMessage("Choose a pickup date and time.", "err"); return; }
    var stops = routeStopPayload(); if (stops === null) return;
    var serial = ++estimateSerial, box = $("fareOptions");
    box.innerHTML = ""; $("requestRideWrap").hidden = true; $("paxSummary").hidden = true;
    var loading = document.createElement("div"); loading.className = "pax-loading"; loading.textContent = "Finding ride options\u2026"; box.appendChild(loading);
    setPassengerMessage("");
    api("/ride/estimate", { method: "POST", body: JSON.stringify({
      pickup: Object.assign({}, pickupPoint, { address: $("pickupAddress").value.trim() }),
      dropoff: Object.assign({}, dropoffPoint, { address: $("dropoffAddress").value.trim() }),
      stops: stops, scheduled_at: scheduledIso() || undefined
    }) }).then(function (r) {
      if (serial !== estimateSerial) return;
      if (r.status !== 200 || !r.body || r.body.status !== true) throw new Error(r.body && r.body.message || "Could not estimate this trip.");
      lastQuote = r.body; selectedRideType = null; box.innerHTML = "";
      (r.body.ride_types || []).forEach(function (type) {
        var card = document.createElement("button"); card.type = "button"; card.className = "pax-ride"; card.setAttribute("role", "radio"); card.setAttribute("aria-checked", "false");
        var icon = document.createElement("span"); icon.className = "pax-ride-icon";
        if (type.icon_url) { var img = document.createElement("img"); img.src = type.icon_url; img.alt = ""; img.loading = "lazy"; icon.appendChild(img); } else icon.textContent = "\uD83D\uDE97";
        var body = document.createElement("span"); body.className = "pax-ride-body";
        var name = document.createElement("strong"); name.textContent = type.name + (type.badge ? " \u00B7 " + type.badge : "");
        var sub = document.createElement("small");
        var eta = type.pickup_eta_minutes != null ? type.pickup_eta_minutes + " min away" : (type.drivers_nearby ? type.drivers_nearby + " nearby" : "No drivers nearby yet");
        sub.textContent = eta + " \u00B7 " + type.capacity + " seats";
        body.append(name, sub);
        var sf = type.fare_breakdown && Number(type.fare_breakdown.scheduled_fee);
        if (sf) { var sl = document.createElement("small"); sl.className = "pax-ride-sched"; sl.textContent = (sf > 0 ? "Includes scheduled booking +" : "Includes scheduled booking discount ") + money(Math.abs(sf), r.body.currency); body.appendChild(sl); }
        var price = document.createElement("span"); price.className = "pax-ride-price"; price.textContent = money(type.fare, r.body.currency);
        card.append(icon, body, price);
        card.addEventListener("click", function () { selectRideType(type, card); });
        box.appendChild(card);
      });
      if (!box.children.length) throw new Error("No ride types are available for this trip right now.");
      var sum = $("paxSummary");
      sum.textContent = Number(r.body.distance || 0).toFixed(1) + " " + (r.body.distance_unit || "km") + " \u00B7 about " + Number(r.body.duration_minutes || 0) + " min";
      sum.hidden = false;
    }).catch(function (e) {
      if (serial !== estimateSerial) return;
      box.innerHTML = ""; setPassengerMessage(e.message, "err"); $("getEstimate").hidden = false;
    });
  }
  $("getEstimate").addEventListener("click", runEstimate);
  $("requestRide").addEventListener("click", function () {
    if (!selectedRideType || !lastQuote) return;
    var stops = routeStopPayload(); if (stops === null) return;
    var btn = $("requestRide"); btn.disabled = true; setPassengerMessage("Requesting your ride…");
    api("/ride/request", { method: "POST", body: JSON.stringify({
      pickup: Object.assign({}, pickupPoint, { address: $("pickupAddress").value.trim() }),
      dropoff: Object.assign({}, dropoffPoint, { address: $("dropoffAddress").value.trim() }),
      stops: stops,
      service_id: selectedRideType.id, payment_method: $("ridePayment").value, option_ids: [], scheduled_at: scheduledIso() || undefined
    }) }).then(function (r) {
      if (r.status !== 201 && !(r.status === 200 && r.body && r.body.status)) throw new Error(r.body && r.body.message || "Ride request failed.");
      if (r.body && r.body.data && r.body.data.status === "scheduled") {
        var when = whenText(r.body.data.scheduled_at);
        resetBooking(); setWhen(false); loadScheduled();
        setPassengerMessage("Ride scheduled for " + when + ". We will line up a driver and remind you.", "ok"); return;
      }
      setPassengerMessage("Ride requested. We are finding a driver.", "ok");
      $("requestRideWrap").hidden = true; $("fareOptions").innerHTML = ""; $("paxSummary").hidden = true; loadCurrentRide();
    }).catch(function (e) { setPassengerMessage(e.message, "err"); })
      .finally(function () { btn.disabled = false; });
  });
  $("cancelRide").addEventListener("click", confirmCancel);
  $("viewLiveTrip").addEventListener("click", function () { activateAppScreen("home"); });
  $("passengerRefresh").addEventListener("click", loadPassengerData);

  // ===== Driver mode: go online, requests, trip steps, earnings, history =====
  var driverBusy = false, driverRenderKey = "", driverSeenReqs = null, driverLastPing = 0, driverActive = null, driverDone = null, driverWake = null, driverGeoWarned = false, driverAudio = null;
  var DRIVER_COPY = {
    accepted: ["Head to the pickup", "Drive to the passenger. Tap “I've arrived” when you are there."],
    arrived: ["Waiting for your passenger", "Ask for the four-digit pickup code, then start the trip."],
    in_progress: ["Trip in progress", "Follow the route. Complete the trip when you reach the destination."]
  };
  function dMoney(v, cur) { return money(v, cur || { code: "NGN" }); }
  function dFail(r, fallback) { return (r && r.body && r.body.message) || fallback; }
  function mapsUrl(p) { return "https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=" + encodeURIComponent(p.lat + "," + p.lng); }
  function driverBeep() {
    try { if (navigator.vibrate) navigator.vibrate([200, 100, 200]); } catch (_) {}
    try {
      if (!driverAudio) return;
      var o = driverAudio.createOscillator(), g = driverAudio.createGain();
      o.frequency.value = 880; g.gain.value = 0.08; o.connect(g); g.connect(driverAudio.destination); o.start();
      setTimeout(function () { o.stop(); }, 250);
    } catch (_) {}
  }
  function driverKeepAwake(on) {
    try {
      if (!on) { if (driverWake) { driverWake.release(); driverWake = null; } return; }
      if (navigator.wakeLock && !driverWake) navigator.wakeLock.request("screen").then(function (w) { driverWake = w; w.addEventListener("release", function () { driverWake = null; }); }).catch(function () {});
    } catch (_) {}
  }
  document.addEventListener("visibilitychange", function () { if (document.visibilityState === "visible" && driverOnline) driverKeepAwake(true); });

  function setDriverOnlineUi(on) {
    driverOnline = on;
    $("driverOnlineLabel").textContent = on ? "Online" : "Offline";
    $("driverOnlineToggle").textContent = on ? "Go offline" : "Go online";
    $("driverOnlineToggle").classList.toggle("is-on", on);
    driverKeepAwake(on);
  }
  function loadDriverData() {
    return api("/driver/status").then(function (r) {
      if (r.status !== 200) throw new Error(dFail(r, "Driver status unavailable."));
      setDriverOnlineUi(r.body.is_online === true);
      var w = r.body.wallet || {};
      var note = "Wallet: " + dMoney(w.balance) + " · Minimum to go online: " + dMoney(w.minimum);
      if (r.body.online_block && r.body.online_block.message) note += " · " + r.body.online_block.message;
      if (r.body.preferences && r.body.preferences.accepts_standard === false) note += " · Standard ride requests are switched off in your driver settings.";
      $("driverEligibility").textContent = note;
      loadDriverRequests(); loadDriverToday(); loadCashPending();
    }).catch(function (e) { setMsg($("driverMsg"), e.message, "err"); });
  }
  /** Finished cash trips the driver has not confirmed yet ("Confirm later", or the signal dropped). */
  function loadCashPending() {
    api("/driver/cash-pending").then(function (r) {
      var rows = (r.status === 200 && r.body && r.body.data) || [], sec = $("driverCashSection"), host = $("driverCashPending");
      if (!sec || !host) return;
      host.textContent = ""; sec.hidden = !rows.length;
      rows.forEach(function (t) {
        var card = el("article", "drv-card"), row = el("div", "");
        var draw = function (err) {
          row.textContent = "";
          row.append(el("strong", "", dMoney(t.amount, { code: t.currency || "NGN" }) + " from " + (t.passenger || "passenger")));
          if (t.pickup) row.appendChild(el("p", "muted small", t.pickup + " \u2192 " + (t.dropoff || "")));
          if (err) row.appendChild(el("p", "msg err", err));
          var b = el("button", "primary", err ? "Try again" : "Cash collected"); b.type = "button";
          b.addEventListener("click", function () {
            b.disabled = true; b.textContent = "Saving\u2026";
            api("/driver/rides/" + t.id + "/cash-collected", { method: "POST", body: "{}" }).then(function (x) {
              if (x.status < 200 || x.status >= 300 || (x.body && x.body.status === false)) throw new Error(dFail(x, "Could not confirm. Try again."));
              row.textContent = ""; row.append(cashBurst(), el("p", "cash-title", "Cash collected"), el("p", "muted", "Your passenger has been told."));
              setTimeout(function () { card.remove(); if (!host.children.length) sec.hidden = true; }, 3500);
            }).catch(function (e) { draw(e.message); });
          });
          row.appendChild(b);
        };
        draw(); card.appendChild(row); host.appendChild(card);
      });
    }).catch(function () {});
  }
  function loadDriverToday() {
    api("/earning-list", { method: "POST", body: JSON.stringify({ type: "today" }) }).then(function (r) {
      var b = r.body || {}, box = $("driverToday");
      if (!box || r.status !== 200) return;
      box.hidden = false; box.textContent = "";
      box.append(el("span", "", "Today"), el("strong", "", dMoney(b.today_earnings)), el("span", "", (b.today_ride_request || 0) + (b.today_ride_request === 1 ? " trip" : " trips")));
    }).catch(function () {});
  }

  function routeList(item, status) {
    var ol = el("ol", "drv-route");
    var stops = Array.isArray(item.stops) ? item.stops : [];
    var line = function (label, text, state) { var li = el("li", state || ""); li.append(el("small", "", label), el("span", "", text)); ol.appendChild(li); };
    line("Pickup", item.pickup.address || "Pickup point", status === "accepted" || status === "arrived" ? "now" : "done");
    stops.forEach(function (s) { line("Stop " + s.sequence, (s.address || "Pinned location") + (s.status === "pending" ? "" : " · " + s.status), s.status === "completed" ? "done" : ""); });
    line("Drop-off", item.dropoff.address || "Destination", "");
    return ol;
  }
  function navTarget(a) {
    if (a.status !== "in_progress") return a.pickup;
    var stops = Array.isArray(a.stops) ? a.stops : [];
    var next = stops.find(function (s) { return s.status !== "completed"; });
    return next || a.dropoff;
  }
  function codeForm(label, hint, locked, onSubmit) {
    var f = el("form", "drv-code"); f.noValidate = true;
    var inp = document.createElement("input"); inp.type = "text"; inp.inputMode = "numeric"; inp.autocomplete = "one-time-code"; inp.maxLength = 4; inp.placeholder = "0000"; inp.setAttribute("aria-label", label);
    inp.addEventListener("input", function () { inp.value = inp.value.replace(/\D/g, "").slice(0, 4); });
    var b = el("button", "primary", "Verify"); b.type = "submit";
    var m = el("p", "msg", ""); m.setAttribute("aria-live", "polite");
    if (locked) { inp.disabled = true; b.disabled = true; m.textContent = "Too many wrong tries. Wait a few minutes and try again."; m.className = "msg err"; }
    f.append(el("strong", "", label), el("p", "muted small", hint), el("div", "drv-code-row"), m);
    f.querySelector(".drv-code-row").append(inp, b);
    f.addEventListener("submit", function (ev) {
      ev.preventDefault();
      if (!/^\d{4}$/.test(inp.value)) { setMsg(m, "Enter the four-digit code.", "err"); return; }
      b.disabled = true;
      onSubmit(inp.value).then(function (r) {
        if (r.status >= 200 && r.status < 300 && r.body && r.body.status !== false) { loadDriverRequests(true); return; }
        var left = r.body && r.body.attempts_left;
        setMsg(m, dFail(r, "That code was not accepted.") + (left != null ? " (" + left + " tries left)" : ""), "err"); b.disabled = false;
      }).catch(function () { setMsg(m, "Network problem. Try again.", "err"); b.disabled = false; });
    });
    return f;
  }
  function stepRequest(path, okMsg, body) {
    if (driverBusy) return; driverBusy = true;
    return api(path, { method: "POST", body: body ? JSON.stringify(body) : "{}" }).then(function (r) {
      if (r.status < 200 || r.status >= 300 || (r.body && r.body.status === false)) throw new Error(dFail(r, "That action could not be completed."));
      if (okMsg) setMsg($("driverMsg"), okMsg, "ok"); else setMsg($("driverMsg"), "", "");
      return r;
    }).catch(function (e) { setMsg($("driverMsg"), e.message, "err"); return null; })
      .finally(function () { driverBusy = false; });
  }
  function finishTrip(a) {
    if (!window.confirm("Complete this trip now?")) return;
    stepRequest("/driver/rides/" + a.id + "/complete").then(function (r) {
      if (!r) return;
      driverDone = { id: a.id, fare: a.fare, earning: a.earning, commission: a.commission, payment_method: a.payment_method, collect_cash: a.payment_method !== "wallet" };
      api("/driver/rides/" + a.id + "/receipt").then(function (x) {
        var d = x.body && x.body.data; if (d) driverDone = { id: a.id, fare: d.fare, earning: d.earning, commission: d.commission, collect_cash: d.collect_cash, cash_extras: d.cash_extras, cash_due: d.cash_due };
      }).catch(function () {}).finally(function () { loadDriverData(); });
    });
  }
  function renderActive(box, a) {
    var copy = DRIVER_COPY[a.status] || [String(a.status).replace(/_/g, " "), ""];
    var card = el("article", "drv-card");
    card.append(el("p", "eyebrow", "Trip #" + a.id), el("h3", "", copy[0]), el("p", "muted", copy[1]));
    var facts = el("div", "drv-facts");
    facts.append(el("div", "", ""), el("div", "", ""), el("div", "", ""));
    facts.children[0].append(el("small", "", "Passenger"), el("strong", "", (a.rider && a.rider.first_name) || "Passenger"));
    facts.children[1].append(el("small", "", "Fare"), el("strong", "", dMoney(a.fare)));
    facts.children[2].append(el("small", "", "You earn"), el("strong", "", dMoney(a.earning)));
    card.appendChild(facts);
    if (a.payment_method !== "wallet") card.appendChild(el("p", "drv-cash", "Collect " + dMoney(a.fare) + " in " + (a.payment_method === "cash" ? "cash" : a.payment_method) + " from the passenger."));
    card.appendChild(routeList(a, a.status));
    var nav = el("a", "button-link", a.status === "in_progress" ? "Navigate to next point" : "Navigate to pickup");
    nav.href = mapsUrl(navTarget(a)); nav.target = "_blank"; nav.rel = "noopener"; card.appendChild(nav);
    var comms = tripActions(driverTripLike(a)); if (comms) card.appendChild(comms);
    if (a.status === "accepted") { var xslot = el("div", "drv-extras-slot"); card.appendChild(xslot); extrasKey = ""; loadDriverExtras(a, xslot); }

    if (a.status === "arrived" && a.pickup_required) {
      card.appendChild(codeForm("Pickup code", "Ask the passenger for the four-digit code shown in their app.", a.pickup_locked, function (code) {
        return api("/driver/rides/" + a.id + "/verify-pickup", { method: "POST", body: JSON.stringify({ code: code }) });
      }));
    }
    var c = a.courier, stops = Array.isArray(a.stops) ? a.stops : [];
    var allStopsDone = stops.every(function (s) { return s.status === "completed"; });
    if (c) {
      var cc = el("div", "drv-courier"); cc.append(el("strong", "", "Parcel delivery"));
      if (c.parcel_description) cc.appendChild(el("p", "muted small", c.parcel_description));
      if (c.recipient_name) cc.appendChild(el("p", "muted small", "Recipient: " + c.recipient_name));
      card.appendChild(cc);
      if (a.status === "in_progress" && c.pin_required && allStopsDone) {
        card.appendChild(codeForm("Delivery PIN", "Ask the recipient for their four-digit PIN to hand over the parcel.", c.pin_locked, function (pin) {
          return api("/driver/rides/" + a.id + "/verify-delivery", { method: "POST", body: JSON.stringify({ pin: pin }) });
        }));
      }
    }
    var actions = el("div", "driver-actions");
    var add = function (label, cls, fn, disabled) { var b = el("button", cls, label); b.type = "button"; b.disabled = !!disabled; b.addEventListener("click", fn); actions.appendChild(b); };
    var go = function (path) { return function () { stepRequest(path).then(function (r) { if (r) loadDriverRequests(true); }); }; };
    if (a.status === "accepted") add("I've arrived", "primary", go("/driver/rides/" + a.id + "/arrived"));
    if (a.status === "arrived") add("Start trip", "primary", go("/driver/rides/" + a.id + "/start"), a.pickup_required);
    if (a.status === "in_progress") {
      var next = stops.find(function (s) { return s.status !== "completed"; });
      if (next && next.status === "pending") add("Arrived at stop " + next.sequence, "primary", go("/driver/rides/" + a.id + "/stops/" + next.id + "/arrived"));
      else if (next && next.status === "arrived") add("Stop " + next.sequence + " done", "primary", go("/driver/rides/" + a.id + "/stops/" + next.id + "/complete"));
      else add("Complete trip", "primary", function () { finishTrip(a); }, !!(c && c.pin_required));
    }
    var releaseBox = el("div", "release-box");
    if (a.status === "accepted" || a.status === "arrived") add("Release this request", "ghost", function () {
      if (releaseBox.firstChild) { clear(releaseBox); return; }
      api("/driver/cancel-reasons").then(function (r) { return (r.body && r.body.status === true) ? r.body.reasons || [] : []; }, function () { return []; }).then(function (reasons) {
        clear(releaseBox);
        releaseBox.appendChild(el("p", "muted", "It goes back to nearby drivers and the passenger is not charged."));
        releaseBox.appendChild(cancelPicker({
          reasons: reasons, keepLabel: "Keep trip", confirmLabel: "Release request", onKeep: function () { clear(releaseBox); },
          onConfirm: function (choice, btn) {
            var body = {}; if (choice.code) body.reason_code = choice.code; if (choice.note) body.note = choice.note;
            var p = stepRequest("/driver/rides/" + a.id + "/cancel", "Request released.", body);
            if (!p) { btn.disabled = false; return; }
            p.then(function (r) { if (r) loadDriverRequests(true); else btn.disabled = false; });
          }
        }));
      });
    });
    card.appendChild(actions);
    card.appendChild(releaseBox);
    box.appendChild(card);
  }
  function renderDone(box) {
    var d = driverDone, card = el("article", "drv-card drv-done");
    card.append(el("p", "eyebrow", "Trip #" + d.id), el("h3", "", "Trip complete"));
    var facts = el("div", "drv-facts"); [["Fare", dMoney(d.fare)], ["DROP commission", dMoney(d.commission)], ["You earned", dMoney(d.earning)]].forEach(function (f) { var x = el("div", ""); x.append(el("small", "", f[0]), el("strong", "", f[1])); facts.appendChild(x); });
    card.appendChild(facts);
    var b = el("button", "primary", "Done"); b.type = "button"; b.addEventListener("click", function () { driverDone = null; driverRenderKey = ""; loadDriverRequests(true); loadDriverToday(); loadCashPending(); });
    if (d.collect_cash) {
      // Cash trip: the driver confirms the money was collected, and the passenger's screen follows on its own.
      var panel = el("div", "cash-panel"); panel.setAttribute("aria-live", "polite");
      var drawAsk = function (err) {
        panel.textContent = "";
        panel.append(el("p", "drv-cash", "Collect " + dMoney(d.cash_due != null ? d.cash_due : d.fare) + " in cash from the passenger."));
        if (err) panel.appendChild(el("p", "msg err", err));
        var yes = el("button", "primary", err ? "Try again" : "Cash collected"); yes.type = "button";
        yes.addEventListener("click", function () {
          yes.disabled = true; yes.textContent = "Saving…";
          api("/driver/rides/" + d.id + "/cash-collected", { method: "POST", body: "{}" }).then(function (r) {
            if (r.status < 200 || r.status >= 300 || (r.body && r.body.status === false)) throw new Error(dFail(r, "Could not confirm. Check your connection and try again."));
            d.cashDone = true; drawDone();
          }).catch(function (e) { drawAsk(e.message || "Could not confirm. Try again."); });
        });
        panel.appendChild(yes); b.textContent = "Confirm later";
      };
      var drawDone = function () {
        panel.textContent = ""; panel.append(cashBurst(), el("p", "cash-title", "Cash collected"), el("p", "muted", dMoney(d.cash_due != null ? d.cash_due : d.fare) + " received. Your passenger has been told."));
        b.textContent = "Done"; b.classList.add("primary");
      };
      if (d.cashDone) drawDone(); else drawAsk();
      card.appendChild(panel);
    }
    card.appendChild(b); box.appendChild(card);
  }
  /** A green tick that pops in with a ring spreading behind it (respects reduced motion in CSS). */
  function cashBurst() {
    var w = el("div", "cash-burst"); w.setAttribute("role", "img"); w.setAttribute("aria-label", "Success");
    w.append(el("span", "cash-ring", ""), el("span", "cash-tick", "\u2713"));
    try { if (navigator.vibrate) navigator.vibrate(40); } catch (_) {}
    return w;
  }
  function renderRequest(box, req) {
    var card = el("article", "drv-card drv-req");
    var top = el("div", "drv-req-top");
    top.append(el("strong", "drv-fare", dMoney(req.fare)), el("span", "drv-timer", ""));
    var t = top.lastChild; if (req.expires_at) { t.dataset.expires = new Date(req.expires_at).getTime(); }
    card.appendChild(top);
    card.appendChild(el("p", "muted small", "You earn " + dMoney(req.earning) + " after " + dMoney(req.commission) + " commission · " + (req.payment_method === "wallet" ? "Paid from wallet" : "Pay " + req.payment_method)));
    var meta = [req.pickup_distance_km + " km to pickup"]; if (req.pickup_eta_minutes) meta.push("about " + req.pickup_eta_minutes + " min");
    meta.push(Number(req.distance).toFixed(1) + " " + (req.distance_unit || "km") + " trip"); if (req.duration_minutes) meta.push(req.duration_minutes + " min");
    card.appendChild(el("p", "muted small", meta.join(" · ")));
    card.appendChild(routeList(req, "searching"));
    var actions = el("div", "driver-actions");
    var acc = el("button", "primary", "Accept"); acc.type = "button";
    var dec = el("button", "ghost", "Decline"); dec.type = "button";
    acc.addEventListener("click", function () { stepRequest("/driver/requests/" + req.id + "/accept").then(function () { loadDriverRequests(true); }); });
    dec.addEventListener("click", function () { stepRequest("/driver/requests/" + req.id + "/decline").then(function () { loadDriverRequests(true); }); });
    actions.append(acc, dec); card.appendChild(actions); box.appendChild(card);
  }
  function tickDriverTimers() {
    document.querySelectorAll(".drv-timer[data-expires]").forEach(function (t) {
      var s = Math.max(0, Math.round((Number(t.dataset.expires) - Date.now()) / 1000));
      t.textContent = s > 0 ? s + "s left" : "Expired"; t.classList.toggle("low", s <= 15);
    });
  }
  setInterval(tickDriverTimers, 1000);

  function loadDriverRequests(force) {
    return api("/driver/requests").then(function (r) {
      var box = $("driverRequests"), b = r.body || {};
      var key;
      if (r.status !== 200 || b.status === false) {
        driverActive = null; driverSeenReqs = null;
        key = "msg:" + (b.code || r.status);
        if (!force && key === driverRenderKey) return;
        driverRenderKey = key; box.innerHTML = "";
        if (driverDone) { renderDone(box); return; }
        if (b.code === "not_online") setDriverOnlineUi(false);
        $("driverBidsSection").hidden = true; driverTick++; if (driverTick % 5 === 1 || force === true) loadDriverScheduled();
        box.appendChild(el("p", "muted", b.message || "Could not load requests."));
        return;
      }
      var active = b.active;
      driverActive = active || null;
      driverTick++;
      if (active) {
        driverComms(active);
        if (active.status === "accepted") { var xs = box.querySelector(".drv-extras-slot"); if (xs) loadDriverExtras(active, xs); }
        $("driverBidsSection").hidden = true; $("driverSchedSection").hidden = false;
      } else { chatUnread = 0; loadDriverBids(); }
      if (driverTick % 5 === 1 || force === true) loadDriverScheduled();
      if (active) { driverDone = null; setDriverOnlineUi(true); }
      var reqs = active ? [] : (b.requests || []);
      var bids = (b.bids || []).length;
      if (driverDone && !active) key = "done:" + driverDone.id;
      else key = active
        ? "a:" + [active.id, active.status, active.pickup_required, active.pickup_locked, active.courier && active.courier.pin_required, (active.stops || []).map(function (s) { return s.id + s.status; }).join(",")].join("|")
        : "r:" + reqs.map(function (x) { return x.id + ":" + x.fare; }).join(",") + "|b" + bids + "|p" + (b.preferences && b.preferences.accepts_standard);
      var ids = reqs.map(function (x) { return x.id; });
      if (!active && driverSeenReqs && ids.some(function (id) { return driverSeenReqs.indexOf(id) < 0; })) driverBeep();
      driverSeenReqs = active ? null : ids;
      if (!force && key === driverRenderKey) return;
      driverRenderKey = key; box.innerHTML = "";
      if (active) renderActive(box, active);
      else if (driverDone) renderDone(box);
      else {
        if (b.preferences && b.preferences.accepts_standard === false) box.appendChild(el("p", "note", "Standard ride requests are switched off in your driver settings, so none are shown here."));
        if (!reqs.length) box.appendChild(el("p", "muted", "You are online. Waiting for nearby ride requests…"));
        reqs.forEach(function (req) { renderRequest(box, req); });
      }
      tickDriverTimers();
    }).catch(function (e) { setMsg($("driverMsg"), e.message, "err"); });
  }
  function loadDriverHistory() {
    api("/driver/rides/history").then(function (r) {
      var box = $("driverHistory"); box.innerHTML = "";
      var list = (r.body && r.body.data) || [];
      list.forEach(function (trip) {
        var item = el("article", "history-item is-link");
        var when = trip.completed_at ? new Date(trip.completed_at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "";
        item.append(el("strong", "", dMoney(trip.earning) + " earned · Trip #" + trip.id), el("p", "", (trip.pickup_address || "Pickup") + " → " + (trip.dropoff_address || "Destination")), el("p", "muted small", when + " · Fare " + dMoney(trip.fare) + " · Commission " + dMoney(trip.commission)));
        var more = el("div", "drv-receipt"); more.hidden = true; item.appendChild(more);
        item.addEventListener("click", function () {
          if (!more.hidden) { more.hidden = true; return; }
          more.hidden = false; more.textContent = "Loading…";
          api("/driver/rides/" + trip.id + "/receipt").then(function (x) {
            var d = x.body && x.body.data; more.textContent = "";
            if (!d) { more.textContent = "No receipt for this trip."; return; }
            (d.lines || []).forEach(function (l) { var row = el("div", "drv-line"); row.append(el("span", "", l.label), el("span", "", dMoney(l.amount))); more.appendChild(row); });
            [["Commission", "-" + dMoney(d.commission)], ["You earned", dMoney(d.earning)]].forEach(function (l, i) { var row = el("div", "drv-line" + (i ? " total" : "")); row.append(el("span", "", l[0]), el("span", "", l[1])); more.appendChild(row); });
          }).catch(function () { more.textContent = "Could not load the receipt."; });
        });
        box.appendChild(item);
      });
      if (!list.length) box.appendChild(el("p", "muted", "No completed trips yet."));
    }).catch(function () { $("driverHistory").textContent = "Could not load your trips."; });
  }

  // ----- Earnings & wallet -----
  var earnTab = "today", earnFrom = "", earnTo = "";
  function renderDriverEarnings() {
    var root = $("driverWalletContent"); root.innerHTML = "";
    var bal = el("div", "wallet-card"); bal.append(el("p", "muted small", "Driver wallet balance"), el("p", "wallet-balance", "…"));
    root.appendChild(bal);
    var payBox = el("div", "drv-payout-box"); root.appendChild(payBox); renderPayouts(payBox);
    api("/driver/status").then(function (r) { var w = (r.body && r.body.wallet) || {}; bal.querySelector(".wallet-balance").textContent = dMoney(w.balance); bal.appendChild(el("p", "muted small", "Minimum to go online: " + dMoney(w.minimum))); }).catch(function () { bal.querySelector(".wallet-balance").textContent = "—"; });
    var tabs = el("div", "pax-chips drv-tabs"); tabs.setAttribute("role", "tablist");
    [["today", "Today"], ["week", "This week"], ["report", "Date range"]].forEach(function (t) {
      var b = el("button", "pax-chip" + (earnTab === t[0] ? " on" : ""), t[1]); b.type = "button"; b.setAttribute("role", "tab"); b.setAttribute("aria-selected", earnTab === t[0] ? "true" : "false");
      b.addEventListener("click", function () { earnTab = t[0]; renderDriverEarnings(); }); tabs.appendChild(b);
    });
    root.appendChild(tabs);
    var out = el("div", "drv-earn"); root.appendChild(out);
    var body = { type: earnTab === "report" ? "report" : earnTab };
    if (earnTab === "report") {
      var f = el("form", "drv-range"), a = document.createElement("input"), z = document.createElement("input");
      a.type = z.type = "date"; a.value = earnFrom; z.value = earnTo; a.setAttribute("aria-label", "From date"); z.setAttribute("aria-label", "To date");
      var go = el("button", "primary", "Show"); go.type = "submit"; f.append(a, z, go);
      f.addEventListener("submit", function (ev) { ev.preventDefault(); earnFrom = a.value; earnTo = z.value; renderDriverEarnings(); });
      root.insertBefore(f, out);
      if (earnFrom) body.from_date = earnFrom; if (earnTo) body.to_date = earnTo;
    }
    out.textContent = "Loading…";
    api("/earning-list", { method: "POST", body: JSON.stringify(body) }).then(function (r) {
      var b = r.body || {}; if (r.status !== 200) { out.textContent = dFail(r, "Could not load earnings."); return; }
      out.textContent = "";
      var total = earnTab === "today" ? b.today_earnings : b.total_earnings, rides = earnTab === "today" ? b.today_ride_request : b.total_ride_count;
      if (earnTab === "report" && !earnFrom) { earnFrom = b.from_date; earnTo = b.to_date; var ins = root.querySelectorAll(".drv-range input"); if (ins[0]) { ins[0].value = earnFrom; ins[1].value = earnTo; } }
      var big = el("div", "drv-earn-total"); big.append(el("small", "", earnTab === "today" ? "Earned today" : earnTab === "week" ? "Earned in the last 7 days" : "Earned " + (b.from_date || "") + " to " + (b.to_date || "")), el("strong", "", dMoney(total)), el("span", "", (rides || 0) + (rides === 1 ? " trip" : " trips")));
      out.appendChild(big);
      if (Array.isArray(b.week_report)) {
        var max = Math.max.apply(null, b.week_report.map(function (d) { return d.amount; }).concat([1])), chart = el("div", "drv-bars");
        b.week_report.forEach(function (d) { var col = el("div", "drv-bar"), bar = el("i", ""); bar.style.height = Math.max(4, Math.round(d.amount / max * 100)) + "%"; bar.title = d.date + ": " + dMoney(d.amount); col.append(el("small", "", d.amount ? dMoney(d.amount).replace(/\.00$/, "") : ""), bar, el("small", "", d.day)); chart.appendChild(col); });
        out.appendChild(chart);
      }
      var split = el("div", "drv-split"); [["Cash trips", b.total_cash_ride], ["Wallet trips", b.total_wallet_ride], ["Card trips", b.total_card_ride]].forEach(function (s) { var x = el("div", ""); x.append(el("small", "", s[0]), el("strong", "", dMoney(s[1]))); split.appendChild(x); });
      out.appendChild(split);
      out.appendChild(el("p", "muted small", "Earnings are fares minus DROP commission on completed trips. Split shows the full fare by how each trip was paid. Days follow Lagos time."));
    }).catch(function () { out.textContent = "Could not load earnings."; });
  }
  function renderDriverVehicle() {
    var box = $("driverVehicle"); if (!box) return; box.textContent = "";
    api("/driver/profile").then(function (r) {
      var b = r.body || {}; if (r.status !== 200) return;
      var v = b.vehicle || {}, card = el("article", "history-item");
      card.append(el("strong", "", "Your vehicle"), el("p", "", [b.service_name, v.color, v.model, v.year].filter(Boolean).join(" · ") || "No vehicle details yet."));
      if (v.plate) card.appendChild(el("p", "muted small", "Plate: " + v.plate));
      if (b.referral_code) card.appendChild(el("p", "muted small", "Referral code: " + b.referral_code));
      if (b.documents_requested) card.appendChild(el("p", "note", "DROP has asked for " + b.documents_requested + " updated document" + (b.documents_requested === 1 ? "" : "s") + ". Upload them under Documents below."));
      box.appendChild(card);
    }).catch(function () {});
  }

  // ===== Driver stage 2: fare offers, scheduled rides, extra charges, chat/call, preferences =====
  var driverTick = 0, bidsKey = "", schedKey = "", extrasKey = "", paxExtrasKey = "", commsBusy = false, commsTick = 0, driverPrefsState = null;
  function whenText(iso) { return new Date(iso).toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }); }
  function secLeft(s) { return Date.now() + Math.max(0, Number(s) || 0) * 1000; }

  // ----- Chat and call with the passenger -----
  function driverTripLike(a) { return { id: a.id, status: a.status, driver: { name: (a.rider && a.rider.first_name) || "your passenger" } }; }
  function driverComms(a) {
    if (commsBusy) return; commsBusy = true; commsTick++;
    var jobs = [], rerender = false;
    if (!($("tripSheet").hidden) && $("tripSheetBody").querySelector(".chat-list")) { /* the open chat polls itself */ }
    else jobs.push(api("/ride/" + a.id + "/chat?limit=1").then(function (r) {
      var d = r.status === 200 && r.body && r.body.data; if (!d) return;
      var want = !!d.enabled; if (want !== chatEnabled) rerender = true;
      chatEnabled = want; chatUnread = Number(d.unread || 0); updateChatBadge();
    }));
    if (commsTick % 2 === 1) jobs.push(api("/ride/" + a.id + "/call/status").then(function (r) {
      var d = r.status === 200 && r.body && r.body.data; if (!d) return;
      var can = !!d.can_call; if (can !== callInfo.can_call) { callInfo.can_call = can; rerender = true; }
    }));
    if (callInfo.can_call && !activeConn && !incomingShown) jobs.push(api("/calls/incoming").then(function (r) {
      var d = r.status === 200 && r.body && r.body.data; if (d && d.id && d.status === "ringing" && !activeConn && !incomingShown) showIncomingCall(d);
    }));
    Promise.all(jobs.map(function (p) { return p.catch(function () {}); })).then(function () { commsBusy = false; if (rerender) { driverRenderKey = ""; loadDriverRequests(); } });
  }

  // ----- Extra charges (toll, parking, waiting) while heading to the pickup -----
  function loadDriverExtras(a, slot) {
    api("/driver/rides/" + a.id + "/extras").then(function (r) {
      var b = r.body || {}; if (r.status !== 200 || !b.status) return;
      var list = b.data || [], types = b.types || [];
      var key = a.id + "|" + list.map(function (x) { return x.id + x.status; }).join(",") + "|" + b.can_add + "|" + b.remaining;
      if (key === extrasKey && slot.childNodes.length) return;
      if (!list.length && !b.can_add) { slot.textContent = ""; extrasKey = key; return; }
      extrasKey = key; slot.textContent = "";
      var box = el("div", "drv-extras"); box.appendChild(el("strong", "", "Extra charges"));
      list.forEach(function (x) {
        var row = el("div", "drv-line"); var label = x.label + (x.note ? " (" + x.note + ")" : "");
        row.append(el("span", "", label + " · " + x.status), el("span", "", dMoney(x.amount, x.currency)));
        if (x.status === "pending") { var w = el("button", "ghost small", "Withdraw"); w.type = "button"; w.addEventListener("click", function () { stepRequest("/driver/extras/" + x.id + "/cancel").then(function () { extrasKey = ""; loadDriverExtras(a, slot); }); }); row.appendChild(w); }
        box.appendChild(row);
        if (x.status === "paid") box.appendChild(el("p", "muted small", x.paid_with === "cash" ? "The passenger will pay this in cash to you." : "Paid from the passenger's wallet."));
      });
      if (b.can_add && types.length) {
        var f = el("form", "drv-extra-form"); f.noValidate = true;
        var sel = document.createElement("select"); sel.setAttribute("aria-label", "What is it for");
        types.forEach(function (t) { var o = document.createElement("option"); o.value = t.id; o.textContent = t.name + (t.max_amount ? " (up to " + dMoney(t.max_amount) + ")" : ""); sel.appendChild(o); });
        var amt = document.createElement("input"); amt.type = "number"; amt.inputMode = "decimal"; amt.min = "0"; amt.step = "any"; amt.placeholder = "Amount"; amt.setAttribute("aria-label", "Amount");
        var note = document.createElement("input"); note.type = "text"; note.maxLength = 120; note.placeholder = "Note (optional)"; note.setAttribute("aria-label", "Note");
        var go = el("button", "primary", "Ask passenger to approve"); go.type = "submit";
        var m = el("p", "msg", ""); m.setAttribute("aria-live", "polite");
        f.append(sel, amt, note, el("p", "muted small", "You can add up to " + dMoney(b.remaining) + " more on this trip. The passenger approves it in their app first."), go, m);
        f.addEventListener("submit", function (ev) {
          ev.preventDefault();
          var v = Number(amt.value); if (!(v > 0)) { setMsg(m, "Enter the amount.", "err"); return; }
          go.disabled = true;
          api("/driver/rides/" + a.id + "/extras", { method: "POST", body: JSON.stringify({ type_id: Number(sel.value), amount: v, note: note.value.trim() || undefined }) }).then(function (x) {
            go.disabled = false;
            if (x.status === 201 || (x.body && x.body.status)) { extrasKey = ""; loadDriverExtras(a, slot); } else setMsg(m, dFail(x, "Could not send the request."), "err");
          }).catch(function () { go.disabled = false; setMsg(m, "Network problem. Try again.", "err"); });
        });
        box.appendChild(f);
      }
      slot.appendChild(box);
    }).catch(function () {});
  }

  // ----- Passenger side: approve or decline an extra charge -----
  function renderPaxExtras(body) {
    var box = $("tripExtras"), list = (body && body.data) || [], bal = Number(body && body.wallet_balance || 0);
    var key = list.map(function (x) { return x.id; }).join(",") + "|" + bal;
    if (key === paxExtrasKey) return; paxExtrasKey = key; box.textContent = "";
    list.forEach(function (x) {
      var card = el("div", "drv-card pax-extra");
      card.append(el("strong", "", (x.driver_first_name || "Your driver") + " is asking for " + dMoney(x.amount, x.currency)), el("p", "", x.label + (x.note ? " · " + x.note : "")), el("p", "muted small", "Pay now by wallet or cash it to the driver, or decline. Wallet balance: " + dMoney(bal, x.currency)));
      var m = el("p", "msg", ""); m.setAttribute("aria-live", "polite");
      var actions = el("div", "driver-actions");
      var act = function (label, cls, path, payload, disabled) { var b = el("button", cls, label); b.type = "button"; b.disabled = !!disabled; b.addEventListener("click", function () {
        actions.querySelectorAll("button").forEach(function (z) { z.disabled = true; });
        api(path, { method: "POST", body: JSON.stringify(payload || {}) }).then(function (r) {
          if (r.status >= 200 && r.status < 300 && (!r.body || r.body.status !== false)) { paxExtrasKey = ""; pollTick = 0; loadCurrentRide(); api("/ride/extras/pending").then(function (q) { renderPaxExtras(q.body); }); }
          else { setMsg(m, dFail(r, "That did not go through."), "err"); actions.querySelectorAll("button").forEach(function (z) { z.disabled = false; }); }
        }).catch(function () { setMsg(m, "Network problem. Try again.", "err"); actions.querySelectorAll("button").forEach(function (z) { z.disabled = false; }); });
      }); actions.appendChild(b); };
      act("Pay from wallet", "primary", "/ride/extras/" + x.id + "/pay", { method: "wallet" }, bal < x.amount);
      act("Pay cash to driver", "ghost", "/ride/extras/" + x.id + "/pay", { method: "cash" });
      act("Decline", "ghost", "/ride/extras/" + x.id + "/decline");
      card.append(actions, m); box.appendChild(card);
    });
  }

  // ----- Fare offers (passenger bids) -----
  function loadDriverBids() {
    return api("/driver/bids").then(function (r) {
      var sec = $("driverBidsSection"), box = $("driverBids"), b = r.body || {};
      if (r.status !== 200 || !b.status) { sec.hidden = true; return; }
      driverPrefsState = b.preferences || driverPrefsState;
      var avail = b.preferences && b.preferences.bidding_available;
      if (!avail) { sec.hidden = true; return; }
      sec.hidden = false; renderBids(box, b.bids || [], b.preferences);
    }).catch(function () {});
  }
  function renderBids(box, bids, prefs) {
    var key = bids.map(function (x) { return x.id + ":" + (x.thread ? x.thread.status + x.thread.amount : "-"); }).join(",") + "|" + (prefs && prefs.accepts_bids);
    if (key === bidsKey) return; bidsKey = key; box.textContent = "";
    if (prefs && !prefs.accepts_bids) { box.appendChild(el("p", "note", "Passenger fare offers are off. Turn them on in Profile to see offers near you.")); return; }
    if (!bids.length) { box.appendChild(el("p", "muted small", "No fare offers near you right now.")); return; }
    bids.forEach(function (x) {
      var th = x.thread, amount = th ? th.amount : x.offer_fare, card = el("article", "drv-card drv-req");
      var top = el("div", "drv-req-top"); top.append(el("strong", "drv-fare", dMoney(amount, x.currency)), el("span", "drv-timer", ""));
      top.lastChild.dataset.expires = secLeft(th ? th.seconds_left : x.seconds_left);
      card.appendChild(top);
      card.appendChild(el("p", "muted small", (th ? "Current price. " : "Passenger offers this price. ") + "You earn " + dMoney(x.earning, x.currency) + " after " + dMoney(x.commission, x.currency) + " commission · " + (x.payment_method === "wallet" ? "Paid from wallet" : "Pay " + x.payment_method) + " · Regular fare " + dMoney(x.estimate_fare, x.currency)));
      card.appendChild(el("p", "muted small", x.pickup_distance_km + " km to pickup · " + Number(x.distance).toFixed(1) + " " + (x.distance_unit || "km") + " trip · " + (x.rider && x.rider.first_name || "Passenger") + (x.rider && x.rider.completed_trips ? " (" + x.rider.completed_trips + " trips)" : "")));
      card.appendChild(routeList({ pickup: x.pickup, dropoff: x.dropoff, stops: (x.stops || []).map(function (s, i) { return { sequence: i + 1, address: s.address, status: "pending" }; }) }, "searching"));
      var m = el("p", "msg", ""); m.setAttribute("aria-live", "polite");
      var actions = el("div", "driver-actions"), post = function (path, payload) {
        actions.querySelectorAll("button").forEach(function (z) { z.disabled = true; });
        return api(path, { method: "POST", body: JSON.stringify(payload || {}) }).then(function (r) {
          if (r.status >= 200 && r.status < 300 && r.body && r.body.status !== false) { bidsKey = ""; renderBids(box, r.body.bids || [], driverPrefsState); loadDriverBids(); }
          else { setMsg(m, dFail(r, "That did not go through."), "err"); actions.querySelectorAll("button").forEach(function (z) { z.disabled = false; }); }
        }).catch(function () { setMsg(m, "Network problem. Try again.", "err"); actions.querySelectorAll("button").forEach(function (z) { z.disabled = false; }); });
      };
      var add = function (label, cls, fn) { var b = el("button", cls, label); b.type = "button"; b.addEventListener("click", fn); actions.appendChild(b); return b; };
      var waiting = th && !th.my_turn;
      if (waiting) card.appendChild(el("p", "note", th.status === "counteroffered" ? "You asked for " + dMoney(th.amount, x.currency) + ". Waiting for the passenger…" : "You accepted. Waiting for the passenger to choose a driver…"));
      else add("Accept " + dMoney(amount, x.currency), "primary", function () { post("/driver/bids/" + x.id + "/accept"); });
      if (!waiting && x.can_counter !== false && (x.can_counter || (th && th.can_counter))) {
        var cf = el("form", "drv-code"); cf.hidden = true; cf.noValidate = true;
        var ci = document.createElement("input"); ci.type = "number"; ci.inputMode = "decimal"; ci.min = x.limits.min; ci.max = x.limits.max; ci.step = "any"; ci.placeholder = dMoney(x.limits.min, x.currency) + " to " + dMoney(x.limits.max, x.currency); ci.setAttribute("aria-label", "Your price");
        var cb = el("button", "primary", "Send"); cb.type = "submit"; var row = el("div", "drv-code-row"); row.append(ci, cb);
        cf.append(el("strong", "", "Your price"), row);
        cf.addEventListener("submit", function (ev) { ev.preventDefault(); var v = Number(ci.value); if (!(v > 0)) { setMsg(m, "Enter your price.", "err"); return; } post("/driver/bids/" + x.id + "/counter", { amount: v }); });
        add("Counter", "ghost", function () { cf.hidden = !cf.hidden; if (!cf.hidden) ci.focus(); });
        card.appendChild(cf);
      }
      add(waiting ? "Withdraw" : "Decline", "ghost", function () { post("/driver/bids/" + x.id + "/decline"); });
      card.append(actions, m); box.appendChild(card);
    });
    tickDriverTimers();
  }

  // ----- Scheduled rides -----
  function loadDriverScheduled() {
    return api("/driver/scheduled").then(function (r) {
      var sec = $("driverSchedSection"), box = $("driverScheduled"), b = r.body || {};
      if (r.status !== 200 || !b.status) { sec.hidden = true; return; }
      var list = b.data || [], lead = b.settings && b.settings.lead_minutes;
      var key = list.map(function (x) { return x.id + (x.mine ? "m" : "a") + x.can_release; }).join(",");
      sec.hidden = false;
      if (key === schedKey) return; schedKey = key; box.textContent = "";
      var mine = list.filter(function (x) { return x.mine; }), open = list.filter(function (x) { return !x.mine; });
      var group = function (title, items, empty) {
        box.appendChild(el("h4", "drv-sub", title));
        if (!items.length) box.appendChild(el("p", "muted small", empty));
        items.forEach(function (x) { box.appendChild(schedCard(x, lead)); });
      };
      group("Yours", mine, "You have not claimed any scheduled rides.");
      group("Available to claim", open, "No scheduled rides for your ride type right now.");
    }).catch(function () {});
  }
  function schedCard(x, lead) {
    var card = el("article", "drv-card"), top = el("div", "drv-req-top");
    top.append(el("strong", "", whenText(x.scheduled_at)), el("strong", "drv-fare", dMoney(x.fare, { code: x.currency })));
    card.appendChild(top);
    var meta = [x.service, (x.rider || "Passenger"), Number(x.distance).toFixed(1) + " " + (x.distance_unit || "km"), x.duration_minutes ? x.duration_minutes + " min" : null, x.stops ? x.stops + (x.stops === 1 ? " stop" : " stops") : null, x.payment_method === "wallet" ? "Paid from wallet" : "Pay " + x.payment_method].filter(Boolean);
    card.appendChild(el("p", "muted small", meta.join(" · ")));
    card.appendChild(routeList({ pickup: { address: x.pickup }, dropoff: { address: x.dropoff }, stops: [] }, "searching"));
    var m = el("p", "msg", ""); m.setAttribute("aria-live", "polite"); var actions = el("div", "driver-actions");
    var act = function (label, cls, path, ask) { var b = el("button", cls, label); b.type = "button"; b.addEventListener("click", function () {
      if (ask && !window.confirm(ask)) return; b.disabled = true;
      api(path, { method: "POST", body: "{}" }).then(function (r) {
        if (r.status >= 200 && r.status < 300 && (!r.body || r.body.status !== false)) { schedKey = ""; loadDriverScheduled(); } else { setMsg(m, dFail(r, "That did not go through."), "err"); b.disabled = false; }
      }).catch(function () { setMsg(m, "Network problem. Try again.", "err"); b.disabled = false; });
    }); actions.appendChild(b); };
    if (!x.mine) act("Claim this ride", "primary", "/driver/scheduled/" + x.id + "/claim", "Claim this ride for " + whenText(x.scheduled_at) + "? You are expected to be there on time.");
    else if (x.can_release) act("Release", "ghost", "/driver/scheduled/" + x.id + "/release", "Release this ride? It goes back to other drivers.");
    else card.appendChild(el("p", "note", "It is too close to pickup to release. The ride starts on its own when it is time."));
    if (!x.mine && lead) card.appendChild(el("p", "muted small", "Claims close " + lead + " minutes before pickup."));
    card.append(actions, m); return card;
  }

  // ----- Ride preferences (Profile) -----
  function renderDriverPrefs() {
    var box = $("driverPrefs"); if (!box) return; box.textContent = "";
    api("/driver/preferences").then(function (r) {
      var p = r.body && r.body.data; if (r.status !== 200 || !p) return;
      driverPrefsState = p;
      var card = el("article", "history-item"); card.appendChild(el("strong", "", "Ride requests"));
      var m = el("p", "msg", ""); m.setAttribute("aria-live", "polite");
      var row = function (label, hint, key) {
        var l = el("label", "drv-toggle"), c = document.createElement("input"); c.type = "checkbox"; c.checked = !!p[key];
        var t = el("span", "", ""); t.append(el("strong", "", label), el("small", "", hint)); l.append(c, t);
        c.addEventListener("change", function () {
          var body = {}; body[key] = c.checked; c.disabled = true;
          api("/driver/preferences", { method: "PUT", body: JSON.stringify(body) }).then(function (x) {
            c.disabled = false;
            if (x.status === 200 && x.body && x.body.data) { p = x.body.data; driverPrefsState = p; bidsKey = ""; setMsg(m, "Saved.", "ok"); loadDriverBids(); }
            else { c.checked = !c.checked; setMsg(m, dFail(x, "Could not save."), "err"); }
          }).catch(function () { c.disabled = false; c.checked = !c.checked; setMsg(m, "Network problem.", "err"); });
        });
        card.appendChild(l);
      };
      row("Standard ride requests", "Passengers who pay the normal fare.", "accepts_standard");
      if (p.bidding_available) row("Passenger fare offers", "Passengers who propose their own price. You can accept, counter or decline.", "accepts_bids");
      card.appendChild(m); box.appendChild(card);
    }).catch(function () {});
  }

  // ===== Driver stage 3: bank account, payouts, documents, vehicle =====
  var banksCache = null, MAX_UPLOAD = 5 * 1024 * 1024;
  var DOC_STATUS = { approved: "Approved", pending: "Waiting for review", rejected: "Rejected", missing: "Not uploaded" };
  var PAYOUT_STATUS = { pending: "Waiting for approval", paid: "Paid", declined: "Declined" };
  function maskAcct(n) { return "••••••" + String(n || "").slice(-4); }
  function loadBanks() {
    if (banksCache) return Promise.resolve(banksCache);
    return api("/banks").then(function (r) { banksCache = (r.body && r.body.data) || []; return banksCache; });
  }
  function sheetClose(host) { var b = el("button", "ghost", "Close"); b.type = "button"; b.addEventListener("click", closeTripSheet); host.appendChild(b); return b; }

  // Bank account form: pick the bank, type the number, check the name, then save.
  function bankForm(host, current, onSaved) {
    var form = el("form", "drv-bank"); form.noValidate = true;
    var sel = document.createElement("select"); sel.setAttribute("aria-label", "Bank");
    var acct = document.createElement("input"); acct.type = "text"; acct.inputMode = "numeric"; acct.maxLength = 10; acct.autocomplete = "off"; acct.placeholder = "10-digit account number"; acct.setAttribute("aria-label", "Account number");
    if (current && current.account_number) acct.value = current.account_number;
    var nameBox = el("div", "drv-bank-name"); nameBox.hidden = true;
    var nameInput = document.createElement("input"); nameInput.type = "text"; nameInput.maxLength = 120; nameInput.placeholder = "Account name"; nameInput.setAttribute("aria-label", "Account name"); nameInput.hidden = true;
    var resolved = el("p", "drv-resolved", ""); resolved.hidden = true;
    var pw = document.createElement("input"); pw.type = "password"; pw.autocomplete = "current-password"; pw.maxLength = 72; pw.placeholder = "Your DROP password"; pw.setAttribute("aria-label", "Your password"); pw.hidden = true;
    var check = el("button", "primary", "Check account"); check.type = "submit";
    var save = el("button", "primary", "Save this account"); save.type = "button"; save.hidden = true;
    var m = el("p", "msg", ""); m.setAttribute("aria-live", "polite");
    var state = { code: "", number: "", ready: false };
    function reset() { state.ready = false; save.hidden = true; pw.hidden = true; resolved.hidden = true; nameInput.hidden = true; check.hidden = false; }
    sel.addEventListener("change", reset); acct.addEventListener("input", function () { acct.value = acct.value.replace(/\D/g, "").slice(0, 10); reset(); });
    sel.appendChild(Object.assign(document.createElement("option"), { value: "", textContent: "Loading banks…" }));
    loadBanks().then(function (list) {
      sel.textContent = ""; sel.appendChild(Object.assign(document.createElement("option"), { value: "", textContent: "Choose your bank" }));
      list.forEach(function (b) { sel.appendChild(Object.assign(document.createElement("option"), { value: b.code, textContent: b.name })); });
      if (current && current.bank_code) sel.value = current.bank_code;
    }).catch(function () { setMsg(m, "Could not load the bank list.", "err"); });
    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      if (!sel.value) { setMsg(m, "Choose your bank.", "err"); return; }
      if (!/^\d{10}$/.test(acct.value)) { setMsg(m, "Enter the 10-digit account number.", "err"); return; }
      check.disabled = true; setMsg(m, "Checking…", "");
      api("/bank/resolve", { method: "POST", body: JSON.stringify({ bank_code: sel.value, account_number: acct.value }) }).then(function (r) {
        check.disabled = false; var b = r.body || {};
        if (r.status !== 200) { setMsg(m, dFail(r, "Could not check this account."), "err"); return; }
        state.code = sel.value; state.number = acct.value; state.ready = true; setMsg(m, "", "");
        if (b.resolved) { resolved.hidden = false; resolved.textContent = "Account name: " + b.account_name; state.name = b.account_name; nameInput.hidden = true; }
        else if (b.reason === "not_found") { state.ready = false; setMsg(m, "We could not find this account. Check the bank and number.", "err"); return; }
        else { state.name = ""; resolved.hidden = false; resolved.textContent = "We cannot look up the name automatically. Type it exactly as your bank shows it."; nameInput.hidden = false; nameInput.value = (current && current.account_name) || ""; }
        check.hidden = true; save.hidden = false; pw.hidden = false;
      }).catch(function () { check.disabled = false; setMsg(m, "Network problem. Try again.", "err"); });
    });
    save.addEventListener("click", function () {
      if (!state.ready) return;
      var body = { bank_code: state.code, account_number: state.number };
      if (!state.name) { body.account_name = nameInput.value.trim(); if (!body.account_name) { setMsg(m, "Enter the account name.", "err"); return; } }
      if (!pw.value) { setMsg(m, "Enter your password to confirm it is you.", "err"); pw.focus(); return; }
      body.password = pw.value;
      save.disabled = true; setMsg(m, "Saving…", "");
      api("/bank/account", { method: "PUT", body: JSON.stringify(body) }).then(function (r) {
        save.disabled = false; pw.value = "";
        if (r.status === 200 && r.body) onSaved(r.body); else setMsg(m, firstError(r.body, dFail(r, "Could not save the account.")), "err");
      }).catch(function () { save.disabled = false; setMsg(m, "Network problem. Try again.", "err"); });
    });
    form.append(sel, acct, resolved, nameInput, pw, check, save, m); host.appendChild(form);
  }
  function openBankSheet(current, done) {
    openTripSheet(function (host) {
      host.appendChild(sheetTitle(current ? "Change payout account" : "Add payout account"));
      host.appendChild(el("p", "muted", "Payouts are sent to this account. Make sure it is yours and the name matches your bank records."));
      host.appendChild(el("p", "note", "For your safety, a new payout account waits a short time before it takes effect. Payouts are paused during that time, and we tell you by notification and email."));
      bankForm(host, current, function (res) {
        // Show what happens next instead of closing silently: the account is on hold, not live yet.
        host.textContent = ""; host.appendChild(sheetTitle("Request received"));
        host.appendChild(el("p", "", (res && res.message) || "Your request was saved."));
        var ok = el("button", "primary", "Done"); ok.type = "button"; ok.addEventListener("click", function () { closeTripSheet(); done(res); }); host.appendChild(ok);
      });
      sheetClose(host);
    });
  }

  function fmtWhen(iso) { try { return new Date(iso).toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }); } catch (_) { return ""; } }
  // Shown while a new payout account is on hold: when it starts, that payouts are paused, and a way to cancel it.
  function pendingBox(p, onDone) {
    var box = el("div", "note drv-pending");
    box.appendChild(el("strong", "", "Payout account change on hold"));
    box.appendChild(el("p", "", p.bank_name + " " + p.account_number + " · " + p.account_name + " becomes your payout account on " + fmtWhen(p.activates_at) + ". Payouts are paused until then."));
    box.appendChild(el("p", "muted small", "Not you? Cancel it now, then change your password."));
    var m = el("p", "msg", ""); m.setAttribute("aria-live", "polite");
    var cancel = el("button", "ghost", "Cancel this change"); cancel.type = "button";
    cancel.addEventListener("click", function () {
      cancel.disabled = true; setMsg(m, "Cancelling…", "");
      api("/bank/account/pending", { method: "POST" }).then(function (r) {
        if (r.status === 200) onDone(); else { cancel.disabled = false; setMsg(m, dFail(r, "Could not cancel the change."), "err"); }
      }).catch(function () { cancel.disabled = false; setMsg(m, "Network problem. Try again.", "err"); });
    });
    box.append(cancel, m); return box;
  }

  // Withdraw: amount, then a review step, then one explicit confirmation.
  function openPayoutSheet(info, done) {
    var busy = false;
    openTripSheet(function (host) {
      host.appendChild(sheetTitle("Withdraw to your bank"));
      var body = el("div"); host.appendChild(body);
      function amountStep(prefill) {
        body.textContent = "";
        body.appendChild(el("p", "muted", "Available: " + dMoney(info.balance, { code: info.currency }) + " · Smallest payout: " + dMoney(info.min_amount, { code: info.currency })));
        var f = el("form", "drv-code"); f.noValidate = true;
        var inp = document.createElement("input"); inp.type = "text"; inp.inputMode = "decimal"; inp.placeholder = "Amount"; inp.setAttribute("aria-label", "Amount to withdraw"); inp.value = prefill || ""; inp.className = "drv-amount";
        inp.addEventListener("input", function () { inp.value = inp.value.replace(/[^\d.]/g, "").replace(/(\..*)\./g, "$1"); });
        var all = el("button", "ghost small", "Withdraw all"); all.type = "button"; all.addEventListener("click", function () { inp.value = String(Math.floor(info.balance * 100) / 100); });
        var go = el("button", "primary", "Continue"); go.type = "submit"; var m = el("p", "msg", ""); m.setAttribute("aria-live", "polite");
        f.append(inp, all, go, m); body.appendChild(f);
        f.addEventListener("submit", function (ev) {
          ev.preventDefault(); var v = Math.round(Number(inp.value) * 100) / 100;
          if (!(v > 0)) { setMsg(m, "Enter the amount.", "err"); return; }
          if (v < info.min_amount) { setMsg(m, "The smallest payout is " + dMoney(info.min_amount, { code: info.currency }) + ".", "err"); return; }
          if (v > info.balance) { setMsg(m, "That is more than your balance.", "err"); return; }
          reviewStep(v);
        });
        inp.focus();
      }
      function reviewStep(v) {
        body.textContent = "";
        body.appendChild(el("h3", "", "Check before you confirm"));
        [["Amount", dMoney(v, { code: info.currency })], ["Bank", info.bank.bank_name], ["Account number", info.bank.account_number], ["Account name", info.bank.account_name]].forEach(function (r) {
          var row = el("div", "drv-line"); row.append(el("span", "", r[0]), el("strong", "", r[1])); body.appendChild(row);
        });
        body.appendChild(el("p", "note", "This amount leaves your wallet now. DROP pays it to this account after approval. If it is declined, the money returns to your wallet."));
        var m = el("p", "msg", ""); m.setAttribute("aria-live", "polite");
        var actions = el("div", "driver-actions");
        var ok = el("button", "primary", "Send payout request"); ok.type = "button";
        var back = el("button", "ghost", "Back"); back.type = "button"; back.addEventListener("click", function () { if (!busy) amountStep(String(v)); });
        ok.addEventListener("click", function () {
          if (busy) return; busy = true; sheetLocked = true; ok.disabled = true; back.disabled = true; setMsg(m, "Sending…", "");
          api("/save-withdrawrequest", { method: "POST", body: JSON.stringify({ amount: v }) }).then(function (r) {
            busy = false; sheetLocked = false;
            if (r.status === 200 && r.body && r.body.status) { doneStep(r.body.message || "Payout requested."); done(); }
            else { setMsg(m, dFail(r, "The request did not go through."), "err"); ok.disabled = false; back.disabled = false; }
          }).catch(function () { busy = false; sheetLocked = false; setMsg(m, "Network problem. Check your payout history before trying again.", "err"); back.disabled = false; });
        });
        actions.append(ok, back); body.append(actions, m);
      }
      function doneStep(text) { body.textContent = ""; body.appendChild(el("h3", "", "Request sent")); body.appendChild(el("p", "", text)); }
      amountStep(""); sheetClose(host);
    });
  }
  function renderPayouts(box) {
    box.textContent = "";
    api("/driver/payouts").then(function (r) {
      var info = r.body; if (r.status !== 200 || !info) return;
      var cur = { code: info.currency }, card = el("article", "history-item drv-payout");
      card.appendChild(el("strong", "", "Payouts"));
      card.appendChild(el("p", "", "Available to withdraw: " + dMoney(info.balance, cur)));
      var m = el("p", "msg", ""); m.setAttribute("aria-live", "polite");
      var bankRow = el("p", "muted small", info.bank ? "Paid to " + info.bank.bank_name + " " + maskAcct(info.bank.account_number) + " · " + info.bank.account_name : "No bank account added yet.");
      card.appendChild(bankRow);
      var actions = el("div", "driver-actions");
      var again = function () { renderPayouts(box); };
      var held = info.bank_change_pending;
      if (held) card.appendChild(pendingBox(held, again));
      if (!info.bank) { var add = el("button", "primary", held ? "Use a different account" : "Add bank account"); add.type = "button"; add.addEventListener("click", function () { openBankSheet(null, again); }); actions.appendChild(add); }
      else {
        var w = el("button", "primary", "Withdraw"); w.type = "button";
        var why = !info.enabled ? "Payouts are paused for now." : held ? "Payouts are paused while your new payout account is on hold." : info.has_pending ? "You have a payout waiting for approval. You can request another once it is paid." : info.balance < info.min_amount ? "You need at least " + dMoney(info.min_amount, cur) + " to withdraw." : "";
        w.disabled = !!why; w.addEventListener("click", function () { openPayoutSheet(info, again); });
        var ch = el("button", "ghost", "Change account"); ch.type = "button"; ch.addEventListener("click", function () { openBankSheet({ bank_name: info.bank.bank_name, account_number: info.bank.account_number, account_name: info.bank.account_name }, again); });
        actions.append(w, ch); if (why) card.appendChild(el("p", "note", why));
      }
      card.append(actions, m);
      if (info.history && info.history.length) {
        card.appendChild(el("h4", "drv-sub", "Recent payouts"));
        info.history.forEach(function (h) {
          var row = el("div", "drv-line"), left = el("span", "", ""), when = new Date(h.created_at).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });
          left.append(el("strong", "", dMoney(h.amount, { code: h.currency })), el("small", "drv-pay-when", " " + when));
          var chip = el("span", "drv-chip " + h.status, PAYOUT_STATUS[h.status] || h.status_text || h.status); row.append(left, chip); card.appendChild(row);
        });
      }
      box.appendChild(card);
    }).catch(function () {});
  }

  // Profile: payout account card.
  function renderDriverBank() {
    var box = $("driverBank"); if (!box) return; box.textContent = "";
    api("/bank/account").then(function (r) {
      if (r.status !== 200) return; var b = r.body && r.body.data, card = el("article", "history-item");
      card.appendChild(el("strong", "", "Payout account"));
      card.appendChild(el("p", b ? "" : "muted", b ? b.bank_name + " " + maskAcct(b.account_number) + " · " + b.account_name + (b.verified ? " · checked with the bank" : "") : "No bank account added yet."));
      var held = r.body && r.body.pending;
      if (held) card.appendChild(pendingBox(held, renderDriverBank));
      var btn = el("button", b ? "ghost" : "primary", held ? "Use a different account" : b ? "Change account" : "Add bank account"); btn.type = "button";
      btn.addEventListener("click", function () { openBankSheet(b, renderDriverBank); }); card.appendChild(btn); box.appendChild(card);
    }).catch(function () {});
  }

  // Profile: vehicle and documents.
  function viewDriverDoc(d) {
    openTripSheet(function (host) {
      host.appendChild(sheetTitle(d.name)); var slot = el("p", "muted", "Loading…"); host.appendChild(slot);
      fetch("/api/driver/documents/" + d.document_id + "/file", { credentials: "same-origin" }).then(function (res) {
        if (!res.ok) throw new Error("none"); var type = res.headers.get("content-type") || "";
        return res.blob().then(function (blob) { return { blob: blob, type: type }; });
      }).then(function (f) {
        var url = URL.createObjectURL(f.blob); sheetCleanup = function () { URL.revokeObjectURL(url); };
        slot.textContent = "";
        if (/^image\//.test(f.type)) { var img = document.createElement("img"); img.src = url; img.alt = d.name; img.className = "drv-doc-img"; slot.appendChild(img); }
        else { var a = el("a", "button-link", "Open the file"); a.href = url; a.target = "_blank"; a.rel = "noopener"; slot.appendChild(a); }
      }).catch(function () { slot.textContent = "Could not load this file."; });
      sheetClose(host);
    });
  }
  function openDocUpload(d, done) {
    openTripSheet(function (host) {
      host.appendChild(sheetTitle((d.uploaded ? "Replace " : "Upload ") + d.name));
      if (d.request_note) host.appendChild(el("p", "note", "DROP says: " + d.request_note));
      host.appendChild(el("p", "muted", "A clear photo or PDF, up to 5 MB. DROP reviews it before it counts."));
      var f = el("form", "drv-extra-form"); f.noValidate = true;
      var file = document.createElement("input"); file.type = "file"; file.accept = "image/jpeg,image/png,image/webp,application/pdf"; file.setAttribute("aria-label", "Choose file");
      var exp = null;
      if (d.has_expiry_date) { exp = document.createElement("input"); exp.type = "date"; exp.setAttribute("aria-label", "Expiry date"); exp.min = new Date(Date.now() + 86400000).toISOString().slice(0, 10); if (d.expire_date) exp.value = ""; f.appendChild(el("label", "muted small", "Expiry date on the document")); }
      var go = el("button", "primary", "Upload"); go.type = "submit"; var m = el("p", "msg", ""); m.setAttribute("aria-live", "polite");
      f.append(file); if (exp) f.appendChild(exp); f.append(go, m); host.appendChild(f);
      f.addEventListener("submit", function (ev) {
        ev.preventDefault(); var pick = file.files && file.files[0];
        if (!pick) { setMsg(m, "Choose a file.", "err"); return; }
        if (pick.size > MAX_UPLOAD) { setMsg(m, "That file is too large (5 MB maximum).", "err"); return; }
        if (exp && !exp.value) { setMsg(m, "Enter the expiry date.", "err"); return; }
        go.disabled = true; setMsg(m, "Uploading…", "");
        api("/driver/documents/" + d.document_id + (exp ? "?expire_date=" + encodeURIComponent(exp.value) : ""), { method: "PUT", body: pick, contentType: pick.type || "application/octet-stream" }).then(function (r) {
          go.disabled = false;
          if (r.status === 200) { closeTripSheet(); done(); } else setMsg(m, dFail(r, "Could not upload the file."), "err");
        }).catch(function () { go.disabled = false; setMsg(m, "Network problem. Try again.", "err"); });
      });
      sheetClose(host);
    });
  }
  function renderDriverDocs() {
    var box = $("driverDocs"); if (!box) return; box.textContent = "";
    api("/driver/application").then(function (r) {
      var a = r.body; if (r.status !== 200 || !a) return;
      if (a.vehicle && a.status && a.status !== "not_started" && !a.editable) {
        var v = a.vehicle, vc = el("article", "history-item");
        vc.append(el("strong", "", "Vehicle details"), el("p", "", [v.make, v.model, v.year, v.colour].filter(Boolean).join(" · ")), el("p", "muted small", "Plate " + (v.plate || "—") + " · " + (v.seats || "—") + " seats"));
        vc.appendChild(el("p", "note", "These details are locked because your driver account is approved. To change your vehicle, contact DROP support."));
        box.appendChild(vc);
      }
      var docs = a.documents || []; if (!docs.length) return;
      var card = el("article", "history-item"); card.appendChild(el("strong", "", "Documents"));
      if (a.documents_requested) card.appendChild(el("p", "note", "DROP has asked you to upload " + a.documents_requested + " updated document" + (a.documents_requested === 1 ? "" : "s") + "."));
      docs.forEach(function (d) {
        var row = el("div", "drv-doc"), top = el("div", "drv-line");
        top.append(el("strong", "", d.name + (d.required ? "" : " (optional)")), el("span", "drv-chip " + d.status, DOC_STATUS[d.status] || d.status)); row.appendChild(top);
        var bits = []; if (d.expire_date) bits.push("Expires " + d.expire_date); if (d.note && d.status === "rejected") bits.push("Reason: " + d.note); if (d.requested && d.request_note) bits.push("DROP asks: " + d.request_note);
        if (bits.length) row.appendChild(el("p", "muted small", bits.join(" · ")));
        var acts = el("div", "driver-actions");
        if (d.uploaded) { var vb = el("button", "ghost small", "View"); vb.type = "button"; vb.addEventListener("click", function () { viewDriverDoc(d); }); acts.appendChild(vb); }
        if (d.requested || a.editable) { var ub = el("button", d.requested ? "primary small" : "ghost small", d.uploaded ? "Replace" : "Upload"); ub.type = "button"; ub.addEventListener("click", function () { openDocUpload(d, renderDriverDocs); }); acts.appendChild(ub); }
        row.appendChild(acts); card.appendChild(row);
      });
      if (!a.editable && !a.documents_requested) card.appendChild(el("p", "muted small", "You can upload a new file here when DROP asks for an updated document."));
      box.appendChild(card);
    }).catch(function () {});
  }

  // ----- Online toggle and location -----
  function pingDriverLocation(force) {
    if (!driverOnline || !navigator.geolocation) return;
    var gap = driverActive ? 10000 : 30000;
    if (!force && Date.now() - driverLastPing < gap - 500) return;
    driverLastPing = Date.now();
    navigator.geolocation.getCurrentPosition(function (p) {
      api("/driver/location", { method: "POST", body: JSON.stringify({ latitude: p.coords.latitude, longitude: p.coords.longitude }) }).catch(function () {});
    }, function () {
      if (!driverGeoWarned) { driverGeoWarned = true; setMsg($("driverMsg"), "We cannot read your location. Passengers will not be matched to you until location is allowed.", "err"); }
    }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 8000 });
  }
  $("driverOnlineToggle").addEventListener("click", function () {
    var online = !driverOnline, btn = $("driverOnlineToggle");
    if (btn.disabled) return;
    if (!online && driverActive && !window.confirm("You have an open trip. Going offline will not cancel it. Go offline anyway?")) return;
    btn.disabled = true;
    function done(r) {
      btn.disabled = false;
      if (r && r.status >= 200 && r.status < 300 && r.body && r.body.status !== false) { setDriverOnlineUi(online); setMsg($("driverMsg"), online ? "You are online. Keep this page open to receive requests." : "You are offline.", "ok"); driverGeoWarned = false; driverLastPing = Date.now(); driverRenderKey = ""; loadDriverRequests(true); }
      else setMsg($("driverMsg"), dFail(r, "Could not change your status."), "err");
    }
    if (!online) { api("/driver/online", { method: "POST", body: JSON.stringify({ online: false }) }).then(done).catch(function () { btn.disabled = false; setMsg($("driverMsg"), "Network problem. Try again.", "err"); }); return; }
    if (!navigator.geolocation) { setMsg($("driverMsg"), "This browser cannot share your location, which is needed to go online.", "err"); btn.disabled = false; return; }
    try { var AC = window.AudioContext || window.webkitAudioContext; if (AC) { driverAudio = driverAudio || new AC(); if (driverAudio.resume) driverAudio.resume(); } } catch (_) {}
    navigator.geolocation.getCurrentPosition(function (pos) {
      api("/driver/online", { method: "POST", body: JSON.stringify({ online: true, latitude: pos.coords.latitude, longitude: pos.coords.longitude }) }).then(done).catch(function () { btn.disabled = false; setMsg($("driverMsg"), "Network problem. Try again.", "err"); });
    }, function () { setMsg($("driverMsg"), "Allow location access in your browser to go online.", "err"); btn.disabled = false; }, { enableHighAccuracy: true, timeout: 12000 });
  });
  $("driverRefresh").addEventListener("click", function () { driverRenderKey = ""; loadDriverData(); });
  setInterval(function () { pingDriverLocation(false); }, 5000);

  checkSession();
})();
