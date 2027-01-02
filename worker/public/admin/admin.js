// Drop Admin. Plain JavaScript, no dependencies. All data is inserted with textContent (never innerHTML).
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var TOKEN = null, ME = null;
  try { TOKEN = sessionStorage.getItem("drop_admin_token"); } catch (e) {}

  // ---------- helpers ----------
  function h(tag, attrs) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (v === null || v === undefined || v === false) return;
      if (k === "text") n.textContent = v;
      else if (k === "class") n.className = v;
      else if (k === "on") Object.keys(v).forEach(function (ev) { n.addEventListener(ev, v[ev]); });
      else if (k === "value") n.value = v;
      else if (k === "checked") n.checked = !!v;
      else n.setAttribute(k, v === true ? "" : v);
    });
    for (var i = 2; i < arguments.length; i++) {
      var c = arguments[i];
      if (c === null || c === undefined || c === false) continue;
      if (Array.isArray(c)) c.forEach(function (x) { if (x) n.appendChild(x); });
      else n.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
    }
    return n;
  }
  function can(p) { return !!ME && ME.permissions.indexOf(p) !== -1; }
  function saveToken(t) { TOKEN = t; try { t ? sessionStorage.setItem("drop_admin_token", t) : sessionStorage.removeItem("drop_admin_token"); } catch (e) {} }
  function msg(el, text, ok) { el.textContent = text || ""; el.className = "msg " + (text ? (ok ? "ok" : "err") : ""); }
  var toastTimer;
  function toast(text, bad) {
    var t = h("div", { class: "toast" + (bad ? " err" : ""), text: text });
    document.body.appendChild(t); clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.remove(); }, 2600);
  }
  function naira(v) { return v === null || v === undefined ? "-" : "₦" + Number(v).toLocaleString("en-NG", { maximumFractionDigits: 2 }); }

  function api(method, path, body) {
    return fetch("/api" + path, {
      method: method,
      headers: Object.assign({ Accept: "application/json" }, body ? { "Content-Type": "application/json" } : {}, TOKEN ? { Authorization: "Bearer " + TOKEN } : {}),
      body: body ? JSON.stringify(body) : undefined
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (r.status === 401) { signedOut(); }
        return { status: r.status, ok: r.ok, body: j };
      });
    }).catch(function () { return { status: 0, ok: false, body: { message: "Network error. Try again." } }; });
  }
  function uploadFile(path, file) {
    return fetch("/api" + path, { method: "PUT", headers: Object.assign({ Accept: "application/json", "Content-Type": file.type || "application/octet-stream" }, TOKEN ? { Authorization: "Bearer " + TOKEN } : {}), body: file })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { status: r.status, ok: r.ok, body: j }; }); })
      .catch(function () { return { status: 0, ok: false, body: { message: "Network error. Try again." } }; });
  }
  function errText(r) {
    var b = r.body || {};
    if (b.errors) { var k = Object.keys(b.errors)[0]; return (k && k !== "body" ? k.replace(/_/g, " ") + ": " : "") + b.errors[k][0]; }
    return b.message || "Something went wrong.";
  }

  // ---------- signed-out screens ----------
  function showAuth(which) {
    $("app").hidden = true; $("authWrap").hidden = false;
    $("login").hidden = which !== "login"; $("setup").hidden = which !== "setup";
  }
  function signedOut() { saveToken(null); ME = null; showAuth("login"); }

  $("loginForm").addEventListener("submit", function (e) {
    e.preventDefault();
    var btn = $("loginBtn"); btn.disabled = true; msg($("loginMsg"), "");
    api("POST", "/login", { email: $("email").value, password: $("password").value, user_type: "admin" }).then(function (r) {
      btn.disabled = false;
      if (r.body && r.body.status === true && r.body.data) { saveToken(r.body.data.api_token); $("password").value = ""; start(); }
      else msg($("loginMsg"), (r.body && r.body.message) || "Could not sign in.");
    });
  });
  $("setupLink").addEventListener("click", function (e) { e.preventDefault(); showAuth("setup"); });
  $("backLogin").addEventListener("click", function (e) { e.preventDefault(); showAuth("login"); });
  $("setupForm").addEventListener("submit", function (e) {
    e.preventDefault(); msg($("setupMsg"), "");
    api("POST", "/admin/bootstrap", {
      token: $("s_token").value, first_name: $("s_first").value, last_name: $("s_last").value,
      username: $("s_user").value, email: $("s_email").value, password: $("s_pass").value
    }).then(function (r) {
      if (r.status === 200 && r.body.api_token) { saveToken(r.body.api_token); $("s_token").value = ""; $("s_pass").value = ""; start(); }
      else if (r.status === 404) msg($("setupMsg"), "Setup is not available (already done, or the setup code is wrong).");
      else msg($("setupMsg"), errText(r));
    });
  });
  $("logout").addEventListener("click", function () { api("GET", "/logout").then(signedOut); });

  // ---------- shell ----------
  var PAGES = [
    { id: "ops-dashboard", label: "Command center", group: "Live operations", perm: "ops_dashboard list", render: pageOpsDashboard },
    { id: "ops-fleet", label: "Fleet map", group: "Live operations", perm: "fleet list", render: pageOpsFleet },
    { id: "ops-rides", label: "Live rides", group: "Live operations", perm: "ops_ride list", render: pageOpsRides },
    { id: "ops-dispatch", label: "Dispatch", group: "Live operations", perm: "ops_ride list", render: pageOpsDispatch },
    { id: "documents", label: "Document types", group: "People", perm: "document list", render: pageDocuments },
    { id: "driver-applications", label: "Driver applications", group: "People", perm: "driver_application list", render: pageDriverApplications },
    { id: "ride-types", label: "Ride types", group: "Operations", perm: "service list", render: pageRideTypes },
    { id: "maps", label: "Maps", group: "Operations", perm: "map_settings list", render: pageMaps },
    { id: "order-ride", label: "Order Ride", group: "Operations", perm: "ride_order list", render: pageOrderRide },
    { id: "route-stops", label: "Route stops", group: "Operations", perm: "ride_order list", render: pageRouteStops },
    { id: "cancellations", label: "Cancellations", group: "Operations", perm: "ride_order list", render: pageCancellations },
    { id: "known-places", label: "DROP Places", group: "Operations", perm: "known_places list", render: pageKnownPlaces },
    { id: "nearby-cars", label: "Nearby cars on map", group: "Operations", perm: "ride_order list", render: pageNearbyCars },
    { id: "brand", label: "Brand & web app", group: "System", perm: "brand list", render: pageBrand },
    { id: "push", label: "Push notifications", group: "System", perm: "push_settings list", render: pagePush },
    { id: "push-templates", label: "Push templates", group: "System", perm: "push_template list", render: pagePushTemplates },
    { id: "email-templates", label: "Email templates", group: "System", perm: "email_template list", render: pageEmailTemplates },
    { id: "regions", label: "Regions", group: "Operations", perm: "region list", render: pageRegions },
    { id: "airports", label: "Airports", group: "Operations", perm: "airport list", render: pageAirports },
    { id: "ride-options", label: "Ride options", group: "Operations", perm: "service_option list", render: pageOptions },
    { id: "payment-methods", label: "Payment methods", group: "Financial", perm: "payment_gateway list", render: pagePayments },
    { id: "transfers", label: "Wallet transfers", group: "Financial", perm: "wallet_transfer list", render: pageTransfers },
    { id: "paymyride", label: "PayMyRide", group: "Financial", perm: "paymyride list", render: pagePayMyRide },
    { id: "payouts", label: "Driver payouts", group: "Financial", perm: "payout list", render: pagePayouts },
    { id: "chat", label: "Ride chat", group: "Operations", perm: "ride_chat list", render: pageChat },
    { id: "calls", label: "Voice calls", group: "Operations", perm: "ride_call list", render: pageCalls },
    { id: "bidding", label: "Fare bidding", group: "Operations", perm: "ride_bid list", render: pageBidding },
    { id: "pickup", label: "Pickup codes", group: "Operations", perm: "pickup_code list", render: pagePickup },
    { id: "courier", label: "DROP Courier", group: "Operations", perm: "courier list", render: pageCourier },
    { id: "scheduled", label: "Scheduled rides", group: "Operations", perm: "scheduled_rides list", render: pageScheduled },
    { id: "extras", label: "Extra charges", group: "Operations", perm: "ride_extra list", render: pageExtras },
    { id: "sos", label: "Safety Center", group: "Safety", perm: "sos list", render: pageSos },
    { id: "driver-analytics", label: "Driver performance", group: "Insights", perm: "driver_analytics list", render: pageDriverAnalytics },
    { id: "passenger-analytics", label: "Passenger analytics", group: "Insights", perm: "passenger_analytics list", render: pagePassengerAnalytics },
    { id: "finance", label: "Financial intelligence", group: "Financial", perm: "finance list", render: pageFinance },
    { id: "audit-logs", label: "Audit logs", group: "System", perm: "audit_log list", render: pageAuditLogs },
    { id: "complaints", label: "Complaints", group: "Safety", perm: "complaint list", render: pageComplaints },
    { id: "banks", label: "Banks", group: "Financial", perm: "bank list", render: pageBanks },
    { id: "driver-wallets", label: "Driver wallets", group: "Financial", perm: "driver_wallet list", render: pageDriverWallets },
    { id: "user-accounts", label: "User accounts", group: "People", perm: "user_account list", render: pageUserAccounts },
    { id: "roles", label: "Roles", group: "System", perm: "role list", render: pageRoles },
    { id: "sub-admins", label: "Sub-admins", group: "System", perm: "subadmin list", render: pageSubAdmins }
  ];
  function setNav(open) { document.body.classList.toggle("nav-open", open); }
  $("menuBtn").addEventListener("click", function () { setNav(true); });
  $("scrim").addEventListener("click", function () { setNav(false); });

  function start() {
    api("GET", "/admin/me").then(function (r) {
      if (!r.ok) { if (r.status === 403) { saveToken(null); showAuth("login"); msg($("loginMsg"), "This account is not an administrator."); } else showAuth("login"); return; }
      ME = r.body;
      $("authWrap").hidden = true; $("app").hidden = false;
      $("who").textContent = (ME.name || "") + " · " + ME.email;
      var nav = $("navLinks"); nav.textContent = ""; var last = null;
      PAGES.forEach(function (p) {
        if (!can(p.perm)) return;
        if (p.group !== last) { nav.appendChild(h("div", { class: "group", text: p.group })); last = p.group; }
        nav.appendChild(h("a", { href: "#/" + p.id, "data-page": p.id, text: p.label }));
      });
      route();
      sosBadge();
      if (!window.__sosTimer) window.__sosTimer = setInterval(sosBadge, 20000);
    });
  }

  function route() {
    if (!ME) return;
    var id = (location.hash.replace(/^#\/?/, "") || "").split("/")[0];
    var page = PAGES.filter(function (p) { return p.id === id && can(p.perm); })[0] || PAGES.filter(function (p) { return can(p.perm); })[0];
    var links = document.querySelectorAll("#navLinks a");
    Array.prototype.forEach.call(links, function (a) { a.classList.toggle("active", page && a.getAttribute("data-page") === page.id); });
    setNav(false);
    // Each visit gets a fresh container, so a slow response from a page you already left cannot draw over this one.
    var holder = $("page"); holder.textContent = "";
    var root = h("div"); holder.appendChild(root);
    if (!page) { root.appendChild(h("div", { class: "card" }, h("h2", { text: "No access yet" }), h("p", { class: "muted", text: "Your role has no permissions. Ask a super admin to update it." }))); return; }
    $("title").textContent = page.label;
    page.render(root);
  }
  window.addEventListener("hashchange", route);

  // ---------- reusable bits ----------
  function sw(checked, onChange) {
    var input = h("input", { type: "checkbox", checked: checked });
    input.addEventListener("change", function () { onChange(input.checked, input); });
    return h("label", { class: "switch" }, input, h("span"));
  }
  function field(label, input, hint) { return h("div", {}, h("label", { class: "f", text: label }), input, hint ? h("div", { class: "hint", text: hint }) : null); }
  function text(v, ph) { return h("input", { type: "text", value: v == null ? "" : v, placeholder: ph || "" }); }
  function num(v, ph) { return h("input", { type: "number", step: "any", inputmode: "decimal", value: v == null ? "" : v, placeholder: ph || "" }); }
  function select(opts, v) {
    var s = h("select");
    opts.forEach(function (o) { s.appendChild(h("option", { value: o[0], text: o[1] })); });
    s.value = v == null ? "" : String(v); return s;
  }
  /** A row of tick pills. Returns { el, get() }. */
  function checks(opts, selected) {
    var box = h("div", { class: "checks" }); var inputs = {};
    opts.forEach(function (o) {
      var i = h("input", { type: "checkbox", checked: selected.indexOf(o[0]) !== -1 });
      var l = h("label", { class: "chk" + (i.checked ? " on" : "") }, i, o[1]);
      i.addEventListener("change", function () { l.classList.toggle("on", i.checked); });
      inputs[o[0]] = i; box.appendChild(l);
    });
    return { el: box, get: function () { return opts.map(function (o) { return o[0]; }).filter(function (k) { return inputs[k].checked; }); } };
  }
  function nn(el) { var v = el.value.trim(); return v === "" ? null : Number(v); }
  function ns(el) { var v = el.value.trim(); return v === "" ? null : v; }
  function confirmDo(text, fn) { if (window.confirm(text)) fn(); }
  function head(title, sub, right) {
    return h("div", { class: "bar" }, h("div", { class: "grow" }, h("h2", { text: title }), sub ? h("div", { class: "muted", text: sub }) : null), right || null);
  }
  function loading(root) { root.textContent = ""; root.appendChild(h("div", { class: "empty", text: "Loading…" })); }

  // ---------- Ride types ----------
  var rt = { region: "", regions: [] };
  var CATEGORIES = [["car", "Car"], ["bike", "Bike"], ["tricycle", "Tricycle"], ["bus", "Bus or van"], ["van", "Van"], ["delivery", "Delivery"], ["other", "Other"]];
  var BOOKING = [["now", "Book now"], ["scheduled", "Scheduled"], ["multi_drop", "Multi-drop"], ["bidding", "Bidding"], ["for_other", "For someone else"], ["airport", "Airport rides"]];
  var PAYMENTS = [["cash", "Cash"], ["wallet", "Wallet"], ["card", "Card"], ["virtual_account", "Virtual account"]];

  function pageRideTypes(root) {
    loading(root);
    var regionsReq = can("region list") ? api("GET", "/admin/regions") : Promise.resolve({ body: { data: [] } });
    Promise.all([regionsReq, api("GET", "/admin/services" + (rt.region ? "?region_id=" + rt.region : ""))]).then(function (res) {
      rt.regions = (res[0].body && res[0].body.data) || [];
      var list = (res[1].body && res[1].body.data) || [];
      root.textContent = "";
      var regionSel = select([["", "All regions"]].concat(rt.regions.map(function (r) { return [r.id, r.name || ("Region " + r.id)]; })), rt.region);
      regionSel.addEventListener("change", function () { rt.region = regionSel.value; pageRideTypes(root); });
      root.appendChild(head("Ride types", "Add, price, switch on or off and reorder what passengers can book.",
        can("service add") ? h("button", { text: "Add ride type", on: { click: function () { rideTypeForm(root, null); } } }) : null));
      root.appendChild(h("div", { class: "card" }, field("Region", regionSel)));

      var card = h("div", { class: "card" });
      if (!list.length) {
        card.appendChild(h("div", { class: "empty", text: rt.regions.length ? "No ride types here yet." : "Add a region first, then its ride types." }));
        if (rt.region && can("service add")) {
          card.appendChild(h("p", { style: "text-align:center" }, h("button", { text: "Add the starter set", on: { click: function () {
            api("POST", "/admin/regions/" + rt.region + "/starter-ride-types").then(function (r) { toast(r.ok ? r.body.message : errText(r), !r.ok); pageRideTypes(root); });
          } } })));
          card.appendChild(h("p", { class: "muted", style: "text-align:center", text: "Adds Go, Comfort, XL, Premium, Bike, Keke, Shuttle and more, all switched off with placeholder fares for you to review." }));
        }
      }
      list.forEach(function (s, i) {
        var acts = h("div", { class: "acts" });
        if (can("service edit") && list.length > 1) {
          acts.appendChild(h("button", { class: "ghost small", text: "↑", "aria-label": "Move up", disabled: i === 0, on: { click: function () { move(list, i, -1, root); } } }));
          acts.appendChild(h("button", { class: "ghost small", text: "↓", "aria-label": "Move down", disabled: i === list.length - 1, on: { click: function () { move(list, i, 1, root); } } }));
        }
        if (can("service edit")) acts.appendChild(h("button", { class: "ghost small", text: "Edit", on: { click: function () { rideTypeForm(root, s.id); } } }));
        if (can("service add") && rt.regions.length > 1) acts.appendChild(h("button", { class: "ghost small", text: "Copy", on: { click: function () { copyTo(s, root); } } }));
        if (can("service delete")) acts.appendChild(h("button", { class: "danger small", text: "Delete", on: { click: function () {
          confirmDo("Delete " + s.name + "?", function () { api("DELETE", "/admin/services/" + s.id).then(function (r) { toast(r.ok ? "Deleted" : errText(r), !r.ok); if (r.ok) pageRideTypes(root); }); });
        } } }));
        var sub = [s.category, s.capacity + " seat" + (s.capacity === 1 ? "" : "s"), "from " + naira(s.base_fare), s.region_name].filter(Boolean).join(" · ");
        card.appendChild(h("div", { class: "item" },
          h("div", { class: "main" }, h("div", { class: "t", text: s.name + (s.badge ? "  · " + s.badge : "") }), h("div", { class: "s", text: sub }), h("div", { style: "margin-top:8px" }, acts)),
          can("service edit") ? sw(s.status, function (on, input) {
            api("PUT", "/admin/services/" + s.id + "/status", { status: on }).then(function (r) { if (!r.ok) { input.checked = !on; toast(errText(r), true); } });
          }) : h("span", { class: "pill " + (s.status ? "on" : ""), text: s.status ? "On" : "Off" })
        ));
      });
      root.appendChild(card);
    });
  }
  function move(list, i, d, root) {
    var ids = list.map(function (s) { return s.id; });
    var t = ids[i]; ids[i] = ids[i + d]; ids[i + d] = t;
    api("PUT", "/admin/services-order", { ids: ids }).then(function (r) { if (!r.ok) toast(errText(r), true); pageRideTypes(root); });
  }
  function copyTo(s, root) {
    var others = rt.regions.filter(function (r) { return r.id !== s.region_id; });
    var pick = window.prompt("Copy \"" + s.name + "\" to which region? Type a number:\n" + others.map(function (r, i) { return (i + 1) + ". " + r.name; }).join("\n"));
    var r = others[Number(pick) - 1]; if (!r) return;
    api("POST", "/admin/services/" + s.id + "/duplicate", { region_id: r.id }).then(function (x) { toast(x.ok ? "Copied to " + r.name + " (switched off)" : errText(x), !x.ok); });
  }

  function rideTypeForm(root, id) {
    loading(root);
    var one = id ? api("GET", "/admin/services/" + id) : Promise.resolve({ body: { data: {} } });
    Promise.all([one, api("GET", "/admin/map-icons")]).then(function (both) {
      var r = both[0], iconList = (both[1].body && both[1].body.data) || [];
      var s = (r.body && r.body.data) || {};
      if (id && !r.ok) { toast("Ride type not found", true); return pageRideTypes(root); }
      var i18n = s.name_i18n || {}, hrs = s.working_hours;
      var f = {
        name: text(s.name), region_id: select(rt.regions.map(function (g) { return [g.id, g.name]; }), s.region_id || rt.region || (rt.regions[0] && rt.regions[0].id)),
        category: select(CATEGORIES, s.category || "car"), capacity: num(s.capacity == null ? 4 : s.capacity),
        description: text(s.description), icon_url: text(s.icon_url, "https://…"), photo_url: text(s.photo_url, "https://…"),
        map_icon_key: select([["", "Automatic (from category)"]].concat(iconList.map(function (ic) { return [ic.key, ic.label]; })), s.map_icon_key || ""),
        ha: text(i18n.ha), yo: text(i18n.yo), ig: text(i18n.ig), pcm: text(i18n.pcm),
        base_fare: num(s.base_fare), minimum_fare: num(s.minimum_fare), minimum_distance: num(s.minimum_distance),
        per_distance: num(s.per_distance), per_minute_drive: num(s.per_minute_drive), per_minute_wait: num(s.per_minute_wait),
        waiting_time_limit: num(s.waiting_time_limit), cancellation_fee: num(s.cancellation_fee),
        commission_type: select([["percentage", "Percentage"], ["fixed", "Fixed amount"]], s.commission_type || "percentage"),
        admin_commission: num(s.admin_commission == null ? 15 : s.admin_commission), fleet_commission: num(s.fleet_commission == null ? 0 : s.fleet_commission),
        booking: checks(BOOKING, s.booking_modes || ["now"]), payments: checks(PAYMENTS, s.payment_methods || ["cash", "wallet"]),
        min_driver_rating: num(s.min_driver_rating), min_wallet_balance: num(s.min_wallet_balance),
        limit_hours: h("input", { type: "checkbox", checked: !!hrs }), from: h("input", { type: "time", value: hrs ? hrs.from : "06:00" }), to: h("input", { type: "time", value: hrs ? hrs.to : "22:00" }),
        badge: text(s.badge, "New, Popular…"), sort_order: num(s.sort_order || 0), status: h("input", { type: "checkbox", checked: s.status !== false && !!id ? s.status : false })
      };
      var out = h("p", { class: "msg" });
      root.textContent = "";
      root.appendChild(head(id ? "Edit ride type" : "Add ride type", null, h("button", { class: "ghost", text: "Back", on: { click: function () { pageRideTypes(root); } } })));
      var card = h("div", { class: "card" });
      card.appendChild(h("h3", { text: "Basics" }));
      card.appendChild(field("Name", f.name));
      card.appendChild(h("div", { class: "grid2" }, field("Region", f.region_id), field("Category", f.category)));
      card.appendChild(h("div", { class: "grid2" }, field("Seats or load capacity", f.capacity), field("Badge", f.badge)));
      card.appendChild(field("Short description", f.description));
      card.appendChild(h("div", { class: "grid2" }, field("Icon link", f.icon_url), field("Photo link", f.photo_url)));
      if (id && can("service edit")) {
        var iconFile = h("input", { type: "file", accept: "image/png,image/webp,image/jpeg", style: "display:none" });
        var iconBtn = h("button", { class: "small ghost", type: "button", text: "Upload ride type picture" });
        iconBtn.addEventListener("click", function () { iconFile.click(); });
        iconFile.addEventListener("change", function () {
          if (!iconFile.files[0]) return;
          uploadFile("/admin/services/" + id + "/icon", iconFile.files[0]).then(function (x) {
            if (x.ok) f.icon_url.value = x.body.icon_url || "";
            toast(x.ok ? "Picture saved" : errText(x), !x.ok);
          });
        });
        var iconReset = h("button", { class: "small ghost", type: "button", text: "Use built-in picture" });
        iconReset.addEventListener("click", function () {
          api("DELETE", "/admin/services/" + id + "/icon").then(function (x) { if (x.ok) f.icon_url.value = ""; toast(x.ok ? "Back to built-in" : errText(x), !x.ok); });
        });
        card.appendChild(h("div", { class: "row", style: "gap:8px;margin:4px 0 12px;align-items:center" }, iconFile, iconBtn, iconReset,
          h("span", { class: "muted", text: "Side-view picture on the rider's ride type list (PNG, WebP or JPG, under 1 MB). Separate from the map icon below." })));
      }
      card.appendChild(field("Vehicle icon on the map", f.map_icon_key, "Shown for the driver on the map. Upload pictures on the Maps page."));
      card.appendChild(h("h3", { text: "Name in other languages" }));
      card.appendChild(h("div", { class: "grid2" }, field("Hausa", f.ha), field("Yoruba", f.yo), field("Igbo", f.ig), field("Pidgin", f.pcm)));
      card.appendChild(h("h3", { text: "Fare (₦)" }));
      card.appendChild(h("div", { class: "grid2" }, field("Base fare", f.base_fare), field("Minimum fare", f.minimum_fare), field("Minimum distance", f.minimum_distance), field("Per distance", f.per_distance),
        field("Per minute driving", f.per_minute_drive), field("Per minute waiting", f.per_minute_wait), field("Free waiting (minutes)", f.waiting_time_limit), field("Cancellation fee", f.cancellation_fee)));
      card.appendChild(h("h3", { text: "Commission" }));
      card.appendChild(h("div", { class: "grid2" }, field("Type", f.commission_type), field("DROP share", f.admin_commission), field("Fleet share", f.fleet_commission)));
      card.appendChild(h("h3", { text: "Booking and payment" }));
      card.appendChild(field("Booking modes", f.booking.el));
      card.appendChild(field("Payment methods allowed", f.payments.el, "Cash and wallet work in the shipped apps today. Card and virtual account follow with the native payment screens."));
      card.appendChild(h("h3", { text: "Driver rules" }));
      card.appendChild(h("div", { class: "grid2" }, field("Minimum driver rating (0-5)", f.min_driver_rating), field("Minimum wallet balance (₦)", f.min_wallet_balance, "Blocks new trips below this. Can be negative.")));
      card.appendChild(h("h3", { text: "Availability" }));
      card.appendChild(h("label", { class: "chk", style: "margin-top:10px" }, f.limit_hours, "Only available between set hours"));
      card.appendChild(h("div", { class: "grid2" }, field("From", f.from), field("To", f.to)));
      card.appendChild(field("Display order (lowest first)", f.sort_order));
      card.appendChild(h("div", { class: "row" }, h("div", { text: "Available to passengers" }), h("label", { class: "switch" }, f.status, h("span"))));
      card.appendChild(out);
      var save = h("button", { text: id ? "Save changes" : "Add ride type", style: "width:100%;margin-top:14px" });
      save.addEventListener("click", function () {
        var names = {}; ["ha", "yo", "ig", "pcm"].forEach(function (k) { if (f[k].value.trim()) names[k] = f[k].value.trim(); });
        var body = {
          name: f.name.value.trim(), region_id: Number(f.region_id.value), category: f.category.value, capacity: Number(f.capacity.value || 1),
          description: ns(f.description), icon_url: ns(f.icon_url), photo_url: ns(f.photo_url), map_icon_key: ns(f.map_icon_key), name_i18n: names,
          base_fare: nn(f.base_fare) || 0, minimum_fare: nn(f.minimum_fare) || 0, minimum_distance: nn(f.minimum_distance) || 0, per_distance: nn(f.per_distance) || 0,
          per_minute_drive: nn(f.per_minute_drive) || 0, per_minute_wait: nn(f.per_minute_wait) || 0, waiting_time_limit: nn(f.waiting_time_limit) || 0, cancellation_fee: nn(f.cancellation_fee) || 0,
          commission_type: f.commission_type.value, admin_commission: nn(f.admin_commission) || 0, fleet_commission: nn(f.fleet_commission) || 0,
          booking_modes: f.booking.get(), payment_methods: f.payments.get(),
          min_driver_rating: nn(f.min_driver_rating), min_wallet_balance: nn(f.min_wallet_balance),
          working_hours: f.limit_hours.checked ? { from: f.from.value, to: f.to.value } : null,
          badge: ns(f.badge), sort_order: Number(f.sort_order.value || 0), status: f.status.checked
        };
        if (!id) body.description_i18n = {};
        if (!body.name) return msg(out, "Enter a name.");
        if (!body.region_id) return msg(out, "Pick a region.");
        if (!body.booking_modes.length) return msg(out, "Pick at least one booking mode.");
        if (!body.payment_methods.length) return msg(out, "Pick at least one payment method.");
        save.disabled = true; msg(out, "");
        api(id ? "PUT" : "POST", "/admin/services" + (id ? "/" + id : ""), body).then(function (r) {
          save.disabled = false;
          if (r.ok) { toast("Saved"); rt.region = String(body.region_id); pageRideTypes(root); } else msg(out, errText(r));
        });
      });
      card.appendChild(save);
      root.appendChild(card);
    });
  }


  // ---------- Cancellation reasons, fee review and the last 30 days ----------
  function pageCancellations(root) {
    loading(root);
    api("GET", "/admin/cancellations").then(function (r) {
      var d = r.body && r.body.data;
      root.textContent = "";
      root.appendChild(head("Cancellations", "The reasons passengers and drivers can pick, what people picked, and passenger fees held for your decision."));
      if (!r.ok || !d) { root.appendChild(h("p", { class: "msg err", text: errText(r) })); return; }
      if (d.not_ready) root.appendChild(h("p", { class: "msg", text: "Cancellation reasons are not switched on yet. They appear here once the update has been applied." }));
      var editable = can("ride_order edit");
      var out = h("p", { class: "msg", "aria-live": "polite" });
      function money(n) { return "\u20A6" + Number(n || 0).toLocaleString("en-NG", { maximumFractionDigits: 2 }); }

      // 1. Fees waiting for a decision.
      var rev = h("div", { class: "card" }, h("h3", { text: "Fees waiting for your decision (" + d.reviews.length + ")" }),
        h("p", { class: "muted", text: "These passengers cancelled after a driver accepted, and picked a reason that points at the driver or at safety. Nothing was charged. Waive it, or charge the ride type's fee." }));
      if (!d.reviews.length) rev.appendChild(h("p", { class: "muted", text: "Nothing waiting." }));
      d.reviews.forEach(function (x) {
        var who = [x.rider_first_name, x.rider_last_name].filter(Boolean).join(" ") || "Passenger";
        var drv = [x.driver_first_name, x.driver_last_name].filter(Boolean).join(" ") || "Driver";
        var row = h("div", { class: "row" },
          h("div", null, h("strong", { text: "Ride #" + x.ride_id + ": " + (x.reason_label || "No reason") + (x.fault === "safety" ? " (safety)" : "") }),
            h("div", { class: "muted", text: who + " cancelled on " + drv + ". Fee " + money(x.fee_due) + (x.note ? ". Note: " + x.note : "") })));
        if (editable) {
          [["waive", "Waive"], ["charge", "Charge " + money(x.fee_due)]].forEach(function (a) {
            var b = h("button", { text: a[1], class: "small" });
            b.addEventListener("click", function () {
              b.disabled = true;
              api("POST", "/admin/cancellations/" + x.id + "/fee", { action: a[0] }).then(function (y) {
                if (y.ok) { toast(y.body && y.body.message || "Done"); pageCancellations(root); } else { b.disabled = false; msg(out, errText(y)); }
              });
            });
            row.appendChild(b);
          });
        }
        rev.appendChild(row);
      });
      root.appendChild(rev);

      // 2. What people picked.
      var st = h("div", { class: "card" }, h("h3", { text: "Picked in the last 30 days" }),
        h("p", { class: "muted", text: d.unpaid.count ? d.unpaid.count + " cancellation fee(s) could not be collected (empty wallet, cash or another currency): " + money(d.unpaid.total) + " in total." : "No uncollected cancellation fees." }));
      if (!d.stats.length) st.appendChild(h("p", { class: "muted", text: "No cancellations yet." }));
      d.stats.forEach(function (x) { st.appendChild(h("div", { class: "row" }, h("span", { text: (x.actor === "driver" ? "Driver: " : "Passenger: ") + x.label }), h("strong", { text: String(x.n) }))); });
      root.appendChild(st);

      // 3. The reasons themselves.
      var faultText = { none: "Neutral", rider: "Passenger's side", driver: "Driver's side (holds the fee)", safety: "Safety (holds the fee)" };
      ["rider", "driver"].forEach(function (aud) {
        var card = h("div", { class: "card" }, h("h3", { text: aud === "rider" ? "Passenger reasons" : "Driver reasons" }));
        d.reasons.filter(function (x) { return x.audience === aud; }).forEach(function (x) {
          var label = h("input", { type: "text", value: x.label, maxlength: "80", "aria-label": "Reason text" });
          var active = h("select", { "aria-label": "Shown or hidden" }, h("option", { value: "1", text: "Shown" }), h("option", { value: "0", text: "Hidden" }));
          active.value = x.active ? "1" : "0";
          var fault = h("select", { "aria-label": "Whose side" });
          Object.keys(faultText).forEach(function (k) { fault.appendChild(h("option", { value: k, text: faultText[k] })); });
          fault.value = x.fault;
          var row = h("div", { class: "row" }, h("span", { class: "muted", text: x.stage === "any" ? "Any time" : x.stage === "searching" ? "Before accepted" : "After accepted" }), label);
          if (aud === "rider") row.appendChild(fault);
          row.appendChild(active);
          if (editable) {
            var save = h("button", { text: "Save", class: "small" });
            save.addEventListener("click", function () {
              if (label.value.trim().length < 2) { msg(out, "Write the reason in at least 2 characters."); return; }
              save.disabled = true;
              var body = { label: label.value.trim(), active: active.value === "1" };
              if (aud === "rider") body.fault = fault.value;
              api("PUT", "/admin/cancel-reasons/" + x.id, body).then(function (y) { save.disabled = false; if (y.ok) toast("Saved"); else msg(out, errText(y)); });
            });
            row.appendChild(save);
          }
          card.appendChild(row);
        });
        if (editable) {
          var nl = h("input", { type: "text", maxlength: "80", placeholder: "Add a reason", "aria-label": "New reason" });
          var ns = h("select", { "aria-label": "When" }, h("option", { value: "any", text: "Any time" }), h("option", { value: "searching", text: "Before accepted" }), h("option", { value: "accepted", text: "After accepted" }));
          if (aud === "driver") ns.value = "accepted";
          var add = h("button", { text: "Add", class: "small" });
          add.addEventListener("click", function () {
            if (nl.value.trim().length < 2) { msg(out, "Write the reason in at least 2 characters."); return; }
            add.disabled = true;
            api("POST", "/admin/cancel-reasons", { audience: aud, stage: ns.value, label: nl.value.trim(), fault: "none" }).then(function (y) {
              add.disabled = false;
              if (y.ok) { toast("Added"); pageCancellations(root); } else msg(out, errText(y));
            });
          });
          card.appendChild(h("div", { class: "row" }, nl, ns, add));
        }
        root.appendChild(card);
      });
      root.appendChild(out);
      if (!editable) root.appendChild(h("p", { class: "muted", text: "You have view-only access here." }));
    });
  }

  // ---------- DROP Places: places that map search cannot find ----------
  var placeStatus = "approved";
  function pageKnownPlaces(root) {
    loading(root);
    api("GET", "/admin/known-places?status=" + placeStatus).then(function (r) {
      var d = r.body && r.body.data;
      root.textContent = "";
      root.appendChild(head("DROP Places", "Hotels, lounges, restaurants, shops and landmarks that map search cannot find or places in the wrong spot. Search shows these first."));
      if (!r.ok || !d) { root.appendChild(h("p", { class: "msg err", text: errText(r) })); return; }
      if (d.not_ready) root.appendChild(h("p", { class: "msg", text: "DROP Places is not switched on yet. It appears here once the update has been applied." }));
      var editable = can("known_places edit"), adder = can("known_places add");
      var out = h("p", { class: "msg", "aria-live": "polite" });
      var counts = d.counts || {};
      var tabs = h("div", { class: "row" });
      [["approved", "Live"], ["pending", "Waiting for you"], ["hidden", "Hidden"], ["rejected", "Rejected"]].forEach(function (t) {
        var b = h("button", { text: t[1] + " (" + (counts[t[0]] || 0) + ")", class: t[0] === placeStatus ? "small" : "small ghost" });
        b.addEventListener("click", function () { placeStatus = t[0]; pageKnownPlaces(root); });
        tabs.appendChild(b);
      });
      root.appendChild(tabs);

      function kindSelect(v) {
        var s = h("select", { "aria-label": "Type" });
        d.kinds.forEach(function (k) { s.appendChild(h("option", { value: k, text: k })); });
        s.value = v || "other"; return s;
      }

      if (adder) {
        var n = h("input", { type: "text", maxlength: "120", placeholder: "Name, e.g. Qube luxury lifestyle", "aria-label": "Name" });
        var k = kindSelect("business");
        var loc = h("input", { type: "text", maxlength: "300", placeholder: "Pin 7.7933, 6.7269 or plus code QPVG+8QM or map link", "aria-label": "Location" });
        var al = h("input", { type: "text", maxlength: "300", placeholder: "Other names (separate with ;)", "aria-label": "Other names" });
        var ad = h("input", { type: "text", maxlength: "200", placeholder: "Street or address (optional)", "aria-label": "Address" });
        var ar = h("input", { type: "text", maxlength: "80", placeholder: "Area, e.g. Lokoja", "aria-label": "Area" });
        var add = h("button", { text: "Add place", class: "small" });
        add.addEventListener("click", function () {
          add.disabled = true;
          api("POST", "/admin/known-places", { name: n.value.trim(), kind: k.value, location: loc.value.trim(), aliases: al.value, address: ad.value.trim(), area: ar.value.trim() }).then(function (y) {
            add.disabled = false;
            if (y.ok) { toast("Added"); pageKnownPlaces(root); } else msg(out, errText(y));
          });
        });
        root.appendChild(h("div", { class: "card" }, h("h3", { text: "Add a place" }),
          h("p", { class: "muted", text: "Tip: in a map app, drop a pin on the right building and copy its plus code (for example QPVG+8QM) or its coordinates." }),
          h("div", { class: "row" }, n, k), h("div", { class: "row" }, loc), h("div", { class: "row" }, al, ad, ar), h("div", { class: "row" }, add)));

        var csv = h("textarea", { rows: "5", placeholder: "name,type,location,other names,address,area\nQube luxury lifestyle,lounge,QPVG+8QM,Qube,Ibb Way,Lokoja", "aria-label": "Places to import", style: "width:100%" });
        var imp = h("button", { text: "Import", class: "small" });
        imp.addEventListener("click", function () {
          imp.disabled = true;
          api("POST", "/admin/known-places/import", { csv: csv.value }).then(function (y) {
            imp.disabled = false;
            if (y.ok) { toast(y.body.message); if (y.body.skipped && y.body.skipped.length) msg(out, "Skipped: " + y.body.skipped.join(" | ")); else pageKnownPlaces(root); } else msg(out, errText(y));
          });
        });
        root.appendChild(h("div", { class: "card" }, h("h3", { text: "Import many" }),
          h("p", { class: "muted", text: "One place per line: name, type, location, other names, address, area. Types: " + d.kinds.join(", ") + "." }), csv, h("div", { class: "row" }, imp)));
      }

      var list = h("div", { class: "card" }, h("h3", { text: placeStatus === "pending" ? "Named by passengers and drivers" : "Places" }));
      if (!d.places.length) list.appendChild(h("p", { class: "muted", text: "Nothing here." }));
      d.places.forEach(function (x) {
        var name = h("input", { type: "text", value: x.name, maxlength: "120", "aria-label": "Name" });
        var kind = kindSelect(x.kind);
        var loc = h("input", { type: "text", value: Number(x.lat).toFixed(6) + ", " + Number(x.lng).toFixed(6), "aria-label": "Location" });
        var alt = h("input", { type: "text", value: (x.aliases || []).join("; "), placeholder: "Other names", "aria-label": "Other names" });
        var by = x.source === "admin" || x.source === "import" ? "" : "Named by " + ([x.by_first, x.by_last].filter(Boolean).join(" ") || "a " + x.source) + ". ";
        var row = h("div", { class: "card" }, h("div", { class: "row" }, name, kind), h("div", { class: "row" }, loc), h("div", { class: "row" }, alt),
          h("div", { class: "muted", text: by + (x.address || "") + (x.area ? " " + x.area : "") }));
        if (editable) {
          var btns = h("div", { class: "row" });
          function act(label, status) {
            var b = h("button", { text: label, class: "small" });
            b.addEventListener("click", function () {
              b.disabled = true;
              var body = { name: name.value.trim(), kind: kind.value, location: loc.value.trim(), aliases: alt.value };
              if (status) body.status = status;
              api("PUT", "/admin/known-places/" + x.id, body).then(function (y) {
                if (y.ok) { toast(status ? "Done" : "Saved"); if (status) pageKnownPlaces(root); else b.disabled = false; } else { b.disabled = false; msg(out, errText(y)); }
              });
            });
            btns.appendChild(b);
          }
          if (placeStatus === "pending") { act("Approve", "approved"); act("Reject", "rejected"); }
          else { act("Save"); act(placeStatus === "approved" ? "Hide" : "Show again", placeStatus === "approved" ? "hidden" : "approved"); }
          row.appendChild(btns);
        }
        list.appendChild(row);
      });
      root.appendChild(list);
      root.appendChild(out);
      if (!editable) root.appendChild(h("p", { class: "muted", text: "You have view-only access here." }));
    });
  }

  // ---------- Nearby cars on the passenger map ----------
  function pageNearbyCars(root) {
    loading(root);
    api("GET", "/admin/nearby-drivers-settings").then(function (r) {
      var d = r.body && r.body.data;
      root.textContent = "";
      root.appendChild(head("Nearby cars on map", "Show passengers the cars of online drivers around them while they choose a ride."));
      if (!r.ok || !d) { root.appendChild(h("p", { class: "msg err", text: errText(r) })); return; }
      var on = h("select", null, h("option", { value: "1", text: "On: passengers see nearby cars" }), h("option", { value: "0", text: "Off: no cars on the map" }));
      on.value = d.enabled ? "1" : "0";
      var max = h("input", { type: "number", min: "0", max: "50", step: "1", value: String(d.max) });
      var viewing = h("select", null, h("option", { value: "1", text: "On: passengers see how many drivers are viewing" }), h("option", { value: "0", text: "Off: hide it" }));
      viewing.value = d.viewing_enabled === false ? "0" : "1";
      var out = h("p", { class: "msg", "aria-live": "polite" });
      var card = h("div", { class: "card" },
        h("h3", { text: "Cars on the passenger map" }),
        h("p", { class: "muted", text: "Only drivers who are online, approved, free and have shared their position in the last 2 minutes are shown, within the nearby driver radius. Passengers never see names or exact positions." }),
        field("Show nearby cars", on),
        field("Most cars shown at once (0 to 50)", max),
        h("h3", { text: "Drivers viewing the request" }),
        h("p", { class: "muted", text: "While a passenger waits for a driver, show how many drivers have the request on their screen right now, with up to three of their profile photos. No names or positions." }),
        field("Show drivers viewing", viewing),
        out);
      if (can("ride_order edit")) {
        var save = h("button", { text: "Save", class: "small" });
        save.addEventListener("click", function () {
          var n = Number(max.value);
          if (!Number.isInteger(n) || n < 0 || n > 50) { msg(out, "Enter a whole number from 0 to 50."); return; }
          save.disabled = true;
          api("PUT", "/admin/nearby-drivers-settings", { enabled: on.value === "1", max: n, viewing_enabled: viewing.value === "1" }).then(function (x) {
            save.disabled = false;
            if (x.ok) { toast("Saved"); pageNearbyCars(root); } else msg(out, errText(x));
          });
        });
        card.appendChild(save);
      } else card.appendChild(h("p", { class: "muted", text: "You have view-only access to this setting." }));
      root.appendChild(card);
    });
  }

  // ---------- Multi-stop route settings ----------
  function pageRouteStops(root) {
    loading(root);
    api("GET", "/admin/ride-stop-settings").then(function (r) {
      var d = r.body && r.body.data;
      root.textContent = "";
      root.appendChild(head("Route stops", "Control how many additional destinations passengers can add to one trip."));
      if (!r.ok || !d) {
        root.appendChild(h("p", { class: "msg err", text: errText(r) }));
        return;
      }
      var limit = h("input", { type: "number", min: "0", max: "20", step: "1", value: String(d.max_additional_stops) });
      var out = h("p", { class: "msg", "aria-live": "polite" });
      var card = h("div", { class: "card" },
        h("h3", { text: "Maximum additional stops per trip" }),
        h("p", { class: "muted", text: "Pickup and final destination are not counted. Set 0 to disable additional stops. The server enforces this limit for every booking." }),
        field("Additional stops allowed (0–20)", limit),
        h("p", { class: "muted", text: "Current limit: " + d.max_additional_stops }),
        out);
      if (can("ride_order edit")) {
        var save = h("button", { text: "Save route stop limit", class: "small" });
        save.addEventListener("click", function () {
          var value = Number(limit.value);
          if (!Number.isInteger(value) || value < 0 || value > 20) { msg(out, "Enter a whole number from 0 to 20."); return; }
          save.disabled = true;
          api("PUT", "/admin/ride-stop-settings", { max_additional_stops: value }).then(function (x) {
            save.disabled = false;
            if (x.ok) { toast("Route stop limit saved"); pageRouteStops(root); }
            else msg(out, errText(x));
          });
        });
        card.appendChild(save);
      } else {
        card.appendChild(h("p", { class: "muted", text: "You have view-only access to this setting." }));
      }
      root.appendChild(card);
    });
  }

  // ---------- Push notifications (OneSignal) ----------
  function pagePush(root) {
    loading(root);
    api("GET", "/admin/push-settings").then(function (r) {
      var d = (r.body || {}).data;
      root.textContent = "";
      root.appendChild(head("Push notifications", "Alerts on people's phones, such as a document request or an application decision. Uses OneSignal."));
      if (!r.ok || !d) { root.appendChild(h("p", { class: "msg", text: errText(r) })); return; }
      root.appendChild(h("div", { class: "card" },
        h("div", { class: "t", text: d.app_id && d.key_set ? "Push is switched on" : "Push is not set up yet" }),
        h("p", { class: "muted", text: "App ID: " + (d.app_id || "not set") + " · REST key: " + (d.key_set ? "saved (ends " + d.key_last4 + ")" : "not set") + " · Phones registered: " + d.devices }),
        d.app_id && d.key_set ? null : h("p", { class: "muted", text: "In OneSignal: create an app for DROP (Settings, Keys and IDs), connect Firebase for Android, then paste the App ID and the REST API Key below. The key is stored encrypted and is never shown again." })));
      var appId = text(d.app_id || "", "OneSignal App ID"), key = h("input", { type: "password", placeholder: d.key_set ? "Saved. Paste a new key only to replace it." : "OneSignal REST API Key", autocomplete: "off" });
      var out = h("p", { class: "msg" });
      var card = h("div", { class: "card" }, field("OneSignal App ID", appId), field("REST API Key", key));
      if (can("push_settings edit")) {
        var save = h("button", { text: "Save", class: "small", style: "margin-top:10px" });
        save.addEventListener("click", function () {
          var body = {}; if (appId.value.trim()) body.app_id = appId.value.trim(); if (key.value.trim()) body.rest_key = key.value.trim();
          if (!body.app_id && !body.rest_key) return msg(out, "Enter the App ID or the REST key.");
          save.disabled = true;
          api("PUT", "/admin/push-settings", body).then(function (x) { save.disabled = false; if (x.ok) { toast("Saved"); pagePush(root); } else msg(out, errText(x)); });
        });
        card.appendChild(save);
        var email = h("input", { type: "email", placeholder: "Email of someone with the new app installed" });
        var test = h("button", { class: "ghost small", text: "Send test", style: "margin-top:10px" });
        test.addEventListener("click", function () {
          if (!email.value.trim()) return msg(out, "Enter an email to send the test to.");
          test.disabled = true;
          api("POST", "/admin/push-settings/test", { email: email.value.trim() }).then(function (x) { test.disabled = false; msg(out, x.ok ? x.body.message : errText(x)); });
        });
        card.appendChild(h("div", { style: "margin-top:18px" }, field("Send a test notification", email), test));
      }
      card.appendChild(out);
      root.appendChild(card);
    });
  }

  // ---------- Regions ----------
  function pageRegions(root) {
    loading(root);
    api("GET", "/admin/regions").then(function (r) {
      var list = (r.body && r.body.data) || [];
      root.textContent = "";
      root.appendChild(head("Regions", "The areas where Drop operates.", can("region add") ? h("button", { text: "Add region", on: { click: function () { regionForm(root, null, list); } } }) : null));
      var card = h("div", { class: "card" });
      if (!list.length) card.appendChild(h("div", { class: "empty", text: "No regions yet. Add your first operating area." }));
      list.forEach(function (g) {
        var acts = h("div", { class: "acts" });
        if (can("region edit")) acts.appendChild(h("button", { class: "ghost small", text: "Edit", on: { click: function () { regionForm(root, g, list.filter(function (x) { return x.id !== g.id; })); } } }));
        if (can("region delete")) acts.appendChild(h("button", { class: "danger small", text: "Delete", on: { click: function () {
          confirmDo("Delete region " + g.name + "?", function () { api("DELETE", "/admin/regions/" + g.id).then(function (x) { toast(x.ok ? "Deleted" : errText(x), !x.ok); if (x.ok) pageRegions(root); }); });
        } } }));
        card.appendChild(h("div", { class: "item" },
          h("div", { class: "main" }, h("div", { class: "t", text: g.name || "Region " + g.id }),
            h("div", { class: "s", text: g.ride_types + " ride type" + (g.ride_types === 1 ? "" : "s") + " · " + String(g.currency || "NGN").trim() + " · " + g.timezone + " · " + g.distance_unit + (g.coordinates ? " · border drawn" : " · no border (covers everywhere)") }),
            h("div", { class: "s", text: g.drivers + " approved driver" + (g.drivers === 1 ? "" : "s") + " · " + g.drivers_online + " online now · " + g.people + " people in this region" }),
            h("div", { style: "margin-top:8px" }, acts)),
          h("span", { class: "pill " + (g.status ? "on" : ""), text: g.status ? "On" : "Off" })));
      });
      root.appendChild(card);
    });
  }

  // ---------- Region border map (Leaflet from cdnjs) ----------
  function loadLeaflet() {
    return new Promise(function (resolve, reject) {
      if (window.L) return resolve(window.L);
      var css = document.createElement("link"); css.rel = "stylesheet"; css.href = "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css"; document.head.appendChild(css);
      var js = document.createElement("script"); js.src = "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js";
      js.onload = function () { resolve(window.L); }; js.onerror = function () { reject(new Error("map")); };
      document.head.appendChild(js);
    });
  }
  /** Approximate area of a drawn border in km². */
  function areaKm2(pts) {
    if (pts.length < 3) return 0;
    var lat0 = pts.reduce(function (a, p) { return a + p.lat; }, 0) / pts.length, kx = 111.32 * Math.cos(lat0 * Math.PI / 180), ky = 110.57, a = 0;
    for (var i = 0; i < pts.length; i++) { var p = pts[i], q = pts[(i + 1) % pts.length]; a += (p.lng * kx) * (q.lat * ky) - (q.lng * kx) * (p.lat * ky); }
    return Math.abs(a) / 2;
  }
  /**
   * A map where the admin taps point after point to draw the region's border. Points can be dragged;
   * other regions show as grey outlines. state.pts always holds the current border.
   */
  function borderMap(box, state, others, onChange) {
    loadLeaflet().then(function (L) {
      var has = state.pts.length > 0;
      var map = L.map(box).setView(has ? [state.pts[0].lat, state.pts[0].lng] : [9.0765, 7.3986], has ? 12 : 6);
      var street = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap" }).addTo(map);
      var sat = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", { maxZoom: 19, attribution: "Esri" });
      L.control.layers({ "Street": street, "Satellite": sat }, null, { position: "topright" }).addTo(map);
      others.forEach(function (g) {
        if (g.coordinates && g.coordinates.length > 2) L.polygon(g.coordinates.map(function (p) { return [p.lat, p.lng]; }), { color: "#888", weight: 2, dashArray: "5 5", fillOpacity: 0.05, interactive: false }).addTo(map).bindTooltip(g.name || "", { permanent: false });
      });
      var poly = L.polygon([], { color: "#FC9600", weight: 3, fillOpacity: 0.18, interactive: false }).addTo(map);
      var handles = [];
      function ll() { return state.pts.map(function (p) { return [p.lat, p.lng]; }); }
      function redraw() {
        poly.setLatLngs(ll());
        handles.forEach(function (m) { map.removeLayer(m); }); handles = [];
        state.pts.forEach(function (p, i) {
          var m = L.marker([p.lat, p.lng], { draggable: true, icon: L.divIcon({ className: "vtx", html: "<span>" + (i + 1) + "</span>", iconSize: [28, 28] }) }).addTo(map);
          m.on("drag", function (e) { var x = e.target.getLatLng(); state.pts[i] = { lat: x.lat, lng: x.lng }; poly.setLatLngs(ll()); });
          m.on("dragend", function () { onChange(); });
          m.on("contextmenu dblclick", function (e) { L.DomEvent.stop(e); state.pts.splice(i, 1); redraw(); });
          handles.push(m);
        });
        onChange();
      }
      map.on("click", function (e) { state.pts.push({ lat: Math.round(e.latlng.lat * 1e6) / 1e6, lng: Math.round(e.latlng.lng * 1e6) / 1e6 }); redraw(); });
      state.undo = function () { state.pts.pop(); redraw(); };
      state.clear = function () { state.pts = []; redraw(); };
      state.reload = function (pts) { state.pts = pts; redraw(); if (pts.length) map.fitBounds(poly.getBounds(), { padding: [30, 30] }); };
      state.goto = function (lat, lng, bounds) { if (bounds) map.fitBounds(bounds); else map.setView([lat, lng], 13); };
      if (has) { redraw(); map.fitBounds(poly.getBounds(), { padding: [30, 30] }); } else onChange();
      setTimeout(function () { map.invalidateSize(); }, 200);
    }).catch(function () { box.textContent = "The map could not load. Check your connection, or type the points in the text box below."; });
  }

  function regionForm(root, g, others) {
    var pts = (g && g.coordinates || []).map(function (p) { return p.lat + ", " + p.lng; }).join("\n");
    var f = {
      name: text(g && g.name), unit: select([["km", "Kilometres"], ["mile", "Miles"]], g ? g.distance_unit : "km"),
      tz: text(g ? g.timezone : "Africa/Lagos"), cur: select(CURRENCY_OPTIONS, g ? String(g.currency || "NGN").trim() : "NGN"), poly: h("textarea", { placeholder: "9.0765, 7.3986\n9.1000, 7.4500\n9.0400, 7.5000" }),
      status: h("input", { type: "checkbox", checked: g ? g.status : true })
    };
    f.poly.value = pts;
    others = others || [];
    var state = { pts: ((g && g.coordinates) || []).map(function (p) { return { lat: Number(p.lat), lng: Number(p.lng) }; }) };
    var mapBox = h("div", { class: "borderbox", text: "Loading map…" });
    var mapInfo = h("div", { class: "s", style: "margin-top:6px" });
    function syncInfo() {
      f.poly.value = state.pts.map(function (p) { return p.lat + ", " + p.lng; }).join("\n");
      mapInfo.textContent = state.pts.length ? state.pts.length + " point" + (state.pts.length === 1 ? "" : "s") + (state.pts.length > 2 ? " · about " + areaKm2(state.pts).toFixed(1) + " km²" : " · add at least 3") : "No border drawn yet.";
    }
    var search = h("input", { type: "search", placeholder: "Search a city or place" });
    var mapBar = h("div", { class: "acts", style: "margin:8px 0" }, search,
      h("button", { class: "ghost small", type: "button", text: "Go", on: { click: function () {
        var q = search.value.trim(); if (!q) return;
        fetch("https://nominatim.openstreetmap.org/search?format=json&limit=1&q=" + encodeURIComponent(q)).then(function (r) { return r.json(); }).then(function (x) {
          if (!x.length) return toast("Place not found", true);
          var b = x[0].boundingbox; if (state.goto) state.goto(Number(x[0].lat), Number(x[0].lon), [[Number(b[0]), Number(b[2])], [Number(b[1]), Number(b[3])]]);
        }).catch(function () { toast("Search is not available right now", true); });
      } } }),
      h("button", { class: "ghost small", type: "button", text: "My location", on: { click: function () {
        if (!navigator.geolocation) return toast("Location is not available", true);
        navigator.geolocation.getCurrentPosition(function (p) { if (state.goto) state.goto(p.coords.latitude, p.coords.longitude); }, function () { toast("Allow location in your browser first", true); });
      } } }),
      h("button", { class: "ghost small", type: "button", text: "Undo point", on: { click: function () { if (state.undo) state.undo(); } } }),
      h("button", { class: "danger small", type: "button", text: "Clear border", on: { click: function () { if (state.clear) state.clear(); } } }));
    f.poly.addEventListener("change", function () {
      var pts = f.poly.value.split("\n").map(function (x) { return x.trim(); }).filter(Boolean).map(function (l) { var q = l.split(/[ ,]+/); return { lat: Number(q[0]), lng: Number(q[1]) }; });
      if (pts.every(function (q) { return isFinite(q.lat) && isFinite(q.lng); })) { if (state.reload) state.reload(pts); else state.pts = pts; syncInfo(); }
    });
    var out = h("p", { class: "msg" });
    root.textContent = "";
    root.appendChild(head(g ? "Edit region" : "Add region", null, h("button", { class: "ghost", text: "Back", on: { click: function () { pageRegions(root); } } })));
    var card = h("div", { class: "card" },
      field("Name", f.name), h("div", { class: "grid2" }, field("Distance unit", f.unit), field("Time zone", f.tz)), field("Currency", f.cur, "Fares in this region are in this currency. Enter the ride type prices in it. Passengers pay from their wallet only when their wallet is in the same currency; otherwise they pay cash."),
      h("div", { class: "f" }, h("label", { class: "f", text: "Region border" }),
        h("div", { class: "hint", text: "Tap the map to add points around the area, one after another. Drag a point to move it; double-tap or right-click a point to remove it. Passengers and drivers inside this border are asked to switch to this region. With no border the region covers everywhere that is not inside another region." }),
        mapBar, mapBox, mapInfo,
        h("details", { style: "margin-top:10px" }, h("summary", { text: "Edit points as text" }), f.poly)),
      h("div", { class: "row" }, h("div", { text: "Region is active" }), h("label", { class: "switch" }, f.status, h("span"))), out);
    var save = h("button", { text: "Save", style: "width:100%;margin-top:14px" });
    save.addEventListener("click", function () {
      var coords = state.pts.length ? state.pts.slice() : null;
      if (coords && coords.length < 3) return msg(out, "Draw at least 3 points for the border, or clear it.");
      if (!f.name.value.trim()) return msg(out, "Enter a name.");
      save.disabled = true; msg(out, "");
      api(g ? "PUT" : "POST", "/admin/regions" + (g ? "/" + g.id : ""), { name: f.name.value.trim(), distance_unit: f.unit.value, timezone: f.tz.value.trim(), currency: f.cur.value, status: f.status.checked, coordinates: coords })
        .then(function (r) { save.disabled = false; if (r.ok) { toast("Saved"); pageRegions(root); } else msg(out, errText(r)); });
    });
    card.appendChild(save); root.appendChild(card);
    mapBox.textContent = "";
    borderMap(mapBox, state, others, syncInfo);
    syncInfo();
  }


  // ---------- Push templates: the text of every notification, edited here, with a delivery log ----------
  var PT = { q: "", category: "", audience: "", status: "", page: 1, meta: null };

  function ptMeta() {
    if (PT.meta) return Promise.resolve(PT.meta);
    return api("GET", "/admin/push-templates/meta").then(function (r) { PT.meta = r.body || { variables: [], categories: [], link_hosts: [] }; return PT.meta; });
  }
  function ptLabel(id) { var c = ((PT.meta && PT.meta.categories) || []).filter(function (x) { return x.id === id; })[0]; return c ? c.label : id; }
  function ptWho(a) { return a === "passenger" ? "Passengers" : a === "driver" ? "Drivers" : "Everyone"; }
  function ptTabs(root, active) {
    var tabs = [["list", "Templates", pagePushTemplates], ["log", "Delivery log", pushDeliveryLog], ["stats", "Statistics", pushDeliveryStats]];
    var row = h("div", { class: "acts", style: "margin-bottom:12px" });
    tabs.forEach(function (t) { row.appendChild(h("button", { class: "small" + (t[0] === active ? "" : " ghost"), text: t[1], on: { click: function () { t[2](root); } } })); });
    return row;
  }

  function pagePushTemplates(root) {
    loading(root);
    ptMeta().then(function () {
      var qs = "?page=" + PT.page + (PT.q ? "&q=" + encodeURIComponent(PT.q) : "") + (PT.category ? "&category=" + PT.category : "") + (PT.audience ? "&audience=" + PT.audience : "") + (PT.status ? "&status=" + PT.status : "");
      return api("GET", "/admin/push-templates" + qs);
    }).then(function (r) {
      var list = (r.body && r.body.data) || [], total = (r.body && r.body.total) || 0, per = (r.body && r.body.per_page) || 50;
      root.textContent = "";
      root.appendChild(head("Push templates", "The wording of every notification DROP sends. Changes apply to the next notification. Switching a template off stops that notification completely.",
        can("push_template add") ? h("button", { text: "New template", on: { click: function () { pushTemplateForm(root, null); } } }) : null));
      root.appendChild(ptTabs(root, "list"));
      var f = {
        q: text(PT.q, "Search key, name or wording"),
        cat: select([["", "All categories"]].concat(PT.meta.categories.map(function (c) { return [c.id, c.label]; })), PT.category),
        aud: select([["", "Everyone"], ["passenger", "Passengers"], ["driver", "Drivers"], ["all", "Both"]], PT.audience),
        st: select([["", "Active and off"], ["active", "Active"], ["inactive", "Switched off"], ["archived", "Archived"], ["all", "All"]], PT.status)
      };
      var go = function () { PT.q = f.q.value.trim(); PT.category = f.cat.value; PT.audience = f.aud.value; PT.status = f.st.value; PT.page = 1; pagePushTemplates(root); };
      f.q.addEventListener("keydown", function (e) { if (e.key === "Enter") go(); });
      [f.cat, f.aud, f.st].forEach(function (el) { el.addEventListener("change", go); });
      root.appendChild(h("div", { class: "card" }, f.q, h("div", { class: "grid2", style: "margin-top:8px" }, f.cat, f.aud), h("div", { style: "margin-top:8px" }, f.st),
        h("button", { class: "small", text: "Search", style: "margin-top:8px", on: { click: go } })));
      var card = h("div", { class: "card" });
      if (!list.length) card.appendChild(h("div", { class: "empty", text: "No templates match." }));
      list.forEach(function (t) {
        var acts = h("div", { class: "acts" });
        if (can("push_template edit")) {
          acts.appendChild(h("button", { class: "ghost small", text: "Edit", on: { click: function () { pushTemplateForm(root, t.id); } } }));
          if (t.status !== "archived") acts.appendChild(h("button", { class: "ghost small", text: t.status === "active" ? "Switch off" : "Switch on", on: { click: function () {
            api("POST", "/admin/push-templates/" + t.id + "/status", { status: t.status === "active" ? "inactive" : "active" }).then(function (x) { toast(x.ok ? (x.body && x.body.message) || "Saved" : errText(x), !x.ok); if (x.ok) pagePushTemplates(root); });
          } } }));
          acts.appendChild(h("button", { class: "ghost small", text: t.status === "archived" ? "Restore" : "Archive", on: { click: function () {
            api("POST", "/admin/push-templates/" + t.id + "/status", { status: t.status === "archived" ? "inactive" : "archived" }).then(function (x) { toast(x.ok ? (x.body && x.body.message) || "Saved" : errText(x), !x.ok); if (x.ok) pagePushTemplates(root); });
          } } }));
        }
        if (can("push_template add")) acts.appendChild(h("button", { class: "ghost small", text: "Duplicate", on: { click: function () {
          api("POST", "/admin/push-templates/" + t.id + "/duplicate").then(function (x) { toast(x.ok ? (x.body && x.body.message) || "Duplicated" : errText(x), !x.ok); if (x.ok) pagePushTemplates(root); });
        } } }));
        if (can("push_template delete") && !t.is_system) acts.appendChild(h("button", { class: "danger small", text: "Delete", on: { click: function () {
          confirmDo("Delete template " + t.name + "? Its delivery history is kept.", function () { api("DELETE", "/admin/push-templates/" + t.id).then(function (x) { toast(x.ok ? "Deleted" : errText(x), !x.ok); if (x.ok) pagePushTemplates(root); }); });
        } } }));
        card.appendChild(h("div", { class: "item" },
          h("div", { class: "main" },
            h("div", { class: "t", text: t.name }),
            h("div", { class: "s", text: t.key + " · " + ptLabel(t.category) + " · " + ptWho(t.audience) + (t.is_system ? " · Built in" : " · Custom") }),
            h("div", { class: "s", text: "“" + t.title + "” — " + t.body }),
            t.connected ? null : h("div", { class: "hint", text: t.connection_note || "Nothing sends this yet." }),
            h("div", { style: "margin-top:8px" }, acts)),
          h("div", {}, h("span", { class: "pill " + (t.status === "active" ? "on" : t.status === "archived" ? "warn" : ""), text: t.status === "active" ? "On" : t.status === "archived" ? "Archived" : "Off" }))));
      });
      root.appendChild(card);
      if (total > per) {
        var pg = h("div", { class: "acts" });
        if (PT.page > 1) pg.appendChild(h("button", { class: "ghost small", text: "Previous", on: { click: function () { PT.page--; pagePushTemplates(root); } } }));
        pg.appendChild(h("span", { class: "muted", text: "Page " + PT.page + " of " + Math.ceil(total / per) }));
        if (PT.page * per < total) pg.appendChild(h("button", { class: "ghost small", text: "Next", on: { click: function () { PT.page++; pagePushTemplates(root); } } }));
        root.appendChild(pg);
      }
    });
  }

  function pushTemplateForm(root, id) {
    loading(root);
    Promise.all([ptMeta(), id ? api("GET", "/admin/push-templates/" + id) : Promise.resolve(null)]).then(function (res) {
      var meta = res[0], got = res[1], t = (got && got.body && got.body.data) || {}, versions = (got && got.body && got.body.versions) || [];
      if (id && !t.id) { root.textContent = ""; root.appendChild(h("div", { class: "empty", text: "Template not found." })); return; }
      root.textContent = "";
      root.appendChild(head(id ? "Edit template" : "New template", id ? t.key : "Write the wording, add placeholders, and check the preview. A new template starts switched off."));
      var card = h("div", { class: "card" });
      var f = {
        name: text(t.name), key: text(t.key, "e.g. passenger.promo_weekend"),
        cat: select(meta.categories.map(function (c) { return [c.id, c.label]; }), t.category || "ride"),
        aud: select([["passenger", "Passengers"], ["driver", "Drivers"], ["all", "Both"]], t.audience || "passenger"),
        title: text(t.title), body: h("textarea", { rows: 4 }),
        img: text(t.image_url, "https://… (optional)"), link: text(t.deep_link, "drop://… (optional)"), act: text(t.action_label, "optional, up to 30 characters")
      };
      f.body.value = t.body || "";
      var locked = !!t.is_system;
      if (id) f.key.disabled = true;
      if (locked) { f.cat.disabled = true; f.aud.disabled = true; }
      var out = h("p", { class: "msg" });
      card.appendChild(field("Name", f.name));
      card.appendChild(field("Key", f.key, id ? "The key cannot change. It is how DROP finds this template." : "Lowercase words joined by dots. Must be unique."));
      card.appendChild(h("div", { class: "grid2" }, field("Category", f.cat), field("Who receives it", f.aud)));
      if (locked && t.connection_note) card.appendChild(h("div", { class: "hint", text: t.connection_note }));
      card.appendChild(field("Title", f.title, "Up to 80 characters."));
      card.appendChild(field("Message", f.body, "Up to 300 characters. Pickup codes and wallet balances can show on a locked screen, so use them with care."));
      var chips = h("div", { class: "checks" });
      meta.variables.forEach(function (v) {
        chips.appendChild(h("button", { class: "ghost small", type: "button", title: v.label + (v.sensitive ? " (sensitive)" : ""), text: "{{" + v.name + "}}", on: { click: function () {
          var el = document.activeElement === f.title ? f.title : f.body; var s = el.selectionStart == null ? el.value.length : el.selectionStart;
          el.value = el.value.slice(0, s) + "{{" + v.name + "}}" + el.value.slice(el.selectionEnd == null ? s : el.selectionEnd); el.focus(); refresh();
        } } }));
      });
      card.appendChild(h("div", { class: "hint", text: "Tap a placeholder to insert it where the cursor is. Only these are accepted; nothing else is ever run." }));
      card.appendChild(chips);
      card.appendChild(field("Image link", f.img, "A plain https link. Optional."));
      card.appendChild(field("Deep link", f.link, "drop://… opens inside the app" + (meta.link_hosts.length ? ", or an https link to: " + meta.link_hosts.join(", ") : ". Links to websites need a host in Settings.") + " Optional. Check that the app handles a link before you rely on it."));
      card.appendChild(field("Action label", f.act, "Sent with the notification for the app; the phone does not show it as a button yet."));
      var prev = h("div", { class: "card", style: "background:var(--bg,transparent)" });
      card.appendChild(h("div", { class: "t", text: "Preview with sample values", style: "margin-top:12px" }));
      card.appendChild(prev);
      card.appendChild(out);
      var timer = null, n = 0;
      function refresh() {
        clearTimeout(timer);
        timer = setTimeout(function () {
          var mine = ++n;
          api("POST", "/admin/push-templates/preview", { title: f.title.value, body: f.body.value, image_url: f.img.value, deep_link: f.link.value, action_label: f.act.value }).then(function (r) {
            if (mine !== n || !r.body) return;
            prev.textContent = "";
            prev.appendChild(h("div", { class: "t", text: r.body.title || "(no title)" }));
            prev.appendChild(h("div", { text: r.body.body || "(no message)" }));
            if (r.body.deep_link) prev.appendChild(h("div", { class: "hint", text: "Opens: " + r.body.deep_link }));
            if (r.body.uses_sensitive) prev.appendChild(h("div", { class: "hint", text: "This text contains a sensitive value. It is hidden in the delivery log and never retried." }));
            var errs = r.body.errors || {}, lines = [];
            Object.keys(errs).forEach(function (k) { errs[k].forEach(function (m) { lines.push(m); }); });
            msg(out, lines.join(" "));
          });
        }, 350);
      }
      [f.title, f.body, f.img, f.link, f.act].forEach(function (el) { el.addEventListener("input", refresh); });
      refresh();
      var save = h("button", { text: "Save", style: "width:100%;margin-top:14px" });
      save.addEventListener("click", function () {
        save.disabled = true; msg(out, "");
        api(id ? "PUT" : "POST", "/admin/push-templates" + (id ? "/" + id : ""), {
          key: f.key.value.trim(), name: f.name.value.trim(), category: f.cat.value, audience: f.aud.value, title: f.title.value, body: f.body.value,
          image_url: ns(f.img), deep_link: ns(f.link), action_label: ns(f.act)
        }).then(function (r) { save.disabled = false; if (r.ok) { toast((r.body && r.body.message) || "Saved"); pagePushTemplates(root); } else msg(out, errText(r)); });
      });
      card.appendChild(save);
      root.appendChild(card);
      if (id && can("push_template send")) {
        var em = text("", "Email of a person with the new app");
        var tout = h("p", { class: "msg" });
        var send = h("button", { class: "ghost", text: "Send test", style: "width:100%;margin-top:8px" });
        send.addEventListener("click", function () {
          send.disabled = true; msg(tout, "");
          api("POST", "/admin/push-templates/" + id + "/test", { email: em.value.trim() }).then(function (r) { send.disabled = false; msg(tout, r.ok ? (r.body && r.body.message) || "Sent" : errText(r), r.ok); });
        });
        root.appendChild(h("div", { class: "card" }, h("div", { class: "t", text: "Send a test" }), h("div", { class: "hint", text: "Sends the saved wording with sample values to one person, even if the template is switched off. Save first to test your latest edit. Limit: 20 an hour." }), em, tout, send));
      }
      if (versions.length) {
        var vl = h("div", { class: "card" }, h("div", { class: "t", text: "History" }));
        versions.forEach(function (v) { vl.appendChild(h("div", { class: "item" }, h("div", { class: "main" }, h("div", { class: "t", text: "Version " + v.version + " · " + (v.note || "") }), h("div", { class: "s", text: new Date(v.created_at).toLocaleString() + " · “" + (v.snapshot && v.snapshot.title) + "” — " + (v.snapshot && v.snapshot.body) })))); });
        root.appendChild(vl);
      }
      root.appendChild(h("button", { class: "ghost", text: "Back", style: "width:100%;margin-top:8px", on: { click: function () { pagePushTemplates(root); } } }));
    });
  }

  var PL = { status: "", key: "", q: "", tests: "", page: 1 };
  function pushDeliveryLog(root) {
    loading(root);
    var qs = "?page=" + PL.page + (PL.status ? "&status=" + PL.status : "") + (PL.key ? "&template_key=" + encodeURIComponent(PL.key) : "") + (PL.q ? "&q=" + encodeURIComponent(PL.q) : "") + (PL.tests ? "&tests=" + PL.tests : "");
    api("GET", "/admin/push-deliveries" + qs).then(function (r) {
      var list = (r.body && r.body.data) || [], total = (r.body && r.body.total) || 0, per = (r.body && r.body.per_page) || 50;
      root.textContent = "";
      root.appendChild(head("Delivery log", "Every notification, one line per person. Sent means OneSignal accepted it, not that the phone showed it."));
      root.appendChild(ptTabs(root, "log"));
      var f = { st: select([["", "Any result"], ["sent", "Sent"], ["failed", "Failed"], ["skipped", "Skipped"], ["queued", "Waiting"]], PL.status), key: text(PL.key, "Template key"), q: text(PL.q, "Recipient email"), t: select([["", "Without tests"], ["include", "With tests"], ["only", "Tests only"]], PL.tests) };
      var go = function () { PL.status = f.st.value; PL.key = f.key.value.trim(); PL.q = f.q.value.trim(); PL.tests = f.t.value; PL.page = 1; pushDeliveryLog(root); };
      root.appendChild(h("div", { class: "card" }, h("div", { class: "grid2" }, f.st, f.t), h("div", { class: "grid2", style: "margin-top:8px" }, f.key, f.q), h("button", { class: "small", text: "Filter", style: "margin-top:8px", on: { click: go } })));
      var card = h("div", { class: "card" });
      if (!list.length) card.appendChild(h("div", { class: "empty", text: "Nothing logged yet." }));
      list.forEach(function (d) {
        card.appendChild(h("div", { class: "item" },
          h("div", { class: "main" },
            h("div", { class: "t", text: d.title }), h("div", { class: "s", text: d.body }),
            h("div", { class: "s", text: new Date(d.created_at).toLocaleString() + " · " + d.template_key + " · " + (d.email || "deleted user") + (d.ride_id ? " · ride " + d.ride_id : "") + (d.is_test ? " · test" : "") }),
            d.reason ? h("div", { class: "hint", text: d.reason + (d.status === "failed" ? (d.retryable ? " · will retry (attempt " + d.attempts + " of 3)" : " · not retried") : "") }) : null),
          h("span", { class: "pill " + (d.status === "sent" ? "on" : d.status === "failed" ? "warn" : ""), text: d.status === "queued" ? "Waiting" : d.status.charAt(0).toUpperCase() + d.status.slice(1) })));
      });
      root.appendChild(card);
      var pg = h("div", { class: "acts" });
      if (PL.page > 1) pg.appendChild(h("button", { class: "ghost small", text: "Newer", on: { click: function () { PL.page--; pushDeliveryLog(root); } } }));
      if (PL.page * per < total) pg.appendChild(h("button", { class: "ghost small", text: "Older", on: { click: function () { PL.page++; pushDeliveryLog(root); } } }));
      root.appendChild(pg);
    });
  }

  var PS = { days: "7" };
  function pushDeliveryStats(root) {
    loading(root);
    api("GET", "/admin/push-deliveries/stats?days=" + PS.days).then(function (r) {
      var s = (r.body) || {}, t = s.totals || {};
      root.textContent = "";
      root.appendChild(head("Delivery statistics", s.note || ""));
      root.appendChild(ptTabs(root, "stats"));
      var days = select([["1", "Last day"], ["7", "Last 7 days"], ["30", "Last 30 days"], ["90", "Last 90 days"]], PS.days);
      days.addEventListener("change", function () { PS.days = days.value; pushDeliveryStats(root); });
      root.appendChild(h("div", { class: "card" }, days,
        h("div", { class: "grid2", style: "margin-top:10px" }, h("div", {}, h("div", { class: "t", text: String(t.sent || 0) }), h("div", { class: "muted", text: "Sent" })), h("div", {}, h("div", { class: "t", text: String(t.failed || 0) }), h("div", { class: "muted", text: "Failed" }))),
        h("div", { class: "grid2", style: "margin-top:10px" }, h("div", {}, h("div", { class: "t", text: String(t.skipped || 0) }), h("div", { class: "muted", text: "Skipped (no phone, switched off, or repeat)" })), h("div", {}, h("div", { class: "t", text: String(t.queued || 0) }), h("div", { class: "muted", text: "Waiting" })))));
      var byT = h("div", { class: "card" }, h("div", { class: "t", text: "By template" }));
      if (!(s.by_template || []).length) byT.appendChild(h("div", { class: "empty", text: "No notifications in this period." }));
      (s.by_template || []).forEach(function (x) {
        byT.appendChild(h("div", { class: "item" }, h("div", { class: "main" }, h("div", { class: "t", text: x.template_key }), h("div", { class: "s", text: x.sent + " sent · " + x.failed + " failed · " + x.skipped + " skipped" })), h("span", { class: "pill", text: String(x.total) })));
      });
      root.appendChild(byT);
      var rs = h("div", { class: "card" }, h("div", { class: "t", text: "Why notifications failed or were skipped" }));
      if (!(s.reasons || []).length) rs.appendChild(h("div", { class: "empty", text: "None." }));
      (s.reasons || []).forEach(function (x) { rs.appendChild(h("div", { class: "item" }, h("div", { class: "main" }, h("div", { class: "s", text: x.reason })), h("span", { class: "pill warn", text: String(x.n) }))); });
      root.appendChild(rs);
      var dd = h("div", { class: "card" }, h("div", { class: "t", text: "By day" }));
      (s.by_day || []).forEach(function (x) { dd.appendChild(h("div", { class: "item" }, h("div", { class: "main" }, h("div", { class: "s", text: x.day + " · " + x.sent + " sent · " + x.failed + " failed · " + x.skipped + " skipped" })))); });
      root.appendChild(dd);
    });
  }

  // ---------- Email templates: the wording and look of every email, edited here, with branding and a delivery log ----------
  var ET = { q: "", category: "", audience: "", status: "", page: 1, meta: null };

  function etMeta() {
    if (ET.meta) return Promise.resolve(ET.meta);
    return api("GET", "/admin/email-templates/meta").then(function (r) { ET.meta = r.body || { variables: [], categories: [], audiences: [], brand: {} }; return ET.meta; });
  }
  function etLabel(id) { var c = ((ET.meta && ET.meta.categories) || []).filter(function (x) { return x.id === id; })[0]; return c ? c.label : id; }
  function etWho(a) { return a === "passenger" ? "Passengers" : a === "driver" ? "Drivers" : "Everyone (system)"; }
  function etTabs(root, active) {
    var tabs = [["list", "Templates", pageEmailTemplates], ["brand", "Branding", emailBranding], ["log", "Delivery log", emailDeliveryLog], ["stats", "Statistics", emailDeliveryStats]];
    var row = h("div", { class: "acts", style: "margin-bottom:12px" });
    tabs.forEach(function (t) { row.appendChild(h("button", { class: "small" + (t[0] === active ? "" : " ghost"), text: t[1], on: { click: function () { t[2](root); } } })); });
    return row;
  }

  function pageEmailTemplates(root) {
    loading(root);
    etMeta().then(function () {
      var qs = "?page=" + ET.page + (ET.q ? "&q=" + encodeURIComponent(ET.q) : "") + (ET.category ? "&category=" + ET.category : "") + (ET.audience ? "&audience=" + ET.audience : "") + (ET.status ? "&status=" + ET.status : "");
      return api("GET", "/admin/email-templates" + qs);
    }).then(function (r) {
      var list = (r.body && r.body.data) || [], total = (r.body && r.body.total) || 0, per = (r.body && r.body.per_page) || 50;
      root.textContent = "";
      root.appendChild(head("Email templates", "The wording and look of every email DROP sends. Changes apply to the next email. Switching a template off stops that email completely.",
        can("email_template add") ? h("button", { text: "New template", on: { click: function () { emailTemplateForm(root, null); } } }) : null));
      root.appendChild(etTabs(root, "list"));
      var f = {
        q: text(ET.q, "Search key, name, subject or wording"),
        cat: select([["", "All categories"]].concat(ET.meta.categories.map(function (c) { return [c.id, c.label]; })), ET.category),
        aud: select([["", "Everyone"], ["passenger", "Passengers"], ["driver", "Drivers"], ["system", "System"]], ET.audience),
        st: select([["", "Active and off"], ["active", "Active"], ["inactive", "Switched off"], ["archived", "Archived"], ["all", "All"]], ET.status)
      };
      var go = function () { ET.q = f.q.value.trim(); ET.category = f.cat.value; ET.audience = f.aud.value; ET.status = f.st.value; ET.page = 1; pageEmailTemplates(root); };
      f.q.addEventListener("keydown", function (e) { if (e.key === "Enter") go(); });
      [f.cat, f.aud, f.st].forEach(function (el) { el.addEventListener("change", go); });
      root.appendChild(h("div", { class: "card" }, f.q, h("div", { class: "grid2", style: "margin-top:8px" }, f.cat, f.aud), h("div", { style: "margin-top:8px" }, f.st),
        h("button", { class: "small", text: "Search", style: "margin-top:8px", on: { click: go } })));
      var card = h("div", { class: "card" });
      if (!list.length) card.appendChild(h("div", { class: "empty", text: "No templates match." }));
      list.forEach(function (t) {
        var acts = h("div", { class: "acts" });
        if (can("email_template edit")) {
          acts.appendChild(h("button", { class: "ghost small", text: "Edit", on: { click: function () { emailTemplateForm(root, t.id); } } }));
          if (t.status !== "archived" && !t.locked) acts.appendChild(h("button", { class: "ghost small", text: t.status === "active" ? "Switch off" : "Switch on", on: { click: function () {
            api("POST", "/admin/email-templates/" + t.id + "/status", { status: t.status === "active" ? "inactive" : "active" }).then(function (x) { toast(x.ok ? (x.body && x.body.message) || "Saved" : errText(x), !x.ok); if (x.ok) pageEmailTemplates(root); });
          } } }));
          if (!t.locked) acts.appendChild(h("button", { class: "ghost small", text: t.status === "archived" ? "Restore" : "Archive", on: { click: function () {
            api("POST", "/admin/email-templates/" + t.id + "/status", { status: t.status === "archived" ? "inactive" : "archived" }).then(function (x) { toast(x.ok ? (x.body && x.body.message) || "Saved" : errText(x), !x.ok); if (x.ok) pageEmailTemplates(root); });
          } } }));
        }
        if (can("email_template add")) acts.appendChild(h("button", { class: "ghost small", text: "Duplicate", on: { click: function () {
          api("POST", "/admin/email-templates/" + t.id + "/duplicate").then(function (x) { toast(x.ok ? (x.body && x.body.message) || "Duplicated" : errText(x), !x.ok); if (x.ok) pageEmailTemplates(root); });
        } } }));
        if (can("email_template delete") && !t.is_system) acts.appendChild(h("button", { class: "danger small", text: "Delete", on: { click: function () {
          confirmDo("Delete template " + t.name + "? Its delivery history is kept.", function () { api("DELETE", "/admin/email-templates/" + t.id).then(function (x) { toast(x.ok ? "Deleted" : errText(x), !x.ok); if (x.ok) pageEmailTemplates(root); }); });
        } } }));
        card.appendChild(h("div", { class: "item" },
          h("div", { class: "main" },
            h("div", { class: "t", text: t.name }),
            h("div", { class: "s", text: t.key + " · " + etLabel(t.category) + " · " + etWho(t.audience) + (t.is_system ? " · Built in" : " · Custom") + " · v" + t.version }),
            h("div", { class: "s", text: "Subject: " + t.subject }),
            t.connected ? null : h("div", { class: "hint", text: t.connection_note || "Nothing sends this yet." }),
            t.locked ? h("div", { class: "hint", text: t.connection_note }) : null,
            h("div", { style: "margin-top:8px" }, acts)),
          h("div", {}, h("span", { class: "pill " + (t.status === "active" ? "on" : t.status === "archived" ? "warn" : ""), text: t.status === "active" ? "On" : t.status === "archived" ? "Archived" : "Off" }))));
      });
      root.appendChild(card);
      if (total > per) {
        var pg = h("div", { class: "acts" });
        if (ET.page > 1) pg.appendChild(h("button", { class: "ghost small", text: "Previous", on: { click: function () { ET.page--; pageEmailTemplates(root); } } }));
        pg.appendChild(h("span", { class: "muted", text: "Page " + ET.page + " of " + Math.ceil(total / per) }));
        if (ET.page * per < total) pg.appendChild(h("button", { class: "ghost small", text: "Next", on: { click: function () { ET.page++; pageEmailTemplates(root); } } }));
        root.appendChild(pg);
      }
    });
  }

  function emailTemplateForm(root, id) {
    loading(root);
    Promise.all([etMeta(), id ? api("GET", "/admin/email-templates/" + id) : Promise.resolve(null)]).then(function (res) {
      var meta = res[0], got = res[1], t = (got && got.body && got.body.data) || {}, versions = (got && got.body && got.body.versions) || [];
      if (id && !t.id) { root.textContent = ""; root.appendChild(h("div", { class: "empty", text: "Template not found." })); return; }
      root.textContent = "";
      root.appendChild(head(id ? "Edit email template" : "New email template", id ? t.key : "Write the subject and body, add placeholders, and check the preview. A new template starts switched off."));
      var card = h("div", { class: "card" });
      var f = {
        name: text(t.name), key: text(t.key, "e.g. email.passenger.promo_weekend"),
        cat: select(meta.categories.map(function (c) { return [c.id, c.label]; }), t.category || "ride"),
        aud: select([["passenger", "Passengers"], ["driver", "Drivers"], ["system", "System"]], t.audience || "passenger"),
        subject: text(t.subject), pre: text(t.preheader, "Preview line shown after the subject (optional)"),
        html: h("textarea", { rows: 14, style: "font-family:ui-monospace,Menlo,Consolas,monospace;font-size:13px" }), txt: h("textarea", { rows: 8 })
      };
      f.html.value = t.html_body || "<h1 style=\"margin:0 0 16px;font-size:22px\">Hello {{recipient_name}}</h1>\n<p style=\"margin:0 0 14px\">Write your message here.</p>";
      f.txt.value = t.text_body || "Hello {{recipient_name}}\n\nWrite your message here.";
      var locked = !!t.is_system;
      if (id) f.key.disabled = true;
      if (locked) { f.cat.disabled = true; f.aud.disabled = true; }
      var out = h("p", { class: "msg" });
      card.appendChild(field("Name", f.name));
      card.appendChild(field("Key", f.key, id ? "The key cannot change. It is how DROP finds this template." : "Lowercase words joined by dots. Must be unique."));
      card.appendChild(h("div", { class: "grid2" }, field("Category", f.cat), field("Who receives it", f.aud)));
      if (t.connection_note) card.appendChild(h("div", { class: "hint", text: t.connection_note }));
      card.appendChild(field("Subject", f.subject, "One line of plain text, up to 150 characters. It shows on lock screens, so it cannot contain a code or secure link."));
      card.appendChild(field("Preview line", f.pre, "The grey text many inboxes show after the subject. Optional."));
      card.appendChild(field("Email body (HTML)", f.html, "Only the message itself: DROP adds the logo, colours, footer and mobile layout. Allowed: " + meta.allowed_html));
      card.appendChild(field("Plain-text version", f.txt, "Shown by email apps that do not show HTML, and used by spam filters. Keep it in step with the HTML."));
      var chips = h("div", { class: "checks" });
      meta.variables.forEach(function (v) {
        chips.appendChild(h("button", { class: "ghost small", type: "button", title: v.label + (v.sensitive ? " (sensitive)" : "") + (v.link ? " (link)" : ""), text: "{{" + v.name + "}}", on: { click: function () {
          var el = [f.subject, f.pre, f.html, f.txt].indexOf(document.activeElement) >= 0 ? document.activeElement : f.html; var s = el.selectionStart == null ? el.value.length : el.selectionStart;
          el.value = el.value.slice(0, s) + "{{" + v.name + "}}" + el.value.slice(el.selectionEnd == null ? s : el.selectionEnd); el.focus(); refresh();
        } } }));
      });
      card.appendChild(h("div", { class: "hint", text: "Tap a placeholder to insert it where the cursor is. Only these are accepted; values are escaped and nothing is ever run. Links can only use {{action_url}}." }));
      card.appendChild(chips);
      var modes = h("div", { class: "acts", style: "margin-top:12px" });
      var mode = "light", showText = false, last = null;
      var frame = h("iframe", { sandbox: "", title: "Email preview", style: "width:100%;height:520px;border:1px solid var(--line,#ccc);border-radius:10px;background:#fff" });
      var plain = h("pre", { style: "white-space:pre-wrap;font-size:13px;display:none;margin:0" });
      var ptn = [["light", "Light"], ["dark", "Dark"], ["text", "Plain text"]], btns = {};
      ptn.forEach(function (p) { btns[p[0]] = h("button", { class: "small ghost", type: "button", text: p[1], on: { click: function () { if (p[0] === "text") showText = true; else { showText = false; mode = p[0]; } refresh(); } } }); modes.appendChild(btns[p[0]]); });
      card.appendChild(h("div", { class: "t", text: "Preview with sample values", style: "margin-top:12px" }));
      card.appendChild(modes);
      var subj = h("div", { class: "t", style: "margin:8px 0" });
      card.appendChild(subj); card.appendChild(frame); card.appendChild(plain);
      var note = h("div", { class: "hint" });
      card.appendChild(note); card.appendChild(out);
      var timer = null, n = 0;
      function refresh() {
        clearTimeout(timer);
        timer = setTimeout(function () {
          var mine = ++n;
          api("POST", "/admin/email-templates/preview", { subject: f.subject.value, preheader: f.pre.value, html_body: f.html.value, text_body: f.txt.value, scheme: mode }).then(function (r) {
            if (mine !== n || !r.body) return;
            last = r.body;
            subj.textContent = r.body.subject ? "Subject: " + r.body.subject : "";
            frame.style.display = showText ? "none" : ""; plain.style.display = showText ? "" : "none";
            if (r.body.html) frame.setAttribute("srcdoc", r.body.html); else frame.setAttribute("srcdoc", "<p style=\"font-family:sans-serif;padding:16px\">Fix the problems below to see the preview.</p>");
            plain.textContent = r.body.text || "";
            Object.keys(btns).forEach(function (k) { btns[k].className = "small" + ((showText ? k === "text" : k === mode) ? "" : " ghost"); });
            note.textContent = (r.body.uses_sensitive ? "This email contains a code or secure link. It is hidden in the delivery log, its body is not kept, and it is never retried. " : "") + (r.body.note || "");
            var errs = r.body.errors || {}, lines = [];
            Object.keys(errs).forEach(function (k) { errs[k].forEach(function (m) { lines.push(m); }); });
            msg(out, lines.join(" "));
          });
        }, 400);
      }
      [f.subject, f.pre, f.html, f.txt].forEach(function (el) { el.addEventListener("input", refresh); });
      refresh();
      var save = h("button", { text: "Save", style: "width:100%;margin-top:14px" });
      save.addEventListener("click", function () {
        save.disabled = true; msg(out, "");
        api(id ? "PUT" : "POST", "/admin/email-templates" + (id ? "/" + id : ""), {
          key: f.key.value.trim(), name: f.name.value.trim(), category: f.cat.value, audience: f.aud.value, subject: f.subject.value, preheader: ns(f.pre), html_body: f.html.value, text_body: f.txt.value
        }).then(function (r) { save.disabled = false; if (r.ok) { toast((r.body && r.body.message) || "Saved"); pageEmailTemplates(root); } else msg(out, errText(r)); });
      });
      card.appendChild(save);
      root.appendChild(card);
      if (id && can("email_template send")) {
        var em = text("", "Email of a DROP account (yours is fine)");
        var tout = h("p", { class: "msg" });
        var send = h("button", { class: "ghost", text: "Send test", style: "width:100%;margin-top:8px" });
        send.addEventListener("click", function () {
          send.disabled = true; msg(tout, "");
          api("POST", "/admin/email-templates/" + id + "/test", { email: em.value.trim() }).then(function (r) { send.disabled = false; msg(tout, r.ok ? (r.body && r.body.message) || "Sent" : errText(r), r.ok); });
        });
        root.appendChild(h("div", { class: "card" }, h("div", { class: "t", text: "Send a test" }), h("div", { class: "hint", text: "Sends the saved template with sample values to one DROP account, even if the template is switched off. Save first to test your latest edit. Check it in both light and dark mode on your phone. Limit: 20 an hour." }), em, tout, send));
      }
      if (versions.length) {
        var vl = h("div", { class: "card" }, h("div", { class: "t", text: "History" }));
        versions.forEach(function (v) {
          var row = h("div", { class: "item" }, h("div", { class: "main" }, h("div", { class: "t", text: "Version " + v.version + " · " + (v.note || "") }), h("div", { class: "s", text: new Date(v.created_at).toLocaleString() + " · “" + ((v.snapshot && v.snapshot.subject) || "") + "”" })));
          if (id && can("email_template edit") && v.version !== t.version) row.appendChild(h("button", { class: "ghost small", text: "Restore", on: { click: function () {
            confirmDo("Put version " + v.version + " back as the current wording? It is saved as a new version.", function () { api("POST", "/admin/email-templates/" + id + "/restore", { version: v.version }).then(function (x) { toast(x.ok ? (x.body && x.body.message) || "Restored" : errText(x), !x.ok); if (x.ok) emailTemplateForm(root, id); }); });
          } } }));
          vl.appendChild(row);
        });
        root.appendChild(vl);
      }
      root.appendChild(h("button", { class: "ghost", text: "Back", style: "width:100%;margin-top:8px", on: { click: function () { pageEmailTemplates(root); } } }));
    });
  }

  function emailBranding(root) {
    loading(root);
    api("GET", "/admin/email-branding").then(function (r) {
      var b = (r.body && r.body.data) || {};
      root.textContent = "";
      root.appendChild(head("Email branding", "The logo, colour and footer wrapped around every email. Applies to the next email sent."));
      root.appendChild(etTabs(root, "brand"));
      var f = { name: text(b.brand_name), logo: text(b.logo_url, "https://… plain https link to a PNG or JPG (optional)"), accent: text(b.accent, "#FF8A00"), foot: text(b.footer_note), sup: text(b.support_email, "support@yourdomain.com"), addr: text(b.address, "Company address (optional)") };
      var out = h("p", { class: "msg" });
      var card = h("div", { class: "card" });
      card.appendChild(field("Brand name", f.name)); card.appendChild(field("Logo link", f.logo, "Use a PNG with a solid or light background so it stays readable when an email app switches to dark mode. Without a logo the brand name is shown."));
      card.appendChild(field("Button and accent colour", f.accent, "A hex colour like #FF8A00. The button text switches between dark and white so it stays readable.")); card.appendChild(field("Footer note", f.foot));
      card.appendChild(field("Support email", f.sup, "Shown in the footer and available as {{support_email}}.")); card.appendChild(field("Address", f.addr));
      var save = h("button", { text: "Save branding", style: "width:100%;margin-top:14px" });
      save.addEventListener("click", function () {
        save.disabled = true; msg(out, "");
        api("PUT", "/admin/email-branding", { brand_name: f.name.value.trim(), logo_url: ns(f.logo), accent: ns(f.accent), footer_note: f.foot.value.trim(), support_email: ns(f.sup), address: f.addr.value.trim() }).then(function (x) {
          save.disabled = false; if (x.ok) { ET.meta = null; msg(out, (x.body && x.body.message) || "Saved", true); } else msg(out, errText(x));
        });
      });
      if (can("email_template edit")) { card.appendChild(out); card.appendChild(save); } else card.appendChild(h("div", { class: "hint", text: "You can view branding but not change it." }));
      root.appendChild(card);
    });
  }

  var EL = { status: "", key: "", q: "", tests: "", page: 1 };
  function emailDeliveryLog(root) {
    loading(root);
    var qs = "?page=" + EL.page + (EL.status ? "&status=" + EL.status : "") + (EL.key ? "&template_key=" + encodeURIComponent(EL.key) : "") + (EL.q ? "&q=" + encodeURIComponent(EL.q) : "") + (EL.tests ? "&tests=" + EL.tests : "");
    api("GET", "/admin/email-deliveries" + qs).then(function (r) {
      var list = (r.body && r.body.data) || [], total = (r.body && r.body.total) || 0, per = (r.body && r.body.per_page) || 50;
      root.textContent = "";
      root.appendChild(head("Email delivery log", "Every email, one line per person. Sent means the email provider accepted it, not that it reached the inbox. Tap an email to inspect it."));
      root.appendChild(etTabs(root, "log"));
      var f = { st: select([["", "Any result"], ["sent", "Sent"], ["failed", "Failed"], ["skipped", "Skipped"], ["queued", "Waiting"]], EL.status), key: text(EL.key, "Template key"), q: text(EL.q, "Recipient email"), t: select([["", "Without tests"], ["include", "With tests"], ["only", "Tests only"]], EL.tests) };
      var go = function () { EL.status = f.st.value; EL.key = f.key.value.trim(); EL.q = f.q.value.trim(); EL.tests = f.t.value; EL.page = 1; emailDeliveryLog(root); };
      root.appendChild(h("div", { class: "card" }, h("div", { class: "grid2" }, f.st, f.t), h("div", { class: "grid2", style: "margin-top:8px" }, f.key, f.q), h("button", { class: "small", text: "Filter", style: "margin-top:8px", on: { click: go } })));
      var card = h("div", { class: "card" });
      if (!list.length) card.appendChild(h("div", { class: "empty", text: "Nothing logged yet." }));
      list.forEach(function (d) {
        card.appendChild(h("div", { class: "item", style: "cursor:pointer", on: { click: function () { emailDeliveryDetail(root, d.id); } } },
          h("div", { class: "main" },
            h("div", { class: "t", text: d.subject }),
            h("div", { class: "s", text: new Date(d.created_at).toLocaleString() + " · " + d.template_key + " · " + d.to_email + (d.ride_id ? " · ride " + d.ride_id : "") + (d.is_test ? " · test" : "") }),
            d.reason ? h("div", { class: "hint", text: d.reason + (d.status === "failed" ? (d.retryable ? " · will retry (attempt " + d.attempts + " of 3)" : " · not retried") : "") }) : null),
          h("span", { class: "pill " + (d.status === "sent" ? "on" : d.status === "failed" ? "warn" : ""), text: d.status === "queued" ? "Waiting" : d.status.charAt(0).toUpperCase() + d.status.slice(1) })));
      });
      root.appendChild(card);
      var pg = h("div", { class: "acts" });
      if (EL.page > 1) pg.appendChild(h("button", { class: "ghost small", text: "Newer", on: { click: function () { EL.page--; emailDeliveryLog(root); } } }));
      if (EL.page * per < total) pg.appendChild(h("button", { class: "ghost small", text: "Older", on: { click: function () { EL.page++; emailDeliveryLog(root); } } }));
      root.appendChild(pg);
    });
  }

  function emailDeliveryDetail(root, id) {
    loading(root);
    api("GET", "/admin/email-deliveries/" + id).then(function (r) {
      var d = r.body && r.body.data;
      root.textContent = "";
      if (!d) { root.appendChild(h("div", { class: "empty", text: "Not found." })); return; }
      root.appendChild(head("Email " + d.id, d.template_key));
      var card = h("div", { class: "card" });
      var line = function (k, v) { if (v !== null && v !== undefined && v !== "") card.appendChild(h("div", { class: "s", text: k + ": " + v })); };
      line("Result", d.status); line("To", d.to_email); line("Subject", d.subject); line("Created", new Date(d.created_at).toLocaleString());
      line("Sent", d.sent_at ? new Date(d.sent_at).toLocaleString() : ""); line("Attempts", d.attempts); line("Provider answered with status", d.provider_status);
      line("Provider message id", d.provider_id); line("Ride", d.ride_id); line("Test send", d.is_test ? "yes" : ""); line("Next retry", d.next_retry_at ? new Date(d.next_retry_at).toLocaleString() : "");
      if (d.reason) card.appendChild(h("div", { class: "hint", text: "Reason: " + d.reason }));
      if (r.body.explanation) card.appendChild(h("div", { class: "hint", text: r.body.explanation }));
      if (r.body.body_note) card.appendChild(h("div", { class: "hint", text: r.body.body_note }));
      root.appendChild(card);
      if (d.html_body) root.appendChild(h("div", { class: "card" }, h("div", { class: "t", text: "What was sent" }), h("iframe", { sandbox: "", title: "Sent email", srcdoc: d.html_body, style: "width:100%;height:460px;border:1px solid var(--line,#ccc);border-radius:10px;background:#fff;margin-top:8px" })));
      root.appendChild(h("button", { class: "ghost", text: "Back", style: "width:100%;margin-top:8px", on: { click: function () { emailDeliveryLog(root); } } }));
    });
  }

  var ES = { days: "7" };
  function emailDeliveryStats(root) {
    loading(root);
    api("GET", "/admin/email-deliveries/stats?days=" + ES.days).then(function (r) {
      var s = (r.body) || {}, t = s.totals || {};
      root.textContent = "";
      root.appendChild(head("Email statistics", s.note || ""));
      root.appendChild(etTabs(root, "stats"));
      var days = select([["1", "Last day"], ["7", "Last 7 days"], ["30", "Last 30 days"], ["90", "Last 90 days"]], ES.days);
      days.addEventListener("change", function () { ES.days = days.value; emailDeliveryStats(root); });
      root.appendChild(h("div", { class: "card" }, days,
        h("div", { class: "grid2", style: "margin-top:10px" }, h("div", {}, h("div", { class: "t", text: String(t.sent || 0) }), h("div", { class: "muted", text: "Sent" })), h("div", {}, h("div", { class: "t", text: String(t.failed || 0) }), h("div", { class: "muted", text: "Failed" }))),
        h("div", { class: "grid2", style: "margin-top:10px" }, h("div", {}, h("div", { class: "t", text: String(t.skipped || 0) }), h("div", { class: "muted", text: "Skipped (no address, switched off, or repeat)" })), h("div", {}, h("div", { class: "t", text: String(t.queued || 0) }), h("div", { class: "muted", text: "Waiting" })))));
      var byT = h("div", { class: "card" }, h("div", { class: "t", text: "By template" }));
      if (!(s.by_template || []).length) byT.appendChild(h("div", { class: "empty", text: "No emails in this period." }));
      (s.by_template || []).forEach(function (x) {
        byT.appendChild(h("div", { class: "item" }, h("div", { class: "main" }, h("div", { class: "t", text: x.template_key }), h("div", { class: "s", text: x.sent + " sent · " + x.failed + " failed · " + x.skipped + " skipped" })), h("span", { class: "pill", text: String(x.total) })));
      });
      root.appendChild(byT);
      var rs = h("div", { class: "card" }, h("div", { class: "t", text: "Why emails failed or were skipped" }));
      if (!(s.reasons || []).length) rs.appendChild(h("div", { class: "empty", text: "None." }));
      (s.reasons || []).forEach(function (x) { rs.appendChild(h("div", { class: "item" }, h("div", { class: "main" }, h("div", { class: "s", text: x.reason })), h("span", { class: "pill warn", text: String(x.n) }))); });
      root.appendChild(rs);
      var dd = h("div", { class: "card" }, h("div", { class: "t", text: "By day" }));
      (s.by_day || []).forEach(function (x) { dd.appendChild(h("div", { class: "item" }, h("div", { class: "main" }, h("div", { class: "s", text: x.day + " · " + x.sent + " sent · " + x.failed + " failed · " + x.skipped + " skipped" })))); });
      root.appendChild(dd);
    });
  }

  // ---------- Live operations: command center, fleet map, live rides and the dispatcher console ----------
  // Everything here reads live data. A figure the server cannot read is shown as "Not available", never as 0.
  var OPS = { focusRide: null, fleetFilter: "all", ridesFilter: "all_live", region: "" };
  var OPS_STATES = {
    available: ["Available", "#22A06B"], approaching_pickup: ["Heading to pickup", "#F59E0B"], arrived: ["Arrived at pickup", "#8B5CF6"],
    on_trip: ["On a trip", "#2563EB"], multi_stop: ["Multi-stop trip", "#0891B2"], unavailable: ["Online, unavailable", "#6B7280"]
  };
  var OPS_RIDE_STATUS = { searching: "Waiting for a driver", accepted: "Driver assigned", arrived: "Driver arrived", in_progress: "In progress", completed: "Completed", cancelled: "Cancelled", expired: "Expired" };
  var OPS_FILTERS = [["all_live", "All live"], ["pending", "Pending"], ["unassigned", "Unassigned"], ["assigned", "Assigned"], ["approaching", "Driver approaching"], ["arrived", "Driver arrived"], ["in_progress", "In progress"], ["multi_stop", "Multi-stop"], ["airport_pickup", "Airport Pickup"], ["airport_drop", "Airport Drop"], ["completed", "Completed"], ["cancelled", "Cancelled"], ["expired", "Expired"]];
  var OPS_FILTER_HELP = {
    pending: "Waiting for any driver to accept.", unassigned: "Waiting longer than the unassigned limit: needs a dispatcher.", assigned: "Has a driver and is not finished.",
    approaching: "A driver accepted and is on the way to the pickup.", arrived: "The driver is at the pickup.", in_progress: "The trip has started.",
    multi_stop: "Rides with one or more extra stops.", airport_pickup: "Airport Pickup bookings.", airport_drop: "Airport Drop bookings.",
    completed: "Finished today (or in the window you chose).", cancelled: "Cancelled today (or in the window you chose).", expired: "Nobody accepted in time."
  };
  var OPS_CANCEL = [["passenger_request", "Passenger asked to cancel (cancellation fee rules apply)"], ["no_driver_available", "No driver available"], ["driver_unreachable", "Driver unreachable"], ["passenger_unreachable", "Passenger unreachable"], ["safety", "Safety concern"], ["duplicate", "Duplicate booking"], ["operational_issue", "Operational issue"], ["other", "Other"]];
  var OPS_ESC = [["delay", "Delay"], ["driver_unreachable", "Driver unreachable"], ["passenger_unreachable", "Passenger unreachable"], ["payment", "Payment problem"], ["safety", "Safety"], ["vehicle", "Vehicle problem"], ["other", "Other"]];
  var OPS_DELAY = { waiting_for_driver: "Still waiting for a driver", slow_pickup: "Driver has not reached the pickup", overlong_trip: "Trip is taking much longer than quoted", driver_location_stale: "Driver's location is out of date" };

  function opsEvery(root, ms, fn) {
    var t = setInterval(function () { if (!root.isConnected) { clearInterval(t); return; } if (!document.hidden) fn(); }, ms);
  }
  function opsDur(sec) {
    if (sec == null) return "";
    if (sec < 60) return sec + " s";
    if (sec < 3600) return Math.round(sec / 60) + " min";
    return Math.floor(sec / 3600) + " h " + Math.round((sec % 3600) / 60) + " min";
  }
  function opsTime(iso) { return iso ? new Date(iso).toLocaleString("en-NG", { hour: "2-digit", minute: "2-digit", second: "2-digit", day: "2-digit", month: "short" }) : "-"; }
  function opsFresh(f) {
    if (!f || f.state === "unknown") return h("span", { class: "pill warn", text: "No location" });
    var t = opsDur(f.age_seconds) + " ago";
    if (f.state === "fresh") return h("span", { class: "pill on", text: "Live · " + t });
    return h("span", { class: "pill warn", text: (f.state === "delayed" ? "Delayed · " : "Out of date · ") + t });
  }
  function opsMoney(list) {
    if (!list || !list.length) return "0";
    return list.map(function (m) { return (m.currency === "NGN" || !m.currency ? "₦" : m.currency + " ") + Number(m.amount).toLocaleString("en-NG", { maximumFractionDigits: 2 }); }).join(" + ");
  }
  function opsKv(k, v) { return h("div", { class: "kv" }, h("span", { class: "k", text: k }), h("span", { text: v == null || v === "" ? "-" : String(v), style: "text-align:right;min-width:0;overflow-wrap:anywhere" })); }
  function opsGoRide(id) { OPS.focusRide = id; if (location.hash === "#/ops-rides") route(); else location.hash = "#/ops-rides"; }
  function opsChips(opts, cur, on) {
    var box = h("div", { class: "tabs wrap" });
    opts.forEach(function (o) { box.appendChild(h("button", { class: cur === o[0] ? "active" : "", text: o[1], on: { click: function () { on(o[0]); } } })); });
    return box;
  }

  // ---- Command center ----
  var OPS_TILES = [
    ["rides_today", "Rides today", "ops-rides"], ["completed_today", "Completed today", null], ["active_rides", "Active rides", "ops-rides"], ["pending_rides", "Pending rides", "ops-dispatch"],
    ["cancelled_today", "Cancelled today", null], ["expired_today", "Expired today", null], ["online_drivers", "Online drivers", "ops-fleet"], ["available_drivers", "Available drivers", "ops-fleet"],
    ["drivers_on_trips", "Drivers on trips", "ops-fleet"], ["pending_driver_applications", "Pending driver applications", "driver-applications"], ["airport_bookings_today", "Airport bookings today", null],
    ["gross_ride_value_today", "Gross ride value today", null], ["platform_revenue_today", "Platform revenue today", null], ["driver_earnings_today", "Driver earnings today", null],
    ["pending_payouts", "Pending payouts", "payouts"], ["sos_incidents", "SOS incidents", "sos"], ["open_escalations", "Open escalations", null]
  ];
  function opsTileValue(key, m) {
    if (!m || !m.available) return null;
    var v = m.value;
    if (key === "pending_payouts") return v.count + (v.count ? " · " + opsMoney(v.by_currency) : "");
    if (key === "sos_incidents") return v.open + " new · " + v.acknowledged + " being handled · " + v.today + " today";
    if (Array.isArray(v)) return opsMoney(v);
    return String(v);
  }
  function pageOpsDashboard(root) {
    loading(root);
    var stamp = h("span", { class: "muted" });
    var body = h("div");
    var refreshBtn = h("button", { class: "ghost small", text: "Refresh", on: { click: function () { load(); } } });
    root.textContent = "";
    root.appendChild(head("Command center", "Live figures from the database. Today starts at midnight Lagos time. Refreshes every 15 seconds.", h("div", { class: "acts" }, stamp, refreshBtn)));
    root.appendChild(body);
    function load() {
      Promise.all([api("GET", "/admin/ops/metrics"), can("ops_ride list") ? api("GET", "/admin/ops/attention") : Promise.resolve(null)]).then(function (res) {
        var r = res[0], a = res[1];
        body.textContent = "";
        if (!r.ok) { body.appendChild(h("div", { class: "card" }, h("div", { class: "empty", text: errText(r) }))); return; }
        stamp.textContent = "Updated " + opsTime(r.body.generated_at);
        var grid = h("div", { class: "tiles" });
        OPS_TILES.forEach(function (t) {
          var m = r.body.metrics[t[0]], val = opsTileValue(t[0], m);
          var tile = h("div", { class: "tile" + (t[2] ? " link" : "") },
            h("div", { class: "tl", text: t[1] }),
            val === null ? h("div", { class: "tv off", text: "Not available" }) : h("div", { class: "tv", text: val }),
            m && !m.available ? h("div", { class: "tn", text: m.reason }) : (m && m.note ? h("div", { class: "tn", text: m.note }) : null));
          if (t[2]) tile.addEventListener("click", function () { location.hash = "#/" + t[2]; });
          grid.appendChild(tile);
        });
        body.appendChild(grid);
        if (a && a.ok) {
          var att = h("div", { class: "card" }, h("h3", { text: "Needs attention" }));
          var d = a.body.delays || [];
          if (!d.length) att.appendChild(h("div", { class: "empty", text: "No delayed rides right now." }));
          d.forEach(function (x) {
            att.appendChild(h("div", { class: "item" },
              h("div", { class: "main" }, h("div", { class: "t", text: "Ride #" + x.ride_id + " · " + (OPS_DELAY[x.kind] || x.kind) }),
                h("div", { class: "s", text: [x.passenger, x.pickup, x.minutes >= 0 ? x.minutes + " min" : "no location ever received"].filter(Boolean).join(" · ") })),
              h("button", { class: "ghost small", text: "Open", on: { click: function () { opsGoRide(x.ride_id); } } })));
          });
          att.appendChild(h("div", { class: "hint", text: "Rules: unassigned after " + a.body.rules.unassigned_after_seconds + " s, slow pickup after " + a.body.rules.slow_pickup_minutes + " min, location out of date after " + a.body.rules.stale_minutes + " min. A trip is overlong past 1.5× its quoted time." }));
          body.appendChild(att);
          var esc = h("div", { class: "card" }, h("h3", { text: "Open escalations" }));
          if (!a.body.escalations.length) esc.appendChild(h("div", { class: "empty", text: "Nothing escalated." }));
          a.body.escalations.forEach(function (e) {
            var acts = h("div", { class: "acts" }, h("button", { class: "ghost small", text: "Open ride", on: { click: function () { opsGoRide(e.ride_id); } } }));
            if (can("ops_ride escalate")) acts.appendChild(h("button", { class: "small", text: "Resolve", on: { click: function () {
              var note = window.prompt("Resolution note (optional)"); if (note === null) return;
              api("POST", "/admin/ops/escalations/" + e.id + "/resolve", { note: note || undefined }).then(function (x) { toast(x.ok ? "Resolved" : errText(x), !x.ok); if (x.ok) load(); });
            } } }));
            esc.appendChild(h("div", { class: "item" }, h("div", { class: "main" }, h("div", { class: "t", text: "Ride #" + e.ride_id + " · " + e.category.replace(/_/g, " ") }), h("div", { class: "s", text: e.reason })),
              h("span", { class: "pill " + (e.severity === "normal" ? "" : "warn"), text: e.severity }), acts));
          });
          body.appendChild(esc);
        }
      });
    }
    load();
    opsEvery(root, 15000, load);
  }

  // ---- Fleet map ----
  function pageOpsFleet(root) {
    var map = null, layer = null, first = true, selected = null, data = null, L = null;
    var stamp = h("span", { class: "muted" });
    var chipsHost = h("div"), listHost = h("div"), detailHost = h("div"), mapHost = h("div", { class: "borderbox", text: "Loading map…" });
    var regionHost = h("div");
    root.appendChild(head("Fleet map", "Where drivers are right now. Positions come from each driver's phone; old or missing positions are labelled, never guessed. Refreshes every 10 seconds.", stamp));
    root.appendChild(h("div", { class: "card" }, regionHost, chipsHost));
    root.appendChild(h("div", { class: "card" }, mapHost));
    root.appendChild(detailHost);
    root.appendChild(listHost);
    if (can("region list")) api("GET", "/admin/regions").then(function (r) {
      var regs = (r.body && r.body.data) || [];
      var sel = select([["", "All regions"]].concat(regs.map(function (g) { return [g.id, g.name || ("Region " + g.id)]; })), OPS.region);
      sel.addEventListener("change", function () { OPS.region = sel.value; load(); });
      regionHost.appendChild(field("Region", sel));
    });
    loadLeaflet().then(function (l) { L = l; mapHost.textContent = ""; mapHost.className = "borderbox"; map = L.map(mapHost, { zoomControl: true }).setView([9.0765, 7.3986], 11); L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap" }).addTo(map); layer = L.layerGroup().addTo(map); map.invalidateSize(); if (data) draw(); }).catch(function () { mapHost.textContent = "The map could not load. The driver list below still works."; });

    var FILTERS = [["all", "All online"], ["available", "Available"], ["busy", "Busy"], ["approaching_pickup", "Approaching pickup"], ["arrived", "Arrived"], ["on_trip", "On a trip"], ["multi_stop", "Multi-stop"], ["airport", "Airport bookings"], ["unavailable", "Unavailable"], ["no_live_location", "No live location"]];
    function match(d) {
      var f = OPS.fleetFilter;
      if (f === "all") return true;
      if (f === "busy") return d.busy;
      if (f === "airport") return !!(d.ride && d.ride.airport);
      if (f === "no_live_location") return d.freshness.state === "stale" || d.freshness.state === "unknown";
      return d.state === f;
    }
    function draw() {
      if (!data) return;
      chipsHost.textContent = "";
      chipsHost.appendChild(opsChips(FILTERS.map(function (f) { var n = f[0] === "all" ? data.counts.online : f[0] === "busy" ? data.drivers.filter(function (d) { return d.busy; }).length : data.counts[f[0]]; return [f[0], f[1] + " (" + (n || 0) + ")"]; }), OPS.fleetFilter, function (v) { OPS.fleetFilter = v; draw(); }));
      var shown = data.drivers.filter(match);
      if (layer) {
        layer.clearLayers();
        var pts = [];
        shown.forEach(function (d) {
          if (!d.location) return;
          var st = OPS_STATES[d.state] || OPS_STATES.unavailable, old = d.freshness.state === "stale" || d.freshness.state === "unknown" || d.freshness.state === "delayed";
          var m = L.circleMarker([d.location.lat, d.location.lng], { radius: d.id === selected ? 12 : 9, color: d.ride && d.ride.airport ? "#111" : st[1], weight: d.ride && d.ride.airport ? 3 : 2, fillColor: st[1], fillOpacity: old ? 0.25 : 0.9, dashArray: old ? "3 3" : null });
          m.bindTooltip(d.name + " · " + st[0] + (old ? " · location " + d.freshness.state : ""));
          m.on("click", function () { selected = d.id; draw(); showDriver(d.id); });
          m.addTo(layer); pts.push([d.location.lat, d.location.lng]);
        });
        if (first && pts.length && map) { map.fitBounds(pts, { padding: [30, 30], maxZoom: 14 }); first = false; }
      }
      listHost.textContent = "";
      var card = h("div", { class: "card" }, h("h3", { text: shown.length + " driver" + (shown.length === 1 ? "" : "s") }));
      if (!shown.length) card.appendChild(h("div", { class: "empty", text: "No drivers match." }));
      shown.forEach(function (d) {
        var st = OPS_STATES[d.state] || OPS_STATES.unavailable;
        var sub = [d.vehicle.description, d.vehicle.plate, d.ride_type].filter(Boolean).join(" · ");
        var ride = d.ride ? "Ride #" + d.ride.id + (d.ride.stops ? " · stop " + d.ride.stops.done + "/" + d.ride.stops.total : "") + (d.ride.airport ? " · " + d.ride.airport.name + " (" + d.ride.airport.direction + ")" : "") : "";
        card.appendChild(h("div", { class: "item", style: "cursor:pointer", on: { click: function () { selected = d.id; draw(); showDriver(d.id); if (d.location && map) map.setView([d.location.lat, d.location.lng], Math.max(map.getZoom(), 14)); } } },
          h("span", { style: "width:12px;height:12px;border-radius:50%;flex:none;background:" + st[1] }),
          h("div", { class: "main" }, h("div", { class: "t", text: d.name }), h("div", { class: "s", text: st[0] + (d.offline_with_ride ? " · phone offline but ride still open" : "") + (sub ? " · " + sub : "") }), ride ? h("div", { class: "s", text: ride }) : null),
          opsFresh(d.freshness)));
      });
      listHost.appendChild(card);
    }
    function showDriver(id) {
      detailHost.textContent = "";
      detailHost.appendChild(h("div", { class: "card" }, h("div", { class: "empty", text: "Loading driver…" })));
      api("GET", "/admin/ops/drivers/" + id).then(function (r) {
        detailHost.textContent = "";
        if (!r.ok) { detailHost.appendChild(h("div", { class: "card" }, h("div", { class: "empty", text: errText(r) }))); return; }
        var d = r.body.data, v = d.vehicle, p = d.performance;
        var card = h("div", { class: "card" }, h("div", { class: "bar" }, h("div", { class: "grow" }, h("h3", { text: d.name }), h("div", { class: "muted", text: "Driver #" + d.id + (d.username ? " · @" + d.username : "") })),
          h("button", { class: "ghost small", text: "Close", on: { click: function () { selected = null; detailHost.textContent = ""; draw(); } } })));
        card.appendChild(opsKv("Status", (d.online ? (d.available ? "Online, available" : "Online, not available") : "Offline") + " · profile " + d.profile_status + " · account " + d.account_status + " · " + d.mode + " mode"));
        card.appendChild(opsKv("Vehicle", [v.colour, v.make, v.model, v.year].filter(Boolean).join(" ") || "Not on file"));
        card.appendChild(opsKv("Plate / seats", [v.plate || "no plate on file", v.seats ? v.seats + " seats" : "seats not on file"].join(" · ")));
        card.appendChild(opsKv("Ride type", d.ride_type.name));
        card.appendChild(opsKv("Last known location", d.location ? d.location.lat.toFixed(5) + ", " + d.location.lng.toFixed(5) : "None received"));
        card.appendChild(opsKv("Location time", d.location ? opsTime(d.location.at) : "-"));
        card.appendChild(h("div", { class: "kv" }, h("span", { class: "k", text: "Location freshness" }), opsFresh(d.freshness)));
        card.appendChild(opsKv("Current ride", d.current_ride ? "#" + d.current_ride.id + " · " + (OPS_RIDE_STATUS[d.current_ride.status] || d.current_ride.status) + (d.current_ride.airport ? " · airport" : "") : "None"));
        if (d.current_ride) card.appendChild(h("p", {}, h("button", { class: "small", text: "Open ride #" + d.current_ride.id, on: { click: function () { opsGoRide(d.current_ride.id); } } })));
        card.appendChild(opsKv("Completed", p.completed_today + " today · " + p.completed_30d + " in 30 days · " + p.completed_total + " total"));
        card.appendChild(opsKv("Rating", p.rating ? p.rating.average + " from " + p.rating.count + " rating" + (p.rating.count === 1 ? "" : "s") : "No ratings yet"));
        card.appendChild(opsKv("Earnings, last 30 days", opsMoney(p.earnings_30d)));
        card.appendChild(opsKv("Wallet / documents", (d.wallet_ok ? "Wallet OK" : "Wallet below minimum") + " · " + (d.documents_expired ? "a document has expired" : "documents OK")));
        p.unavailable.forEach(function (t) { card.appendChild(h("div", { class: "hint", text: t })); });
        detailHost.appendChild(card);
      });
    }
    function load() {
      api("GET", "/admin/ops/fleet" + (OPS.region ? "?region_id=" + OPS.region : "")).then(function (r) {
        if (!r.ok) { listHost.textContent = ""; listHost.appendChild(h("div", { class: "card" }, h("div", { class: "empty", text: errText(r) }))); return; }
        data = r.body; stamp.textContent = "Updated " + opsTime(r.body.generated_at); draw();
      });
    }
    load();
    opsEvery(root, 10000, function () { load(); });
  }

  // ---- Candidate picker: used by the dispatcher and by Reassign ----
  function opsPicker(host, ride, onDone) {
    var reasonInput = text("", "Why is the driver being changed? (required)");
    var list = h("div");
    host.textContent = "";
    var mode = ride.status === "searching" ? "assign" : "reassign";
    host.appendChild(h("h3", { text: mode === "assign" ? "Choose a driver" : "Choose a replacement driver" }));
    host.appendChild(h("div", { class: "hint", text: "Nearest first. Only drivers who pass every check can be chosen; the server checks again when you confirm." }));
    if (mode === "reassign") host.appendChild(field("Reason", reasonInput));
    host.appendChild(list);
    function load() {
      list.textContent = ""; list.appendChild(h("div", { class: "empty", text: "Loading drivers…" }));
      api("GET", "/admin/ops/rides/" + ride.id + "/candidates").then(function (r) {
        list.textContent = "";
        if (!r.ok) { list.appendChild(h("div", { class: "empty", text: errText(r) })); return; }
        var rows = r.body.data;
        if (!rows.length) list.appendChild(h("div", { class: "empty", text: "No drivers are online." }));
        var ok = rows.filter(function (d) { return d.eligible; }).length;
        if (rows.length) list.appendChild(h("div", { class: "muted", text: ok + " eligible of " + rows.length + " online driver" + (rows.length === 1 ? "" : "s") }));
        rows.forEach(function (d) {
          var v = d.vehicle, st = OPS_STATES[d.on_ride_id ? "on_trip" : d.status] || OPS_STATES.unavailable;
          var sub = [d.ride_type.name + (d.ride_type_matches ? "" : " (different type)"), v.description, v.plate, v.seats ? v.seats + " seats" : null].filter(Boolean).join(" · ");
          var work = d.workload.on_ride ? "On ride #" + d.on_ride_id : d.workload.completed_24h + " completed and " + d.workload.taken_24h + " taken in 24 h";
          var btn = h("button", { class: "small", text: mode === "assign" ? "Assign" : "Reassign", disabled: !d.eligible, on: { click: function () {
            if (mode === "reassign" && reasonInput.value.trim().length < 3) { toast("Enter a reason first.", true); return; }
            confirmDo((mode === "assign" ? "Assign " : "Reassign this ride to ") + d.name + "?", function () {
              btn.disabled = true;
              var body = mode === "assign" ? { driver_id: d.id } : { driver_id: d.id, expected_driver_id: r.body.current_driver_id, reason: reasonInput.value.trim() };
              api("POST", "/admin/ops/rides/" + ride.id + "/" + mode, body).then(function (x) {
                toast(x.ok ? (mode === "assign" ? "Driver assigned" : "Driver changed") : errText(x), !x.ok);
                if (x.ok) onDone(); else load();
              });
            });
          } } });
          list.appendChild(h("div", { class: "item" },
            h("span", { style: "width:12px;height:12px;border-radius:50%;flex:none;background:" + st[1] }),
            h("div", { class: "main" },
              h("div", { class: "t", text: d.name + (d.distance_km != null ? " · " + d.distance_km + " km away" : " · distance unknown") }),
              h("div", { class: "s", text: sub }), h("div", { class: "s", text: work }),
              d.eligible ? null : h("div", { class: "s", style: "color:var(--bad)", text: d.reasons.map(function (x) { return x.message; }).join(" ") }),
              d.warnings.length ? h("div", { class: "s", text: d.warnings.map(function (x) { return x.message; }).join(" ") }) : null),
            h("div", {}, opsFresh(d.location), h("div", { style: "margin-top:6px;text-align:right" }, btn))));
        });
      });
    }
    load();
    host.appendChild(h("p", {}, h("button", { class: "ghost small", text: "Refresh drivers", on: { click: load } })));
  }

  // ---- Ride detail with every intervention ----
  function opsRideDetail(host, id, opts) {
    opts = opts || {};
    host.textContent = "";
    host.appendChild(h("div", { class: "card" }, h("div", { class: "empty", text: "Loading ride…" })));
    api("GET", "/admin/ops/rides/" + id).then(function (r) {
      host.textContent = "";
      if (!r.ok) { host.appendChild(h("div", { class: "card" }, h("div", { class: "empty", text: errText(r) }))); return; }
      var d = r.body.data, act = d.actions;
      var again = function () { opsRideDetail(host, id, opts); if (opts.onChange) opts.onChange(); };
      var card = h("div", { class: "card" });
      card.appendChild(h("div", { class: "bar" }, h("div", { class: "grow" }, h("h3", { text: "Ride #" + d.id }), h("div", { class: "muted", text: (OPS_RIDE_STATUS[d.status] || d.status) + (d.waited_seconds != null ? " · waiting " + opsDur(d.waited_seconds) : "") })),
        h("button", { class: "ghost small", text: "Refresh", on: { click: again } })));
      var delays = d.delays || [];
      if (delays.length) card.appendChild(h("div", { class: "msg err", style: "display:block", text: delays.map(function (x) { return (OPS_DELAY[x.kind] || x.kind) + (x.minutes >= 0 ? " (" + x.minutes + " min)" : ""); }).join(" · ") }));
      card.appendChild(opsKv("Passenger", d.passenger.name + " (#" + d.passenger.id + ")"));
      card.appendChild(opsKv("Driver", d.driver ? d.driver.name + " (#" + d.driver.id + ")" : "Not assigned"));
      if (d.driver) {
        var v = d.driver.vehicle;
        card.appendChild(opsKv("Vehicle", [v.colour, v.description, v.plate].filter(Boolean).join(" · ") || "Not on file"));
        card.appendChild(h("div", { class: "kv" }, h("span", { class: "k", text: "Driver location" }), h("span", {}, d.driver.location ? d.driver.location.lat.toFixed(5) + ", " + d.driver.location.lng.toFixed(5) + " " : "none ", opsFresh(d.driver.freshness))));
      }
      var bc = d.booking_category;
      card.appendChild(opsKv("Booking", [bc.ride_type, bc.category, d.booking_source === "admin" ? "booked by Support" + (d.booked_by ? " (" + d.booked_by + ")" : "") : "passenger booked", bc.airport ? "airport" : null, bc.multi_stop ? "multi-stop" : null, bc.negotiated_fare ? "negotiated fare" : null].filter(Boolean).join(" · ")));
      card.appendChild(opsKv("Pickup", d.pickup.address));
      d.stops.forEach(function (s) { card.appendChild(opsKv("Stop " + s.sequence, (s.address || s.lat + ", " + s.lng) + " · " + s.status)); });
      card.appendChild(opsKv("Destination", d.dropoff.address));
      if (d.airport) {
        var a = d.airport;
        var fl = a.flight || {};
        card.appendChild(opsKv("Airport", [a.name, a.iata_code, a.label].filter(Boolean).join(" · ")));
        Object.keys(fl).filter(function (k) { return fl[k] !== null && fl[k] !== "" && typeof fl[k] !== "object"; }).forEach(function (k) { card.appendChild(opsKv(k.replace(/_/g, " "), fl[k])); });
        card.appendChild(h("div", { class: "hint", text: "Live flight tracking is off; flight details are what the passenger entered." }));
      }
      card.appendChild(opsKv("Estimated arrival", d.eta ? d.eta.minutes + " min to " + d.eta.target + " (" + d.eta.distance + " " + d.eta.distance_unit + ")" + (d.eta.stale ? " · driver location out of date" : "") : "Not available"));
      card.appendChild(h("div", { class: "hint", text: d.eta_note }));
      card.appendChild(opsKv("Fare", (d.fare.currency === "NGN" ? "₦" : d.fare.currency + " ") + Number(d.fare.amount).toLocaleString("en-NG") + (d.fare.cancellation_fee ? " · cancellation fee " + d.fare.cancellation_fee : "")));
      card.appendChild(opsKv("Payment", d.payment.label + " (" + d.payment.method.replace("_", " ") + ")"));
      if (d.payment.note) card.appendChild(h("div", { class: "hint", text: d.payment.note }));
      if (d.cancel) card.appendChild(opsKv("Cancelled", d.cancel.by + (d.cancel.reason ? " · " + d.cancel.reason : "")));

      // ---- actions
      var panel = h("div"), acts = h("div", { class: "acts", style: "margin:14px 0 6px" });
      function openPanel(build) { panel.textContent = ""; var box = h("div", { class: "card" }); build(box); panel.appendChild(box); }
      function why(a) { return a.allowed ? null : a.why; }
      function btn(label, a, fn, cls) { var b = h("button", { class: cls || "small", text: label, disabled: !a.allowed, title: why(a) || "", on: { click: fn } }); return b; }
      acts.appendChild(btn("Assign driver", act.assign, function () { openPanel(function (box) { opsPicker(box, { id: d.id, status: d.status }, again); }); }));
      acts.appendChild(btn("Reassign driver", act.reassign, function () { openPanel(function (box) { opsPicker(box, { id: d.id, status: d.status }, again); }); }, "small ghost"));
      acts.appendChild(btn("Cancel ride", act.cancel, function () {
        openPanel(function (box) {
          var cat = select(OPS_CANCEL, "operational_issue"), reason = text("", "What happened?");
          var m = h("div", { class: "msg" });
          box.appendChild(h("h3", { text: "Cancel ride #" + d.id }));
          box.appendChild(field("Category", cat, "The ride type's cancellation fee is charged only when the passenger asked to cancel."));
          box.appendChild(field("Reason", reason));
          box.appendChild(m);
          box.appendChild(h("button", { class: "danger", text: "Cancel this ride", on: { click: function () {
            if (reason.value.trim().length < 3) { msg(m, "Enter a reason.", false); return; }
            confirmDo("Cancel ride #" + d.id + "? This cannot be undone.", function () {
              api("POST", "/admin/ops/rides/" + d.id + "/cancel", { category: cat.value, reason: reason.value.trim() }).then(function (x) { if (x.ok) { toast("Ride cancelled" + (x.body.cancellation_fee ? " · fee charged " + x.body.cancellation_fee : "")); again(); } else msg(m, errText(x), false); });
            });
          } } }));
        });
      }, "small danger"));
      acts.appendChild(btn("Escalate", act.escalate, function () {
        openPanel(function (box) {
          var cat = select(OPS_ESC, "delay"), sev = select([["normal", "Normal"], ["high", "High"], ["urgent", "Urgent"]], "normal"), reason = text("", "Describe the problem");
          var m = h("div", { class: "msg" });
          box.appendChild(h("h3", { text: "Escalate ride #" + d.id }));
          box.appendChild(h("div", { class: "grid2" }, field("Problem", cat), field("Severity", sev)));
          box.appendChild(field("Details", reason)); box.appendChild(m);
          box.appendChild(h("button", { text: "Escalate", on: { click: function () {
            api("POST", "/admin/ops/rides/" + d.id + "/escalate", { category: cat.value, severity: sev.value, reason: reason.value.trim() }).then(function (x) { if (x.ok) { toast("Escalated"); again(); } else msg(m, errText(x), false); });
          } } }));
        });
      }, "small ghost"));
      acts.appendChild(btn("Contact", act.contact, function () {
        openPanel(function (box) {
          box.appendChild(h("h3", { text: "Contact" }));
          box.appendChild(h("div", { class: "hint", text: "Phone numbers are shown on request and each view is recorded. Messages arrive as a notification in the app." }));
          [["passenger", d.passenger.name], d.driver ? ["driver", d.driver.name] : null].forEach(function (p) {
            if (!p) return;
            var out = h("div", { class: "muted" }), msgIn = text("", "Message to " + p[0] + " (160 characters)"), m = h("div", { class: "msg" });
            box.appendChild(h("h4", { text: p[0].charAt(0).toUpperCase() + p[0].slice(1) + ": " + p[1] }));
            box.appendChild(h("div", { class: "acts" }, h("button", { class: "ghost small", text: "Show phone number", on: { click: function () {
              api("POST", "/admin/ops/rides/" + d.id + "/contact", { party: p[0] }).then(function (x) {
                out.textContent = "";
                if (!x.ok) { out.textContent = errText(x); return; }
                out.appendChild(x.body.phone ? h("a", { href: "tel:" + x.body.phone, text: x.body.phone }) : document.createTextNode("No phone number on file."));
                out.appendChild(document.createTextNode(" · " + x.body.note));
              });
            } } })));
            box.appendChild(out);
            box.appendChild(field("Send a message", msgIn)); box.appendChild(m);
            box.appendChild(h("button", { class: "small", text: "Send message", on: { click: function () {
              api("POST", "/admin/ops/rides/" + d.id + "/message", { party: p[0], message: msgIn.value.trim() }).then(function (x) { msg(m, x.ok ? "Message sent." : errText(x), x.ok); if (x.ok) msgIn.value = ""; });
            } } }));
          });
        });
      }, "small ghost"));
      card.appendChild(acts);
      var blocked = ["assign", "reassign", "cancel"].filter(function (k) { return !act[k].allowed && act[k].why && act[k].why !== "No permission."; }).map(function (k) { return act[k].why; });
      if (blocked.length) card.appendChild(h("div", { class: "hint", text: blocked.filter(function (x, i, a) { return a.indexOf(x) === i; }).join(" ") }));
      card.appendChild(panel);

      if (d.escalations.length) {
        card.appendChild(h("h4", { text: "Escalations" }));
        d.escalations.forEach(function (e) { card.appendChild(opsKv(e.category.replace(/_/g, " ") + " · " + e.severity + " · " + e.status, e.reason + (e.resolution_note ? " → " + e.resolution_note : ""))); });
      }
      card.appendChild(h("h4", { text: "Status timeline" }));
      d.timeline.forEach(function (t) { card.appendChild(h("div", { class: "kv" }, h("span", { text: t.label + (t.actor ? " (" + t.actor + ")" : "") }), h("span", { class: "k", text: opsTime(t.at) }))); });
      host.appendChild(card);
      if (opts.autoPicker && act.assign.allowed) { openPanel(function (box) { opsPicker(box, { id: d.id, status: d.status }, again); }); }
    });
  }

  // ---- Live rides ----
  function pageOpsRides(root) {
    var q = text("", "Search by ride number or name"), list = h("div"), detail = h("div"), stamp = h("span", { class: "muted" }), chips = h("div"), page = 1, focus = OPS.focusRide;
    OPS.focusRide = null;
    root.appendChild(head("Live rides", "Every ride as it moves. Refreshes every 10 seconds.", stamp));
    root.appendChild(h("div", { class: "card" }, chips, h("div", { class: "hint", id: "opsFilterHelp" }), field("Search", q)));
    root.appendChild(detail);
    root.appendChild(list);
    q.addEventListener("keydown", function (e) { if (e.key === "Enter") { page = 1; load(); } });
    function drawChips() { chips.textContent = ""; chips.appendChild(opsChips(OPS_FILTERS, OPS.ridesFilter, function (v) { OPS.ridesFilter = v; page = 1; drawChips(); load(); })); var hp = document.getElementById("opsFilterHelp"); if (hp) hp.textContent = OPS_FILTER_HELP[OPS.ridesFilter] || "Pending, assigned and in-progress rides."; }
    function load() {
      api("GET", "/admin/ops/rides?filter=" + OPS.ridesFilter + "&page=" + page + (q.value.trim() ? "&q=" + encodeURIComponent(q.value.trim()) : "") + (OPS.region ? "&region_id=" + OPS.region : "")).then(function (r) {
        list.textContent = "";
        if (!r.ok) { list.appendChild(h("div", { class: "card" }, h("div", { class: "empty", text: errText(r) }))); return; }
        stamp.textContent = "Updated " + opsTime(r.body.generated_at);
        var card = h("div", { class: "card" }, h("h3", { text: r.body.pagination.total + " ride" + (r.body.pagination.total === 1 ? "" : "s") }));
        if (!r.body.data.length) card.appendChild(h("div", { class: "empty", text: "No rides match." }));
        r.body.data.forEach(function (x) {
          var sub = [x.passenger, x.driver ? "driver " + x.driver.name : "no driver", x.service, x.airport ? "airport " + x.airport.direction : null, x.stops ? "stop " + x.stops.done + "/" + x.stops.total : null].filter(Boolean).join(" · ");
          card.appendChild(h("div", { class: "item", style: "cursor:pointer", on: { click: function () { opsRideDetail(detail, x.id, { onChange: load }); detail.scrollIntoView({ behavior: "smooth", block: "start" }); } } },
            h("div", { class: "main" }, h("div", { class: "t", text: "#" + x.id + " · " + (OPS_RIDE_STATUS[x.status] || x.status) + (x.waited_seconds != null ? " · waiting " + opsDur(x.waited_seconds) : "") }),
              h("div", { class: "s", text: sub }), h("div", { class: "s", text: (x.pickup || "?") + " → " + (x.dropoff || "?") })),
            h("div", { style: "text-align:right" }, h("div", { class: "t", text: (x.currency === "NGN" ? "₦" : x.currency + " ") + Number(x.fare).toLocaleString("en-NG") }), x.driver ? opsFresh(x.driver.freshness) : null)));
        });
        var pg = r.body.pagination;
        if (pg.total_pages > 1) card.appendChild(h("div", { class: "acts", style: "justify-content:center;margin-top:10px" },
          h("button", { class: "ghost small", text: "Previous", disabled: page <= 1, on: { click: function () { page--; load(); } } }), h("span", { class: "muted", text: "Page " + pg.page + " of " + pg.total_pages }),
          h("button", { class: "ghost small", text: "Next", disabled: page >= pg.total_pages, on: { click: function () { page++; load(); } } })));
        list.appendChild(card);
      });
    }
    drawChips(); load();
    if (focus) opsRideDetail(detail, focus, { onChange: load });
    opsEvery(root, 10000, load);
  }

  // ---- Dispatcher console ----
  function pageOpsDispatch(root) {
    var queue = h("div"), detail = h("div"), stamp = h("span", { class: "muted" }), selected = null;
    root.appendChild(head("Dispatch", "Rides still waiting for a driver, oldest first. Choose a ride, then a driver. Drivers who are offline, suspended, busy, in another region or ride type, or without a live location cannot be chosen.", stamp));
    root.appendChild(h("div", { class: "card" }, h("h3", { text: "Waiting for a driver" }), queue));
    root.appendChild(detail);
    function load() {
      api("GET", "/admin/ops/rides?filter=pending&sort=oldest").then(function (r) {
        queue.textContent = "";
        if (!r.ok) { queue.appendChild(h("div", { class: "empty", text: errText(r) })); return; }
        stamp.textContent = "Updated " + opsTime(r.body.generated_at);
        if (!r.body.data.length) queue.appendChild(h("div", { class: "empty", text: "No rides are waiting for a driver." }));
        r.body.data.forEach(function (x) {
          var late = x.waited_seconds >= r.body.unassigned_after_seconds;
          queue.appendChild(h("div", { class: "item", style: "cursor:pointer" + (x.id === selected ? ";background:var(--active-bg)" : ""), on: { click: function () { selected = x.id; load(); opsRideDetail(detail, x.id, { autoPicker: true, onChange: load }); detail.scrollIntoView({ behavior: "smooth", block: "start" }); } } },
            h("div", { class: "main" }, h("div", { class: "t", text: "#" + x.id + " · " + x.service + (x.airport ? " · airport " + x.airport.direction : "") + (x.stops ? " · " + x.stops.total + " stop" + (x.stops.total === 1 ? "" : "s") : "") }),
              h("div", { class: "s", text: (x.pickup || "?") + " → " + (x.dropoff || "?") }), h("div", { class: "s", text: x.passenger + " · " + (x.payment_method || "").replace("_", " ") })),
            h("span", { class: "pill " + (late ? "warn" : ""), text: "Waiting " + opsDur(x.waited_seconds) })));
        });
        queue.appendChild(h("div", { class: "hint", text: "A request expires on its own if no driver accepts it. Expired rides cannot be assigned; the passenger must request again." }));
      });
    }
    load();
    opsEvery(root, 8000, load);
  }

  // ---------- Airports: every detail is entered and verified here; nothing is built in ----------
  function pageAirports(root) {
    loading(root);
    Promise.all([api("GET", "/admin/airports"), api("GET", "/admin/regions")]).then(function (res) {
      var list = (res[0].body && res[0].body.data) || [], regions = (res[1].body && res[1].body.data) || [];
      root.textContent = "";
      root.appendChild(head("Airports", "Airports riders can book to and from. An airport only appears in the app when it is switched on and has a location and a geofence or radius. Live flight tracking is not enabled.", h("div", { class: "acts" }, can("airport edit") ? h("button", { class: "ghost", text: "Flight fields", on: { click: function () { airportFlightFields(root); } } }) : null, can("airport add") ? h("button", { text: "Add airport", on: { click: function () { airportForm(root, null, regions); } } }) : null)));
      var card = h("div", { class: "card" });
      if (!list.length) card.appendChild(h("div", { class: "empty", text: "No airports yet. Add one and enter its verified details." }));
      list.forEach(function (a) {
        var acts = h("div", { class: "acts" });
        if (can("airport edit")) {
          acts.appendChild(h("button", { class: "ghost small", text: "Edit", on: { click: function () { airportForm(root, a, regions); } } }));
          acts.appendChild(h("button", { class: "ghost small", text: "Pricing", on: { click: function () { airportPrices(root, a); } } }));
        }
        if (can("airport delete")) acts.appendChild(h("button", { class: "danger small", text: "Delete", on: { click: function () {
          confirmDo("Delete airport " + a.name + "?", function () { api("DELETE", "/admin/airports/" + a.id).then(function (x) { toast(x.ok ? "Deleted" : errText(x), !x.ok); if (x.ok) pageAirports(root); }); });
        } } }));
        card.appendChild(h("div", { class: "item" },
          h("div", { class: "main" }, h("div", { class: "t", text: a.name + (a.iata_code ? " (" + a.iata_code + ")" : "") }),
            h("div", { class: "s", text: (a.region_name || "Region " + a.region_id) + " · " + (a.geofence_coordinates ? "geofence drawn" : a.radius_m ? "radius " + a.radius_m + " m" : "no boundary set") + " · " + ((a.terminals || []).length) + " terminal(s)" }),
            h("div", { style: "margin-top:8px" }, acts)),
          h("span", { class: "pill " + (a.status ? "on" : ""), text: a.status ? "On" : "Off" })));
      });
      root.appendChild(card);
    });
  }


  // Which details a passenger is asked for on an airport booking. They are typed in by the passenger; DROP does not track flights.
  function airportFlightFields(root) {
    loading(root);
    api("GET", "/admin/airport-flight-fields").then(function (r) {
      var cfg = (r.body && r.body.data) || {}, names = (r.body && r.body.fields) || [];
      var labels = { airline: "Airline", flight_number: "Flight number", arrival_date: "Date", arrival_time: "Time", terminal: "Terminal", passenger_count: "Passengers", luggage_count: "Luggage", contact_phone: "Contact number", instructions: "Special instructions" };
      root.textContent = "";
      root.appendChild(head("Airport flight fields", "Choose what passengers are asked on airport bookings and what is required. Flight details are typed in by the passenger and are not checked against a flight provider."));
      var boxes = {};
      [["drop", "Airport Drop (to the airport)"], ["pickup", "Airport Pickup (from the airport)"]].forEach(function (d) {
        var card = h("div", { class: "card" }, h("div", { class: "t", text: d[1] }));
        boxes[d[0]] = {};
        names.forEach(function (n) {
          var on = h("input", { type: "checkbox", checked: !!(cfg[d[0]] && cfg[d[0]][n] && cfg[d[0]][n].enabled) });
          var req = h("input", { type: "checkbox", checked: !!(cfg[d[0]] && cfg[d[0]][n] && cfg[d[0]][n].required) });
          req.addEventListener("change", function () { if (req.checked) on.checked = true; });
          on.addEventListener("change", function () { if (!on.checked) req.checked = false; });
          boxes[d[0]][n] = { on: on, req: req };
          card.appendChild(h("div", { class: "row" }, h("div", { text: labels[n] || n }), h("label", { class: "chk" }, on, " Ask"), h("label", { class: "chk" }, req, " Required")));
        });
        root.appendChild(card);
      });
      var out = h("p", { class: "msg" });
      var save = h("button", { text: "Save", style: "width:100%;margin-top:14px" });
      save.addEventListener("click", function () {
        var body = {};
        Object.keys(boxes).forEach(function (d) { body[d] = {}; names.forEach(function (n) { body[d][n] = { enabled: boxes[d][n].on.checked, required: boxes[d][n].req.checked }; }); });
        save.disabled = true;
        api("PUT", "/admin/airport-flight-fields", body).then(function (x) { save.disabled = false; if (x.ok) { toast("Saved"); pageAirports(root); } else msg(out, errText(x)); });
      });
      root.appendChild(out); root.appendChild(save);
      root.appendChild(h("button", { class: "ghost", text: "Back", style: "width:100%;margin-top:8px", on: { click: function () { pageAirports(root); } } }));
    });
  }

  function airportForm(root, a, regions) {
    a = a || {};
    root.textContent = "";
    root.appendChild(head(a.id ? "Edit airport" : "Add airport", "Enter only details you have verified. Leave unknown fields empty."));
    var card = h("div", { class: "card" });
    var f = {
      region: select(regions.map(function (g) { return [g.id, g.name || "Region " + g.id]; }), a.region_id || (regions[0] && regions[0].id)),
      name: text(a.name), iata: text(a.iata_code, "e.g. 3 letters, optional"), icao: text(a.icao_code, "optional"),
      lat: num(a.latitude), lng: num(a.longitude), radius: num(a.radius_m, "metres, 100 to 20000"),
      poly: h("textarea", { rows: 5, placeholder: "One point per line: latitude, longitude (3 or more). Optional if you set a radius." }),
      terms: h("textarea", { rows: 4, placeholder: "One terminal per line: Name | pickup instructions (optional)" }),
      instr: text(a.pickup_instructions), surcharge: num(a.default_surcharge == null ? 0 : a.default_surcharge), status: h("input", { type: "checkbox", checked: !!a.status })
    };
    f.poly.value = (a.geofence_coordinates || []).map(function (p) { return p.lat + ", " + p.lng; }).join("\n");
    f.terms.value = (a.terminals || []).map(function (t) { return t.name + (t.pickup_instructions ? " | " + t.pickup_instructions : ""); }).join("\n");
    var out = h("p", { class: "msg" });
    card.appendChild(field("Service region", f.region, "The airport and the other end of every airport trip must be in this region."));
    card.appendChild(field("Airport name", f.name));
    card.appendChild(h("div", { class: "grid2" }, field("IATA code", f.iata), field("ICAO code", f.icao)));
    card.appendChild(h("div", { class: "grid2" }, field("Latitude", f.lat), field("Longitude", f.lng)));
    card.appendChild(field("Radius (metres)", f.radius, "Used when no geofence polygon is given."));
    card.appendChild(field("Geofence points", f.poly));
    card.appendChild(field("Terminals", f.terms));
    card.appendChild(field("General pickup instructions", f.instr));
    card.appendChild(field("Default airport surcharge", f.surcharge, "Added to airport fares that have no specific price rule."));
    card.appendChild(h("div", { class: "row" }, h("div", { text: "Airport is active (visible to riders)" }), h("label", { class: "switch" }, f.status, h("span"))));
    card.appendChild(out);
    var save = h("button", { text: "Save", style: "width:100%;margin-top:14px" });
    save.addEventListener("click", function () {
      var pts = [], bad = false;
      f.poly.value.split("\n").forEach(function (line) { if (!line.trim()) return; var p = line.split(","); var la = Number(p[0]), ln = Number(p[1]); if (p.length !== 2 || !isFinite(la) || !isFinite(ln)) bad = true; else pts.push({ lat: la, lng: ln }); });
      if (bad) return msg(out, "Each geofence line must be: latitude, longitude.");
      var terms = f.terms.value.split("\n").map(function (l) { return l.trim(); }).filter(Boolean).map(function (l) { var p = l.split("|"); var t = { name: p[0].trim() }; if (p[1] && p[1].trim()) t.pickup_instructions = p.slice(1).join("|").trim(); return t; });
      var code = function (el) { return el.value.trim() || null; };
      save.disabled = true; msg(out, "");
      api(a.id ? "PUT" : "POST", "/admin/airports" + (a.id ? "/" + a.id : ""), {
        region_id: Number(f.region.value), name: f.name.value.trim(), iata_code: code(f.iata), icao_code: code(f.icao), latitude: nn(f.lat), longitude: nn(f.lng), radius_m: nn(f.radius),
        geofence_coordinates: pts.length ? pts : null, terminals: terms, pickup_instructions: code(f.instr), default_surcharge: Number(f.surcharge.value || 0), status: f.status.checked
      }).then(function (r) { save.disabled = false; if (r.ok) { toast("Saved"); pageAirports(root); } else msg(out, errText(r)); });
    });
    card.appendChild(save); card.appendChild(h("button", { class: "ghost", text: "Back", style: "width:100%;margin-top:8px", on: { click: function () { pageAirports(root); } } }));
    root.appendChild(card);
  }

  function airportPrices(root, a) {
    loading(root);
    Promise.all([api("GET", "/admin/airports/" + a.id + "/prices"), api("GET", "/admin/services?region_id=" + a.region_id)]).then(function (res) {
      var rules = (res[0].body && res[0].body.data) || [], services = (res[1].body && res[1].body.data) || [];
      root.textContent = "";
      root.appendChild(head("Pricing: " + a.name, "Most specific rule wins: ride type + direction, then ride type, then direction, then any. Without a rule the normal fare plus the default surcharge applies. Only ride types with Airport rides ticked are offered."));
      var card = h("div", { class: "card" });
      rules.forEach(function (r) {
        card.appendChild(h("div", { class: "item" }, h("div", { class: "main" },
          h("div", { class: "t", text: (r.service_name || "Any ride type") + " · " + (r.direction === "drop" ? "Airport Drop" : r.direction === "pickup" ? "Airport Pickup" : "Both directions") }),
          h("div", { class: "s", text: (r.mode === "fixed" ? "Fixed " + r.fixed_price : "Standard fare") + " + surcharge " + r.surcharge + (r.status ? "" : " (off)") }),
          can("airport delete") ? h("button", { class: "danger small", text: "Delete", on: { click: function () { api("DELETE", "/admin/airport-prices/" + r.id).then(function (x) { toast(x.ok ? "Deleted" : errText(x), !x.ok); airportPrices(root, a); }); } } }) : null)));
      });
      if (!rules.length) card.appendChild(h("div", { class: "empty", text: "No rules yet." }));
      var f = {
        svc: select([["", "Any ride type"]].concat(services.map(function (s) { return [s.id, s.name]; })), ""),
        dir: select([["", "Both directions"], ["drop", "Airport Drop (zone to airport)"], ["pickup", "Airport Pickup (airport to zone)"]], ""),
        mode: select([["standard", "Standard fare"], ["fixed", "Fixed price"]], "standard"), fixed: num(null), sur: num(0)
      };
      var out = h("p", { class: "msg" });
      var add = h("div", { class: "card" }, h("div", { class: "t", text: "Add a rule" }), field("Ride type", f.svc), field("Direction", f.dir), field("Pricing", f.mode), field("Fixed price (fixed only)", f.fixed), field("Surcharge", f.sur), out);
      var go = h("button", { text: "Add rule", style: "width:100%;margin-top:10px" });
      go.addEventListener("click", function () {
        go.disabled = true;
        api("POST", "/admin/airports/" + a.id + "/prices", { service_id: f.svc.value ? Number(f.svc.value) : null, direction: f.dir.value || null, mode: f.mode.value, fixed_price: f.mode.value === "fixed" ? nn(f.fixed) : null, surcharge: Number(f.sur.value || 0), status: true })
          .then(function (r) { go.disabled = false; if (r.ok) { toast("Added"); airportPrices(root, a); } else msg(out, errText(r)); });
      });
      add.appendChild(go);
      root.appendChild(card);
      if (can("airport edit")) root.appendChild(add);
      root.appendChild(h("button", { class: "ghost", text: "Back", on: { click: function () { pageAirports(root); } } }));
    });
  }

  // ---------- Ride options ----------
  // ---------- Extra charges: master switch, limits and the list of charge types (Extra charges page) ----------
  function extrasCard(root) {
    var card = h("div", { class: "card" }, h("div", { class: "t", text: "Extra charges in the app" }), h("p", { class: "muted", text: "A driver can add a charge (fuel hike, toll, parking...) after accepting a ride, before arriving at the pickup. The passenger approves it and pays from the wallet or in cash. Switch it off and drivers no longer see the button." }));
    root.appendChild(card);
    api("GET", "/admin/extras-settings").then(function (r) {
      var s = (r.body || {}).data || { enabled: true, max_percent: 20, window_minutes: 10 };
      var on = select([["1", "On"], ["0", "Off"]], s.enabled === false ? "0" : "1");
      var max = num(String(s.max_percent), "20"), win = num(String(s.window_minutes), "10");
      var out = h("p", { class: "msg" });
      card.appendChild(field("Extra charges feature", on));
      card.appendChild(h("div", { class: "grid2" }, field("Maximum (% of the fare)", max, "Total extras on one trip cannot pass this."), field("Minutes for the passenger to answer", win, "1 to 60.")));
      if (can("ride_extra edit")) {
        var save = h("button", { text: "Save", class: "small", style: "margin-top:10px" });
        save.addEventListener("click", function () {
          save.disabled = true;
          api("PUT", "/admin/extras-settings", { enabled: on.value === "1", max_percent: nn(max), window_minutes: nn(win) }).then(function (x) { save.disabled = false; if (x.ok) toast("Saved"); else msg(out, errText(x)); });
        });
        card.appendChild(save);
      } else { on.disabled = true; max.disabled = true; win.disabled = true; }
      card.appendChild(out);
    });
  }

  function extraTypesCard(root) {
    var card = h("div", { class: "card" }, h("div", { class: "t", text: "Charge types" }), h("p", { class: "muted", text: "What a driver can choose from. For each one: turn it on or off, choose whether DROP takes its commission on it, and optionally set the most a driver can charge. When commission is on, it uses the ride type's own commission rate and is added to the trip's commission." }));
    root.appendChild(card);
    api("GET", "/admin/extra-types").then(function (r) {
      var list = (r.body || {}).data || [];
      list.forEach(function (t) {
        var row = h("div", { class: "row", style: "display:flex;align-items:center;gap:10px;padding:10px 0;border-top:1px solid var(--line);flex-wrap:wrap" });
        row.appendChild(h("div", { style: "flex:1;min-width:150px" }, h("div", { class: "t", text: t.name }),
          h("div", { class: "s", text: (t.active ? "On" : "Hidden") + " \u00B7 " + (t.take_commission ? "DROP takes commission" : "No commission") + " \u00B7 " + (t.max_amount ? "Max " + Number(t.max_amount).toLocaleString() : "No limit") })));
        if (can("ride_extra edit")) {
          var tog = h("button", { text: t.active ? "Hide" : "Show", class: "small secondary" });
          tog.addEventListener("click", function () { api("PUT", "/admin/extra-types/" + t.id, { active: !t.active }).then(function (x) { if (x.ok) pageExtras(root.parentNode || root); else toast(errText(x), true); }); });
          var com = h("button", { text: t.take_commission ? "Stop commission" : "Take commission", class: "small secondary" });
          com.addEventListener("click", function () { api("PUT", "/admin/extra-types/" + t.id, { take_commission: !t.take_commission }).then(function (x) { if (x.ok) { toast("Saved"); pageExtras(root.parentNode || root); } else toast(errText(x), true); }); });
          var ed = h("button", { text: "Edit", class: "small secondary" });
          ed.addEventListener("click", function () {
            var n = window.prompt("Name", t.name); if (n === null) return;
            var m = window.prompt("Most a driver can charge for this (empty = no limit)", t.max_amount || ""); if (m === null) return;
            api("PUT", "/admin/extra-types/" + t.id, { name: n, max_amount: m }).then(function (x) { if (x.ok) { toast("Saved"); pageExtras(root.parentNode || root); } else toast(errText(x), true); });
          });
          var del = h("button", { text: "Delete", class: "small danger" });
          del.addEventListener("click", function () { confirmDo("Delete " + t.name + "? Past charges keep their name.", function () { api("DELETE", "/admin/extra-types/" + t.id).then(function (x) { if (x.ok) pageExtras(root.parentNode || root); else toast(errText(x), true); }); }); });
          row.appendChild(tog); row.appendChild(com); row.appendChild(ed); row.appendChild(del);
        }
        card.appendChild(row);
      });
      if (!list.length) card.appendChild(h("div", { class: "empty", text: "No charge types yet. Drivers cannot add extra charges until you add one." }));
      if (can("ride_extra edit")) {
        var n = text("", "e.g. Airport fee"), mx = num("", "Limit (optional)"), cm = select([["0", "No commission"], ["1", "DROP takes commission"]], "0"), out = h("p", { class: "msg" });
        var add = h("button", { text: "Add charge type", class: "small", style: "margin-top:10px" });
        add.addEventListener("click", function () {
          if (!n.value.trim()) return msg(out, "Enter a name.");
          add.disabled = true;
          api("POST", "/admin/extra-types", { name: n.value.trim(), take_commission: cm.value === "1", max_amount: mx.value }).then(function (x) { add.disabled = false; if (x.ok) { toast("Added"); pageExtras(root.parentNode || root); } else msg(out, errText(x)); });
        });
        card.appendChild(h("div", { style: "border-top:1px solid var(--line);margin-top:10px;padding-top:10px" }, h("div", { class: "t", text: "Add a charge type" }), field("Name", n), h("div", { class: "grid2" }, field("Commission", cm), field("Limit", mx)), add, out));
      }
    });
  }

  function pageOptions(root) {
    loading(root);
    api("GET", "/admin/service-options").then(function (r) {
      var list = (r.body && r.body.data) || [];
      root.textContent = "";
      root.appendChild(head("Ride options", "Extras passengers can tick when booking, each with its own price."));
      if (can("service_option add")) {
        var n = text("", "e.g. Roof rack"), p = num("", "Price (₦)"), out = h("p", { class: "msg" });
        var add = h("button", { text: "Add option", style: "width:100%;margin-top:14px" });
        add.addEventListener("click", function () {
          if (!n.value.trim()) return msg(out, "Enter a name.");
          add.disabled = true;
          api("POST", "/admin/service-options", { name: n.value.trim(), price: nn(p) || 0 }).then(function (x) { add.disabled = false; if (x.ok) { toast("Added"); pageOptions(root); } else msg(out, errText(x)); });
        });
        root.appendChild(h("div", { class: "card" }, h("div", { class: "grid2" }, field("Name", n), field("Price (₦)", p)), out, add));
      }
      var card = h("div", { class: "card" });
      if (!list.length) card.appendChild(h("div", { class: "empty", text: "No options yet." }));
      list.forEach(function (o) {
        var price = num(o.price);
        var acts = h("div", { class: "acts" });
        if (can("service_option edit")) acts.appendChild(h("button", { class: "ghost small", text: "Save price", on: { click: function () {
          api("PUT", "/admin/service-options/" + o.id, { price: nn(price) || 0 }).then(function (x) { toast(x.ok ? "Saved" : errText(x), !x.ok); });
        } } }));
        if (can("service_option delete")) acts.appendChild(h("button", { class: "danger small", text: "Delete", on: { click: function () {
          confirmDo("Delete " + o.name + "?", function () { api("DELETE", "/admin/service-options/" + o.id).then(function (x) { toast(x.ok ? "Deleted" : errText(x), !x.ok); if (x.ok) pageOptions(root); }); });
        } } }));
        card.appendChild(h("div", { class: "item" },
          h("div", { class: "main" }, h("div", { class: "t", text: o.name }), h("div", { style: "max-width:200px;margin-top:6px" }, price), h("div", { style: "margin-top:8px" }, acts)),
          can("service_option edit") ? sw(o.status, function (on, input) {
            api("PUT", "/admin/service-options/" + o.id, { status: on }).then(function (x) { if (!x.ok) { input.checked = !on; toast(errText(x), true); } });
          }) : null));
      });
      root.appendChild(card);
    });
  }

  // ---------- Payment methods (unchanged behaviour, moved here) ----------
  var pm = { data: [], mode: {}, flash: null };
  function pagePayments(root) {
    loading(root);
    api("GET", "/admin/payment-gateways").then(function (r) {
      pm.data = (r.body && r.body.data) || [];
      root.textContent = "";
      var warn = h("p", { class: "msg err", text: "The server encryption key is not set yet, so credentials cannot be saved. Add the SETTINGS_ENCRYPTION_KEY secret in Cloudflare." });
      if (r.body && r.body.encryption_configured === false) warn.style.display = "block";
      root.appendChild(h("div", { class: "card" }, h("h2", { text: "Payment methods" }),
        h("p", { class: "muted", style: "margin:0", text: "Add each gateway's keys when its account is ready. Secret values are encrypted and never shown again after saving." }), warn));
      var list = h("div"); root.appendChild(list); renderPayments(list, root);
    });
  }
  function putGateway(type, body, out, done, fail) {
    msg(out, "");
    api("PUT", "/admin/payment-gateways/" + encodeURIComponent(type), body).then(function (r) {
      if (r.status === 200) { pm.flash = { type: type, text: "Saved." }; msg(out, "Saved.", true); done && done(); }
      else { msg(out, errText(r)); fail && fail(); }
    });
  }
  function renderPayments(list, root) {
    list.textContent = "";
    var canEdit = can("payment_gateway edit");
    pm.data.forEach(function (g) {
      var mode = pm.mode[g.type] || (g.is_test ? "test" : "live");
      var ready = g.ready_test || g.ready_live;
      var card = h("div", { class: "card" });
      card.appendChild(h("div", { class: "item", style: "border:0;padding:0" }, h("div", { class: "main t", text: g.title }),
        h("span", { class: "pill " + (g.status ? "on" : ""), text: g.status ? "On" : "Off" }),
        g.fields.length ? h("span", { class: "pill " + (ready ? "on" : "warn"), text: ready ? "Keys added" : "Needs keys" }) : null));
      var out = h("p", { class: "msg" });
      var reload = function () { pagePayments(root); };
      if (canEdit) {
        card.appendChild(h("div", { class: "row" }, h("div", { text: "Available to passengers" }),
          sw(g.status, function (on, input) { putGateway(g.type, { status: on }, out, reload, function () { input.checked = !on; }); })));
      }
      if (g.fields.length) {
        if (canEdit) {
          card.appendChild(h("div", { class: "row" }, h("div", {}, h("div", { text: "Live mode" }), h("div", { class: "hint", text: g.is_test ? "Currently using TEST keys (no real money)." : "Currently using LIVE keys (real money)." })),
            sw(!g.is_test, function (live, input) {
              if (live && !window.confirm("Switch " + g.title + " to LIVE? Real money will move.")) { input.checked = false; return; }
              putGateway(g.type, { is_test: !live }, out, reload, function () { input.checked = !live; });
            })));
          var tabs = h("div", { class: "tabs" });
          ["test", "live"].forEach(function (m) {
            tabs.appendChild(h("button", { type: "button", class: m === mode ? "active" : "", text: m === "test" ? "Test keys" : "Live keys", on: { click: function () { pm.mode[g.type] = m; renderPayments(list, root); } } }));
          });
          card.appendChild(tabs);
          var inputs = {};
          g.fields.forEach(function (f) {
            var cur = f[mode];
            card.appendChild(h("label", { class: "f", text: f.label }));
            var inp = h("input", { type: f.secret ? "password" : "text", autocomplete: "off", autocapitalize: "off", spellcheck: "false", placeholder: cur ? (f.secret ? cur.masked + "  (leave blank to keep)" : "") : "Not set" });
            if (cur && !f.secret) inp.value = cur.value || "";
            inputs[f.key] = inp; card.appendChild(inp);
            if (cur && f.secret) card.appendChild(h("div", { class: "set", text: "Saved " + cur.masked }));
            if (f.hint) card.appendChild(h("div", { class: "hint", text: f.hint }));
          });
          var save = h("button", { type: "button", text: "Save " + mode + " keys", style: "width:100%;margin-top:16px" });
          save.addEventListener("click", function () {
            var vals = {}; g.fields.forEach(function (f) { var v = inputs[f.key].value; if (v !== "") vals[f.key] = v; });
            if (!Object.keys(vals).length) return msg(out, "Nothing to save.");
            var creds = {}; creds[mode] = vals; save.disabled = true;
            putGateway(g.type, { credentials: creds }, out, reload, function () { save.disabled = false; });
          });
          card.appendChild(save);
        }
      } else card.appendChild(h("p", { class: "muted", text: "No keys needed." }));
      card.appendChild(out);
      if (pm.flash && pm.flash.type === g.type) { msg(out, pm.flash.text, true); pm.flash = null; }
      list.appendChild(card);
    });
    if (!pm.data.length) list.appendChild(h("div", { class: "empty", text: "No payment methods yet." }));
  }

  // ---------- Trip ETA switches (shown on the Maps page) ----------
  function etaCard(root) {
    var card = h("div", { class: "card" }, h("div", { class: "t", text: "Trip ETA" }), h("p", { class: "muted", text: "Show how many minutes a trip has left, and the arrival time. It is an estimate from the driver's last location." }));
    root.appendChild(card);
    api("GET", "/admin/eta-settings").then(function (r) {
      var s = (r.body || {}).data || { rider: true, driver: true };
      var rider = select([["1", "On"], ["0", "Off"]], s.rider === false ? "0" : "1");
      var driver = select([["1", "On"], ["0", "Off"]], s.driver === false ? "0" : "1");
      var out = h("p", { class: "msg" });
      card.appendChild(field("Passenger ETA (trip screen and fare list)", rider));
      card.appendChild(field("Driver ETA (trip screen and request card)", driver));
      if (can("map_settings edit")) {
        var save = h("button", { text: "Save", class: "small", style: "margin-top:10px" });
        save.addEventListener("click", function () {
          save.disabled = true;
          api("PUT", "/admin/eta-settings", { rider: rider.value === "1", driver: driver.value === "1" }).then(function (x) { save.disabled = false; if (x.ok) toast("Saved"); else msg(out, errText(x)); });
        });
        card.appendChild(save);
      } else { rider.disabled = true; driver.disabled = true; }
      card.appendChild(out);
    });
  }

  // ---------- Maps (Google / OpenStreetMap / Mapbox) ----------
  function pageMaps(root) {
    loading(root);
    api("GET", "/admin/map-settings").then(function (r) {
      var d = (r.body || {}).data;
      if (!r.ok || !d) { root.textContent = ""; root.appendChild(head("Maps", "")); root.appendChild(h("p", { class: "msg", text: errText(r) })); return; }
      root.textContent = "";
      root.appendChild(head("Maps", "Choose the map renderer used by the unified passenger and driver app. Existing providers remain available."));
      var status = h("div", { class: "card" });
      status.appendChild(h("div", { class: "t", text: "Active map provider: " + (d.active === "google" ? "Google Maps" : d.active === "mapbox" ? "Mapbox" : "OpenStreetMap / MapLibre") }));
      status.appendChild(h("p", { class: "muted", text: "Google server key: " + (d.google_server_key_set ? "set" : "not set") + (d.google_failed_recently ? " · Google recently failed (" + d.google_failed_at + ")" : "") }));
      if (d.fallback_reason) status.appendChild(h("p", { class: "msg", text: d.fallback_reason }));
      root.appendChild(status);
      etaCard(root);
      var provider = select([["auto", "Automatic (Google when configured, otherwise OpenStreetMap)"], ["google", "Google Maps"], ["osm", "OpenStreetMap / MapLibre"], ["mapbox", "Mapbox"]], d.provider);
      var tiles = text(d.osm_tile_url, "https://tile.openstreetmap.org/{z}/{x}/{y}.png");
      var routing = text(d.osm_routing_url, "https://router.project-osrm.org");
      var enabled = h("input", { type: "checkbox" }); enabled.checked = !!d.mapbox_enabled;
      var borders = h("input", { type: "checkbox" }); borders.checked = !!d.mapbox_region_bordering_enabled; borders.disabled = !enabled.checked;
      Array.from(provider.options).forEach(function (option) { if (option.value === "mapbox") option.disabled = !d.mapbox_enabled || !d.mapbox_configured; });
      enabled.addEventListener("change", function () {
        borders.disabled = !enabled.checked;
        if (!enabled.checked) borders.checked = false;
        Array.from(provider.options).forEach(function (option) { if (option.value === "mapbox") option.disabled = !enabled.checked || !d.mapbox_configured; });
      });
      var style = text(d.mapbox_style_uri || "mapbox://styles/mapbox/streets-v12");
      var darkStyle = text(d.mapbox_dark_style_uri || "");
      darkStyle.placeholder = "Automatic (mapbox://styles/mapbox/dark-v11)";
      var token = h("input", { type: "password", autocomplete: "new-password", placeholder: d.mapbox_public_token_masked || "pk...." });
      var show = h("button", { class: "ghost small", type: "button", text: "Show" });
      show.addEventListener("click", function () { token.type = token.type === "password" ? "text" : "password"; show.textContent = token.type === "password" ? "Show" : "Hide"; });
      var tokenStatus = h("p", { class: "muted", text: "Public token: " + (d.mapbox_public_token_set ? d.mapbox_public_token_masked + " saved" : "not configured") + " · Connection: " + (d.mapbox_connection_status || "not tested") + (d.mapbox_last_verified_at ? " · Last verified: " + d.mapbox_last_verified_at : "") + (d.mapbox_last_updated_at ? " · Last configuration update: " + d.mapbox_last_updated_at : "") });
      var out = h("p", { class: "msg" });
      var card = h("div", { class: "card" },
        field("Map service", provider, "Mapbox can be selected only after its public token passes Test Connection."),
        field("OpenStreetMap tile address", tiles, "Existing MapLibre/raster fallback. Keep the {z}, {x} and {y} placeholders."),
        field("OpenStreetMap route service", routing, "Routing remains separate from map rendering."),
        h("h3", { text: "Mapbox configuration" }),
        h("p", { class: "muted", text: "Use a restricted public pk. token. No secret sk. token is required for mobile map rendering." }),
        h("div", { class: "row" }, h("span", { text: "Enable Mapbox" }), h("label", { class: "switch" }, enabled, h("span"))),
        field("Mapbox public access token", token, "Enter a new token to replace the saved token. Leave blank to keep it."),
        h("div", { class: "row", style: "gap:8px;flex-wrap:wrap" }, show,
          h("button", { class: "ghost small", text: "Test Connection", on: { click: function () {
            saveMapSettings(null, function () {
              api("POST", "/admin/map-settings/test", {}).then(function (x) { msg(out, x.ok ? ((x.body || {}).message || "Connection successful.") : errText(x), x.ok); if (x.ok) pageMaps(root); });
            });
          } } }),
          h("button", { class: "ghost small", text: "Remove saved token", on: { click: function () {
            confirmDo("Remove the saved Mapbox public token?", function () { token.value = ""; saveMapSettings({ mapbox_public_token: null }); });
          } } })),
        tokenStatus,
        field("Mapbox style URI (optional)", style, "Default: mapbox://styles/mapbox/streets-v12. You may use a Mapbox Studio style."),
        field("Mapbox dark style URI (optional)", darkStyle, "Used in dark mode. Leave empty to use the matching official Mapbox dark style. Needed only if the style above is a custom Studio style."),
        h("div", { class: "row" }, h("span", { text: "Use Mapbox for Region Bordering" }), h("label", { class: "switch" }, borders, h("span"))),
        h("p", { class: "muted", text: "When enabled, existing service-region polygons are supplied as GeoJSON for Mapbox-compatible point-in-polygon and boundary-proximity checks, regardless of the selected map renderer. If Mapbox is selected, the same polygons are also drawn as fill/outline layers. Region membership, ride eligibility and switching remain controlled by the Worker/PostGIS backend." }));
      function saveMapSettings(extra, after) {
        var body = Object.assign({ provider: provider.value, osm_tile_url: tiles.value.trim(), osm_routing_url: routing.value.trim(), mapbox_enabled: enabled.checked, mapbox_region_bordering_enabled: borders.checked, mapbox_style_uri: style.value.trim(), mapbox_dark_style_uri: darkStyle.value.trim() }, extra || {});
        if (!Object.prototype.hasOwnProperty.call(extra || {}, "mapbox_public_token") && token.value.trim()) body.mapbox_public_token = token.value.trim();
        api("PUT", "/admin/map-settings", body).then(function (x) {
          if (x.ok) { if (after) after(); else { toast("Saved"); pageMaps(root); } }
          else msg(out, errText(x));
        });
      }
      if (!can("map_settings edit")) card.querySelectorAll("input,select,button").forEach(function (control) { control.disabled = true; });
      if (!d.encryption_configured) card.appendChild(h("p", { class: "msg", text: "Configure SETTINGS_ENCRYPTION_KEY (32+ characters) in the Cloudflare Worker before saving Mapbox credentials." }));
      if (can("map_settings edit")) {
        var save = h("button", { text: "Save Configuration", class: "small", style: "margin-top:10px" });
        save.addEventListener("click", function () { save.disabled = true; saveMapSettings(); setTimeout(function () { save.disabled = false; }, 500); });
        card.appendChild(save);
      }
      card.appendChild(out); root.appendChild(card); mapIconsCard(root);
    });
  }

  /** Vehicle pictures drawn on the map. Built-in ones are used until a picture is uploaded here. */
  function mapIconsCard(root) {
    var card = h("div", { class: "card" });
    root.appendChild(card);
    function draw() {
      api("GET", "/admin/map-icons").then(function (r) {
        card.textContent = "";
        card.appendChild(h("h3", { text: "Vehicle icons on the map" }));
        card.appendChild(h("p", { class: "muted", text: "These show the driver's vehicle on every map (Google, OpenStreetMap). Built-in pictures are used until you upload your own. Use a PNG or WebP with a transparent background, the vehicle seen from above with the front pointing up, at least 128 px wide, under 1 MB. The app resizes it automatically. Then choose the icon on each ride type." }));
        if (!r.ok) { card.appendChild(h("p", { class: "msg", text: errText(r) })); return; }
        var grid = h("div", { class: "grid2" });
        (r.body.data || []).forEach(function (ic) {
          var img = h("img", { style: "width:64px;height:64px;object-fit:contain;background:var(--chip-bg);border-radius:8px" });
          if (ic.url) img.src = ic.url; else img.alt = "built-in";
          var row = h("div", { class: "row", style: "gap:12px;align-items:center;margin-bottom:10px" }, img,
            h("div", { style: "flex:1" }, h("div", { class: "t", text: ic.label }), h("div", { class: "muted", text: ic.url ? "Your picture" : "Built-in picture" })));
          if (can("map_settings edit")) {
            var file = h("input", { type: "file", accept: "image/png,image/webp", style: "display:none" });
            var up = h("button", { class: "small ghost", text: ic.url ? "Replace" : "Upload" });
            up.addEventListener("click", function () { file.click(); });
            file.addEventListener("change", function () {
              if (!file.files[0]) return;
              up.disabled = true;
              uploadFile("/admin/map-icons/" + ic.key + "/image", file.files[0]).then(function (x) { toast(x.ok ? "Picture saved" : errText(x), !x.ok); draw(); });
            });
            row.appendChild(file); row.appendChild(up);
            if (ic.url) row.appendChild(h("button", { class: "small ghost", text: "Reset", on: { click: function () { api("DELETE", "/admin/map-icons/" + ic.key + "/image").then(function (x) { toast(x.ok ? "Back to built-in" : errText(x), !x.ok); draw(); }); } } }));
            if (!ic.builtin) row.appendChild(h("button", { class: "small ghost", text: "Delete", on: { click: function () { confirmDo("Delete this icon?", function () { api("DELETE", "/admin/map-icons/" + ic.key).then(function (x) { toast(x.ok ? "Deleted" : errText(x), !x.ok); draw(); }); }); } } }));
          }
          grid.appendChild(row);
        });
        card.appendChild(grid);
        if (can("map_settings edit")) {
          var name = text("", "New icon name, e.g. Ambulance");
          var add = h("button", { class: "small", text: "Add icon slot" });
          add.addEventListener("click", function () {
            if (!name.value.trim()) return;
            api("POST", "/admin/map-icons", { label: name.value.trim() }).then(function (x) { toast(x.ok ? "Added. Now upload its picture." : errText(x), !x.ok); draw(); });
          });
          card.appendChild(h("div", { class: "row", style: "gap:8px;margin-top:10px" }, name, add));
        }
      });
    }
    draw();
  }


  // ---------- Brand & web app (install to Home Screen) ----------
  function pageBrand(root) {
    loading(root);
    api("GET", "/admin/brand").then(function (r) {
      root.textContent = "";
      root.appendChild(head("Brand & web app", "How DROP looks when someone adds the web app (drop.taxi/app) to their Home Screen: name, colours and icons."));
      if (!r.ok) { root.appendChild(h("div", { class: "card" }, h("p", { class: "msg err", text: errText(r) }))); return; }
      var d = r.body, s = d.settings, editable = can("brand edit");

      // 1. Name and colours
      var name = text(s.name), short = text(s.short_name), desc = text(s.description);
      short.maxLength = 12; name.maxLength = 45;
      var theme = h("input", { type: "color", value: s.theme_color }), bg = h("input", { type: "color", value: s.background_color });
      var display = select([["standalone", "Like an app (no browser bar)"], ["minimal-ui", "App with a small browser bar"], ["fullscreen", "Full screen"]], s.display);
      var orient = select([["any", "Any direction"], ["portrait", "Upright only"]], s.orientation);
      var invite = select([["1", "Yes, offer it to visitors"], ["0", "No, only from the Help screen"]], s.install_prompt ? "1" : "0");
      var out = h("p", { class: "msg" });
      var card = h("div", { class: "card" }, h("h3", { text: "Name and colours" }),
        field("App name", name, "Shown on the install dialog and the splash screen."),
        field("Short name", short, "Under the Home Screen icon. 12 letters or fewer."),
        field("Description", desc),
        h("div", { class: "grid2" }, field("Theme colour", theme, "Colours the phone's status bar and toolbar."), field("Splash background", bg, "Shown while the app opens.")),
        field("Opens as", display), field("Screen direction", orient), field("Invite visitors to install", invite, "A small banner; it comes back at most every 14 days. The Help screen always has an Install card."));
      if (editable) {
        var save = h("button", { class: "small", text: "Save", style: "margin-top:10px" });
        save.addEventListener("click", function () {
          save.disabled = true;
          api("PUT", "/admin/brand", { name: name.value, short_name: short.value, description: desc.value, theme_color: theme.value, background_color: bg.value, display: display.value, orientation: orient.value, install_prompt: invite.value === "1" }).then(function (x) {
            save.disabled = false; if (x.ok) { toast("Saved"); pageBrand(root); } else msg(out, errText(x));
          });
        });
        card.appendChild(save);
      } else card.querySelectorAll("input,select").forEach(function (c) { c.disabled = true; });
      card.appendChild(out); root.appendChild(card);

      // 2. Icons
      var ic = h("div", { class: "card" }, h("h3", { text: "App icon" }),
        h("p", { class: "muted", text: "Upload one square picture, 1024 x 1024 pixels is best (PNG, JPG or WebP). We make every size phones need: Android, iPhone and the install dialog. Keep the logo away from the edges; Android may round or crop the corners." }));
      var strip = h("div", { class: "row", style: "gap:14px;flex-wrap:wrap;margin:10px 0" });
      d.icons.forEach(function (i) {
        strip.appendChild(h("div", { style: "text-align:center;width:104px" },
          h("img", { src: i.url, alt: i.label, style: "width:80px;height:80px;border-radius:" + (i.slot === "maskable_512" ? "50%" : "18px") + ";object-fit:cover;background:var(--chip-bg)" }),
          h("div", { class: "muted", style: "font-size:12px", text: i.label + (i.custom ? "" : " (built-in)") })));
      });
      ic.appendChild(strip);
      if (editable) {
        var fill = h("input", { type: "color", value: s.theme_color });
        var file = h("input", { type: "file", accept: "image/png,image/jpeg,image/webp" });
        var prev = h("div", { class: "row", style: "gap:14px;flex-wrap:wrap;margin:10px 0" });
        var iout = h("p", { class: "msg" });
        var made = {};
        var go = h("button", { class: "small", text: "Use these icons", disabled: true });
        ic.appendChild(h("div", { class: "grid2" }, field("Picture", file), field("Icon background", fill, "Behind the picture and in the margins. iPhone icons cannot be see-through.")));
        ic.appendChild(prev); ic.appendChild(h("div", { class: "row", style: "gap:8px" }, go,
          h("button", { class: "small ghost", text: "Back to built-in icons", on: { click: function () { confirmDo("Go back to the built-in DROP icons?", function () { api("DELETE", "/admin/brand/icons").then(function (x) { toast(x.ok ? "Back to built-in" : errText(x), !x.ok); pageBrand(root); }); }); } } })));
        ic.appendChild(iout);
        if (!d.uploads_ready) msg(iout, "File uploads are not set up yet, so a custom icon cannot be saved.");
        var SPEC = { icon_192: [192, 1], icon_512: [512, 1], apple_180: [180, 1], maskable_512: [512, 0.62] };
        function render(img) {
          made = {}; prev.textContent = "";
          Object.keys(SPEC).forEach(function (slot) {
            var size = SPEC[slot][0], ratio = SPEC[slot][1], c = document.createElement("canvas"); c.width = c.height = size;
            var g = c.getContext("2d"); g.fillStyle = fill.value; g.fillRect(0, 0, size, size);
            var box = size * ratio, sc = Math.min(box / img.width, box / img.height), w = img.width * sc, hh = img.height * sc;
            g.drawImage(img, (size - w) / 2, (size - hh) / 2, w, hh);
            c.toBlob(function (b) { made[slot] = b; go.disabled = Object.keys(made).length < 4 || !d.uploads_ready; }, "image/png");
            var t = document.createElement("img"); t.src = c.toDataURL("image/png"); t.alt = slot; t.style.cssText = "width:72px;height:72px;border-radius:" + (slot === "maskable_512" ? "50%" : "16px");
            prev.appendChild(t);
          });
        }
        var cur = null;
        function load() {
          if (!file.files[0]) return;
          var url = URL.createObjectURL(file.files[0]), img = new Image();
          img.onload = function () { URL.revokeObjectURL(url); if (img.width < 192 || img.height < 192) { msg(iout, "That picture is too small. Use at least 512 x 512 pixels."); return; } msg(iout, ""); cur = img; render(img); };
          img.onerror = function () { msg(iout, "That file could not be read as a picture."); };
          img.src = url;
        }
        file.addEventListener("change", load);
        fill.addEventListener("input", function () { if (cur) render(cur); });
        go.addEventListener("click", function () {
          go.disabled = true; msg(iout, "Saving icons…", true);
          var slots = Object.keys(SPEC), chain = Promise.resolve({ ok: true });
          slots.forEach(function (slot) { chain = chain.then(function (prev) { return prev.ok ? uploadFile("/admin/brand/icons/" + slot, made[slot]) : prev; }); });
          chain.then(function (x) { if (x.ok) { toast("Icons saved"); pageBrand(root); } else { go.disabled = false; msg(iout, errText(x)); } });
        });
      }
      root.appendChild(ic);

      // 3. Readiness
      var chk = h("div", { class: "card" }, h("h3", { text: "Ready to install?" }));
      d.readiness.forEach(function (c) { chk.appendChild(h("div", { class: "row", style: "padding:4px 0" }, h("div", { class: "t", text: (c.ok ? "✓ " : "✗ ") + c.label }), c.ok || !c.fix ? null : h("div", { class: "s", text: c.fix }))); });
      chk.appendChild(h("p", { class: "muted", style: "margin-top:10px", text: "Installed from Chrome or Edge on Android and desktop (browser menu, Install app), and from Safari on iPhone and iPad (Share, Add to Home Screen). The manifest lives at " + d.manifest_url + "." }));
      root.appendChild(chk);
    });
  }

  // ---------- Wallet transfers (passenger to passenger) ----------
  var tr = { page: 1 };
  function pageTransfers(root) {
    loading(root);
    api("GET", "/admin/wallet-transfers?page=" + tr.page).then(function (r) {
      var b = r.body || {}, s = b.settings || {}, list = b.data || [], pg = b.pagination || { page: 1, total_pages: 1, total: 0 };
      root.textContent = "";
      root.appendChild(head("Wallet transfers", "Passengers can send trip money to another passenger's wallet with their username and 4-digit PIN. Money moves at once; these limits keep it safe."));
      var enabled = select([["1", "On"], ["0", "Off"]], s.enabled === false ? "0" : "1");
      var min = num(s.min), max = num(s.max), daily = num(s.daily_limit), out = h("p", { class: "msg" });
      var card = h("div", { class: "card" }, field("Transfers", enabled), field("Smallest transfer (\u20A6)", min), field("Largest single transfer (\u20A6)", max), field("Daily limit per passenger (\u20A6)", daily));
      if (can("wallet_transfer edit")) {
        var save = h("button", { text: "Save", class: "small", style: "margin-top:10px" });
        save.addEventListener("click", function () {
          save.disabled = true;
          api("PUT", "/admin/wallet-transfers/settings", { enabled: enabled.value === "1", min: nn(min), max: nn(max), daily_limit: nn(daily) }).then(function (x) { save.disabled = false; if (x.ok) { toast("Saved"); pageTransfers(root); } else msg(out, errText(x)); });
        });
        card.appendChild(save);
      }
      card.appendChild(out); root.appendChild(card);
      var hist = h("div", { class: "card" }, h("div", { class: "t", text: pg.total + " transfer" + (pg.total === 1 ? "" : "s") }));
      if (!list.length) hist.appendChild(h("div", { class: "empty", text: "No transfers yet." }));
      list.forEach(function (t) {
        hist.appendChild(h("div", { class: "row", style: "padding:8px 0;border-top:1px solid var(--line)" },
          h("div", { class: "t", text: "\u20A6" + Number(t.amount).toLocaleString() + " \u00B7 @" + t.sender + " \u2192 @" + t.recipient }),
          h("div", { class: "s", text: String(t.created_at).slice(0, 16).replace("T", " ") + (t.note ? " \u00B7 " + t.note : "") })));
      });
      root.appendChild(hist);
    });
  }

  // ---------- PayMyRide (someone else pays a passenger's fare) ----------
  var CURRENCY_OPTIONS = [["NGN", "Nigerian naira (NGN)"], ["GHS", "Ghanaian cedi (GHS)"], ["XOF", "West African CFA franc (XOF)"], ["XAF", "Central African CFA franc (XAF)"], ["GMD", "Gambian dalasi (GMD)"], ["GNF", "Guinean franc (GNF)"], ["LRD", "Liberian dollar (LRD)"], ["SLE", "Sierra Leonean leone (SLE)"], ["MRU", "Mauritanian ouguiya (MRU)"], ["CVE", "Cape Verdean escudo (CVE)"], ["KES", "Kenyan shilling (KES)"], ["ZAR", "South African rand (ZAR)"], ["USD", "US dollar (USD)"], ["GBP", "British pound (GBP)"], ["EUR", "Euro (EUR)"]];
  var pmr = { page: 1 };
  function pagePayMyRide(root) {
    loading(root);
    api("GET", "/admin/paymyride?page=" + pmr.page).then(function (r) {
      var b = r.body || {}, s = b.settings || {}, list = b.data || [], pg = b.pagination || { page: 1, total_pages: 1, total: 0 };
      root.textContent = "";
      root.appendChild(head("PayMyRide", "A passenger can share a link so a friend, family member or employer pays the ride fare through Korapay or bank transfer. The money lands in the passenger's wallet and the ride is paid from it."));
      var enabled = select([["1", "On"], ["0", "Off"]], s.enabled === false ? "0" : "1");
      var hours = num(s.link_hours), out = h("p", { class: "msg" });
      var card = h("div", { class: "card" }, field("PayMyRide", enabled), field("Link stays valid for (hours)", hours));
      if (can("paymyride edit")) {
        var save = h("button", { text: "Save", class: "small", style: "margin-top:10px" });
        save.addEventListener("click", function () {
          save.disabled = true;
          api("PUT", "/admin/paymyride/settings", { enabled: enabled.value === "1", link_hours: nn(hours) }).then(function (x) { save.disabled = false; if (x.ok) { toast("Saved"); pagePayMyRide(root); } else msg(out, errText(x)); });
        });
        card.appendChild(save);
      }
      card.appendChild(out); root.appendChild(card);
      var hist = h("div", { class: "card" }, h("div", { class: "t", text: pg.total + " link" + (pg.total === 1 ? "" : "s") }));
      if (!list.length) hist.appendChild(h("div", { class: "empty", text: "No pay links yet." }));
      list.forEach(function (t) {
        hist.appendChild(h("div", { class: "row", style: "padding:8px 0;border-top:1px solid var(--line)" },
          h("div", { class: "t", text: "\u20A6" + Number(t.amount).toLocaleString() + " \u00B7 @" + t.passenger + " \u00B7 " + t.status }),
          h("div", { class: "s", text: String(t.created_at).slice(0, 16).replace("T", " ") + (t.payer_name ? " \u00B7 paid by " + t.payer_name : "") + (t.gateway ? " via " + t.gateway : "") })));
      });
      root.appendChild(hist);
    });
  }

  // ---------- User accounts (support: temporary password) ----------
  function pageUserAccounts(root) {
    root.textContent = "";
    root.appendChild(head("User accounts", "Find a rider or driver who cannot reset their password by email, and give them a temporary password. Tell them to change it after logging in. All their devices are signed out."));
    var q = text("", "Name, username, phone or email"), out = h("div");
    var go = h("button", { text: "Search", class: "small", style: "margin-top:10px" });
    function search() {
      var term = q.value.trim();
      if (term.length < 2) { toast("Type at least 2 characters", true); return; }
      go.disabled = true;
      api("GET", "/admin/users?q=" + encodeURIComponent(term)).then(function (r) {
        go.disabled = false; out.textContent = "";
        var list = (r.body || {}).data || [];
        if (!r.ok) { out.appendChild(h("p", { class: "msg err", text: errText(r) })); return; }
        if (!list.length) out.appendChild(h("div", { class: "empty", text: "No matching rider or driver." }));
        list.forEach(function (u) {
          var row = h("div", { class: "row", style: "display:flex;align-items:center;gap:10px;padding:8px 0;border-top:1px solid var(--line)" });
          row.appendChild(h("div", { style: "flex:1" }, h("div", { class: "t", text: (u.display_name || u.username) + " \u00B7 " + u.user_type }),
            h("div", { class: "s", text: [u.username ? "@" + u.username : "", u.contact_number ? (u.country_code || "") + u.contact_number : "", u.email || "no email", u.status].filter(Boolean).join(" \u00B7 ") })));
          if (can("user_account edit")) {
            var b = h("button", { text: "Set temporary password", class: "small secondary" });
            b.addEventListener("click", function () {
              if (!window.confirm("Set a new temporary password for " + (u.display_name || u.username) + "? Their current password stops working and they are signed out.")) return;
              b.disabled = true;
              api("POST", "/admin/users/" + u.id + "/reset-password").then(function (x) {
                b.disabled = false;
                if (!x.ok) { toast(errText(x), true); return; }
                window.prompt("Temporary password for " + (x.body.name || "this user") + " (shown once). Copy it and send it to them privately. They type it on the normal Log in screen (not on Reset password), then change it in their profile:", x.body.temporary_password);
              });
            });
            row.appendChild(b);
          }
          out.appendChild(row);
        });
      });
    }
    go.addEventListener("click", search);
    q.addEventListener("keydown", function (e) { if (e.key === "Enter") search(); });
    root.appendChild(h("div", { class: "card" }, field("Find a user", q), go));
    root.appendChild(h("div", { class: "card" }, out));
  }

  // ---------- Driver document types and rules ----------
  var pd = { edit: null };
  function pageDocuments(root) {
    loading(root);
    api("GET", "/admin/documents").then(function (r) {
      var b = r.body || {}, docs = b.data || [], services = b.services || [], rules = b.rules || {};
      root.textContent = "";
      root.appendChild(head("Document types", "The papers a driver must upload before approval (licence, vehicle papers, insurance...). A document can apply to every ride type or only to chosen ones."));

      // Age and licence rules
      var age = num(rules.min_age), yrs = num(rules.min_licence_years), rout = h("p", { class: "msg" });
      var rc = h("div", { class: "card" }, h("div", { class: "t", text: "Driver rules" }), field("Minimum age", age), field("Minimum years holding a licence", yrs));
      if (can("document edit")) {
        var rs = h("button", { text: "Save rules", class: "small", style: "margin-top:10px" });
        rs.addEventListener("click", function () {
          rs.disabled = true;
          api("PUT", "/admin/driver-rules", { min_age: nn(age), min_licence_years: nn(yrs) }).then(function (x) { rs.disabled = false; if (x.ok) toast("Saved"); else msg(rout, errText(x)); });
        });
        rc.appendChild(rs);
      }
      rc.appendChild(rout); root.appendChild(rc);

      // Add / edit form
      if (can("document edit")) {
        var e = pd.edit;
        var name = text(e ? e.name : "", "e.g. Driver's licence");
        var req = h("input", { type: "checkbox" }); req.checked = e ? e.is_required : true;
        var exp = h("input", { type: "checkbox" }); exp.checked = e ? e.has_expiry_date : false;
        var act = h("input", { type: "checkbox" }); act.checked = e ? e.status : true;
        var boxes = services.map(function (s) {
          var cb = h("input", { type: "checkbox" }); cb.checked = !!(e && e.service_ids.indexOf(s.id) >= 0);
          return { id: s.id, cb: cb, el: h("label", { style: "display:flex;gap:6px;align-items:center;margin:4px 0" }, cb, h("span", { text: s.name })) };
        });
        var fout = h("p", { class: "msg" });
        var save = h("button", { text: e ? "Save changes" : "Add document type", class: "small", style: "margin-top:10px" });
        save.addEventListener("click", function () {
          save.disabled = true;
          var body = { name: name.value, is_required: req.checked, has_expiry_date: exp.checked, status: act.checked, service_ids: boxes.filter(function (x) { return x.cb.checked; }).map(function (x) { return x.id; }) };
          api(e ? "PUT" : "POST", "/admin/documents" + (e ? "/" + e.id : ""), body).then(function (x) { save.disabled = false; if (x.ok) { toast("Saved"); pd.edit = null; pageDocuments(root); } else msg(fout, errText(x)); });
        });
        var fc = h("div", { class: "card" }, h("div", { class: "t", text: e ? "Edit " + e.name : "Add a document type" }), field("Name", name),
          h("label", { style: "display:flex;gap:6px;align-items:center;margin:8px 0" }, req, h("span", { text: "Required before approval" })),
          h("label", { style: "display:flex;gap:6px;align-items:center;margin:8px 0" }, exp, h("span", { text: "Has an expiry date (driver enters it)" })),
          h("label", { style: "display:flex;gap:6px;align-items:center;margin:8px 0" }, act, h("span", { text: "Active (shown to applicants)" })),
          h("div", { class: "s", text: "Applies to these ride types (tick none = every ride type):" }));
        boxes.forEach(function (x) { fc.appendChild(x.el); });
        fc.appendChild(save);
        if (e) { var cancel = h("button", { text: "Cancel", class: "small secondary", style: "margin:10px 0 0 8px" }); cancel.addEventListener("click", function () { pd.edit = null; pageDocuments(root); }); fc.appendChild(cancel); }
        fc.appendChild(fout); root.appendChild(fc);
      }

      // List
      var lc = h("div", { class: "card" }, h("div", { class: "t", text: docs.length + " document type" + (docs.length === 1 ? "" : "s") }));
      if (!docs.length) lc.appendChild(h("div", { class: "empty", text: "None yet. Until you add some, drivers are not asked for any documents." }));
      docs.forEach(function (d) {
        var names = d.service_ids.length ? d.service_ids.map(function (id) { var s = services.filter(function (x) { return x.id === id; })[0]; return s ? s.name : "#" + id; }).join(", ") : "all ride types";
        var row = h("div", { class: "row", style: "display:flex;align-items:center;gap:10px;padding:8px 0;border-top:1px solid var(--line)" },
          h("div", { style: "flex:1" }, h("div", { class: "t", text: d.name + (d.status ? "" : " (off)") }),
            h("div", { class: "s", text: (d.is_required ? "Required" : "Optional") + (d.has_expiry_date ? " \u00B7 has expiry" : "") + " \u00B7 " + names + " \u00B7 " + d.uploads + " upload" + (d.uploads === 1 ? "" : "s") })));
        if (can("document edit")) {
          var eb = h("button", { text: "Edit", class: "small secondary" }); eb.addEventListener("click", function () { pd.edit = d; pageDocuments(root); window.scrollTo(0, 0); });
          var db2 = h("button", { text: "Delete", class: "small secondary" });
          db2.addEventListener("click", function () {
            if (!window.confirm("Delete " + d.name + "?")) return;
            api("DELETE", "/admin/documents/" + d.id).then(function (x) { if (x.ok) { toast(x.body.message || "Deleted"); pageDocuments(root); } else toast(errText(x), true); });
          });
          row.appendChild(eb); row.appendChild(db2);
        }
        lc.appendChild(row);
      });
      root.appendChild(lc);
    });
  }

  // ---------- Driver payouts (pay by hand, then mark paid) ----------
  var po = { status: "pending", page: 1 };
  function pagePayouts(root) {
    loading(root);
    api("GET", "/admin/payouts?status=" + po.status + "&page=" + po.page).then(function (r) {
      var b = r.body || {}, s = b.settings || {}, list = b.data || [], pg = b.pagination || { page: 1, total_pages: 1, total: 0 };
      root.textContent = "";
      root.appendChild(head("Driver payouts", "When a driver asks to be paid, the amount leaves their wallet at once. Send the money to the bank account shown, then mark it paid. If you decline, it goes back to their wallet."));
      var en = select([["1", "On"], ["0", "Paused"]], s.enabled === false ? "0" : "1"), min = num(s.min_amount), out = h("p", { class: "msg" });
      var sc = h("div", { class: "card" }, field("Payout requests", en), field("Smallest payout (\u20A6)", min));
      if (can("payout edit")) {
        var sv = h("button", { text: "Save", class: "small", style: "margin-top:10px" });
        sv.addEventListener("click", function () {
          sv.disabled = true;
          api("PUT", "/admin/payouts/settings", { enabled: en.value === "1", min_amount: nn(min) }).then(function (x) { sv.disabled = false; if (x.ok) toast("Saved"); else msg(out, errText(x)); });
        });
        sc.appendChild(sv);
      }
      sc.appendChild(out); root.appendChild(sc);
      var tabs = h("div", { style: "display:flex;gap:8px;margin:12px 0" });
      [["pending", "Waiting"], ["paid", "Paid"], ["declined", "Declined"]].forEach(function (t) {
        var bt = h("button", { text: t[1], class: "small" + (po.status === t[0] ? "" : " secondary") });
        bt.addEventListener("click", function () { po.status = t[0]; po.page = 1; pagePayouts(root); });
        tabs.appendChild(bt);
      });
      root.appendChild(tabs);
      var card = h("div", { class: "card" }, h("div", { class: "t", text: pg.total + " request" + (pg.total === 1 ? "" : "s") }));
      if (!list.length) card.appendChild(h("div", { class: "empty", text: "Nothing here." }));
      list.forEach(function (p) {
        var row = h("div", { class: "row", style: "padding:10px 0;border-top:1px solid var(--line)" },
          h("div", { class: "t", text: "\u20A6" + Number(p.amount).toLocaleString() + " \u00B7 " + (p.driver || p.username) }),
          h("div", { class: "s", text: p.bank_name + " \u00B7 " + p.account_number + " \u00B7 " + p.account_name }),
          h("div", { class: "s", text: String(p.created_at).slice(0, 16).replace("T", " ") + (p.admin_note ? " \u00B7 " + p.admin_note : "") }));
        if (p.status === "pending" && can("payout edit")) {
          var paid = h("button", { text: "Mark as paid", class: "small", style: "margin-top:8px" });
          paid.addEventListener("click", function () {
            if (!window.confirm("Confirm you sent \u20A6" + Number(p.amount).toLocaleString() + " to " + p.account_name + " (" + p.account_number + ")?")) return;
            api("PUT", "/admin/payouts/" + p.id, { action: "paid" }).then(function (x) { toast(x.ok ? x.body.message : errText(x), !x.ok); if (x.ok) pagePayouts(root); });
          });
          var dec = h("button", { text: "Decline", class: "small secondary", style: "margin:8px 0 0 8px" });
          dec.addEventListener("click", function () {
            var note = window.prompt("Why is this payout declined? The driver will see this."); if (!note) return;
            api("PUT", "/admin/payouts/" + p.id, { action: "declined", note: note }).then(function (x) { toast(x.ok ? x.body.message : errText(x), !x.ok); if (x.ok) pagePayouts(root); });
          });
          row.appendChild(paid); row.appendChild(dec);
        }
        card.appendChild(row);
      });
      root.appendChild(card);
    });
  }

  // ---------- SOS alerts and complaints ----------
  function pageChat(root) {
    loading(root);
    root.textContent = "";
    root.appendChild(head("Ride chat", "Passengers and their assigned driver can message each other, and send voice notes, while a trip is open. Admins cannot read conversations. Voice files are kept in private storage and deleted after the retention period."));
    var card = h("div", { class: "card" }, h("div", { class: "t", text: "Settings" }));
    root.appendChild(card);
    api("GET", "/admin/chat-settings").then(function (r) {
      var s = (r.body || {}).data || { enabled: true, voice_enabled: true, max_voice_seconds: 60, retention_days: 30 };
      var on = select([["1", "On"], ["0", "Off"]], s.enabled === false ? "0" : "1");
      var vo = select([["1", "On"], ["0", "Off"]], s.voice_enabled === false ? "0" : "1");
      var mx = num(String(s.max_voice_seconds), "60"), rt = num(String(s.retention_days), "30"), out = h("p", { class: "msg" });
      card.appendChild(field("Chat", on, "Off hides the Message button and stops new messages."));
      card.appendChild(field("Voice messages", vo));
      card.appendChild(h("div", { class: "grid2" }, field("Longest voice message (seconds)", mx, "10 to 180."), field("Keep messages for (days)", rt, "1 to 365. Older messages and voice files are deleted.")));
      if (can("ride_chat edit")) {
        var save = h("button", { text: "Save", class: "small", style: "margin-top:10px" });
        save.addEventListener("click", function () {
          save.disabled = true;
          api("PUT", "/admin/chat-settings", { enabled: on.value === "1", voice_enabled: vo.value === "1", max_voice_seconds: nn(mx), retention_days: nn(rt) }).then(function (x) { save.disabled = false; if (x.ok) toast("Saved"); else msg(out, errText(x)); });
        });
        card.appendChild(save);
      } else { on.disabled = true; vo.disabled = true; mx.disabled = true; rt.disabled = true; }
      card.appendChild(out);
    });
  }

  function pageCalls(root) {
    loading(root);
    root.textContent = "";
    root.appendChild(head("Voice calls", "Passengers and their assigned driver can call each other inside the app while a trip is open. Phone numbers are never shown. Calls are not recorded. Keys are saved encrypted and are never shown again."));
    var card = h("div", { class: "card" }, h("div", { class: "t", text: "Settings" }));
    root.appendChild(card);
    api("GET", "/admin/call-settings").then(function (r) {
      var s = (r.body || {}).data || {};
      var on = select([["1", "On"], ["0", "Off"]], s.enabled ? "1" : "0");
      var pref = select([["livekit", "LiveKit"], ["agora", "Agora"]], s.provider || "livekit");
      var ring = num(String(s.ring_seconds || 30), "30"), mx = num(String(s.max_minutes || 60), "60"), out = h("p", { class: "msg" });
      card.appendChild(field("In-app calling", on, "Off hides the call button everywhere. Nothing rings until a provider below is switched on and fully set up."));
      card.appendChild(h("div", { class: "grid2" }, field("Ring for (seconds)", ring, "10 to 60. Then it counts as a missed call."), field("Longest call (minutes)", mx, "5 to 240. Longer calls are ended.")));
      card.appendChild(field("Preferred provider", pref, "If it is off or not set up, the other one is used."));
      var ready = (s.ready || []);
      var lkOn = select([["1", "On"], ["0", "Off"]], s.livekit_enabled ? "1" : "0");
      var lkUrl = text(s.livekit_url || "", "wss://your-project.livekit.cloud"), lkKey = text(s.livekit_api_key || "", "API key");
      var lkSecret = h("input", { type: "password", autocomplete: "off", placeholder: s.livekit_secret_saved ? "Saved. Paste a new secret only to replace it." : "API secret" });
      card.appendChild(h("div", { class: "t", style: "margin-top:14px", text: "LiveKit" + (ready.indexOf("livekit") >= 0 ? "  \u00B7 ready" : "  \u00B7 not ready") }));
      card.appendChild(field("LiveKit", lkOn));
      card.appendChild(field("Server address", lkUrl, "Starts with wss://"));
      card.appendChild(h("div", { class: "grid2" }, field("API key", lkKey), field("API secret", lkSecret)));
      var agOn = select([["1", "On"], ["0", "Off"]], s.agora_enabled ? "1" : "0");
      var agId = text(s.agora_app_id || "", "App ID");
      var agCert = h("input", { type: "password", autocomplete: "off", placeholder: s.agora_certificate_saved ? "Saved. Paste a new certificate only to replace it." : "App certificate" });
      card.appendChild(h("div", { class: "t", style: "margin-top:14px", text: "Agora" + (ready.indexOf("agora") >= 0 ? "  \u00B7 ready" : "  \u00B7 not ready") }));
      card.appendChild(field("Agora", agOn));
      card.appendChild(h("div", { class: "grid2" }, field("App ID", agId), field("App certificate", agCert)));
      if (can("ride_call edit")) {
        var save = h("button", { text: "Save", class: "small", style: "margin-top:10px" });
        save.addEventListener("click", function () {
          save.disabled = true;
          api("PUT", "/admin/call-settings", {
            enabled: on.value === "1", provider: pref.value, livekit_enabled: lkOn.value === "1", agora_enabled: agOn.value === "1",
            ring_seconds: nn(ring), max_minutes: nn(mx), livekit_url: lkUrl.value.trim(), livekit_api_key: lkKey.value.trim(), agora_app_id: agId.value.trim(),
            livekit_api_secret: lkSecret.value.trim(), agora_app_certificate: agCert.value.trim()
          }).then(function (x) { save.disabled = false; if (x.ok) { toast("Saved"); pageCalls(root); } else msg(out, errText(x)); });
        });
        card.appendChild(save);
      } else { [on, pref, ring, mx, lkOn, lkUrl, lkKey, lkSecret, agOn, agId, agCert].forEach(function (e) { e.disabled = true; }); }
      card.appendChild(out);
    });
    var hist = h("div", { class: "card" }, h("div", { class: "t", text: "Recent calls" }));
    root.appendChild(hist);
    api("GET", "/admin/calls").then(function (r) {
      var list = (r.body || {}).data || [];
      if (!list.length) hist.appendChild(h("div", { class: "empty", text: "No calls yet." }));
      list.forEach(function (x) {
        var dur = x.duration_seconds != null ? " \u00B7 " + Math.floor(x.duration_seconds / 60) + "m " + (x.duration_seconds % 60) + "s" : "";
        hist.appendChild(h("div", { class: "row", style: "padding:10px 0;border-top:1px solid var(--line)" },
          h("div", { class: "t", text: (x.caller || "") + " \u2192 " + (x.callee || "") + " \u00B7 " + x.status + dur }),
          h("div", { class: "s", text: "Trip #" + x.ride_request_id + " \u00B7 " + x.provider + " \u00B7 " + new Date(x.created_at).toLocaleString() + (x.end_reason ? " \u00B7 " + x.end_reason : "") })));
      });
    });
  }

  function pageBidding(root) {
    loading(root);
    root.textContent = "";
    root.appendChild(head("Fare bidding", "Optional. Passengers can offer their own fare and drivers can accept, counter or pass. Standard booking is never affected. The server checks every offer against the limits below."));
    var card = h("div", { class: "card" }, h("div", { class: "t", text: "Settings" }));
    root.appendChild(card);
    api("GET", "/admin/bid-settings").then(function (r) {
      var body = r.body || {};
      var s = body.data || {};
      var regions = body.regions || [], services = body.services || [];
      var on = select([["0", "Off"], ["1", "On"]], s.enabled ? "1" : "0");
      var mn = num(String(s.min_percent || 70), "70"), mxp = num(String(s.max_percent || 150), "150");
      var amin = num(String(s.absolute_min || 0), "0"), amax = num(String(s.absolute_max || 0), "0");
      var rounds = num(String(s.max_rounds || 3), "3"), bexp = num(String(s.bid_expiry_seconds || 180), "180"), oexp = num(String(s.offer_expiry_seconds || 90), "90");
      var act = num(String(s.max_active_bids || 1), "1"), perh = num(String(s.max_bids_per_hour || 10), "10"), perd = num(String(s.max_cancelled_per_day || 6), "6");
      var out = h("p", { class: "msg" });
      card.appendChild(field("Fare bidding", on, "Off hides \"Offer my fare\" for passengers and stops new bids. Bids already agreed continue normally."));
      card.appendChild(h("div", { class: "grid2" }, field("Lowest offer (% of estimate)", mn, "10 to 100."), field("Highest offer (% of estimate)", mxp, "100 to 500.")));
      card.appendChild(h("div", { class: "grid2" }, field("Absolute minimum fare", amin, "0 means no floor."), field("Absolute maximum fare", amax, "0 means no ceiling.")));
      card.appendChild(h("div", { class: "grid2" }, field("Counteroffer rounds", rounds, "1 to 10 per driver."), field("Bid stays open (seconds)", bexp, "30 to 900.")));
      card.appendChild(h("div", { class: "grid2" }, field("Each answer valid for (seconds)", oexp, "20 to 600."), field("Open bids per passenger", act, "1 to 5.")));
      card.appendChild(h("div", { class: "grid2" }, field("Bids per passenger per hour", perh, "1 to 100."), field("Cancelled bids per day", perd, "1 to 100.")));

      var overrides = (s.overrides || []).map(function (o) { return Object.assign({}, o); });
      var list = h("div", {});
      var opt = function (v) { return v === null || v === undefined ? "" : String(v); };
      var optNum = function (el) { var t = el.value.trim(); return t === "" ? null : Number(t); };
      function drawOverrides() {
        list.textContent = "";
        if (!overrides.length) list.appendChild(h("div", { class: "empty", text: "No overrides. The settings above apply everywhere." }));
        overrides.forEach(function (o, i) {
          var reg = select([["", "Any region"]].concat(regions.map(function (x) { return [String(x.id), x.name]; })), o.region_id == null ? "" : String(o.region_id));
          var svc = select([["", "Any ride type"]].concat(services.map(function (x) { return [String(x.id), x.name]; })), o.service_id == null ? "" : String(o.service_id));
          var en = select([["", "Same as above"], ["1", "Allow bidding"], ["0", "Block bidding"]], o.enabled === true ? "1" : o.enabled === false ? "0" : "");
          var omn = text(opt(o.min_percent), "Lowest %"), omx = text(opt(o.max_percent), "Highest %"), oam = text(opt(o.absolute_min), "Min fare"), oax = text(opt(o.absolute_max), "Max fare");
          var rm = h("button", { text: "Remove", class: "small secondary", style: "margin-top:8px" });
          function sync() {
            o.region_id = reg.value === "" ? null : Number(reg.value);
            o.service_id = svc.value === "" ? null : Number(svc.value);
            o.enabled = en.value === "" ? null : en.value === "1";
            o.min_percent = optNum(omn); o.max_percent = optNum(omx); o.absolute_min = optNum(oam); o.absolute_max = optNum(oax);
          }
          [reg, svc, en, omn, omx, oam, oax].forEach(function (e) { e.addEventListener("change", sync); e.addEventListener("input", sync); });
          rm.addEventListener("click", function () { overrides.splice(i, 1); drawOverrides(); });
          if (!can("ride_bid edit")) { [reg, svc, en, omn, omx, oam, oax, rm].forEach(function (e) { e.disabled = true; }); }
          list.appendChild(h("div", { style: "padding:12px 0;border-top:1px solid var(--line)" },
            h("div", { class: "grid2" }, field("Region", reg), field("Ride type", svc)),
            field("Bidding here", en),
            h("div", { class: "grid2" }, field("Lowest offer %", omn), field("Highest offer %", omx)),
            h("div", { class: "grid2" }, field("Min fare", oam), field("Max fare", oax)),
            rm));
        });
      }
      card.appendChild(h("div", { class: "t", style: "margin-top:14px", text: "Overrides" }));
      card.appendChild(h("div", { class: "hint", text: "Use these for a region or ride type that needs different limits. The most specific match wins. An override cannot switch bidding on while the main switch is off. Leave a box empty to use the main value." }));
      card.appendChild(list);
      drawOverrides();
      if (can("ride_bid edit")) {
        var add = h("button", { text: "Add override", class: "small secondary", style: "margin-top:8px" });
        add.addEventListener("click", function () { overrides.push({ region_id: null, service_id: null, enabled: null, min_percent: null, max_percent: null, absolute_min: null, absolute_max: null }); drawOverrides(); });
        card.appendChild(add);
        var save = h("button", { text: "Save", class: "small", style: "margin-top:14px;display:block" });
        save.addEventListener("click", function () {
          save.disabled = true;
          api("PUT", "/admin/bid-settings", {
            enabled: on.value === "1", min_percent: nn(mn), max_percent: nn(mxp), absolute_min: nn(amin), absolute_max: nn(amax),
            max_rounds: nn(rounds), bid_expiry_seconds: nn(bexp), offer_expiry_seconds: nn(oexp),
            max_active_bids: nn(act), max_bids_per_hour: nn(perh), max_cancelled_per_day: nn(perd), overrides: overrides
          }).then(function (x) { save.disabled = false; if (x.ok) { toast("Saved"); pageBidding(root); } else msg(out, errText(x)); });
        });
        card.appendChild(save);
      } else { [on, mn, mxp, amin, amax, rounds, bexp, oexp, act, perh, perd].forEach(function (e) { e.disabled = true; }); }
      card.appendChild(out);
    });

    var stats = h("div", { class: "card" }, h("div", { class: "t", text: "Last 30 days" }));
    root.appendChild(stats);
    var hist = h("div", { class: "card" }, h("div", { class: "t", text: "Recent bids" }));
    root.appendChild(hist);
    api("GET", "/admin/bids?days=30").then(function (r) {
      var d = (r.body || {});
      var s = d.summary || {}, cmp = d.comparison || {};
      var money = function (v) { return v == null ? "–" : Number(v).toLocaleString(); };
      var secs = function (v) { return v == null ? "–" : Math.floor(v / 60) + "m " + (v % 60) + "s"; };
      if (!s.total) stats.appendChild(h("div", { class: "empty", text: "No bids yet." }));
      else {
        var line = function (a, b) { stats.appendChild(h("div", { class: "row", style: "padding:6px 0" }, h("div", { class: "t", text: a }), h("div", { class: "s", text: b }))); };
        line("Bids started", String(s.total));
        line("Got at least one driver answer", s.with_responses + " (" + s.response_rate + "%)");
        line("Agreed and booked", s.confirmed + " (" + s.conversion_rate + "%)");
        line("Expired / cancelled", s.expired + " / " + s.cancelled);
        line("Average agreed fare", money(s.avg_agreed) + "  · estimate " + money(s.avg_estimate) + "  · difference " + money(s.avg_difference));
        line("Average time to agree", secs(s.avg_seconds_to_agree));
        line("Driver answers", s.driver_responses + " from " + s.responding_drivers + " drivers, " + s.driver_declines + " declined");
        var st = cmp.standard || {}, bd = cmp.bidding || {};
        line("Standard rides", st.booked + " booked, " + st.completed + " completed, avg fare " + money(st.avg_fare) + ", cancelled by driver " + st.driver_cancelled + ", by passenger " + st.rider_cancelled);
        line("Bidding rides", bd.booked + " booked, " + bd.completed + " completed, avg fare " + money(bd.avg_fare) + ", cancelled by driver " + bd.driver_cancelled + ", by passenger " + bd.rider_cancelled);
        (d.popular_pickups || []).slice(0, 5).forEach(function (p, i) { line(i === 0 ? "Busiest pickup areas" : "", p.lat + ", " + p.lng + " · " + p.bids + " bids"); });
      }
      var list = d.recent || [];
      if (!list.length) hist.appendChild(h("div", { class: "empty", text: "No bids yet." }));
      list.forEach(function (x) {
        hist.appendChild(h("div", { class: "row", style: "padding:10px 0;border-top:1px solid var(--line)" },
          h("div", { class: "t", text: "#" + x.id + " · " + x.status + " · offered " + money(x.offer_fare) + " (estimate " + money(x.estimate_fare) + ")" + (x.agreed_fare != null ? " · agreed " + money(x.agreed_fare) : "") }),
          h("div", { class: "s", text: (x.pickup_address || "") + " → " + (x.dropoff_address || "") + " · " + x.responses + " answers · " + x.rounds_used + " rounds · " + new Date(x.created_at).toLocaleString() })));
      });
    });
  }

  function pagePickup(root) {
    loading(root);
    root.textContent = "";
    root.appendChild(head("Pickup codes", "The passenger sees a 4-digit code once a driver accepts. The driver must type it before the trip can start, so the right person gets in the right car. Codes are never shown to admins or drivers."));
    var card = h("div", { class: "card" }, h("div", { class: "t", text: "Settings" }));
    root.appendChild(card);
    api("GET", "/admin/pickup-settings").then(function (r) {
      var s = (r.body || {}).data || { enabled: true, expiry_minutes: 180, max_attempts: 5, lock_minutes: 10 };
      var on = select([["1", "On"], ["0", "Off"]], s.enabled === false ? "0" : "1");
      var ex = num(String(s.expiry_minutes), "180"), at = num(String(s.max_attempts), "5"), lk = num(String(s.lock_minutes), "10"), out = h("p", { class: "msg" });
      card.appendChild(field("Require the pickup code", on, "When off, drivers start trips without a code."));
      card.appendChild(h("div", { class: "grid2" }, field("Code valid for (minutes)", ex, "10 to 720."), field("Wrong tries before lock", at, "3 to 10.")));
      card.appendChild(field("Lock time after too many wrong tries (minutes)", lk, "1 to 120. After three locks only an admin can authorise the trip."));
      if (can("pickup_code edit")) {
        var save = h("button", { text: "Save", class: "small", style: "margin-top:10px" });
        save.addEventListener("click", function () {
          save.disabled = true;
          api("PUT", "/admin/pickup-settings", { enabled: on.value === "1", expiry_minutes: nn(ex), max_attempts: nn(at), lock_minutes: nn(lk) }).then(function (x) { save.disabled = false; if (x.ok) toast("Saved"); else msg(out, errText(x)); });
        });
        card.appendChild(save);
      } else { on.disabled = true; ex.disabled = true; at.disabled = true; lk.disabled = true; }
      card.appendChild(out);
    });
    var live = h("div", { class: "card" }, h("div", { class: "t", text: "Rides waiting for pickup" }));
    root.appendChild(live);
    api("GET", "/admin/pickup-rides").then(function (r) {
      var list = (r.body || {}).data || [];
      if (!list.length) live.appendChild(h("div", { class: "empty", text: "No rides are waiting for pickup." }));
      list.forEach(function (x) {
        var state = x.overridden ? "Authorised by admin" : x.verified ? "Code verified" : !x.has_code ? "No code (older ride)" : x.locked ? "Locked after wrong tries" : "Waiting for code" + (x.failed ? " \u00B7 " + x.failed + " wrong" : "");
        var row = h("div", { class: "row", style: "padding:10px 0;border-top:1px solid var(--line)" },
          h("div", { class: "t", text: "Trip #" + x.id + " \u00B7 " + x.status + " \u00B7 " + state }),
          h("div", { class: "s", text: "Driver: " + (x.driver || "") + " \u00B7 Passenger: " + (x.passenger || "") + (x.booking_source === "admin" ? " \u00B7 booked by admin" : "") }),
          h("div", { class: "s", text: x.pickup || "" }));
        if (x.has_code && !x.verified && !x.overridden && can("pickup_code edit")) {
          var bt = h("button", { text: "Authorise start without code", class: "small secondary", style: "margin-top:8px" });
          bt.addEventListener("click", function () {
            confirmDo("Let the driver start trip #" + x.id + " without the pickup code? Use this only if you have confirmed the passenger by other means. This is recorded.", function () {
              api("POST", "/admin/pickup-rides/" + x.id + "/override", {}).then(function (z) { toast(z.ok ? z.body.message : errText(z), !z.ok); if (z.ok) pagePickup(root); });
            });
          });
          row.appendChild(bt);
        }
        live.appendChild(row);
      });
    });
  }

  function pageCourier(root) {
    loading(root);
    root.textContent = "";
    root.appendChild(head("DROP Courier", "Parcel deliveries use the Courier ride type and its fare. The recipient gives the driver a 4-digit delivery PIN, and the driver cannot complete the order without it. The PIN is never shown to admins or drivers."));
    var card = h("div", { class: "card" }, h("div", { class: "t", text: "Limits" }));
    root.appendChild(card);
    api("GET", "/admin/courier-settings").then(function (r) {
      var s = (r.body || {}).data || { enabled: true, max_declared_value: 50000, max_stops: 2, prohibited_items: [], pin_max_attempts: 5, pin_lock_minutes: 10 };
      var on = select([["1", "On"], ["0", "Off"]], s.enabled === false ? "0" : "1");
      var mv = num(String(s.max_declared_value), "50000"), ms = num(String(s.max_stops), "2"), at = num(String(s.pin_max_attempts), "5"), lk = num(String(s.pin_lock_minutes), "10");
      var items = h("textarea", { rows: 6, placeholder: "One prohibited item per line" });
      items.value = (s.prohibited_items || []).join("\n");
      var out = h("p", { class: "msg" });
      card.appendChild(field("Accept courier orders", on, "When off, senders cannot book DROP Courier."));
      card.appendChild(h("div", { class: "grid2" }, field("Highest declared parcel value", mv, "Orders above this are refused. 0 to 100,000,000."), field("Extra stops allowed", ms, "0 to 10.")));
      card.appendChild(h("div", { class: "grid2" }, field("Wrong PIN tries before lock", at, "3 to 10."), field("Lock time (minutes)", lk, "1 to 120. After three locks only an admin can authorise the delivery.")));
      card.appendChild(field("Prohibited items (shown to the sender before booking)", items, "One per line. Review the starting list for your market."));
      if (can("courier edit")) {
        var save = h("button", { text: "Save", class: "small", style: "margin-top:10px" });
        save.addEventListener("click", function () {
          save.disabled = true;
          api("PUT", "/admin/courier-settings", { enabled: on.value === "1", max_declared_value: nn(mv), max_stops: nn(ms), pin_max_attempts: nn(at), pin_lock_minutes: nn(lk), prohibited_items: items.value.split("\n") }).then(function (x) { save.disabled = false; if (x.ok) toast("Saved"); else msg(out, errText(x)); });
        });
        card.appendChild(save);
      } else { on.disabled = true; mv.disabled = true; ms.disabled = true; at.disabled = true; lk.disabled = true; items.disabled = true; }
      card.appendChild(out);
    });
    var live = h("div", { class: "card" }, h("div", { class: "t", text: "Recent courier orders" }));
    root.appendChild(live);
    api("GET", "/admin/courier-orders").then(function (r) {
      var list = (r.body || {}).data || [];
      if (!list.length) live.appendChild(h("div", { class: "empty", text: "No courier orders yet." }));
      list.forEach(function (x) {
        var state = x.overridden ? "Authorised by admin" : x.delivered ? "Delivered (PIN verified)" : x.locked ? "PIN locked after wrong tries" : "Waiting for PIN" + (x.failed ? " \u00B7 " + x.failed + " wrong" : "");
        var row = h("div", { class: "row", style: "padding:10px 0;border-top:1px solid var(--line)" },
          h("div", { class: "t", text: "Order #" + x.id + " \u00B7 " + x.status + " \u00B7 " + state }),
          h("div", { class: "s", text: "Sender: " + (x.sender || "") + " \u00B7 Recipient: " + (x.recipient || "") + " \u00B7 Driver: " + (x.driver || "not assigned") + " \u00B7 " + (x.delivery_type === "door" ? "To door" : "To building") }),
          h("div", { class: "s", text: (x.pickup || "?") + " \u2192 " + (x.dropoff || "?") }),
          h("div", { class: "s", text: x.parcel + " \u00B7 declared " + x.declared_value }));
        if (!x.delivered && !x.overridden && ["accepted", "arrived", "in_progress"].indexOf(x.status) >= 0 && can("courier edit")) {
          var bt = h("button", { text: "Authorise completion without PIN", class: "small secondary", style: "margin-top:8px" });
          bt.addEventListener("click", function () {
            confirmDo("Let the driver complete order #" + x.id + " without the delivery PIN? Use this only if you have confirmed the delivery by other means. This is recorded.", function () {
              api("POST", "/admin/courier-orders/" + x.id + "/override", {}).then(function (z) { toast(z.ok ? z.body.message : errText(z), !z.ok); if (z.ok) pageCourier(root); });
            });
          });
          row.appendChild(bt);
        }
        live.appendChild(row);
      });
    });
  }

  /** Scheduled ride prices: an extra percentage and/or flat fee on rides booked ahead. Most specific rule wins, never stacked. */
  function scheduledPriceRules(box) {
    box.textContent = "";
    var card = h("div", { class: "card" }, h("div", { class: "t", text: "Scheduled ride prices" }),
      h("p", { class: "muted", text: "Add a percentage and/or a flat amount to the fare when a passenger books ahead. A negative percentage is a discount. A rule for one ride type wins over a rule for the whole region, and only one rule is ever used. The passenger sees it as its own line, \"Scheduled booking\". Rides booked for now are not affected." }));
    box.appendChild(card);
    var reqs = [api("GET", "/admin/scheduled-price-rules"), can("region list") ? api("GET", "/admin/regions") : Promise.resolve({ body: { data: [] } })];
    Promise.all(reqs).then(function (res) {
      var rules = (res[0].body || {}).data || [], regions = (res[1].body || {}).data || [];
      if (!rules.length) card.appendChild(h("div", { class: "empty", text: "No rules yet. Scheduled rides cost the normal fare." }));
      var editing = null;
      var form = null;
      rules.forEach(function (r) {
        var parts = [];
        if (r.percent) parts.push((r.percent > 0 ? "+" : "") + r.percent + "%");
        if (r.flat_fee) parts.push("+ " + r.currency + " " + r.flat_fee);
        var row = h("div", { class: "row", style: "padding:10px 0;border-top:1px solid var(--line)" },
          h("div", { class: "t", text: r.region + " \u00B7 " + (r.service || "All ride types") + (r.status ? "" : " (off)") }),
          h("div", { class: "s", text: parts.join(" ") + (r.note ? " \u00B7 " + r.note : "") }));
        if (can("scheduled_rides edit")) {
          var ed = h("button", { text: "Edit", class: "small secondary", style: "margin:8px 8px 0 0" });
          ed.addEventListener("click", function () { editing = r; openForm(); });
          var del = h("button", { text: "Remove", class: "small danger", style: "margin-top:8px" });
          del.addEventListener("click", function () {
            confirmDo("Remove this price rule? Scheduled rides in this area go back to the normal fare. Rides already booked keep their price.", function () {
              api("DELETE", "/admin/scheduled-price-rules/" + r.id).then(function (z) { toast(z.ok ? "Removed" : errText(z), !z.ok); if (z.ok) scheduledPriceRules(box); });
            });
          });
          row.appendChild(ed); row.appendChild(del);
        }
        card.appendChild(row);
      });
      if (!can("scheduled_rides edit")) return;
      var addBtn = h("button", { text: "Add a price rule", class: "small", style: "margin-top:12px" });
      addBtn.addEventListener("click", function () { editing = null; openForm(); });
      card.appendChild(addBtn);
      var slot = h("div"); card.appendChild(slot);
      function openForm() {
        slot.textContent = "";
        if (!regions.length) { slot.appendChild(h("p", { class: "msg err", text: "You need permission to list regions to add a rule." })); return; }
        var f = {
          region: select(regions.map(function (g) { return [g.id, g.name]; }), editing ? editing.region_id : regions[0].id),
          svc: select([["", "All ride types in this region"]], ""),
          pct: num(editing ? editing.percent : 0, "0"), flat: num(editing ? editing.flat_fee : 0, "0"),
          on: select([["1", "On"], ["0", "Off"]], editing && !editing.status ? "0" : "1"),
          note: h("input", { type: "text", maxlength: "200", value: editing && editing.note ? editing.note : "", placeholder: "Optional, for your team" })
        };
        var out = h("p", { class: "msg" });
        function loadServices() {
          var keep = editing && Number(f.region.value) === editing.region_id && editing.service_id != null ? String(editing.service_id) : f.svc.value;
          api("GET", "/admin/services?region_id=" + f.region.value).then(function (r) {
            var list = (r.body || {}).data || [];
            f.svc.textContent = "";
            f.svc.appendChild(h("option", { value: "", text: "All ride types in this region" }));
            list.forEach(function (x) { f.svc.appendChild(h("option", { value: x.id, text: x.name })); });
            f.svc.value = list.some(function (x) { return String(x.id) === keep; }) ? keep : "";
          });
        }
        f.region.addEventListener("change", function () { editing = editing && Number(f.region.value) === editing.region_id ? editing : null; loadServices(); });
        loadServices();
        var save = h("button", { text: editing ? "Save changes" : "Save rule", style: "margin-top:10px" });
        var cancel = h("button", { text: "Cancel", class: "ghost", style: "margin:10px 0 0 8px", on: { click: function () { slot.textContent = ""; } } });
        save.addEventListener("click", function () {
          save.disabled = true;
          var body = { region_id: Number(f.region.value), service_id: f.svc.value ? Number(f.svc.value) : null, percent: Number(f.pct.value || 0), flat_fee: Number(f.flat.value || 0), status: f.on.value === "1", note: f.note.value.trim() || null };
          api(editing ? "PUT" : "POST", "/admin/scheduled-price-rules" + (editing ? "/" + editing.id : ""), body).then(function (x) {
            save.disabled = false;
            if (x.ok) { toast("Saved"); scheduledPriceRules(box); } else msg(out, errText(x));
          });
        });
        slot.appendChild(h("div", { style: "margin-top:12px;padding-top:12px;border-top:1px solid var(--line)" },
          h("div", { class: "t", text: editing ? "Edit price rule" : "New price rule" }),
          field("Region", f.region), field("Ride type", f.svc, "Pick one ride type, or leave on all. A ride type rule wins over the region rule."),
          h("div", { class: "grid2" }, field("Percentage", f.pct, "Added to the trip fare (extras are not counted). Use a negative number for a discount, from -90 to 300."), field("Flat fee", f.flat, "Added on top, in the region's currency. 0 or more.")),
          field("Status", f.on), field("Note", f.note), out, save, cancel));
      }
    });
  }

  function pageScheduled(root) {
    loading(root);
    root.textContent = "";
    root.appendChild(head("Scheduled rides", "Passengers book a pickup time ahead. Any eligible driver can claim a ride early. At the lead time, a claimed ride goes to its driver and an unclaimed one is offered to nearby drivers."));
    var card = h("div", { class: "card" }, h("div", { class: "t", text: "Timing and limits" }));
    root.appendChild(card);
    api("GET", "/admin/scheduled-settings").then(function (r) {
      var s = (r.body || {}).data || {};
      var on = select([["1", "On"], ["0", "Off"]], s.enabled === false ? "0" : "1");
      var mn = num(String(s.min_notice_minutes || 30), "30"), md = num(String(s.max_days_ahead || 7), "7"), ld = num(String(s.lead_minutes || 15), "15"), rc = num(String(s.release_cutoff_minutes == null ? 60 : s.release_cutoff_minutes), "60"), rm = num(String(s.reminder_minutes || 60), "60"), mp = num(String(s.max_per_rider || 3), "3"), ov = num(String(s.driver_overlap_minutes || 90), "90");
      var out = h("p", { class: "msg" });
      card.appendChild(field("Allow scheduled rides", on, "When off, passengers cannot book ahead. Rides already booked are kept."));
      card.appendChild(h("div", { class: "grid2" }, field("Minimum notice (minutes)", mn, "10 to 1440. The earliest pickup a passenger can choose."), field("Furthest ahead (days)", md, "1 to 30.")));
      card.appendChild(h("div", { class: "grid2" }, field("Lead time (minutes before pickup)", ld, "5 to 120. When the ride starts: claimed goes to the driver, unclaimed goes to nearby drivers. Must be shorter than the minimum notice."), field("Driver can hand back until (minutes before pickup)", rc, "0 to 1440. After this only support can release it.")));
      card.appendChild(h("div", { class: "grid2" }, field("Reminder (minutes before pickup)", rm, "10 to 1440. Sent to the passenger and the driver. Must be earlier than the lead time."), field("Most scheduled rides per passenger", mp, "1 to 10.")));
      card.appendChild(field("Driver ride gap (minutes)", ov, "30 to 360. A driver cannot claim two rides closer together than this."));
      if (can("scheduled_rides edit")) {
        var save = h("button", { text: "Save", class: "small", style: "margin-top:10px" });
        save.addEventListener("click", function () {
          save.disabled = true;
          api("PUT", "/admin/scheduled-settings", { enabled: on.value === "1", min_notice_minutes: nn(mn), max_days_ahead: nn(md), lead_minutes: nn(ld), release_cutoff_minutes: nn(rc), reminder_minutes: nn(rm), max_per_rider: nn(mp), driver_overlap_minutes: nn(ov) }).then(function (x) { save.disabled = false; if (x.ok) toast("Saved"); else msg(out, errText(x)); });
        });
        card.appendChild(save);
      } else { [on, mn, md, ld, rc, rm, mp, ov].forEach(function (e) { e.disabled = true; }); }
      card.appendChild(out);
    });
    var rulesBox = h("div");
    root.appendChild(rulesBox);
    scheduledPriceRules(rulesBox);
    var live = h("div", { class: "card" }, h("div", { class: "t", text: "Upcoming scheduled rides" }));
    root.appendChild(live);
    api("GET", "/admin/scheduled-rides").then(function (r) {
      var list = (r.body || {}).data || [];
      if (!list.length) live.appendChild(h("div", { class: "empty", text: "No scheduled rides waiting." }));
      list.forEach(function (x) {
        var state = x.claimed ? "Driver: " + (x.driver || "claimed") : x.at_risk ? "AT RISK: no driver yet" : "No driver yet";
        var row = h("div", { class: "row", style: "padding:10px 0;border-top:1px solid var(--line)" },
          h("div", { class: "t", text: "Ride #" + x.id + " \u00B7 " + new Date(x.scheduled_at).toLocaleString() + " \u00B7 " + state }),
          h("div", { class: "s", text: "Passenger: " + (x.rider || "") + " \u00B7 " + (x.service || "") + " \u00B7 " + x.currency + " " + x.fare }),
          h("div", { class: "s", text: (x.pickup || "?") + " \u2192 " + (x.dropoff || "?") }));
        if (can("scheduled_rides edit")) {
          var bt = h("button", { text: "Cancel ride", class: "small secondary", style: "margin-top:8px" });
          bt.addEventListener("click", function () {
            confirmDo("Cancel scheduled ride #" + x.id + "? The passenger is not charged. This is recorded.", function () {
              api("POST", "/admin/scheduled-rides/" + x.id + "/cancel", {}).then(function (z) { toast(z.ok ? z.body.message : errText(z), !z.ok); if (z.ok) pageScheduled(root); });
            });
          });
          row.appendChild(bt);
        }
        live.appendChild(row);
      });
    });
  }

  var ex = { status: "paid", page: 1 };
  function pageExtras(root) {
    loading(root);
    api("GET", "/admin/extras?status=" + ex.status + "&page=" + ex.page).then(function (r) {
      var b = r.body || {}, list = b.data || [], pg = b.pagination || { page: 1, total_pages: 1, total: 0 };
      root.textContent = "";
      root.appendChild(head("Extra charges", "Tolls, parking and waiting charges that drivers add after accepting a ride. Refund a paid one if there is a dispute: wallet money goes back to the passenger and is taken from the driver."));
      var top = h("div"); root.appendChild(top); extrasCard(top); extraTypesCard(top);
      var tabs = h("div", { style: "display:flex;gap:8px;margin:12px 0;flex-wrap:wrap" });
      [["paid", "Paid"], ["pending", "Waiting"], ["declined", "Declined"], ["expired", "Expired"], ["cancelled", "Cancelled / refunded"]].forEach(function (t) {
        var bt = h("button", { text: t[1], class: "small" + (ex.status === t[0] ? "" : " secondary") });
        bt.addEventListener("click", function () { ex.status = t[0]; ex.page = 1; pageExtras(root); });
        tabs.appendChild(bt);
      });
      root.appendChild(tabs);
      var card = h("div", { class: "card" }, h("div", { class: "t", text: pg.total + " extra charge" + (pg.total === 1 ? "" : "s") }));
      if (!list.length) card.appendChild(h("div", { class: "empty", text: "Nothing here." }));
      list.forEach(function (x) {
        var sym = (x.currency && x.currency.symbol) || "\u20A6";
        var row = h("div", { class: "row", style: "padding:10px 0;border-top:1px solid var(--line)" },
          h("div", { class: "t", text: "#" + x.id + " \u00B7 " + x.kind + " \u00B7 " + sym + Number(x.amount).toLocaleString() + (x.paid_with ? " \u00B7 " + x.paid_with : "") }),
          h("div", { class: "s", text: "Trip #" + x.ride_id + " \u00B7 Driver: " + (x.driver_name || "") + " \u00B7 Passenger: " + (x.passenger_name || "") }),
          h("div", { class: "s", text: String(x.created_at).slice(0, 16).replace("T", " ") + " UTC" + (x.note ? " \u00B7 " + x.note : "") }));
        if ((x.status === "paid" || x.status === "pending") && can("ride_extra edit")) {
          var bt = h("button", { text: x.status === "paid" ? "Refund" : "Cancel", class: "small secondary", style: "margin-top:8px" });
          bt.addEventListener("click", function () {
            confirmDo((x.status === "paid" ? "Refund this extra charge? " + (x.paid_with === "wallet" ? "The passenger's wallet is credited and the driver's wallet is debited." : "It was a cash extra, so no wallet money moves.") : "Cancel this extra charge?"), function () {
              api("POST", "/admin/extras/" + x.id + "/refund", {}).then(function (z) { toast(z.ok ? z.body.message : errText(z), !z.ok); if (z.ok) pageExtras(root); });
            });
          });
          row.appendChild(bt);
        }
        card.appendChild(row);
      });
      root.appendChild(card);
      if (pg.total_pages > 1) {
        var nav = h("div", { style: "display:flex;gap:8px;margin-top:12px" });
        var prev = h("button", { text: "Previous", class: "small secondary" }), next = h("button", { text: "Next", class: "small secondary" });
        prev.disabled = pg.page <= 1; next.disabled = pg.page >= pg.total_pages;
        prev.addEventListener("click", function () { ex.page--; pageExtras(root); });
        next.addEventListener("click", function () { ex.page++; pageExtras(root); });
        nav.appendChild(prev); nav.appendChild(next); root.appendChild(nav);
      }
    });
  }

  // ==================== Safety, analytics, finance and audit ====================
  function insVal(v) {
    if (v === null || v === undefined) return "-";
    if (Array.isArray(v)) return v.length && v[0] && v[0].currency !== undefined ? opsMoney(v) : v.join(", ");
    if (typeof v === "number") return v.toLocaleString("en-NG", { maximumFractionDigits: 2 });
    return String(v);
  }
  /** A figure that is either a measured value or an honest "not available" with the reason. */
  function insTile(label, m, fmt) {
    var ok = m && m.available !== false && (m.value !== undefined);
    var tv = ok ? h("div", { class: "tv", text: fmt ? fmt(m.value) : insVal(m.value) }) : h("div", { class: "tv off", text: "Not available" });
    return h("div", { class: "tile" }, h("div", { class: "tl", text: label }), tv, (ok ? m.note : (m && m.reason)) ? h("div", { class: "tn", text: ok ? m.note : m.reason }) : null);
  }
  var pct = function (v) { return v + "%"; };
  function insDay(d) { return d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2); }
  var INS = { from: insDay(new Date(Date.now() - 29 * 86400000)), to: insDay(new Date()) };
  function insQs(extra) {
    var q = ["from=" + encodeURIComponent(INS.from), "to=" + encodeURIComponent(INS.to)];
    Object.keys(extra || {}).forEach(function (k) { if (extra[k] !== "" && extra[k] != null) q.push(k + "=" + encodeURIComponent(extra[k])); });
    return q.join("&");
  }
  /** Date range with quick choices. Calls onApply() when the person applies it. */
  function insPeriodBar(onApply) {
    var from = h("input", { type: "date", value: INS.from }), to = h("input", { type: "date", value: INS.to });
    var apply = h("button", { text: "Apply", class: "small" });
    function set(days) { INS.to = insDay(new Date()); INS.from = insDay(new Date(Date.now() - (days - 1) * 86400000)); from.value = INS.from; to.value = INS.to; onApply(); }
    apply.addEventListener("click", function () { INS.from = from.value; INS.to = to.value; onApply(); });
    return h("div", { class: "card" },
      h("div", { class: "grid2" }, field("From", from), field("To", to)),
      h("div", { class: "tabs wrap", style: "margin-top:10px" },
        h("button", { class: "ghost small", text: "Last 7 days", on: { click: function () { set(7); } } }),
        h("button", { class: "ghost small", text: "Last 30 days", on: { click: function () { set(30); } } }),
        h("button", { class: "ghost small", text: "Last 90 days", on: { click: function () { set(90); } } }), apply),
      h("div", { class: "hint", text: "Whole days, both ends included, in Africa/Lagos time." }));
  }
  function insFail(root, r) { root.appendChild(h("div", { class: "card" }, h("div", { class: "empty", text: errText(r) }))); }
  function insPager(pg, go) {
    if (!pg || pg.total_pages <= 1) return null;
    var prev = h("button", { text: "Previous", class: "small secondary" }), next = h("button", { text: "Next", class: "small secondary" });
    prev.disabled = pg.page <= 1; next.disabled = pg.page >= pg.total_pages;
    prev.addEventListener("click", function () { go(pg.page - 1); }); next.addEventListener("click", function () { go(pg.page + 1); });
    return h("div", { style: "display:flex;gap:8px;margin-top:12px" }, prev, next, h("span", { class: "muted", text: "Page " + pg.page + " of " + pg.total_pages }));
  }
  function insWhen(iso) { return iso ? new Date(iso).toLocaleString("en-NG", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "-"; }
  function insSecs(s) { return s == null ? "-" : opsDur(s); }
  /** Only refresh while the tab is visible and the person is still on this page. */
  function insAuto(key, hash, root, fn, ms) {
    clearTimeout(insAuto[key]);
    insAuto[key] = setTimeout(function () {
      if (location.hash.indexOf(hash) === 0 && root.isConnected) { if (document.visibilityState === "visible") fn(); else insAuto(key, hash, root, fn, ms); }
    }, ms);
  }

  // ---------- Safety Center ----------
  var SC = { status: "active", severity: "", category: "", assigned: "", q: "", page: 1, open: null };
  var SC_STATUS = [["active", "Active"], ["open", "New"], ["acknowledged", "Acknowledged"], ["investigating", "Investigating"], ["escalated", "Escalated"], ["resolved", "Resolved"], ["closed", "Closed"], ["all", "All"]];
  var SC_CAT = [["", "Any category"], ["sos", "SOS"], ["accident", "Accident"], ["harassment", "Harassment"], ["unsafe_driving", "Unsafe driving"], ["route_deviation", "Route deviation"], ["vehicle_issue", "Vehicle issue"], ["theft", "Theft"], ["medical", "Medical"], ["other", "Other"]];
  var SC_SEV = [["", "Any severity"], ["low", "Low"], ["medium", "Medium"], ["high", "High"], ["critical", "Critical"]];
  function scLabel(opts, v) { var f = opts.filter(function (o) { return o[0] === v; })[0]; return f ? f[1] : v; }
  function scStatusPill(x) { return h("span", { class: "pill " + (x.status === "open" || x.status === "escalated" ? "warn" : x.status === "resolved" || x.status === "closed" ? "on" : ""), text: x.status_label }); }

  function pageSos(root) {
    var detail = h("div"), list = h("div"), stamp = h("span", { class: "muted" });
    root.textContent = "";
    root.appendChild(head("Safety Center", "SOS alerts and incidents raised by your team. Names, phone numbers and exact places stay hidden until someone with permission reveals them, and every reveal is recorded.", stamp));
    var chips = h("div"), q = text(SC.q, "Incident or trip number");
    var sev = select(SC_SEV, SC.severity), cat = select(SC_CAT, SC.category), asg = select([["", "Anyone"], ["me", "Assigned to me"], ["unassigned", "Unassigned"]], SC.assigned);
    [sev, cat, asg].forEach(function (el) { el.addEventListener("change", function () { SC.severity = sev.value; SC.category = cat.value; SC.assigned = asg.value; SC.page = 1; load(); }); });
    q.addEventListener("keydown", function (e) { if (e.key === "Enter") { SC.q = q.value.trim(); SC.page = 1; load(); } });
    root.appendChild(h("div", { class: "card" }, chips, h("div", { class: "grid2", style: "margin-top:10px" }, field("Severity", sev), field("Category", cat)), h("div", { class: "grid2" }, field("Assigned", asg), field("Search (press Enter)", q))));
    if (can("sos edit")) root.appendChild(scRaise(function () { load(); }));
    root.appendChild(detail); root.appendChild(list);
    var notify = h("div"); root.appendChild(notify);
    function drawChips(counts) {
      chips.textContent = "";
      chips.appendChild(opsChips(SC_STATUS.map(function (s) { return [s[0], s[1] + (counts && counts[s[0]] != null ? " (" + counts[s[0]] + ")" : "")]; }), SC.status, function (v) { SC.status = v; SC.page = 1; load(); }));
    }
    drawChips();
    function load() {
      var qs = "status=" + SC.status + "&page=" + SC.page + (SC.severity ? "&severity=" + SC.severity : "") + (SC.category ? "&category=" + SC.category : "") + (SC.assigned ? "&assigned=" + SC.assigned : "") + (SC.q ? "&q=" + encodeURIComponent(SC.q) : "");
      api("GET", "/admin/safety/incidents?" + qs).then(function (r) {
        list.textContent = "";
        if (!r.ok) { insFail(list, r); return; }
        var b = r.body; drawChips(b.counts); stamp.textContent = "Updated " + opsTime(new Date().toISOString());
        var card = h("div", { class: "card" }, h("h3", { text: b.pagination.total + " incident" + (b.pagination.total === 1 ? "" : "s") }));
        if (!b.data.length) card.appendChild(h("div", { class: "empty", text: "Nothing here." }));
        b.data.forEach(function (x) {
          var sub = [scLabel(SC_CAT, x.category), x.person.name + " (" + x.person.role + ")", x.ride_request_id ? "trip #" + x.ride_request_id : "no trip", x.assigned_to ? "assigned to " + x.assigned_to.name : "unassigned", opsDur(x.age_seconds) + " old"].join(" · ");
          card.appendChild(h("div", { class: "item", style: "cursor:pointer", on: { click: function () { SC.open = x.id; scDetail(detail, x.id, load); detail.scrollIntoView({ behavior: "smooth", block: "start" }); } } },
            h("div", { class: "main" }, h("div", { class: "t", text: "#" + x.id + " · " + scLabel(SC_SEV, x.severity) + " severity" }), h("div", { class: "s", text: sub })), scStatusPill(x)));
        });
        list.appendChild(card);
        var pg = insPager(b.pagination, function (p) { SC.page = p; load(); }); if (pg) list.appendChild(pg);
        if (notify.childNodes.length === 0 && can("sos edit")) {
          var em = text(b.settings && b.settings.notify_emails, "e.g. ops@yourdomain.com, safety@yourdomain.com"), out = h("p", { class: "msg" });
          var sv = h("button", { text: "Save", class: "small", style: "margin-top:10px" });
          sv.addEventListener("click", function () { sv.disabled = true; api("PUT", "/admin/sos/settings", { notify_emails: em.value }).then(function (x) { sv.disabled = false; if (x.ok) toast("Saved"); else msg(out, errText(x)); }); });
          notify.appendChild(h("div", { class: "card" }, field("Email when someone presses SOS or an incident is escalated", em, "Separate several with commas. Left empty, every active admin is emailed. The email carries the incident number and category only, never names, phones or places."), sv, out));
        }
        if (SC.open && !detail.childNodes.length) scDetail(detail, SC.open, load);
        insAuto("sc", "#/sos", root, load, 30000);
      });
    }
    load();
  }
  function scRaise(done) {
    var ride = num("", "Trip number"), party = select([["rider", "Passenger"], ["driver", "Driver"]], "rider"), cat = select(SC_CAT.slice(1), "other"), sev = select(SC_SEV.slice(1), "medium");
    var note = h("textarea", { rows: "2", placeholder: "What was reported (at least 3 characters)", style: "width:100%" }), out = h("p", { class: "msg" });
    var go = h("button", { text: "Raise incident", class: "small" });
    go.addEventListener("click", function () {
      go.disabled = true;
      api("POST", "/admin/safety/incidents", { ride_request_id: Number(ride.value), party: party.value, category: cat.value, severity: sev.value, note: note.value }).then(function (x) {
        go.disabled = false; if (x.ok) { toast("Incident #" + x.body.id + " raised"); ride.value = ""; note.value = ""; msg(out, ""); SC.open = x.body.id; done(); } else msg(out, errText(x));
      });
    });
    var box = h("details", { class: "card" }, h("summary", { text: "Raise an incident from a trip", style: "cursor:pointer;font-weight:700" }),
      h("div", { class: "grid2", style: "margin-top:10px" }, field("Trip", ride), field("Concerns", party)), h("div", { class: "grid2" }, field("Category", cat), field("Severity", sev)), field("Note", note), h("div", { style: "margin-top:10px" }, go), out);
    return box;
  }
  function scDetail(host, id, onChange) {
    host.textContent = ""; host.appendChild(h("div", { class: "card" }, h("div", { class: "empty", text: "Loading…" })));
    Promise.all([api("GET", "/admin/safety/incidents/" + id), can("sos assign") ? api("GET", "/admin/safety/assignees") : Promise.resolve(null)]).then(function (rs) {
      var r = rs[0]; host.textContent = "";
      if (!r.ok) { insFail(host, r); return; }
      var d = r.body.data, a = d.actions, card = h("div", { class: "card" });
      card.appendChild(h("div", { class: "bar" }, h("div", { class: "grow" }, h("h3", { text: "Incident #" + d.id }), h("div", { class: "muted", text: scLabel(SC_CAT, d.category) + " · " + scLabel(SC_SEV, d.severity) + " severity · " + (d.source === "admin" ? "raised by an administrator" : "raised from the app") })), scStatusPill(d),
        h("button", { class: "ghost small", text: "Close", style: "margin-left:8px", on: { click: function () { SC.open = null; host.textContent = ""; } } })));
      card.appendChild(opsKv("Person", d.person.name + " (" + d.person.role + ")"));
      if (d.other_party) card.appendChild(opsKv("Other party", d.other_party.name + " (" + d.other_party.role + ")"));
      card.appendChild(opsKv("Trip", d.ride ? "#" + d.ride.id + " · " + d.ride.status + (d.ride.ride_type ? " · " + d.ride.ride_type : "") : "None linked"));
      card.appendChild(opsKv("Area", d.location ? "About " + d.location.lat + ", " + d.location.lng + " (approximate)" : "No location was shared"));
      card.appendChild(opsKv("Raised", insWhen(d.created_at) + " · " + opsDur(d.age_seconds) + " ago"));
      card.appendChild(opsKv("Assigned to", d.assigned_to ? d.assigned_to.name : "Nobody"));
      if (d.message) card.appendChild(opsKv("Message", d.message));
      var reveal = h("div");
      if (a.reveal) {
        var rb = h("button", { text: "Reveal names, phone numbers and exact location", class: "small secondary", style: "margin-top:10px" });
        rb.addEventListener("click", function () {
          confirmDo("This shows personal details and is recorded against your name. Continue?", function () {
            rb.disabled = true;
            api("POST", "/admin/safety/incidents/" + id + "/reveal", {}).then(function (x) {
              rb.disabled = false; if (!x.ok) { toast(errText(x), true); return; }
              var p = x.body.data; reveal.textContent = "";
              var box = h("div", { class: "inbox", style: "margin-top:10px" }, h("div", { class: "hint", text: x.body.note }));
              box.appendChild(opsKv("Person", (p.person.name || "-") + " · " + (p.person.phone || "no phone")));
              if (p.other_party) box.appendChild(opsKv("Other party", (p.other_party.name || "-") + " · " + (p.other_party.phone || "no phone")));
              if (p.ride) box.appendChild(opsKv("Route", (p.ride.pickup || "-") + " → " + (p.ride.dropoff || "-")));
              if (p.vehicle) box.appendChild(opsKv("Vehicle", (p.vehicle.description || "") + " " + (p.vehicle.plate || "")));
              if (p.location) box.appendChild(h("div", { class: "s" }, h("a", { href: p.location.map_url, target: "_blank", rel: "noopener", text: "Open exact location on the map" })));
              reveal.appendChild(box); scDetailHistory(host, id);
            });
          });
        });
        card.appendChild(rb);
      }
      card.appendChild(reveal);
      // Actions
      if (a.change_status.length) {
        var st = select(a.change_status.map(function (s) { return [s, { open: "New", acknowledged: "Acknowledged", investigating: "Investigating", escalated: "Escalated", resolved: "Resolved", closed: "Closed" }[s]]; }), a.change_status[0]);
        var sn = h("textarea", { rows: "2", placeholder: "Note (required to resolve or escalate)", style: "width:100%" }), so2 = h("p", { class: "msg" }), sb = h("button", { text: "Update status", class: "small" });
        sb.addEventListener("click", function () {
          if (st.value === "escalated" && !window.confirm("Escalating emails the safety list. Continue?")) return;
          sb.disabled = true;
          api("PUT", "/admin/safety/incidents/" + id + "/status", { status: st.value, note: sn.value }).then(function (x) { sb.disabled = false; if (x.ok) { toast(x.body.message); onChange(); scDetail(host, id, onChange); } else msg(so2, errText(x)); });
        });
        card.appendChild(h("div", { class: "inbox", style: "margin-top:12px" }, h("h3", { text: "Move forward" }), field("Status", st), field("Note", sn), h("div", { style: "margin-top:8px" }, sb), so2));
      }
      if (a.assign_self || a.assign_others) {
        var who = h("select"); who.appendChild(h("option", { value: "", text: "Nobody" }));
        var staff = rs[1] && rs[1].ok ? rs[1].body.data : [];
        if (a.assign_others) staff.forEach(function (s) { who.appendChild(h("option", { value: s.id, text: s.name })); });
        var mine = h("button", { text: "Assign to me", class: "small", style: "margin-right:8px" }), setb = h("button", { text: "Assign", class: "small secondary" }), ao = h("p", { class: "msg" });
        function assign(aid) { api("PUT", "/admin/safety/incidents/" + id + "/assign", { admin_id: aid }).then(function (x) { if (x.ok) { toast(x.body.message); onChange(); scDetail(host, id, onChange); } else msg(ao, errText(x)); }); }
        mine.addEventListener("click", function () { assign(ME.id); });
        setb.addEventListener("click", function () { assign(who.value ? Number(who.value) : null); });
        var abox = h("div", { class: "inbox", style: "margin-top:12px" }, h("h3", { text: "Assignment" }), h("div", { style: "margin-top:8px" }, mine));
        if (a.assign_others) { abox.appendChild(field("Assign to", who)); abox.appendChild(h("div", { style: "margin-top:8px" }, setb)); }
        abox.appendChild(ao); card.appendChild(abox);
      }
      if (can("sos edit") && d.status !== "closed") {
        var nt = h("textarea", { rows: "2", placeholder: "Add a note to the history", style: "width:100%" }), no = h("p", { class: "msg" }), nb = h("button", { text: "Add note", class: "small" });
        nb.addEventListener("click", function () { nb.disabled = true; api("POST", "/admin/safety/incidents/" + id + "/notes", { note: nt.value }).then(function (x) { nb.disabled = false; if (x.ok) { toast("Note added"); scDetail(host, id, onChange); } else msg(no, errText(x)); }); });
        var cc = select(SC_CAT.slice(1), d.category), cs = select(SC_SEV.slice(1), d.severity), cb = h("button", { text: "Save classification", class: "small secondary" }), co = h("p", { class: "msg" });
        cb.addEventListener("click", function () { api("PUT", "/admin/safety/incidents/" + id + "/classify", { category: cc.value, severity: cs.value }).then(function (x) { if (x.ok) { toast("Updated"); onChange(); scDetail(host, id, onChange); } else msg(co, errText(x)); }); });
        card.appendChild(h("div", { class: "inbox", style: "margin-top:12px" }, h("h3", { text: "Notes and classification" }), nt, h("div", { style: "margin-top:8px" }, nb), no, h("div", { class: "grid2", style: "margin-top:10px" }, field("Category", cc), field("Severity", cs)), h("div", { style: "margin-top:8px" }, cb), co));
      }
      var hist = h("div", { id: "scHist" }); card.appendChild(h("h3", { text: "History", style: "margin-top:14px" })); card.appendChild(hist); scHistoryDraw(hist, d.history);
      host.appendChild(card);
    });
  }
  function scHistoryDraw(box, rows) {
    var T = { created: "Raised", status: "Status", assigned: "Assignment", note: "Note", severity: "Severity", category: "Category", escalated: "Escalated", reveal: "Personal details revealed" };
    box.textContent = "";
    rows.forEach(function (e) {
      var line = (e.from || e.to ? (e.from ? e.from + " → " : "") + (e.to || "none") : "") + (e.detail && e.detail.fields ? " (" + e.detail.fields.join(", ") + ")" : "");
      box.appendChild(h("div", { class: "item" }, h("div", { class: "main" }, h("div", { class: "t", text: (T[e.action] || e.action) + (line ? " · " + line : "") }), e.note ? h("div", { class: "s", text: e.note, style: "white-space:pre-wrap" }) : null,
        h("div", { class: "s", text: insWhen(e.at) + (e.admin ? " · " + e.admin.name : "") }))));
    });
  }
  function scDetailHistory(host, id) { api("GET", "/admin/safety/incidents/" + id).then(function (r) { var b = host.querySelector("#scHist"); if (r.ok && b) scHistoryDraw(b, r.body.data.history); }); }

  // ---------- Driver analytics ----------
  var DA = { q: "", sort: "total_rides", open: null };
  function pageDriverAnalytics(root) {
    var body = h("div"), q = text(DA.q, "Name or plate"), sort = select([["total_rides", "Completed trips"], ["earnings", "Earnings"], ["commission", "Commission"], ["completion_rate", "Completion rate"], ["cancellation_rate", "Cancellation rate"], ["acceptance_rate", "Acceptance rate"], ["average_rating", "Rating"], ["online_seconds", "Online time"]], DA.sort);
    root.textContent = ""; root.appendChild(head("Driver performance", "Measured from real trips, ratings and the new activity records. Where something was not recorded, it says so instead of showing a zero."));
    root.appendChild(insPeriodBar(function () { load(); }));
    var go = function () { DA.q = q.value.trim(); DA.sort = sort.value; DA.open = null; load(); };
    q.addEventListener("keydown", function (e) { if (e.key === "Enter") go(); }); sort.addEventListener("change", go);
    root.appendChild(h("div", { class: "card" }, h("div", { class: "grid2" }, field("Search (press Enter)", q), field("Sort by", sort))));
    root.appendChild(body);
    function load() {
      body.textContent = ""; body.appendChild(h("div", { class: "empty", text: "Loading…" }));
      api("GET", "/admin/analytics/drivers?" + insQs({ q: DA.q, sort: DA.sort })).then(function (r) {
        body.textContent = ""; if (!r.ok) { insFail(body, r); return; }
        var b = r.body;
        body.appendChild(h("div", { class: "card" }, h("div", { class: "hint", text: b.tracking.note }),
          h("div", { class: "s", text: "Offers and backing out recorded since " + (b.tracking.offers_and_backing_out_since ? insWhen(b.tracking.offers_and_backing_out_since) : "-") + " · Online time since " + (b.tracking.online_time_since ? insWhen(b.tracking.online_time_since) : "-") })));
        body.appendChild(h("div", { class: "tiles" }, insTile("Drivers", { value: b.totals.drivers }), insTile("Completed trips", { value: b.totals.completed_rides }), insTile("Online now", { value: b.totals.online_now })));
        var card = h("div", { class: "card" }, h("h3", { text: "Drivers" })); if (!b.data.length) card.appendChild(h("div", { class: "empty", text: "No drivers match." }));
        function m(x, f) { return x && x.available ? (f ? f(x.value) : insVal(x.value)) : "n/a"; }
        b.data.forEach(function (d) {
          var sub = ["trips " + m(d.total_rides), "completion " + m(d.completion_rate, pct), "cancelled " + m(d.cancellation_rate, pct), "accepted " + m(d.acceptance_rate, pct), "rating " + m(d.average_rating), "earned " + m(d.earnings), "online " + (d.online_seconds.available ? insSecs(d.online_seconds.value) : "n/a")].join(" · ");
          card.appendChild(h("div", { class: "item", style: "cursor:pointer", on: { click: function () { DA.open = d.id; drawDetail(d.id); } } },
            h("div", { class: "main" }, h("div", { class: "t", text: d.name + (d.vehicle_plate ? " · " + d.vehicle_plate : "") }), h("div", { class: "s", text: sub })), h("span", { class: "pill " + (d.online_now ? "on" : ""), text: d.status === "suspended" ? "Suspended" : d.online_now ? "Online" : "Offline" })));
        });
        if (b.truncated) card.appendChild(h("div", { class: "hint", text: "Showing the first 500 drivers. Narrow with search." }));
        body.appendChild(card); body.appendChild(detail);
        if (DA.open) drawDetail(DA.open);
      });
    }
    var detail = h("div");
    function drawDetail(id) {
      detail.textContent = ""; detail.appendChild(h("div", { class: "card" }, h("div", { class: "empty", text: "Loading…" })));
      api("GET", "/admin/analytics/drivers/" + id + "?" + insQs()).then(function (r) {
        detail.textContent = ""; if (!r.ok) { insFail(detail, r); return; }
        var d = r.body.data, tiles = h("div", { class: "tiles" });
        [["Completed trips", d.total_rides], ["Accepted and held", d.rides_accepted], ["Completion rate", d.completion_rate, pct], ["Cancellation rate", d.cancellation_rate, pct], ["Rejection rate", d.rejection_rate, pct], ["Acceptance rate", d.acceptance_rate, pct],
          ["Backed out after accepting", d.backed_out], ["Average rating", d.average_rating], ["Fares", d.gross_fares], ["Commission", d.commission], ["Earnings", d.earnings], ["Online time", d.online_seconds, insSecs], ["Cancelled by", d.cancelled_by, function (v) { return "driver " + v.driver + " · rider " + v.rider + " · admin/system " + v.admin_or_system; }],
          ["Airport trips", d.airport, function (v) { return v.rides + " trips · earned " + insVal(v.earnings); }]].forEach(function (t) { tiles.appendChild(insTile(t[0], t[1], t[2])); });
        var hrs = r.body.activity.completed_by_hour, mx = Math.max.apply(null, hrs.concat([1])), bars = h("div", { style: "display:flex;align-items:flex-end;gap:2px;height:70px;margin-top:8px" });
        hrs.forEach(function (n, i) { bars.appendChild(h("div", { title: i + ":00 · " + n + " trip" + (n === 1 ? "" : "s"), style: "flex:1;min-height:2px;border-radius:2px;background:var(--orange);height:" + Math.round((n / mx) * 100) + "%" })); });
        var card = h("div", { class: "card" }, h("div", { class: "bar" }, h("div", { class: "grow" }, h("h3", { text: d.name }), h("div", { class: "muted", text: "Last completed trip: " + (d.last_completed_at ? insWhen(d.last_completed_at) : "none in the records") })),
          h("button", { class: "ghost small", text: "Close", on: { click: function () { DA.open = null; detail.textContent = ""; } } })), tiles, h("h3", { text: "Completed trips by hour of day" }), bars, h("div", { class: "hint", text: r.body.activity.note }));
        var stars = r.body.rating_counts.map(function (x) { return x.stars + "★ " + x.count; }).join(" · "); card.appendChild(h("div", { class: "s", style: "margin-top:10px", text: "Ratings in the period: " + stars }));
        detail.appendChild(card); detail.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    }
    load();
  }

  // ---------- Passenger analytics ----------
  var PA = { region: "" };
  function pagePassengerAnalytics(root) {
    var body = h("div"), reg = h("select"); reg.appendChild(h("option", { value: "", text: "All regions" }));
    root.textContent = ""; root.appendChild(head("Passenger analytics", "How many people ride, how often, and who has gone quiet. Every definition is shown at the bottom."));
    root.appendChild(insPeriodBar(function () { load(); }));
    if (can("region list")) api("GET", "/admin/regions").then(function (r) { if (r.ok) (r.body.data || []).forEach(function (x) { reg.appendChild(h("option", { value: x.id, text: x.name })); reg.value = PA.region; }); });
    reg.addEventListener("change", function () { PA.region = reg.value; load(); });
    root.appendChild(h("div", { class: "card" }, field("Region", reg))); root.appendChild(body);
    function load() {
      body.textContent = ""; body.appendChild(h("div", { class: "empty", text: "Loading…" }));
      api("GET", "/admin/analytics/passengers?" + insQs({ region_id: PA.region })).then(function (r) {
        body.textContent = ""; if (!r.ok) { insFail(body, r); return; }
        var b = r.body, t = h("div", { class: "tiles" }), rq = b.requests;
        [["Total passengers", b.total_passengers], ["New passengers", b.new_passengers], ["Active passengers", b.active_passengers], ["First-time riders", b.first_time_riders], ["Returning riders", b.returning_riders],
          ["Booking completion", b.booking_completion, pct], ["Passenger cancel rate", b.cancellation_behaviour.passenger_cancel_rate, pct], ["Repeat cancellers", b.cancellation_behaviour.repeat_cancellers], ["Trips per passenger", b.ride_frequency.completed_rides_per_passenger],
          ["Average spend per trip", b.average_spend, function (v) { return insVal(v.per_completed_ride); }], ["Average spend per passenger", b.average_spend, function (v) { return insVal(v.per_paying_passenger); }]].forEach(function (x) { t.appendChild(insTile(x[0], x[1], x[2])); });
        body.appendChild(t);
        var c1 = h("div", { class: "card" }, h("h3", { text: "Requests" }));
        c1.appendChild(opsKv("Requested", rq.requested)); c1.appendChild(opsKv("Completed", rq.completed)); c1.appendChild(opsKv("Cancelled", rq.cancelled)); c1.appendChild(opsKv("Expired with no driver", rq.expired)); c1.appendChild(opsKv("Still in progress", rq.in_flight));
        var cb = b.cancellation_behaviour; c1.appendChild(h("h3", { text: "Who cancelled", style: "margin-top:12px" }));
        c1.appendChild(opsKv("Passenger, before a driver accepted", cb.by_passenger_before_driver)); c1.appendChild(opsKv("Passenger, after a driver accepted", cb.by_passenger_after_driver)); c1.appendChild(opsKv("Driver", cb.by_driver)); c1.appendChild(opsKv("Admin or system", cb.by_admin_or_system));
        body.appendChild(c1);
        var c2 = h("div", { class: "card" }, h("h3", { text: "Completed trips per passenger" })); b.ride_frequency.distribution.forEach(function (x) { c2.appendChild(opsKv(x.rides + " trip" + (x.rides === "1" ? "" : "s"), x.passengers + " passenger" + (x.passengers === 1 ? "" : "s"))); }); body.appendChild(c2);
        var c3 = h("div", { class: "card" }, h("h3", { text: "30-day retention by first-trip month" }));
        if (!b.retention.length) c3.appendChild(h("div", { class: "empty", text: "No first trips in the last 12 months." }));
        b.retention.forEach(function (x) { c3.appendChild(opsKv(x.month + " · " + x.size + " new rider" + (x.size === 1 ? "" : "s"), x.measurable ? x.retained + " rode again (" + x.rate + "%)" : "Not yet measurable: not everyone has had 30 days")); });
        body.appendChild(c3);
        var dm = b.dormant, c4 = h("div", { class: "card" }, h("h3", { text: "Dormant passengers" }), h("div", { class: "s", text: dm.passengers + " of " + dm.of_riders_who_ever_completed + " passengers who have ridden before have not completed a trip in " + dm.days + " days." }));
        dm.lapsed_for.forEach(function (x) { c4.appendChild(opsKv("Quiet for " + x.label, x.passengers)); }); body.appendChild(c4);
        var c5 = h("div", { class: "card" }, h("h3", { text: "Trend (" + b.trend.granularity + ")" }));
        b.trend.points.forEach(function (x) { c5.appendChild(opsKv(x.bucket, x.requested + " requested · " + x.completed + " completed · " + x.active_passengers + " active" + (x.new_accounts != null ? " · " + x.new_accounts + " new" : ""))); }); body.appendChild(c5);
        var c6 = h("div", { class: "card" }, h("h3", { text: "Definitions" })); Object.keys(b.definitions).forEach(function (k) { c6.appendChild(h("div", { class: "s", style: "margin:6px 0" }, h("b", { text: k.replace(/_/g, " ") + ": " }), document.createTextNode(b.definitions[k]))); }); body.appendChild(c6);
      });
    }
    load();
  }

  // ---------- Financial intelligence ----------
  var FI = { region: "", category: "", method: "", tab: "summary" };
  function insDownload(path, name) {
    return fetch("/api" + path, { headers: Object.assign({ Accept: "text/csv" }, TOKEN ? { Authorization: "Bearer " + TOKEN } : {}) }).then(function (r) {
      if (!r.ok) return r.json().catch(function () { return {}; }).then(function (j) { throw new Error(j.message || "Could not export."); });
      var trunc = r.headers.get("X-Truncated") === "yes";
      return r.blob().then(function (bl) { var a = document.createElement("a"); a.href = URL.createObjectURL(bl); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000); return trunc; });
    });
  }
  function pageFinance(root) {
    var body = h("div"), reg = h("select"), cat = select([["", "All trip types"], ["standard", "Standard"], ["airport_pickup", "Airport pickup"], ["airport_drop", "Airport drop-off"]], FI.category), mth = select([["", "All payment methods"], ["cash", "Cash"], ["wallet", "Wallet"], ["card", "Card"]], FI.method);
    reg.appendChild(h("option", { value: "", text: "All regions" }));
    root.textContent = ""; root.appendChild(head("Financial intelligence", "Worked out from the trip records and the wallet ledger, not from stored totals. The reconciliation tab shows where the two disagree."));
    root.appendChild(insPeriodBar(function () { load(); }));
    if (can("region list")) api("GET", "/admin/regions").then(function (r) { if (r.ok) (r.body.data || []).forEach(function (x) { reg.appendChild(h("option", { value: x.id, text: x.name })); reg.value = FI.region; }); });
    [reg, cat, mth].forEach(function (e) { e.addEventListener("change", function () { FI.region = reg.value; FI.category = cat.value; FI.method = mth.value; load(); }); });
    root.appendChild(h("div", { class: "card" }, h("div", { class: "grid2" }, field("Region", reg), field("Trip type", cat)), field("Payment method", mth)));
    var tabs = h("div"); root.appendChild(tabs); root.appendChild(body);
    function filters() { return { region_id: FI.region, category: FI.category, payment_method: FI.method }; }
    function load() {
      tabs.textContent = ""; tabs.appendChild(opsChips([["summary", "Summary"], ["reconciliation", "Reconciliation"], ["export", "Export"]], FI.tab, function (v) { FI.tab = v; load(); }));
      body.textContent = ""; body.appendChild(h("div", { class: "empty", text: "Loading…" }));
      if (FI.tab === "export") { drawExport(); return; }
      if (FI.tab === "reconciliation") { api("GET", "/admin/finance/reconciliation?" + insQs()).then(drawRecon); return; }
      api("GET", "/admin/finance/summary?" + insQs(filters())).then(drawSummary);
    }
    function drawSummary(r) {
      body.textContent = ""; if (!r.ok) { insFail(body, r); return; }
      var b = r.body, t = h("div", { class: "tiles" });
      [["Completed trips", { value: b.rides.completed }], ["Gross ride value", { value: b.rides.gross_ride_value }], ["Platform commission (trips)", { value: b.rides.platform_commission }], ["Platform revenue", { value: b.platform_revenue.total }], ["Driver earnings", { value: b.driver_earnings }],
        ["Extra charges paid", { value: b.extra_charges.paid, note: b.extra_charges.count + " charge(s)" }], ["Cancellation fees charged", { value: b.cancellation_fees.charged, note: b.cancellation_fees.count + " fee(s)" }]].forEach(function (x) { t.appendChild(insTile(x[0], x[1])); });
      body.appendChild(t);
      (b.notes || []).forEach(function (n) { body.appendChild(h("div", { class: "card" }, h("div", { class: "hint", text: n }))); });
      if (b.rides.stored_commission_mismatches) body.appendChild(h("div", { class: "card" }, h("span", { class: "pill warn", text: b.rides.stored_commission_mismatches + " trip(s) have a stored commission that differs from the ledger. See Reconciliation." })));
      var pm = h("div", { class: "card" }, h("h3", { text: "By payment method" })); if (!b.payment_method_breakdown.length) pm.appendChild(h("div", { class: "empty", text: "No trips in the period." }));
      b.payment_method_breakdown.forEach(function (x) { pm.appendChild(opsKv(x.method + " · " + x.rides + " trip(s)", "gross " + insVal(x.gross) + " · commission " + insVal(x.commission) + (x.extras.length ? " · extras " + insVal(x.extras) : ""))); }); body.appendChild(pm);
      var sv = h("div", { class: "card" }, h("h3", { text: "By ride type" })); if (!b.rides.by_service.length) sv.appendChild(h("div", { class: "empty", text: "No trips in the period." }));
      b.rides.by_service.forEach(function (x) { sv.appendChild(opsKv(x.ride_type + " · " + x.category.replace("_", " ") + " · " + x.rides, opsMoney([{ currency: x.currency, amount: x.gross }]) + " gross · " + opsMoney([{ currency: x.currency, amount: x.commission }]) + " commission")); }); body.appendChild(sv);
      var rv = h("div", { class: "card" }, h("h3", { text: "Revenue sources" })); rv.appendChild(opsKv("Trip commission", insVal(b.platform_revenue.from_trips))); rv.appendChild(opsKv("Extra-charge commission", insVal(b.platform_revenue.from_extras))); rv.appendChild(opsKv("Cancellation-fee share", insVal(b.platform_revenue.from_cancellation_fees))); body.appendChild(rv);
      var cash = h("div", { class: "card" }, h("h3", { text: "Cash" }), opsKv("Trip fares paid in cash", insVal(b.cash_payments.trip_fares_paid_in_cash)), opsKv("Extras paid in cash", insVal(b.cash_payments.extras_paid_in_cash)), h("div", { class: "hint", text: b.cash_payments.note })); body.appendChild(cash);
      var rf = h("div", { class: "card" }, h("h3", { text: "Refunds and reversals" })); if (!b.refunds.length) rf.appendChild(h("div", { class: "empty", text: "None in the period." }));
      b.refunds.forEach(function (x) { rf.appendChild(opsKv(x.what.replace(/_/g, " ") + " · " + x.count, opsMoney([{ currency: x.currency, amount: x.amount }]))); }); body.appendChild(rf);
      var wt = h("div", { class: "card" }, h("h3", { text: "Wallet movements" })); if (!b.wallet_transactions.length) wt.appendChild(h("div", { class: "empty", text: "None in the period." }));
      b.wallet_transactions.forEach(function (x) { wt.appendChild(opsKv(x.wallet + " wallet · " + x.kind + " · " + x.direction + " · " + x.count, opsMoney([{ currency: x.currency, amount: x.amount }]))); }); body.appendChild(wt);
      if (Array.isArray(b.online_payments)) { var op = h("div", { class: "card" }, h("h3", { text: "Online payments" })); if (!b.online_payments.length) op.appendChild(h("div", { class: "empty", text: "None in the period." })); b.online_payments.forEach(function (x) { op.appendChild(opsKv(x.provider + " · " + x.status + " · " + x.count, insVal(x.amount) + (x.fee ? " · fees " + insVal(x.fee) : ""))); }); body.appendChild(op); }
      if (Array.isArray(b.payouts)) { var po = h("div", { class: "card" }, h("h3", { text: "Driver payouts requested" })); if (!b.payouts.length) po.appendChild(h("div", { class: "empty", text: "None in the period." })); b.payouts.forEach(function (x) { po.appendChild(opsKv(x.status + " · " + x.count, opsMoney([{ currency: x.currency, amount: x.amount }]))); }); body.appendChild(po); }
      var L = b.outstanding_liabilities;
      if (L && L.available !== false) {
        var lc = h("div", { class: "card" }, h("h3", { text: "Outstanding right now" }), opsKv("Pending payouts (" + L.pending_payout_count + ")", insVal(L.pending_payouts)), opsKv("Owed to drivers (wallet balances)", insVal(L.driver_wallet_balances_owed_to_drivers)), opsKv("Owed by drivers (negative balances)", insVal(L.driver_wallet_balances_owed_by_drivers)), opsKv("Passenger wallet balances", insVal(L.rider_wallet_balances)), h("div", { class: "hint", text: "As of " + insWhen(L.as_of) }));
        body.appendChild(lc);
      }
      var df = h("div", { class: "card" }, h("h3", { text: "Definitions" })); Object.keys(b.definitions).forEach(function (k) { df.appendChild(h("div", { class: "s", style: "margin:6px 0" }, h("b", { text: k.replace(/_/g, " ") + ": " }), document.createTextNode(b.definitions[k]))); }); body.appendChild(df);
    }
    function drawRecon(r) {
      body.textContent = ""; if (!r.ok) { insFail(body, r); return; }
      var b = r.body;
      body.appendChild(h("div", { class: "card" }, h("span", { class: "pill " + (b.clean ? "on" : "warn"), text: b.clean ? "Clean: the records agree" : b.issue_count + " difference(s) found" }), h("div", { class: "hint", text: b.note + " Generated " + insWhen(b.generated_at) + "." })));
      b.checks.forEach(function (k) {
        var c = h("div", { class: "card" }, h("div", { class: "bar" }, h("div", { class: "grow" }, h("h3", { text: k.title }), h("div", { class: "muted", text: k.why })), h("span", { class: "pill " + (k.count ? "warn" : "on"), text: k.count ? k.count + " found" : "OK" })));
        if (k.scope === "now") c.appendChild(h("div", { class: "hint", text: "Checked as of now, whatever the period." }));
        (k.sample || []).forEach(function (s) { c.appendChild(h("div", { class: "s", style: "overflow-wrap:anywhere;margin:4px 0", text: Object.keys(s).map(function (x) { return x + ": " + (s[x] == null ? "-" : s[x]); }).join(" · ") })); });
        if (k.count > (k.sample || []).length) c.appendChild(h("div", { class: "hint", text: "Showing the first " + k.sample.length + ". The reconciliation export lists more." }));
        body.appendChild(c);
      });
    }
    function drawExport() {
      body.textContent = "";
      if (!can("finance export")) { body.appendChild(h("div", { class: "card" }, h("div", { class: "empty", text: "You do not have permission to export." }))); return; }
      var out = h("p", { class: "msg" }), card = h("div", { class: "card" }, h("h3", { text: "Download CSV" }), h("div", { class: "hint", text: "Uses the dates and filters above. Files hold ids and amounts only, with no names, phone numbers or bank accounts. Every download is recorded in the audit log. Large exports stop at 20,000 rows." }));
      [["rides", "Completed trips"], ["ledger", "Wallet ledger"], ["payouts", "Payout requests"], ["reconciliation", "Reconciliation differences"]].forEach(function (x) {
        var bt = h("button", { text: "Download " + x[1].toLowerCase(), class: "small secondary", style: "margin:8px 8px 0 0" });
        bt.addEventListener("click", function () {
          bt.disabled = true; msg(out, "Preparing…", true);
          var f = filters(), path = "/admin/finance/export?" + insQs({ report: x[0], region_id: f.region_id, category: f.category, payment_method: f.payment_method });
          insDownload(path, "drop-" + x[0] + "-" + INS.from + "_to_" + INS.to + ".csv").then(function (trunc) { bt.disabled = false; msg(out, trunc ? "Downloaded, but the export was cut at the row limit. Narrow the dates." : "Downloaded.", !trunc); }).catch(function (e) { bt.disabled = false; msg(out, e.message); });
        });
        card.appendChild(bt);
      });
      card.appendChild(out); body.appendChild(card);
    }
    load();
  }

  // ---------- Audit logs ----------
  var AU = { action: "", admin: "", q: "", page: 1 };
  function pageAuditLogs(root) {
    var body = h("div"), act = h("select"), adm = h("select"), q = text(AU.q, "Action, target or detail");
    act.appendChild(h("option", { value: "", text: "Any action" })); adm.appendChild(h("option", { value: "", text: "Any administrator" }));
    root.textContent = ""; root.appendChild(head("Audit logs", "Who did what in Admin, newest first. Entries cannot be edited or deleted. Passwords, tokens and keys are never stored here."));
    root.appendChild(insPeriodBar(function () { AU.page = 1; load(); }));
    api("GET", "/admin/audit-logs/filters").then(function (r) { if (!r.ok) return; r.body.actions.forEach(function (x) { act.appendChild(h("option", { value: x.action, text: x.action + " (" + x.count + ")" })); }); r.body.admins.forEach(function (x) { adm.appendChild(h("option", { value: x.id, text: x.name })); }); act.value = AU.action; adm.value = AU.admin; });
    var go = function () { AU.action = act.value; AU.admin = adm.value; AU.q = q.value.trim(); AU.page = 1; load(); };
    act.addEventListener("change", go); adm.addEventListener("change", go); q.addEventListener("keydown", function (e) { if (e.key === "Enter") go(); });
    root.appendChild(h("div", { class: "card" }, h("div", { class: "grid2" }, field("Action", act), field("Administrator", adm)), field("Search (press Enter)", q)));
    root.appendChild(body);
    function load() {
      body.textContent = ""; body.appendChild(h("div", { class: "empty", text: "Loading…" }));
      api("GET", "/admin/audit-logs?" + insQs({ action: AU.action, admin_id: AU.admin, q: AU.q, page: AU.page })).then(function (r) {
        body.textContent = ""; if (!r.ok) { insFail(body, r); return; }
        var b = r.body, card = h("div", { class: "card" }, h("h3", { text: b.pagination.total + " entr" + (b.pagination.total === 1 ? "y" : "ies") }));
        if (!b.data.length) card.appendChild(h("div", { class: "empty", text: "Nothing in this period." }));
        b.data.forEach(function (x) {
          var d = x.detail && Object.keys(x.detail).length ? JSON.stringify(x.detail) : "";
          card.appendChild(h("div", { class: "item" }, h("div", { class: "main" }, h("div", { class: "t", text: x.action + (x.target ? " · " + x.target : "") }), d ? h("div", { class: "s", style: "overflow-wrap:anywhere", text: d }) : null,
            h("div", { class: "s", text: insWhen(x.at) + " · " + (x.admin ? x.admin.name : "system or removed account") }))));
        });
        body.appendChild(card); var pg = insPager(b.pagination, function (p) { AU.page = p; load(); }); if (pg) body.appendChild(pg);
      });
    }
    load();
  }

  // A red bar at the top of every admin page while an SOS alert is open.
  function sosBadge() {
    if (!can("sos list")) return;
    api("GET", "/admin/sos/open-count").then(function (r) {
      var n = r.ok ? (r.body || {}).open : 0, bar = $("sosBar");
      if (!bar) {
        bar = h("a", { id: "sosBar", href: "#/sos", style: "display:none;background:#c62828;color:#fff;padding:10px 16px;font-weight:700;text-align:center;text-decoration:none" });
        var app = $("app"); app.insertBefore(bar, app.firstChild);
      }
      bar.style.display = n > 0 ? "block" : "none";
      bar.textContent = n > 0 ? "⚠ " + n + " open SOS alert" + (n === 1 ? "" : "s") + " — tap to handle" : "";
      document.title = (n > 0 ? "(" + n + ") " : "") + ($("title").textContent || "Admin");
    });
  }

  var cm = { status: "pending", page: 1, open: null };
  function pageComplaints(root) {
    loading(root);
    api("GET", "/admin/complaints?status=" + cm.status + "&page=" + cm.page).then(function (r) {
      var b = r.body || {}, list = b.data || [], pg = b.pagination || { page: 1, total_pages: 1, total: 0 };
      root.textContent = "";
      root.appendChild(head("Complaints", "What riders and drivers report. Reply to them here (they see your reply in the app under Help & complaints) and move the complaint along."));
      var tabs = h("div", { style: "display:flex;gap:8px;margin:12px 0" });
      [["pending", "New"], ["investigating", "Being looked into"], ["resolved", "Resolved"]].forEach(function (t) {
        var bt = h("button", { text: t[1], class: "small" + (cm.status === t[0] ? "" : " secondary") });
        bt.addEventListener("click", function () { cm.status = t[0]; cm.page = 1; cm.open = null; pageComplaints(root); });
        tabs.appendChild(bt);
      });
      root.appendChild(tabs);
      var card = h("div", { class: "card" }, h("div", { class: "t", text: pg.total + " complaint" + (pg.total === 1 ? "" : "s") }));
      if (!list.length) card.appendChild(h("div", { class: "empty", text: "Nothing here." }));
      list.forEach(function (c) {
        var row = h("div", { class: "row", style: "padding:10px 0;border-top:1px solid var(--line);cursor:pointer" },
          h("div", { class: "t", text: "#" + c.id + " · " + c.subject }),
          h("div", { class: "s", text: c.person + " (" + c.role + ") · " + String(c.created_at).slice(0, 16).replace("T", " ") + (c.ride_request_id ? " · trip #" + c.ride_request_id : "") }));
        row.addEventListener("click", function () { cm.open = cm.open === c.id ? null : c.id; pageComplaints(root); });
        card.appendChild(row);
        if (cm.open === c.id) {
          var box = h("div", { style: "padding:6px 0 12px" }, h("div", { class: "s", text: "Loading…" }));
          card.appendChild(box);
          api("GET", "/admin/complaints/" + c.id).then(function (x) {
            var d = (x.body || {}).data; if (!d) { box.textContent = errText(x); return; }
            box.textContent = "";
            box.appendChild(h("div", { class: "s", text: d.person + " · " + (d.phone || "no phone") }));
            box.appendChild(h("p", { text: d.description, style: "white-space:pre-wrap" }));
            (d.comments || []).forEach(function (m) {
              box.appendChild(h("div", { class: "s", style: "margin:4px 0;white-space:pre-wrap", text: (m.added_by === "admin" ? "You: " : "Them: ") + m.comment + "  (" + String(m.created_at).slice(0, 16).replace("T", " ") + ")" }));
            });
            if (can("complaint edit")) {
              var reply = h("textarea", { rows: "3", placeholder: "Write a reply the person will see in their app", style: "width:100%;margin-top:8px" });
              var st = select([["", "Keep status"], ["pending", "New"], ["investigating", "Being looked into"], ["resolved", "Resolved"]], "");
              var send = h("button", { text: "Save", class: "small", style: "margin-top:8px" }), o2 = h("p", { class: "msg" });
              send.addEventListener("click", function () {
                send.disabled = true;
                api("PUT", "/admin/complaints/" + c.id, { comment: reply.value, status: st.value || undefined }).then(function (y) { send.disabled = false; if (y.ok) { toast("Saved"); pageComplaints(root); } else msg(o2, errText(y)); });
              });
              box.appendChild(reply); box.appendChild(field("Status", st)); box.appendChild(send); box.appendChild(o2);
            }
          });
        }
      });
      root.appendChild(card);
    });
  }

  // ---------- Banks (driver payout accounts) ----------
  var KIND_LABEL = { bank: "Bank", mfb: "Microfinance bank", mmo: "Mobile money / wallet" };
  function pageBanks(root) {
    loading(root);
    api("GET", "/admin/banks").then(function (r) {
      var list = (r.body || {}).data || [];
      root.textContent = "";
      root.appendChild(head("Banks", "Nigerian banks, microfinance banks and mobile money operators drivers can choose for payouts. Account names are checked through Korapay once its keys are saved under Payment methods."));
      var out = h("p", { class: "msg" });
      if (can("bank edit")) {
        var name = text("", "Bank name"), code = text("", "Bank code, e.g. 058"), kind = select([["bank", "Bank"], ["mfb", "Microfinance bank"], ["mmo", "Mobile money / wallet"]], "bank");
        var add = h("button", { text: "Add bank", class: "small", style: "margin-top:10px" });
        add.addEventListener("click", function () {
          add.disabled = true;
          api("POST", "/admin/banks", { name: name.value, code: code.value, kind: kind.value }).then(function (x) { add.disabled = false; if (x.ok) { toast("Bank added"); pageBanks(root); } else msg(out, errText(x)); });
        });
        var sync = h("button", { text: "Fetch logos from public list", class: "small secondary", style: "margin:10px 0 0 8px" });
        sync.addEventListener("click", function () {
          sync.disabled = true;
          api("POST", "/admin/banks/sync-logos").then(function (x) { sync.disabled = false; toast(x.ok ? x.body.message : errText(x), !x.ok); if (x.ok) pageBanks(root); });
        });
        root.appendChild(h("div", { class: "card" }, h("div", { class: "t", text: "Add a bank" }), field("Name", name), field("Code", code, "Use the code Korapay expects for this bank."), field("Type", kind), add, sync, out));
      }
      var card = h("div", { class: "card" }, h("div", { class: "t", text: list.length + " banks" }));
      list.forEach(function (b) {
        var row = h("div", { class: "row", style: "display:flex;align-items:center;gap:10px;padding:8px 0;border-top:1px solid var(--line)" });
        row.appendChild(b.logo_url ? h("img", { src: b.logo_url, alt: "", style: "width:28px;height:28px;border-radius:6px;object-fit:contain" }) : h("div", { style: "width:28px;height:28px;border-radius:6px;background:#f3e3dc;display:flex;align-items:center;justify-content:center;font-weight:700", text: b.name.charAt(0) }));
        row.appendChild(h("div", { style: "flex:1" }, h("div", { class: "t", text: b.name }), h("div", { class: "s", text: b.code + " \u00B7 " + (KIND_LABEL[b.kind] || b.kind) + (b.active ? "" : " \u00B7 hidden") })));
        if (can("bank edit")) {
          var tog = h("button", { text: b.active ? "Hide" : "Show", class: "small secondary" });
          tog.addEventListener("click", function () { api("PUT", "/admin/banks/" + b.id, { active: !b.active }).then(function (x) { if (x.ok) pageBanks(root); else toast(errText(x), true); }); });
          var ed = h("button", { text: "Edit", class: "small secondary" });
          ed.addEventListener("click", function () {
            var n = window.prompt("Bank name", b.name); if (n === null) return;
            var c2 = window.prompt("Bank code", b.code); if (c2 === null) return;
            var l = window.prompt("Logo image address (leave empty for none)", b.logo_url || ""); if (l === null) return;
            api("PUT", "/admin/banks/" + b.id, { name: n, code: c2, logo_url: l }).then(function (x) { if (x.ok) { toast("Saved"); pageBanks(root); } else toast(errText(x), true); });
          });
          row.appendChild(tog); row.appendChild(ed);
        }
        card.appendChild(row);
      });
      root.appendChild(card);
    });
  }

  // ---------- Driver wallets (commission) ----------
  var dw = { filter: "blocked", q: "", page: 1 };
  function pageDriverWallets(root) {
    loading(root);
    var qs = "?filter=" + dw.filter + "&page=" + dw.page + (dw.q ? "&q=" + encodeURIComponent(dw.q) : "");
    api("GET", "/admin/driver-wallets" + qs).then(function (r) {
      var b = r.body || {}, list = b.data || [], pg = b.pagination || { page: 1, total_pages: 1, total: 0 };
      root.textContent = "";
      root.appendChild(head("Driver wallets", "Cash trips take DROP's commission from the driver's wallet. Below the minimum, a driver cannot take new trips."));

      var min = num(b.minimum), out = h("p", { class: "msg" });
      var card = h("div", { class: "card" }, field("Minimum balance to take trips (₦)", min, "0 means a driver whose balance is negative is blocked. A ride type can set its own minimum."));
      if (can("driver_wallet edit")) {
        var save = h("button", { text: "Save minimum", class: "small", style: "margin-top:10px" });
        save.addEventListener("click", function () {
          save.disabled = true;
          api("PUT", "/admin/wallet-settings", { driver_min_wallet_balance: nn(min) === null ? 0 : nn(min) }).then(function (x) {
            save.disabled = false; if (x.ok) { toast("Saved"); pageDriverWallets(root); } else msg(out, errText(x));
          });
        });
        card.appendChild(save);
      }
      card.appendChild(out); root.appendChild(card);

      var tabs = h("div", { class: "tabs", style: "margin-bottom:12px" });
      [["blocked", "Blocked"], ["all", "All drivers"]].forEach(function (t) {
        tabs.appendChild(h("button", { type: "button", class: dw.filter === t[0] ? "active" : "", text: t[1], on: { click: function () { dw.filter = t[0]; dw.page = 1; pageDriverWallets(root); } } }));
      });
      root.appendChild(tabs);
      var search = h("input", { type: "search", value: dw.q, placeholder: "Search name, email or phone" });
      search.addEventListener("keydown", function (e) { if (e.key === "Enter") { dw.q = search.value.trim(); dw.page = 1; pageDriverWallets(root); } });
      root.appendChild(h("div", { class: "card" }, search));

      var box = h("div", { class: "card" });
      if (!list.length) box.appendChild(h("div", { class: "empty", text: dw.filter === "blocked" ? "No blocked drivers." : "No drivers found." }));
      list.forEach(function (d) {
        var acts = h("div", { class: "acts" });
        acts.appendChild(h("button", { class: "ghost small", text: "History", on: { click: function () { driverHistory(root, d); } } }));
        if (can("driver_wallet edit")) acts.appendChild(h("button", { class: "ghost small", text: "Adjust", on: { click: function () { driverAdjust(root, d); } } }));
        box.appendChild(h("div", { class: "item" },
          h("div", { class: "main" }, h("div", { class: "t", text: ((d.first_name || "") + " " + (d.last_name || "")).trim() || d.email }),
            h("div", { class: "s", text: [d.email, d.contact_number].filter(Boolean).join(" · ") }),
            h("div", { class: "s", text: "Balance " + naira(d.balance) }), h("div", { style: "margin-top:8px" }, acts)),
          h("span", { class: "pill " + (d.blocked ? "warn" : "on"), text: d.blocked ? "Blocked" : "OK" })));
      });
      if (pg.total_pages > 1) {
        box.appendChild(h("div", { class: "row" },
          h("button", { class: "ghost small", text: "Previous", disabled: pg.page <= 1, on: { click: function () { dw.page--; pageDriverWallets(root); } } }),
          h("span", { class: "muted", text: "Page " + pg.page + " of " + pg.total_pages }),
          h("button", { class: "ghost small", text: "Next", disabled: pg.page >= pg.total_pages, on: { click: function () { dw.page++; pageDriverWallets(root); } } })));
      }
      root.appendChild(box);
    });
  }
  function driverHistory(root, d) {
    loading(root);
    api("GET", "/admin/driver-wallets/" + d.id + "/ledger").then(function (r) {
      var rows = (r.body && r.body.data) || [];
      root.textContent = "";
      root.appendChild(head("Wallet history", ((d.first_name || "") + " " + (d.last_name || "")).trim(), h("button", { class: "ghost", text: "Back", on: { click: function () { pageDriverWallets(root); } } })));
      var card = h("div", { class: "card" });
      if (!rows.length) card.appendChild(h("div", { class: "empty", text: "No transactions yet." }));
      rows.forEach(function (x) {
        card.appendChild(h("div", { class: "item" },
          h("div", { class: "main" }, h("div", { class: "t", text: (x.direction === "credit" ? "+ " : "- ") + naira(x.amount) + "  · " + x.kind.replace(/_/g, " ") }),
            h("div", { class: "s", text: new Date(x.created_at).toLocaleString() + (x.description ? " · " + x.description : "") })),
          h("span", { class: "pill", text: "Bal " + naira(x.balance_after) })));
      });
      root.appendChild(card);
    });
  }
  function driverAdjust(root, d) {
    var dir = select([["credit", "Add money (credit)"], ["debit", "Take money (debit)"]], "credit"), amt = num("", "Amount (₦)"), why = text("", "Reason (required)"), out = h("p", { class: "msg" });
    root.textContent = "";
    root.appendChild(head("Adjust wallet", ((d.first_name || "") + " " + (d.last_name || "")).trim() + " · balance " + naira(d.balance), h("button", { class: "ghost", text: "Back", on: { click: function () { pageDriverWallets(root); } } })));
    var go = h("button", { text: "Apply", style: "width:100%;margin-top:14px" });
    go.addEventListener("click", function () {
      var a = nn(amt); if (!a || a <= 0) return msg(out, "Enter an amount."); if (why.value.trim().length < 3) return msg(out, "Give a short reason.");
      if (!window.confirm((dir.value === "credit" ? "Add " : "Take ") + naira(a) + (dir.value === "credit" ? " to " : " from ") + "this driver's wallet?")) return;
      go.disabled = true;
      api("POST", "/admin/driver-wallets/" + d.id + "/adjust", { direction: dir.value, amount: a, reason: why.value.trim() }).then(function (x) {
        go.disabled = false; if (x.ok) { toast("Done. New balance " + naira(x.body.balance)); pageDriverWallets(root); } else msg(out, errText(x));
      });
    });
    root.appendChild(h("div", { class: "card" }, field("Type", dir), field("Amount (₦)", amt), field("Reason", why, "Saved in the wallet history and the audit log."), out, go));
  }

  // ---------- Driver applications ----------
  var da = { status: "queue", page: 1, q: "" };
  var APP_STATUS = { draft: "Draft", submitted: "Submitted", in_review: "In review", needs_changes: "Needs changes", approved: "Approved", rejected: "Rejected", suspended: "Suspended" };
  var DOC_STATUS = { missing: "Missing", pending: "To review", approved: "Approved", rejected: "Rejected" };
  function pillFor(st) { return st === "approved" ? "on" : st === "rejected" || st === "suspended" || st === "needs_changes" || st === "missing" ? "warn" : ""; }
  function fullName(d) { return ((d.first_name || "") + " " + (d.last_name || "")).trim() || d.email || ""; }
  /** Fetches a private file with the admin's token and returns a temporary blob URL. */
  function fileUrl(path) {
    return fetch("/api" + path, { headers: { Authorization: "Bearer " + TOKEN } }).then(function (r) {
      if (!r.ok) throw new Error("not found");
      return r.blob();
    }).then(function (b) { return { url: URL.createObjectURL(b), type: b.type }; });
  }

  function pageDriverApplications(root) {
    loading(root);
    var qs = "?status=" + da.status + "&page=" + da.page + (da.q ? "&q=" + encodeURIComponent(da.q) : "");
    api("GET", "/admin/driver-applications" + qs).then(function (r) {
      var b = r.body || {}, list = b.data || [], counts = b.counts || {}, pg = b.pagination || { page: 1, total_pages: 1 };
      root.textContent = "";
      root.appendChild(head("Driver applications", "Review documents, then approve, ask for changes or reject."));
      var queueN = (counts.submitted || 0) + (counts.in_review || 0);
      var tabs = h("div", { class: "tabs wrap", style: "margin-bottom:12px" });
      [["queue", "To review" + (queueN ? " (" + queueN + ")" : "")], ["needs_changes", "Needs changes"], ["approved", "Approved"], ["rejected", "Rejected"], ["suspended", "Suspended"], ["all", "All"]].forEach(function (t) {
        tabs.appendChild(h("button", { type: "button", class: da.status === t[0] ? "active" : "", text: t[1], on: { click: function () { da.status = t[0]; da.page = 1; pageDriverApplications(root); } } }));
      });
      root.appendChild(tabs);
      var search = h("input", { type: "search", value: da.q, placeholder: "Search name, email, phone or plate" });
      search.addEventListener("keydown", function (e) { if (e.key === "Enter") { da.q = search.value.trim(); da.page = 1; pageDriverApplications(root); } });
      root.appendChild(h("div", { class: "card" }, search));
      var box = h("div", { class: "card" });
      if (!list.length) box.appendChild(h("div", { class: "empty", text: da.status === "queue" ? "Nothing waiting for review." : "No applications here." }));
      list.forEach(function (a) {
        var vehicle = [a.vehicle_make, a.vehicle_model, a.vehicle_plate].filter(Boolean).join(" · ");
        box.appendChild(h("div", { class: "item" },
          h("div", { class: "main" }, h("div", { class: "t", text: fullName(a) }),
            h("div", { class: "s", text: [a.ride_type, a.region ? "Region: " + a.region : null, vehicle].filter(Boolean).join(" · ") || "No vehicle yet" }),
            h("div", { class: "s", text: [a.email, a.contact_number].filter(Boolean).join(" · ") }),
            h("div", { class: "s", text: a.submitted_at ? "Submitted " + new Date(a.submitted_at).toLocaleString() : "Not submitted" }),
            h("div", { style: "margin-top:8px" }, h("button", { class: "ghost small", text: "Open", on: { click: function () { applicationDetail(root, a.id); } } }))),
          h("span", { class: "pill " + pillFor(a.status), text: APP_STATUS[a.status] || a.status })));
      });
      if (pg.total_pages > 1) {
        box.appendChild(h("div", { class: "row" },
          h("button", { class: "ghost small", text: "Previous", disabled: pg.page <= 1, on: { click: function () { da.page--; pageDriverApplications(root); } } }),
          h("span", { class: "muted", text: "Page " + pg.page + " of " + pg.total_pages }),
          h("button", { class: "ghost small", text: "Next", disabled: pg.page >= pg.total_pages, on: { click: function () { da.page++; pageDriverApplications(root); } } })));
      }
      root.appendChild(box);
    });
  }

  function applicationDetail(root, id) {
    loading(root);
    api("GET", "/admin/driver-applications/" + id).then(function (r) {
      root.textContent = "";
      var back = h("button", { class: "ghost", text: "Back", on: { click: function () { pageDriverApplications(root); } } });
      if (!r.ok) { root.appendChild(head("Application", null, back)); root.appendChild(h("div", { class: "card" }, h("div", { class: "empty", text: errText(r) }))); return; }
      var d = r.body.data;
      root.appendChild(head(fullName(d), [d.email, d.contact_number].filter(Boolean).join(" · "), back));

      var info = h("div", { class: "card" },
        h("div", { class: "bar" }, h("h3", { text: "Application" }), h("span", { class: "pill " + pillFor(d.status), text: APP_STATUS[d.status] || d.status })));
      var rows = [
        ["Ride type", d.ride_type], ["Region", d.region], ["Date of birth", d.date_of_birth ? String(d.date_of_birth).slice(0, 10) : null], ["Years driving", d.licence_years],
        ["Vehicle", [d.vehicle_make, d.vehicle_model, d.vehicle_year, d.vehicle_colour].filter(Boolean).join(" ")], ["Plate", d.vehicle_plate], ["Seats", d.vehicle_seats],
        ["Submitted", d.submitted_at ? new Date(d.submitted_at).toLocaleString() : null], ["Last decision", d.reviewed_at ? new Date(d.reviewed_at).toLocaleString() : null], ["Note to driver", d.review_note]
      ];
      rows.forEach(function (x) { if (x[1] !== null && x[1] !== undefined && x[1] !== "") info.appendChild(h("div", { class: "kv" }, h("span", { class: "k", text: x[0] }), h("span", { text: String(x[1]) }))); });
      if (d.has_photo) {
        var holder = h("div", { class: "s", text: "Loading photo…" });
        info.appendChild(holder);
        fileUrl("/admin/driver-applications/" + id + "/photo").then(function (f) { holder.textContent = ""; holder.appendChild(h("img", { class: "docimg", src: f.url, alt: "Applicant photo" })); }).catch(function () { holder.textContent = "Photo could not be loaded."; });
      } else info.appendChild(h("div", { class: "s", text: "No photo uploaded." }));
      root.appendChild(info);

      var canEdit = can("driver_application edit"), reviewable = d.status === "submitted" || d.status === "in_review";
      var docs = h("div", { class: "card" }, h("h3", { text: "Documents" }));
      if (!d.documents.length) docs.appendChild(h("div", { class: "empty", text: "No documents are required for this ride type." }));
      d.documents.forEach(function (x) {
        var view = h("div");
        var acts = h("div", { class: "acts" });
        if (x.uploaded) acts.appendChild(h("button", { class: "ghost small", text: "View", on: { click: function (e) {
          var btn = e.target; btn.disabled = true; btn.textContent = "Loading…";
          fileUrl("/admin/driver-applications/" + id + "/documents/" + x.document_id + "/file").then(function (f) {
            btn.remove();
            if (f.type === "application/pdf") view.appendChild(h("a", { href: f.url, target: "_blank", rel: "noopener", text: "Open the PDF" }));
            else view.appendChild(h("img", { class: "docimg", src: f.url, alt: x.name }));
          }).catch(function () { btn.disabled = false; btn.textContent = "View"; toast("Could not open the file", true); });
        } } }));
        var locked = ["approved", "suspended", "in_review", "submitted"].indexOf(d.status) >= 0;
        if (canEdit && locked) {
          if (x.requested) acts.appendChild(h("button", { class: "ghost small", text: "Withdraw request", on: { click: function () {
            api("DELETE", "/admin/driver-applications/" + id + "/request-documents/" + x.document_id).then(function (z) { toast(z.ok ? "Request withdrawn" : errText(z), !z.ok); if (z.ok) applicationDetail(root, id); });
          } } }));
          else acts.appendChild(h("button", { class: "ghost small", text: x.uploaded ? "Ask for new upload" : "Request upload", on: { click: function () {
            var note = window.prompt("Message for the driver (optional):", x.status === "rejected" && x.note ? x.note : "");
            if (note === null) return;
            api("POST", "/admin/driver-applications/" + id + "/request-documents", { document_ids: [x.document_id], note: note.trim() || undefined }).then(function (z) { toast(z.ok ? "Driver asked to upload " + x.name : errText(z), !z.ok); if (z.ok) applicationDetail(root, id); });
          } } }));
        }
        if (x.uploaded && canEdit && (reviewable || d.status === "approved" || d.status === "suspended")) {
          if (x.status !== "approved") acts.appendChild(h("button", { class: "small", text: "Approve", on: { click: function () {
            api("PUT", "/admin/driver-applications/" + id + "/documents/" + x.document_id, { status: "approved" }).then(function (z) { toast(z.ok ? "Approved" : errText(z), !z.ok); if (z.ok) applicationDetail(root, id); });
          } } }));
          if (x.status !== "rejected") acts.appendChild(h("button", { class: "danger small", text: "Reject", on: { click: function () {
            var note = window.prompt("What is wrong with this document? The driver will see this."); if (!note || !note.trim()) return;
            api("PUT", "/admin/driver-applications/" + id + "/documents/" + x.document_id, { status: "rejected", note: note.trim() }).then(function (z) { toast(z.ok ? "Rejected" : errText(z), !z.ok); if (z.ok) applicationDetail(root, id); });
          } } }));
        }
        docs.appendChild(h("div", { class: "item" },
          h("div", { class: "main" }, h("div", { class: "t", text: x.name + (x.required ? "" : " (optional)") }),
            h("div", { class: "s", text: (x.has_expiry_date && x.expire_date ? "Expires " + x.expire_date + " · " : "") + (x.uploaded_at ? "Uploaded " + new Date(x.uploaded_at).toLocaleString() : "Not uploaded") }),
            x.note ? h("div", { class: "s", text: "Note: " + x.note }) : null,
            x.requested ? h("div", { class: "s", text: "Waiting for the driver to upload" + (x.request_note ? " · Your message: " + x.request_note : "") }) : null,
            h("div", { style: "margin-top:8px" }, acts), view),
          h("span", { class: "pill " + (x.requested ? "warn" : pillFor(x.status)), text: x.requested ? "Requested" : (DOC_STATUS[x.status] || x.status) })));
      });
      root.appendChild(docs);

      if (canEdit && ["approved", "suspended", "in_review", "submitted"].indexOf(d.status) >= 0) {
        var missingDocs = d.documents.filter(function (x) { return x.required && (!x.uploaded || x.status === "rejected") && !x.requested; });
        if (missingDocs.length) {
          var reqOut = h("p", { class: "msg" });
          root.appendChild(h("div", { class: "card" }, h("h3", { text: "Missing documents" }),
            h("p", { class: "s", text: missingDocs.map(function (x) { return x.name; }).join(", ") + " — the driver stays " + (APP_STATUS[d.status] || d.status).toLowerCase() + " and can upload only what you ask for." }),
            reqOut,
            h("button", { class: "small", text: "Request " + missingDocs.length + " document" + (missingDocs.length === 1 ? "" : "s"), on: { click: function (e) {
              var note = window.prompt("Message for the driver (optional):", "Please upload your missing documents so we can keep your account in good standing.");
              if (note === null) return;
              e.target.disabled = true;
              api("POST", "/admin/driver-applications/" + id + "/request-documents", { note: note.trim() || undefined }).then(function (z) {
                if (z.ok) { toast(z.body.message); applicationDetail(root, id); } else { e.target.disabled = false; msg(reqOut, errText(z)); }
              });
            } } })));
        }
      }

      var actions = [];
      if (d.status === "submitted") actions.push(["start_review", "Start review", "ghost", false]);
      if (reviewable) { actions.push(["approve", "Approve driver", "", false], ["needs_changes", "Ask for changes", "ghost", true], ["reject", "Reject", "danger", true]); }
      if (d.status === "approved") actions.push(["suspend", "Suspend driver", "danger", true]);
      if (d.status === "suspended") actions.push(["reinstate", "Reinstate driver", "", false]);
      if (canEdit && actions.length) {
        var note = h("textarea", { rows: "3", placeholder: "Reason (shown to the driver; required to reject, ask for changes or suspend)" });
        var out = h("p", { class: "msg" }), bar = h("div", { class: "acts", style: "margin-top:12px" });
        actions.forEach(function (a) {
          bar.appendChild(h("button", { class: a[2] + " small", text: a[1], on: { click: function (e) {
            if (a[3] && note.value.trim().length < 3) return msg(out, "Write a short reason first.");
            if (!window.confirm(a[1] + " for " + fullName(d) + "?")) return;
            e.target.disabled = true;
            api("POST", "/admin/driver-applications/" + id + "/review", { action: a[0], note: note.value.trim() || undefined }).then(function (z) {
              if (z.ok) { toast("Done: " + (APP_STATUS[z.body.status] || z.body.status)); applicationDetail(root, id); }
              else { e.target.disabled = false; msg(out, errText(z) + (z.body && z.body.missing ? " Still to approve: " + z.body.missing.map(function (m) { return m.name; }).join(", ") + "." : "")); }
            });
          } } }));
        });
        root.appendChild(h("div", { class: "card" }, h("h3", { text: "Decision" }), note, out, bar));
      }
    });
  }

  // ---------- Roles ----------
  function pageRoles(root) {
    loading(root);
    Promise.all([api("GET", "/admin/roles"), api("GET", "/admin/permissions")]).then(function (res) {
      var roles = (res[0].body && res[0].body.data) || [], mods = (res[1].body && res[1].body.data) || [];
      root.textContent = "";
      root.appendChild(head("Roles", "Decide exactly what each kind of admin can do.", can("role add") ? h("button", { text: "Add role", on: { click: function () { roleForm(root, null, mods); } } }) : null));
      var card = h("div", { class: "card" });
      roles.forEach(function (r) {
        var acts = h("div", { class: "acts" });
        if (!r.is_super && can("role edit")) acts.appendChild(h("button", { class: "ghost small", text: "Edit", on: { click: function () { roleForm(root, r, mods); } } }));
        if (!r.is_super && can("role delete")) acts.appendChild(h("button", { class: "danger small", text: "Delete", on: { click: function () {
          confirmDo("Delete role " + r.label + "?", function () { api("DELETE", "/admin/roles/" + r.id).then(function (x) { toast(x.ok ? "Deleted" : errText(x), !x.ok); if (x.ok) pageRoles(root); }); });
        } } }));
        card.appendChild(h("div", { class: "item" }, h("div", { class: "main" }, h("div", { class: "t", text: r.label }),
          h("div", { class: "s", text: r.is_super ? "Full access · " + r.members + " member" + (r.members === 1 ? "" : "s") : r.permissions.length + " permissions · " + r.members + " member" + (r.members === 1 ? "" : "s") }),
          h("div", { style: "margin-top:8px" }, acts))));
      });
      root.appendChild(card);
    });
  }
  function roleForm(root, r, mods) {
    var have = r ? r.permissions : [];
    var name = text(r && r.name, "e.g. support"), label = text(r && r.label, "e.g. Support team");
    if (r) name.disabled = false;
    var groups = mods.map(function (m) {
      var c = checks(m.actions.map(function (a) { return [m.key + " " + a, a]; }), have);
      return { m: m, c: c };
    });
    var out = h("p", { class: "msg" });
    root.textContent = "";
    root.appendChild(head(r ? "Edit role" : "Add role", null, h("button", { class: "ghost", text: "Back", on: { click: function () { pageRoles(root); } } })));
    var card = h("div", { class: "card" }, h("div", { class: "grid2" }, field("Label", label), field("Short name", name, "Lowercase letters, numbers, dash.")), h("h3", { text: "Permissions" }));
    groups.forEach(function (g) { card.appendChild(h("div", { class: "perm-mod" }, h("div", { class: "name", text: g.m.label }), g.c.el)); });
    card.appendChild(out);
    var save = h("button", { text: "Save role", style: "width:100%;margin-top:14px" });
    save.addEventListener("click", function () {
      var perms = []; groups.forEach(function (g) { perms = perms.concat(g.c.get()); });
      save.disabled = true; msg(out, "");
      api(r ? "PUT" : "POST", "/admin/roles" + (r ? "/" + r.id : ""), { name: name.value.trim(), label: label.value.trim(), permissions: perms })
        .then(function (x) { save.disabled = false; if (x.ok) { toast("Saved"); pageRoles(root); } else msg(out, errText(x)); });
    });
    card.appendChild(save); root.appendChild(card);
  }

  // ---------- Sub-admins ----------
  function pageSubAdmins(root) {
    loading(root);
    Promise.all([api("GET", "/admin/sub-admins"), can("role list") ? api("GET", "/admin/roles") : Promise.resolve({ body: { data: [] } })]).then(function (res) {
      var list = (res[0].body && res[0].body.data) || [], roles = (res[1].body && res[1].body.data) || [];
      root.textContent = "";
      root.appendChild(head("Sub-admins", "People who can sign in to this dashboard.", can("subadmin add") ? h("button", { text: "Add sub-admin", on: { click: function () { subForm(root, null, roles); } } }) : null));
      var card = h("div", { class: "card" });
      list.forEach(function (u) {
        var acts = h("div", { class: "acts" });
        if (can("subadmin edit")) acts.appendChild(h("button", { class: "ghost small", text: "Edit", on: { click: function () { subForm(root, u, roles); } } }));
        if (can("subadmin delete") && u.id !== ME.id) acts.appendChild(h("button", { class: "danger small", text: "Delete", on: { click: function () {
          confirmDo("Delete " + u.email + "?", function () { api("DELETE", "/admin/sub-admins/" + u.id).then(function (x) { toast(x.ok ? "Deleted" : errText(x), !x.ok); if (x.ok) pageSubAdmins(root); }); });
        } } }));
        card.appendChild(h("div", { class: "item" },
          h("div", { class: "main" }, h("div", { class: "t", text: (u.first_name || "") + " " + (u.last_name || "") }), h("div", { class: "s", text: u.email + " · " + (u.role_label || "No role") }), h("div", { style: "margin-top:8px" }, acts)),
          h("span", { class: "pill " + (u.status === "active" ? "on" : ""), text: u.status })));
      });
      root.appendChild(card);
    });
  }
  function subForm(root, u, roles) {
    var f = {
      first: text(u && u.first_name), last: text(u && u.last_name), email: h("input", { type: "email", value: u ? u.email : "" }), user: text(u && u.username),
      phone: text(u && u.contact_number), role: select(roles.map(function (r) { return [r.id, r.label]; }), u && u.admin_role_id),
      status: select([["active", "Active"], ["inactive", "Switched off"]], u ? u.status : "active"), pass: h("input", { type: "password", autocomplete: "new-password" })
    };
    var out = h("p", { class: "msg" });
    root.textContent = "";
    root.appendChild(head(u ? "Edit sub-admin" : "Add sub-admin", null, h("button", { class: "ghost", text: "Back", on: { click: function () { pageSubAdmins(root); } } })));
    var card = h("div", { class: "card" }, h("div", { class: "grid2" }, field("First name", f.first), field("Last name", f.last), field("Email", f.email), field("Username", f.user), field("Phone", f.phone), field("Role", f.role)),
      field("Status", f.status), field(u ? "New password (leave blank to keep)" : "Password (10+ characters)", f.pass), out);
    var save = h("button", { text: "Save", style: "width:100%;margin-top:14px" });
    save.addEventListener("click", function () {
      var body = { first_name: f.first.value.trim(), last_name: f.last.value.trim(), email: f.email.value.trim(), username: f.user.value.trim(), contact_number: ns(f.phone), admin_role_id: Number(f.role.value), status: f.status.value };
      if (f.pass.value) body.password = f.pass.value; else if (!u) return msg(out, "Enter a password (10+ characters).");
      if (!body.admin_role_id) return msg(out, "Pick a role.");
      save.disabled = true; msg(out, "");
      api(u ? "PUT" : "POST", "/admin/sub-admins" + (u ? "/" + u.id : ""), body).then(function (x) { save.disabled = false; if (x.ok) { toast("Saved"); pageSubAdmins(root); } else msg(out, errText(x)); });
    });
    card.appendChild(save); root.appendChild(card);
  }


  // ---------- Admin-initiated ride booking ----------
  function pageOrderRide(root) {
    root.textContent = "";
    root.classList.add("order-ride");
    var state = { passenger: null, pickup: null, dropoff: null, quote: null, service: null, options: [], payment: "cash" };
    var searchUsers = text("", "Search by name, username, phone or email");
    var userResults = h("div");
    var pickupInput = text("", "Search pickup address");
    var dropInput = text("", "Search destination address");
    var pickupResults = h("div"), dropResults = h("div");
    var pickupSelected = h("div", { class: "hint" }), dropSelected = h("div", { class: "hint" });
    var quoteBox = h("div"), resultBox = h("div"), historyBox = h("div");
    var userSearchBtn = h("button", { text: "Search passenger", class: "small" });
    var quoteBtn = h("button", { text: "Calculate fare estimate", class: "small", disabled: true });
    var out = h("p", { class: "msg" });
    var selectedFare = h("div", { class: "t" });
    root.appendChild(head("Order Ride", "Book a genuine Drop ride for an existing passenger. The passenger remains the ride owner."));
    root.appendChild(h("div", { class: "card" },
      h("h3", { text: "1. Select passenger" }),
      field("Find an existing passenger", searchUsers),
      userSearchBtn, userResults));
    function userSearch() {
      var q = searchUsers.value.trim();
      if (q.length < 2) { toast("Enter at least 2 characters.", true); return; }
      userSearchBtn.disabled = true;
      api("GET", "/admin/order-ride/users?q=" + encodeURIComponent(q)).then(function (r) {
        userSearchBtn.disabled = false; userResults.textContent = "";
        var list = (r.body && r.body.data) || [];
        if (!r.ok) { userResults.appendChild(h("p", { class: "msg err", text: errText(r) })); return; }
        if (!list.length) { userResults.appendChild(h("p", { class: "empty", text: "No matching registered passenger found." })); return; }
        list.forEach(function (u) {
          var active = u.status === "active" && u.active_mode === "rider" && (u.user_type === "rider" || u.user_type === "driver");
          var detail = [u.username ? "@" + u.username : "", (u.country_code || "") + (u.contact_number || ""), u.email || "", u.status, u.active_mode === "rider" ? "Passenger mode" : "Not in Passenger mode"].filter(Boolean).join(" · ");
          var b = h("button", { class: "ghost small", text: active ? "Select" : "Unavailable", disabled: !active });
          b.addEventListener("click", function () {
            state.passenger = u; userResults.textContent = "";
            userResults.appendChild(h("div", { class: "or-selected" },
              h("div", { class: "t", text: u.display_name || u.username || ("User #" + u.id) }),
              h("div", { class: "s", text: detail + " · ID " + u.id }),
              h("button", { class: "ghost small", text: "Change passenger", on: { click: function () { state.passenger = null; pageOrderRide(root); } } })));
            updateQuoteButton();
          });
          userResults.appendChild(h("div", { class: "item" },
            h("div", { class: "main" }, h("div", { class: "t", text: (u.display_name || u.username || "User") + " · " + u.user_type }), h("div", { class: "s", text: detail })),
            b));
        });
      });
    }
    userSearchBtn.addEventListener("click", userSearch);
    searchUsers.addEventListener("keydown", function (e) { if (e.key === "Enter") userSearch(); });

    var locationCard = h("div", { class: "card" },
      h("h3", { text: "2. Pickup and destination" }),
      field("Pickup", pickupInput), pickupResults, pickupSelected,
      field("Destination", dropInput), dropResults, dropSelected);
    function updateQuoteButton() { quoteBtn.disabled = !(state.passenger && state.pickup && state.dropoff); }
    function placeSearch(input, target, which) {
      var q = input.value.trim();
      if (q.length < 2) { toast("Enter at least 2 characters for the location.", true); return; }
      target.textContent = ""; target.appendChild(h("p", { class: "muted", text: "Searching locations…" }));
      api("GET", "/places/search?q=" + encodeURIComponent(q)).then(function (r) {
        target.textContent = "";
        var hits = (r.body && r.body.data) || [];
        if (!r.ok || !hits.length) { target.appendChild(h("p", { class: "empty", text: r.ok ? "No location results. Try a more specific search." : errText(r) })); return; }
        hits.forEach(function (hit) {
          target.appendChild(h("button", { class: "ghost or-place", type: "button",
            on: { click: function () {
              state[which] = { lat: Number(hit.lat), lng: Number(hit.lng), address: [hit.title, hit.subtitle].filter(Boolean).join(", ") };
              input.value = state[which].address;
              target.textContent = "";
              var dest = which === "pickup" ? pickupSelected : dropSelected;
              dest.textContent = "Selected: " + state[which].address + " · " + state[which].lat.toFixed(6) + ", " + state[which].lng.toFixed(6);
              updateQuoteButton(); quoteBox.textContent = ""; resultBox.textContent = ""; state.quote = null;
            } } }, h("span", { class: "t", text: hit.title }), h("span", { class: "s", text: hit.subtitle || (hit.lat + ", " + hit.lng) })));
        });
      });
    }
    var pickupSearchBtn = h("button", { class: "ghost small", text: "Search pickup" });
    var dropSearchBtn = h("button", { class: "ghost small", text: "Search destination" });
    pickupSearchBtn.addEventListener("click", function () { placeSearch(pickupInput, pickupResults, "pickup"); });
    dropSearchBtn.addEventListener("click", function () { placeSearch(dropInput, dropResults, "dropoff"); });
    pickupInput.addEventListener("keydown", function (e) { if (e.key === "Enter") placeSearch(pickupInput, pickupResults, "pickup"); });
    dropInput.addEventListener("keydown", function (e) { if (e.key === "Enter") placeSearch(dropInput, dropResults, "dropoff"); });
    locationCard.appendChild(h("div", { class: "row" }, pickupSearchBtn, dropSearchBtn));
    root.appendChild(locationCard);

    quoteBtn.addEventListener("click", function () {
      quoteBtn.disabled = true; msg(out, "Calculating server-side fare estimate…");
      api("POST", "/admin/order-ride/estimate", { pickup: state.pickup, dropoff: state.dropoff }).then(function (r) {
        quoteBtn.disabled = false; quoteBox.textContent = ""; resultBox.textContent = ""; state.quote = null;
        if (!r.ok) { msg(out, errText(r)); return; }
        state.quote = r.body; state.service = null; state.options = [];
        msg(out, "Fare estimate ready.", true);
        var types = r.body.ride_types || [];
        if (!types.length) { quoteBox.appendChild(h("p", { class: "empty", text: "No ride types are currently available for this route." })); return; }
        var typeSelect = select(types.map(function (t) { return [t.id, t.name + " · " + naira(t.fare) + " · " + t.drivers_nearby + " nearby drivers"]; }), types[0].id);
        state.service = types[0];
        typeSelect.addEventListener("change", function () { state.service = types.filter(function (t) { return String(t.id) === typeSelect.value; })[0] || null; state.options = []; renderQuoteOptions(); });
        var optionBox = h("div"), payment = select([], "");
        function renderQuoteOptions() {
          optionBox.textContent = ""; payment.textContent = "";
          var t = state.service; if (!t) return;
          state.options = [];
          (r.body.options || []).forEach(function (o) {
            var cb = h("input", { type: "checkbox" });
            cb.addEventListener("change", function () { if (cb.checked) state.options.push(o.id); else state.options = state.options.filter(function (id) { return id !== o.id; }); updateEstimateTotal(); });
            optionBox.appendChild(h("label", { class: "or-option" }, cb, h("span", { text: o.name + " · " + naira(o.price) })));
          });
          payment = select((t.payment_methods || []).map(function (m) { return [m, m.replace(/_/g, " ").replace(/^./, function (x) { return x.toUpperCase(); })]; }), (t.payment_methods || [])[0]);
          payment.addEventListener("change", function () { state.payment = payment.value; });
          state.payment = payment.value;
          updateEstimateTotal();
          resultBox.textContent = "";
          resultBox.appendChild(h("div", { class: "card" },
            h("h3", { text: "3. Ride configuration" }),
            field("Ride type", typeSelect),
            field("Optional extras", optionBox),
            field("Payment method", payment),
            h("p", { class: "muted", text: "Only ride types and payment methods currently enabled for this route are shown. Scheduled booking is not offered here because the current booking API supports immediate requests only." }),
            selectedFare,
            h("button", { text: "Review and confirm booking", on: { click: confirmBooking } })));
        }
        function updateEstimateTotal() {
          var extra = (r.body.options || []).filter(function (o) { return state.options.indexOf(o.id) >= 0; }).reduce(function (a, o) { return a + Number(o.price); }, 0);
          selectedFare.textContent = "Estimated total: " + naira(Number(state.service.fare) + extra) + " · " + Number(r.body.distance).toFixed(1) + " " + r.body.distance_unit + " · " + Math.round(r.body.duration_minutes) + " min";
        }
        renderQuoteOptions();
      });
    });
    root.appendChild(h("div", { class: "card" }, h("h3", { text: "Fare estimate" }), quoteBtn, out, quoteBox, resultBox));

    function confirmBooking() {
      if (!state.passenger || !state.pickup || !state.dropoff || !state.service || !state.quote) return;
      var summary = [
        "Passenger: " + (state.passenger.display_name || state.passenger.username),
        "Pickup: " + state.pickup.address, "Destination: " + state.dropoff.address,
        "Ride: " + state.service.name, "Payment: " + state.payment,
        "Estimated fare: " + selectedFare.textContent
      ].join("\n");
      if (!window.confirm("Confirm this Admin-initiated booking?\n\n" + summary)) return;
      var key = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, function (c) { var r = Math.random() * 16 | 0; return (c === "x" ? r : (r & 3 | 8)).toString(16); });
      var button = resultBox.querySelector("button"); if (button) button.disabled = true;
      api("POST", "/admin/order-ride", {
        passenger_id: state.passenger.id, pickup: state.pickup, dropoff: state.dropoff,
        service_id: state.service.id, payment_method: state.payment, option_ids: state.options, idempotency_key: key
      }).then(function (r) {
        if (button) button.disabled = false;
        if (!r.ok) { toast(errText(r), true); return; }
        var ride = r.body.data || {};
        resultBox.textContent = "";
        resultBox.appendChild(h("div", { class: "card" },
          h("div", { class: "pill on", text: "Ride request created" }),
          h("h3", { text: "Ride #" + ride.id }),
          h("p", { class: "muted", text: "Status: " + ride.status + " · Passenger: " + (ride.passenger && ride.passenger.name || "") }),
          h("p", { text: "The passenger has been notified where push notifications are configured. Nearby eligible drivers have been notified through the existing dispatch flow." }),
          h("button", { class: "ghost small", text: "View booking history", on: { click: function () { loadHistory(); historyBox.scrollIntoView({ behavior: "smooth" }); } } })));
        toast("Ride request created");
        loadHistory();
      });
    }

    var historyQuery = text("", "Search by ride ID or passenger");
    var historyStatus = select([["", "All statuses"], ["searching", "Searching"], ["accepted", "Driver assigned"], ["arrived", "Driver arrived"], ["in_progress", "In progress"], ["completed", "Completed"], ["cancelled", "Cancelled"], ["expired", "Expired"]], "");
    function loadHistory() {
      historyBox.textContent = ""; historyBox.appendChild(h("p", { class: "muted", text: "Loading Admin bookings…" }));
      var qs = "?q=" + encodeURIComponent(historyQuery.value.trim()) + "&status=" + encodeURIComponent(historyStatus.value);
      api("GET", "/admin/order-rides" + qs).then(function (r) {
        historyBox.textContent = "";
        if (!r.ok) { historyBox.appendChild(h("p", { class: "msg err", text: errText(r) })); return; }
        var list = (r.body && r.body.data) || [];
        if (!list.length) { historyBox.appendChild(h("div", { class: "empty", text: "No matching Admin-created rides." })); return; }
        list.forEach(function (ride) {
          var status = String(ride.status || "").replace(/_/g, " ");
          var card = h("div", { class: "item or-history" },
            h("div", { class: "main" },
              h("div", { class: "t", text: "Ride #" + ride.id + " · " + status }),
              h("div", { class: "s", text: (ride.passenger && ride.passenger.name || "Passenger") + " · " + (ride.passenger && ride.passenger.phone || "") + " · " + (ride.service && ride.service.name || "") }),
              h("div", { class: "s", text: (ride.pickup && ride.pickup.address || "") + " → " + (ride.dropoff && ride.dropoff.address || "") }),
              h("div", { class: "s", text: naira(ride.fare) + " " + (ride.currency || "") + " · " + ride.payment_method + " · " + (ride.driver && ride.driver.name || "Awaiting driver") + " · Booked by " + (ride.admin && ride.admin.name || "Admin") + " · " + new Date(ride.created_at).toLocaleString() })));
          if (["searching", "accepted", "arrived"].indexOf(ride.status) >= 0 && can("ride_order edit")) {
            card.appendChild(h("button", { class: "danger small", text: "Cancel", on: { click: function () {
              var reason = window.prompt("Why is this Admin booking being cancelled?");
              if (!reason || reason.trim().length < 3) return;
              api("POST", "/admin/order-rides/" + ride.id + "/cancel", { reason: reason.trim() }).then(function (x) { toast(x.ok ? "Ride cancelled" : errText(x), !x.ok); loadHistory(); });
            } } }));
          }
          historyBox.appendChild(card);
        });
      });
    }
    var historySearch = h("button", { class: "small", text: "Search", on: { click: loadHistory } });
    historyQuery.addEventListener("keydown", function (e) { if (e.key === "Enter") loadHistory(); });
    historyStatus.addEventListener("change", loadHistory);
    root.appendChild(h("div", { class: "card" },
      head("Admin booking history", "Recent rides booked on behalf of Drop passengers.", h("button", { class: "ghost small", text: "Refresh", on: { click: loadHistory } })),
      h("div", { class: "grid2" }, field("Search", historyQuery), field("Status", historyStatus)),
      historySearch, historyBox));
    loadHistory();
  }

  // ---------- boot ----------
  if (location.hash === "#setup") showAuth("setup");
  else if (TOKEN) start();
  else showAuth("login");
})();
