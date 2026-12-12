const $ = (id) => document.getElementById(id);
/* R07/R01 — the chart and pill palette is READ FROM THE TOKENS, not restated.
 *
 * These used to be hard-coded hex, which made them a second palette living in
 * JavaScript where scripts/ops/check-design-tokens.js (which reads CSS) could
 * not see it. It had already drifted: `muted` was still #8A8172, the value R01
 * replaced in CSS for measuring 2.9–3.3:1 against our backgrounds. So the
 * stylesheet said one thing and every pill and axis label painted another.
 *
 * Reading the computed custom properties fixes both problems at once — one
 * source of truth, and the values follow the theme, so dark mode needs no
 * second table here.
 *
 * `-ink` variants for anything that is TEXT (pill labels); the plain hue for
 * fills and chart marks. That distinction is the whole reason the token file
 * carries both. */
// `cssToken`, not `token` — this file already has a `token` holding the staff
// bearer token, and shadowing it here would be a subtle disaster.
const cssToken = (name, fallback = "") =>
  (getComputedStyle(document.documentElement).getPropertyValue(name) || fallback).trim();

const C = {
  get good() { return cssToken("--status-good", "#7C8B6A"); },
  get low() { return cssToken("--status-low", "#C9A227"); },
  get bad() { return cssToken("--status-bad", "#B4573B"); },
  get info() { return cssToken("--status-info", "#5E7C8B"); },
  get muted() { return cssToken("--ink-muted", "#6a6358"); },
  get sage() { return cssToken("--sage", "#7C8B6A"); },
};
const CROP_COLORS = [
  "--status-good", "--clay", "--status-info", "--status-low",
  "--clay-dark", "--sage-dark", "--link",
].map((t) => cssToken(t));

const scoreColor = (s) => (s >= 75 ? C.good : s >= 60 ? "#93A06F" : s >= 45 ? C.low : C.bad);
const levelColor = (l) => (l === "Optimal" ? C.good : l === "Low" ? C.bad : (l === "High" || l === "Marginal") ? C.low : C.muted);
const num = (v) => (v == null ? "—" : Math.abs(v) >= 100 ? Math.round(v) : Math.round(v * 10) / 10);
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const fmtDate = (ms) => ms ? new Date(ms).toLocaleString(undefined, { day: "numeric", month: "short", year: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—";
const fmtDay = (iso) => iso ? new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "—";
const disp = (k) => ({ OrganicCarbon: "Organic carbon", Moisture: "Moisture", Clay: "Clay", OrganicMatter: "Organic matter",
  Cec: "CEC", Nitrogen: "Nitrogen (N)", Ph: "pH", Salinity: "Salinity (EC)", Phosphorus: "Phosphorus (P)", Potassium: "Potassium (K)" }[k] || k);
function wavelengthColor(nm) {
  if (nm < 430) return "#7B5EA7"; if (nm < 490) return "#3F6FB0"; if (nm < 560) return "#5E9E5B";
  if (nm < 600) return "#C9A227"; if (nm < 700) return "#B4573B"; if (nm < 800) return "#8B3A2E"; return "#5A4632";
}

// ---------- auth ----------
const TOKEN_KEY = "phxStaffToken";
let token = localStorage.getItem(TOKEN_KEY) || null;
let staffMe = null;
let orgFilter = ""; // superadmin-only: scope views to one org (slug); "" = all

const authHeaders = () => (token ? { Authorization: "Bearer " + token } : {});
// Superadmin org scoping: append ?org=<slug> when a filter is active. Non-scoped
// endpoints (/staff, /orgs, /fleet/*) simply ignore it server-side.
const withOrg = (p) => (orgFilter && !p.includes("org=")) ? p + (p.includes("?") ? "&" : "?") + "org=" + encodeURIComponent(orgFilter) : p;

async function api(p, opts = {}) {
  const r = await fetch(withOrg(p), { ...opts, headers: { ...(opts.headers || {}), ...authHeaders() } });
  if (r.status === 401) { forceLogout(); throw new Error("unauthorized"); }
  if (!r.ok) throw new Error(r.status);
  return r.json();
}

function showLogin() {
  $("app").hidden = true;
  $("login").hidden = false;
  // Always return to step 1: a session that ended mid-enrolment must not leave
  // the form showing a stale secret or an enrol box with no token behind it.
  if (typeof setStage === "function") setStage("password");
  $("login-email").focus();
}
function forceLogout() {
  token = null; staffMe = null; localStorage.removeItem(TOKEN_KEY);
  showLogin();
}
async function logout() {
  try { await fetch("/api/v1/staff/logout", { method: "POST", headers: authHeaders() }); } catch {}
  forceLogout();
}
async function startApp() {
  $("login").hidden = true;
  $("app").hidden = false;
  const org = staffMe && staffMe.orgName ? ` · ${staffMe.orgName}` : "";
  $("staff-name").textContent = staffMe ? `${staffMe.name} · ${staffMe.role}${org}` : "";
  $("nav-team").hidden = !(staffMe && (staffMe.role === "admin" || staffMe.role === "superadmin"));
  // ENTOVE on: show the switcher. A deep link keeps its device; else the last
  // choice; technicians start on ENTOVE.
  const landed = !routeParts().length;
  const entove = api("/api/v1/entove/status").then(() => true, () => false);
  setupOrgFilter();
  if (!started) { wireApp(); started = true; }
  // Before the first route, so a reload onto a saved view's URL has its chips.
  await loadSavedViews();
  refreshAlerts();
  if (!ROUTE) ROUTE = UI.router(onRoute);
  ROUTE.start();
  entove.then((on) => {
    if (!on) return setProduct("phytospex");
    $("nav-traps").hidden = false; $("products").hidden = false;
    const cur = document.querySelector("#nav button.active");
    const p = (!landed && cur && cur.dataset.p) || localStorage.getItem(PRODUCT_KEY)
      || (staffMe && staffMe.role === "technician" ? "entove" : "phytospex");
    setProduct(p);
    if (landed && p === "entove") ROUTE.go("traps", { replace: true });
  });
  if (!ticker) ticker = setInterval(autoRefresh, 15000);
}

// The hash's path segments, minus G11's ?query. Length > 1 means a detail route.
const routeParts = () => location.hash.replace(/^#\/?/, "").split("?")[0].split("/").filter(Boolean);

// Periodic refresh of the live views — but NEVER re-render while the user is
// filling in a form: re-rendering rebuilds the view's innerHTML from scratch,
// which would wipe the half-typed inputs (this was the "add staff clears my
// entry" bug). Skip the admin "team" view entirely (its data isn't live) and
// skip any view while a text field / select is focused.
function autoRefresh() {
  const a = document.querySelector("#nav button.active");
  if (!a) return;
  const view = a.dataset.view;
  if (view === "team") return; // team management — no live polling needed
  const ae = document.activeElement;
  if (ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName)) return; // user is typing
  // ...and never while a DETAIL screen is open. R09 routes those as view/id, but
  // the tick re-renders by NAV BUTTON, which for #/scans/<id> means renderScans()
  // painting the list straight over the scan somebody was reading — after fifteen
  // seconds, with no interaction and nothing to say it happened. It has been that
  // way since detail routes existed; G05's device screen is routed the same way
  // and would have inherited it. The guard is on the route, not on either screen.
  if (routeParts().length > 1) return;
  render(view);
  refreshAlerts();   // G16 — on the existing tick, not a second timer
}

// Superadmin gets a top-bar org filter that scopes every data view.
async function setupOrgFilter() {
  const wrap = $("org-filter-wrap");
  if (!wrap) return;
  if (!(staffMe && staffMe.role === "superadmin")) { wrap.hidden = true; return; }
  wrap.hidden = false;
  try {
    const orgs = await api("/api/v1/orgs");
    $("org-filter").innerHTML = ['<option value="">All organizations</option>']
      .concat(orgs.map((o) => `<option value="${esc(o.slug)}">${esc(o.name)} · ${o.scans}</option>`)).join("");
    $("org-filter").value = orgFilter;
  } catch {}
}
async function boot() {
  if (!token) return showLogin();
  try {
    const r = await fetch("/api/v1/staff/me", { headers: authHeaders() });
    if (!r.ok) return forceLogout();
    staffMe = (await r.json()).staff;
    startApp();
  } catch { showLogin(); }
}

// ---------- sign-in (B02 — two steps, always) ----------
// Step 1 returns a token that can do NOTHING but enrol or verify a second
// factor, so the UI must not call startApp() until step 2 succeeds. Getting
// this wrong is not a security hole — the server refuses either way — but it
// looks like a broken login, which is how a mandatory factor gets switched off.
let loginStage = "password";
const LOGIN_STAGES = ["password", "enrol", "recovery", "verify", "changepw"];
const setStage = (s) => {
  loginStage = s;
  // Disable, don't just hide. `hidden` does not bar an input from validation, so
  // the required password field — cleared on purpose after sign-in — kept the
  // form invalid from the verify step on and the browser silently refused to
  // submit. Every login step holds inputs only.
  LOGIN_STAGES.forEach((x) => {
    const live = x === s, step = $(`login-step-${x}`);
    step.hidden = !live;
    step.querySelectorAll("input").forEach((el) => { el.disabled = !live; });
  });
  $("login-submit").textContent =
    s === "password" ? "Sign in"
      : s === "recovery" ? "I have saved them"
        : s === "changepw" ? "Set password" : "Continue";
  $("login-error").hidden = true;
};

/**
 * B01 — between clearing MFA and entering the panel there is one more gate: an
 * issued password must be replaced. Checking it here, rather than letting
 * startApp() run and 403 on every view, is what makes the rule visible instead
 * of looking like a broken panel.
 */
async function afterMfa() {
  const r = await fetch("/api/v1/staff/me", { headers: { Authorization: `Bearer ${token}` } });
  const j = await r.json().catch(() => ({}));

  // Ignoring a failed /staff/me here made Continue do nothing at all: dead token
  // stored, form reset, panel started with no staff. Not the user's code — the
  // session is written by totp/verify and lost before this read, which is what a
  // per-instance session store does across instances. Don't lead with the
  // server's "Staff sign-in required": they just signed in.
  if (!r.ok || !j.staff) {
    const detail = j.message ? ` — ${j.message}` : "";
    return `Your code was accepted, but the session was then rejected (HTTP ${r.status}${detail}). This is not your password or your code. Check the portal logs: if it runs more than one instance, staff sessions are stored per-instance and do not survive the hop.`;
  }

  if (j.staff.mustChangePassword) {
    setStage("changepw");
    $("login-pw-current").focus();
    return null;
  }
  localStorage.setItem(TOKEN_KEY, token);
  staffMe = j.staff;
  setStage("password");
  startApp();
  return null;
}

const postJson = async (url, body, tok) => {
  const r = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(tok ? { Authorization: `Bearer ${tok}` } : {}) },
    body: JSON.stringify(body || {}),
  });
  return { ok: r.ok, body: await r.json().catch(() => ({})) };
};

$("login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const err = $("login-error");
  err.hidden = true;
  const fail = (m) => { err.textContent = m || "Sign-in failed."; err.hidden = false; };

  try {
    if (loginStage === "password") {
      const email = $("login-email").value.trim(), password = $("login-password").value;
      const r = await postJson("/api/v1/staff/login", { email, password });
      if (!r.ok) return fail(r.body.message);
      token = r.body.token;                       // half-authenticated: enrol/verify only
      staffMe = r.body.staff;
      $("login-password").value = "";

      if (r.body.next === "enrol") {
        const e2 = await postJson("/api/v1/staff/totp/enrol", {}, token);
        if (!e2.ok) return fail(e2.body.message);
        // innerHTML because the payload IS markup — an inline SVG built by
        // shared/identity/qr.js on the server, with its label escaped there.
        $("login-qr").innerHTML = e2.body.qrSvg;
        $("login-secret").textContent = e2.body.secret;
        setStage("enrol");
        $("login-enrol-code").focus();
      } else {
        setStage("verify");
      }
      return;
    }

    if (loginStage === "enrol") {
      const r = await postJson("/api/v1/staff/totp/confirm", { code: $("login-enrol-code").value.trim() }, token);
      if (!r.ok) return fail(r.body.message);
      $("login-recovery").textContent = (r.body.recoveryCodes || []).join("\n");
      setStage("recovery");
      return;
    }

    if (loginStage === "recovery") {           // codes acknowledged; session is live
      const err = await afterMfa();
      if (err) fail(err);
      return;
    }

    if (loginStage === "verify") {
      const code = $("login-verify-code").value.trim();
      // A recovery code is xxxx-xxxx; a TOTP code is six digits.
      const url = /^\d{6}$/.test(code) ? "/api/v1/staff/totp/verify" : "/api/v1/staff/totp/recovery";
      const r = await postJson(url, { code }, token);
      if (!r.ok) return fail(r.body.message);
      $("login-verify-code").value = "";
      const err = await afterMfa();
      if (err) fail(err);
      return;
    }

    if (loginStage === "changepw") {
      const r = await postJson("/api/v1/staff/password", {
        current: $("login-pw-current").value, next: $("login-pw-next").value,
      }, token);
      if (!r.ok) return fail(r.body.message);
      // The server rotates the token and kills every other session, so the one
      // we hold is dead unless we take the new one.
      if (r.body.token) token = r.body.token;
      $("login-pw-current").value = ""; $("login-pw-next").value = "";
      const err = await afterMfa();
      if (err) fail(err);
    }
  } catch { fail("Network error — is the portal running?"); }
});

// ---------- shared bits ----------
const bar = (label, pct, val, color) => `
  <div class="barrow"><span>${esc(label)}</span>
    <span class="bar-track"><span class="bar-fill" style="width:${Math.max(2, Math.min(100, pct))}%;background:${color}"></span></span>
    <span class="val">${esc(val)}</span></div>`;
const dot = (s) => `<span class="dot" style="background:${scoreColor(s)}22;color:${scoreColor(s)}">${s}</span>`;

// ---------- state ----------
let scanFilter = null;
let started = false;
let ticker = null;

// G10 — review-workspace state. `reviewFilter` is applied SERVER-side, because
// the triage queue is "everything nobody has vouched for yet" and a client-side
// filter would only ever filter the page it happens to be holding. `cursor` is
// the keyboard selection.
let reviewFilter = "unreviewed";
let scanCursor = 0;
let scanRows = [];

// G11 — the queue's other filters, and the saved views built from them. All
// five live in the URL: they were module variables, so filtering to "flagged
// wheat" and reloading landed on the default queue. Measured: 2 rows, then 6.
let deviceFilter = "";
let fromFilter = "";
let toFilter = "";
let savedViews = [];

/** The filter state. `omit` drops one: the review counts are measured within
    the other filters but across every state, or "To review (5)" would just
    restate the rows on screen. */
function scanParams(omit) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries({ crop: scanFilter, review: reviewFilter,
    device: deviceFilter, from: fromFilter, to: toFilter })) {
    if (v && k !== omit) q.set(k, v);
  }
  return q;
}
const scanQuery = () => Object.fromEntries(scanParams());

/** Writes the URL, which is what re-renders. `replace` because a filter
    refines where you are: Back should leave the queue, not undo six chips. */
function applyScanFilters() {
  scanCursor = 0;
  ROUTE.go("scans", { query: scanQuery(), replace: true });
}

// Screens most sessions never open live in their own files, fetched on first
// use: team.js (admin-only, G11) and alerts.js (the alert list, G16). Both are
// watched by name in check-portal-budget.js — a file in no index.html is
// invisible to the per-portal walk.
const loaded = {};
function loadOnce(src) {
  return loaded[src] || (loaded[src] = new Promise((ok, fail) => {
    const el = document.createElement("script");
    el.src = src;
    el.onload = ok;
    el.onerror = () => fail(new Error(`Could not load ${src}.`));
    document.head.append(el);
  }));
}

/**
 * G16 — the notification centre. The feed is derived server-side from scans
 * that already exist, so there is nothing to subscribe to and nothing that can
 * fall out of step with the data. Here it is a count on a button; the list is
 * in alerts.js, fetched on first open, so the first load pays for a badge only.
 */
let alertFeed = null;

async function refreshAlerts() {
  try {
    alertFeed = await api("/api/v1/notifications");
    const b = $("alerts-badge");
    b.textContent = alertFeed.unread > 9 ? "9+" : String(alertFeed.unread);
    b.hidden = !alertFeed.unread;
  } catch { /* a portal that cannot count alerts still works */ }
}

// ---------- nav ----------
const views = ["overview", "scans", "growers", "devices", "analytics", "fleetlearning", "ops", "team", "traps"];
const titles = { overview: "Overview", scans: "Scans", growers: "Growers", devices: "Fleet", analytics: "Analytics", fleetlearning: "Fleet learning", ops: "Ops", team: "Team", traps: "Traps" };
// One portal, two devices: [data-p] items show for the chosen one only.
const PRODUCT_KEY = "portal.product";
let product = "phytospex";
function setProduct(p) {
  product = p; localStorage.setItem(PRODUCT_KEY, p);
  document.querySelectorAll("#products button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.product === p)));
  document.querySelectorAll("#app [data-p]").forEach((el) => el.classList.toggle("off", el.dataset.p !== p));
}
function closeMenu() {
  document.querySelector(".sidebar").classList.remove("open");
  $("menu-btn").setAttribute("aria-expanded", "false");
}
// R09 — the URL is the state. `show()` paints a view; only the router calls it,
// and everything that used to call show() directly now changes the hash. That
// is what makes Back work and makes a scan link shareable — which matters most
// here, because "look at this reading" is a message advisory staff actually
// send each other.
let ROUTE = null;

function show(view) {
  views.forEach((v) => { $("view-" + v).hidden = v !== view; });
  document.querySelectorAll("#nav button").forEach((a) => {
    const on = a.dataset.view === view;
    a.classList.toggle("active", on);
    // aria-current is the accessible counterpart of the .active class.
    if (on) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
  });
  $("page-title").textContent = titles[view];
  render(view);
}

/** The only place a view is opened. */
function onRoute({ view, id, query }) {
  const target = views.includes(view) ? view : "overview";
  // G11 — filters are read back before the view paints, so a shared link lands
  // on exactly the queue its author was looking at.
  // G05 — the fleet's status chip is a filter like any other, so it lives in the
  // URL too. Without this it was client state: a reload or a shared link landed
  // on all units while the chip still looked set, which is the defect G11 fixed
  // for the scan queue and would have been reintroduced here.
  if (target === "devices" && !id) deviceStatusFilter = (query || {}).status || "";
  if (target === "scans") {
    const q = query || {};
    scanFilter = q.crop || null;
    reviewFilter = q.review === undefined ? reviewFilter : q.review;
    deviceFilter = q.device || "";
    fromFilter = q.from || "";
    toFilter = q.to || "";
  }
  if (target !== view) return ROUTE.go(target, { replace: true });
  closeMenu();
  const navBtn = document.querySelector(`#nav button[data-view="${target}"]`);
  if (!$("products").hidden && navBtn && navBtn.dataset.p && navBtn.dataset.p !== product) setProduct(navBtn.dataset.p);
  // G15 — the importer is a screen inside Growers rather than a nav entry: it is
  // used a few times a season, and #/growers/import makes it linkable and
  // Back-able like every other screen since R09.
  if (target === "growers" && id === "import") {
    views.forEach((v) => { $("view-" + v).hidden = v !== "growers"; });
    document.querySelectorAll("#nav button").forEach((a) => a.classList.toggle("active", a.dataset.view === "growers"));
    $("page-title").textContent = titles.growers;
    loadOnce("/import.js")
      .then(() => window.renderImport($("view-growers")))
      .catch((e) => { $("view-growers").innerHTML = `<div class="card wide"><p class="empty">${esc(e.message)}</p></div>`; });
    return;
  }
  // G05 — one device in depth. Lazy, like the other screens a session may never
  // open: the fleet LIST is the daily view, a single unit is a drill-down. The
  // list stays in app.js precisely because people do open it every session.
  if (target === "devices" && id) {
    views.forEach((v) => { $("view-" + v).hidden = v !== "devices"; });
    document.querySelectorAll("#nav button").forEach((a) => a.classList.toggle("active", a.dataset.view === "devices"));
    $("page-title").textContent = titles.devices;
    loadOnce("/device.js")
      .then(() => window.renderDevice(id))
      .catch((e) => { $("view-devices").innerHTML = `<div class="card wide"><p class="empty">${esc(e.message)}</p></div>`; });
    return;
  }
  // ENTOVE traps: list, #/traps/install and #/traps/<serial>, all in traps.js.
  if (target === "traps") {
    views.forEach((v) => { $("view-" + v).hidden = v !== "traps"; });
    document.querySelectorAll("#nav button").forEach((a) => a.classList.toggle("active", a.dataset.view === "traps"));
    $("page-title").textContent = titles.traps;
    loadOnce("/traps.js").then(() => window.renderTraps(id, query))
      .catch((e) => { $("view-traps").innerHTML = `<div class="card wide"><p class="empty">${esc(e.message)}</p></div>`; });
    return;
  }
  if (target === "scans" && id) {
    // Paint the section first, then load the one scan into it.
    views.forEach((v) => { $("view-" + v).hidden = v !== "scans"; });
    document.querySelectorAll("#nav button").forEach((a) => a.classList.toggle("active", a.dataset.view === "scans"));
    $("page-title").textContent = titles.scans;
    showScanDetail(id);
    return;
  }
  show(target);
}

async function render(view) {
  try {
    if (view === "overview") await renderOverview();
    else if (view === "scans") await renderScans();
    else if (view === "growers") await renderGrowers();
    else if (view === "devices") await renderDevices();
    else if (view === "analytics") { await loadOnce("/analytics.js"); await window.renderAnalytics(); }
    else if (view === "fleetlearning") { await loadOnce("/ops.js"); await window.renderFleetLearning(); }
    else if (view === "ops") { await loadOnce("/ops.js"); await window.renderOps(); }
    else if (view === "team") { await loadOnce("/team.js"); await window.renderTeam(); }
    else if (view === "traps") { await loadOnce("/traps.js"); await window.renderTraps(); }
  } catch (e) { /* unauthorized handled in api(); other errors = server starting */ }
}

// Wire one-time listeners once the panel is live.
function wireApp() {
  document.querySelectorAll("#nav button").forEach((a) => a.addEventListener("click", () => ROUTE.go(a.dataset.view)));
  $("refresh").addEventListener("click", () => { const a = document.querySelector("#nav button.active"); if (a) render(a.dataset.view); });
  $("logout").addEventListener("click", logout);
  document.querySelectorAll("#products button").forEach((b) => b.addEventListener("click", () => {
    setProduct(b.dataset.product);
    ROUTE.go(b.dataset.product === "entove" ? "traps" : "overview");
  }));
  $("menu-btn").addEventListener("click", () => {
    const open = document.querySelector(".sidebar").classList.toggle("open");
    $("menu-btn").setAttribute("aria-expanded", String(open));
  });
  $("export-csv").addEventListener("click", exportCsv);
  $("alerts-open").addEventListener("click", async () => {
    await loadOnce("/alerts.js");
    await window.openAlerts();
  });
  const of = $("org-filter");
  if (of) of.addEventListener("change", (e) => { orgFilter = e.target.value; const a = document.querySelector("#nav button.active"); if (a) render(a.dataset.view); });
}

// Token-safe CSV download (Bearer header, never the URL) via a blob.
async function exportCsv() {
  try {
    const r = await fetch(withOrg("/api/v1/export/scans.csv"), { headers: authHeaders() });
    if (r.status === 401) return forceLogout();
    if (!r.ok) return;
    const url = URL.createObjectURL(await r.blob());
    const a = document.createElement("a");
    a.href = url; a.download = "phytospex_scans.csv"; a.click();
    URL.revokeObjectURL(url);
  } catch {}
}

// ---------- overview ----------
async function renderOverview() {
  const [stats, analytics, scans] = await Promise.all([api("/api/v1/stats"), api("/api/v1/analytics"), api("/api/v1/scans")]);
  const kpis = [["Scans", stats.scans], ["Growers", stats.users], ["Devices", stats.devices], ["Avg soil score", stats.avgScore + "/100"]]
    .map(([l, n]) => `<div class="kpi"><div class="num">${n}</div><div class="label">${l}</div></div>`).join("");

  const b = analytics.buckets, tot = analytics.total || 1;
  const dist = [["Poor", b.poor, C.bad], ["Needs attention", b.attention, C.low], ["Fair", b.fair, "#93A06F"], ["Healthy", b.healthy, C.good]]
    .map(([l, v, c]) => bar(l, (v / tot) * 100, v, c)).join("");

  const crops = Object.entries(stats.byCrop || {}).sort((a, b2) => b2[1] - a[1]);
  const cropBars = crops.length ? crops.map(([c, v], i) => bar(c, (v / tot) * 100, v, CROP_COLORS[i % CROP_COLORS.length])).join("") : '<p class="muted">No data</p>';

  const defs = [...analytics.paramAverages].filter((p) => p.deficientPct > 0).sort((a, b2) => b2.deficientPct - a.deficientPct).slice(0, 5);
  const defBars = defs.length ? defs.map((p) => bar(disp(p.key), p.deficientPct, p.deficientPct + "%", C.bad)).join("") : '<p class="muted">No deficiencies flagged</p>';

  const recent = scans.slice(0, 6).map((s) => `<tr class="click" data-id="${s.id}">
    <td>${fmtDate(s.capturedAt)}</td><td>${esc(s.crop) || "—"}</td><td>${esc(s.plot) || "—"}</td><td>${dot(s.score)}</td></tr>`).join("");

  $("view-overview").innerHTML = `
    <div class="kpis">${kpis}</div>
    <div class="cards">
      <div class="card"><h2>Soil health distribution</h2><div class="bars">${dist}</div></div>
      <div class="card"><h2>Scans by crop</h2><div class="bars">${cropBars}</div></div>
      <div class="card"><h2>Most common deficiencies <span class="muted">· share of scans</span></h2><div class="bars">${defBars}</div></div>
      <div class="card"><h2>Recent scans</h2><div class="tablewrap"><table><thead><tr><th>Date</th><th>Crop</th><th>Plot</th><th>Score</th></tr></thead><tbody>${recent || ""}</tbody></table></div>${scans.length ? "" : '<p class="empty">No scans yet.</p>'}</div>
    </div>`;
  wireScanClicks("view-overview");
}

// ---------- scans ----------
// ── G10 — the scan review workspace ────────────────────────────────────────
//
// This is the advisory team's daily job, and it used to be a list with a back
// button. The queue defaults to `unreviewed` because that is the actual task:
// everything nobody has looked at yet.
//
// Why review exists at all: fleet.js folds every scan into the REGIONAL
// BASELINES, and those baselines are what the next grower's reading is judged
// against. A drifting sensor or a probe that never touched soil silently
// becomes "normal for this region". Excluding a scan is the one action here
// with teeth — fleet.js honours it — which is why it is admin-only server-side.

const REVIEW_TONES = { unreviewed: "", accepted: "good", flagged: "low", excluded: "bad" };

const reviewPill = (r) => {
  const st = (r && r.state) || "unreviewed";
  const c = { unreviewed: C.muted, accepted: C.good, flagged: C.low, excluded: C.bad }[st] || C.muted;
  return `<span class="pill" style="background:${c}22;color:${c}" title="${esc((r && r.note) || "")}">${st}</span>`;
};

/** Apply a review decision, asking for a reason where one is required. */
async function reviewScan(id, state) {
  let note = null;
  if (state === "flagged" || state === "excluded") {
    // The server refuses these without a reason, so ask for it here rather
    // than letting the request bounce.
    note = await UI.prompt(
      state === "excluded"
        ? "Why should this scan be kept out of the regional baselines?"
        : "What looks wrong with this scan?",
      {
        title: state === "excluded" ? "Exclude from fleet learning" : "Flag this scan",
        multiline: true, required: true,
        placeholder: state === "excluded" ? "e.g. probe never made soil contact" : "e.g. nitrogen reading implausible for this plot",
        confirmLabel: state === "excluded" ? "Exclude" : "Flag",
      });
    if (note == null) return false;
  }
  try {
    const r = await fetch(withOrg(`/api/v1/scans/${encodeURIComponent(id)}/review`), {
      method: "POST",
      headers: { "content-type": "application/json", ...authHeaders() },
      body: JSON.stringify({ state, note }),
    });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) { UI.toast(body.message || `Could not save the review (HTTP ${r.status}).`, "bad"); return false; }
    UI.toast(
      body.retrained
        ? `Marked ${state}. The fleet baselines are being retrained without it.`
        : `Marked ${state}.`,
      "good");
    return true;
  } catch (e) { UI.toast(e.message, "bad"); return false; }
}

/** Move the keyboard cursor and keep the highlighted row in view. */
function moveCursor(delta) {
  if (!scanRows.length) return;
  scanCursor = Math.max(0, Math.min(scanRows.length - 1, scanCursor + delta));
  paintCursor();
}
function paintCursor() {
  const trs = document.querySelectorAll("#view-scans tbody tr");
  trs.forEach((tr, i) => {
    const on = i === scanCursor;
    tr.style.background = on ? "var(--cream-muted)" : "";
    tr.style.boxShadow = on ? "inset 3px 0 0 var(--sage)" : "";
    if (on) tr.scrollIntoView({ block: "nearest" });
  });
}

// One listener for the life of the page. It does nothing unless the scans view
// is showing and focus is not in a field — otherwise typing "a" in the org
// filter would accept a scan.
// ─────────────────────────── command palette (G18) ───────────────────────
//
// This portal had no text search of any kind: reaching one scan meant reading down
// the table, and growers and devices had chips and nothing else.
//
// The palette itself is shared/ui/palette.js (I28 moved it there so the sales
// portal could have the same box over its own nouns). What stays here is the only
// part that is actually this portal's: what there is to find, and where each thing
// goes. `scans/<id>` is the only detail route this portal has (R09), so a scan
// opens properly; growers, devices and orgs have no detail view — G13, the device
// timeline, is not built — so those land on the row and focus it.
UI.lazyPalette("/shared/palette.js", {
  buttonId: "palette-open",
  placeholder: "Serial, grower, crop, plot or view…",
  load: async () => {
    const [scans, growers, devices, orgs] = await Promise.all([
      api("/api/v1/scans").catch(() => []),
      api("/api/v1/growers").catch(() => []),
      api("/api/v1/devices").catch(() => []),
      api("/api/v1/orgs").catch(() => []),
    ]);
    const items = [];
    // `terms: v` because the id and the label differ — the "devices" view is
    // titled "Fleet", so searching the word a URL uses found nothing without it.
    for (const v of views) {
      items.push({ kind: "view", label: titles[v] || v, hint: "view", terms: v, go: () => ROUTE.go(v) });
    }
    for (const s of scans) {
      items.push({
        kind: "scan",
        label: `${s.crop || "scan"}${s.plot ? ` · ${s.plot}` : ""}`,
        hint: `${s.deviceSerial || "no device"} · ${fmtDate(s.capturedAt)}`,
        terms: [s.id, s.deviceSerial, s.crop, s.plot].filter(Boolean).join(" "),
        go: () => ROUTE.go(`scans/${encodeURIComponent(s.id)}`),
      });
    }
    for (const g of growers) {
      items.push({ kind: "grower", label: g.name || g.email, hint: g.email,
        terms: `${g.name || ""} ${g.email}`,
        go: () => { ROUTE.go("growers"); UI.flashRow("#view-growers", g.email); } });
    }
    for (const d of devices) {
      items.push({ kind: "device", label: d.serial, hint: `${d.scans} scan(s)`, terms: d.serial,
        go: () => { ROUTE.go("devices"); UI.flashRow("#view-devices", d.serial); } });
    }
    for (const o of orgs) {
      items.push({ kind: "org", label: o.name || o.slug, hint: "scope every view to this org",
        terms: `${o.name || ""} ${o.slug || ""}`,
        go: () => {
          const sel = $("org-filter");
          if (sel) { sel.value = o.slug; sel.dispatchEvent(new Event("change")); }
        } });
    }
    return items;
  },
});

document.addEventListener("keydown", async (e) => {
  if ($("view-scans").hidden) return;
  if (document.querySelector(".k-backdrop")) return;           // a dialog owns the keyboard
  const t = e.target;
  if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (!scanRows.length) return;

  const current = scanRows[scanCursor];
  const key = e.key.toLowerCase();
  if (key === "j" || e.key === "ArrowDown") { e.preventDefault(); moveCursor(1); }
  else if (key === "k" || e.key === "ArrowUp") { e.preventDefault(); moveCursor(-1); }
  else if (e.key === "Enter" && current) { e.preventDefault(); ROUTE.go(`scans/${encodeURIComponent(current.id)}`); }
  else if (key === "a" && current) { e.preventDefault(); if (await reviewScan(current.id, "accepted")) renderScans(); }
  else if (key === "f" && current) { e.preventDefault(); if (await reviewScan(current.id, "flagged")) renderScans(); }
  else if (key === "x" && current) { e.preventDefault(); if (await reviewScan(current.id, "excluded")) renderScans(); }
});

/**
 * G11 — saved views, per staff member, on the server rather than in
 * localStorage: the team shares laptops in the office and works from phones in
 * the field, and a view that exists only on the machine that made it is not
 * saved. The server keys them by session identity — nothing here says whose.
 */
async function loadSavedViews() {
  try {
    const r = await api("/api/v1/staff/views");
    savedViews = Array.isArray(r.views) ? r.views : [];
  } catch { savedViews = []; }   // a portal that cannot list views still works
}

async function persistViews(next) {
  const r = await api("/api/v1/staff/views", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ views: next }),
  });
  // The server normalises and drops malformed entries, so its answer wins.
  savedViews = Array.isArray(r.views) ? r.views : next;
}

/** The chip's title, so a name like "Mine" still says what it will do. */
function describeView(v) {
  const q = v.query || {};
  const bits = [];
  if (q.review) bits.push(q.review);
  if (q.crop) bits.push(q.crop);
  if (q.device) bits.push(q.device);
  if (q.from || q.to) bits.push(`${q.from || "any"} to ${q.to || "any"}`);
  return bits.length ? bits.join(" \u00b7 ") : "no filters";
}

async function saveCurrentView() {
  const name = await UI.prompt("Name this view", { title: "Save view", required: true });
  if (name == null) return;                       // cancelled, not empty
  const query = {};
  for (const [k, v] of Object.entries(scanQuery())) if (v) query[k] = v;
  // Same name replaces: three "Wheat" chips doing different things is worse.
  const next = savedViews.filter((v) => v.name.toLowerCase() !== name.trim().toLowerCase());
  next.push({ name: name.trim(), view: "scans", query });
  try {
    await persistViews(next);
    UI.toast(`Saved "${name.trim()}".`, "good");
    renderScans();
  } catch (e) { UI.toast(e.message || "Could not save the view.", "bad"); }
}

async function renderScans() {
  // G11 — crop, device and dates filter server-side now, next to review. Crop
  // was applied here on the rows the client held; the endpoint had accepted
  // ?crop= since G10 and nothing called it.
  const [scans, stats] = await Promise.all([
    api("/api/v1/scans?" + scanParams()), api("/api/v1/stats"),
  ]);
  const allScans = await api("/api/v1/scans?" + scanParams("review"));
  const counts = { unreviewed: 0, accepted: 0, flagged: 0, excluded: 0 };
  allScans.forEach((s) => { counts[(s.review && s.review.state) || "unreviewed"]++; });

  const crops = Object.keys(stats.byCrop || {});
  // Options from the scans in scope, not the whole fleet: a device with
  // nothing to review is not a filter worth offering.
  const devices = [...new Set(allScans.map((s) => s.deviceSerial).filter(Boolean))].sort();
  if (deviceFilter && !devices.includes(deviceFilter)) devices.push(deviceFilter);
  scanRows = scans;
  scanCursor = Math.min(scanCursor, Math.max(0, scanRows.length - 1));

  const stateChips = [["unreviewed", "To review"], ["accepted", "Accepted"], ["flagged", "Flagged"], ["excluded", "Excluded"], ["", "All"]]
    .map(([v, label]) => `<span class="chip ${reviewFilter === v ? "on" : ""}" data-review="${v}">${label}${v ? ` (${counts[v]})` : ""}</span>`).join("");
  const cropChips = ['<span class="chip ' + (scanFilter ? "" : "on") + '" data-crop="">All crops</span>']
    .concat(crops.map((c) => `<span class="chip ${scanFilter === c ? "on" : ""}" data-crop="${esc(c)}">${esc(c)}</span>`)).join("");

  // R06 — data-label on every cell so the shared card-stack CSS can label the
  // stacked rows below 40rem. This table is built from innerHTML rather than
  // UI.dataTable, so it opts in by hand; the styling is the same.
  const rows = scanRows.map((s) => `<tr class="click" data-id="${s.id}">
    <td data-label="Date">${fmtDate(s.capturedAt)}</td><td data-label="Crop">${esc(s.crop) || "—"}</td><td data-label="Plot">${esc(s.plot) || "—"}</td><td data-label="Device">${esc(s.deviceSerial) || "—"}</td>
    <td data-label="Summary">${esc(s.headline)}</td><td data-label="Score">${dot(s.score)}</td><td data-label="Review">${reviewPill(s.review)}</td>
    <td class="rev-actions" data-label="Actions">
      <button class="btn ghost small" data-act="accepted" data-id="${s.id}" title="Accept (a)">✓</button>
      <button class="btn ghost small" data-act="flagged" data-id="${s.id}" title="Flag (f)">⚑</button>
      <button class="btn ghost small" data-act="excluded" data-id="${s.id}" title="Exclude from fleet learning (x)">⊘</button>
    </td></tr>`).join("");

  const empty = reviewFilter === "unreviewed"
    ? "Nothing left to review. Every scan has been looked at."
    : "No scans match this filter.";

  const anyFilter = [...scanParams("review").keys()].length > 0 || reviewFilter !== "unreviewed";
  const viewChips = savedViews.map((v, i) =>
    `<span class="chip" data-view-i="${i}" title="${esc(describeView(v))}">${esc(v.name)}
       <button class="linkish" data-view-del="${i}" title="Forget this view" aria-label="Forget ${esc(v.name)}">\u00d7</button></span>`).join("");

  $("view-scans").innerHTML = `
    <div class="filters">${stateChips}</div>
    <div class="filters">${cropChips}
      <button class="btn ghost small" id="scan-export" ${scanRows.length ? "" : "disabled"}
        title="Download the ${scanRows.length} scan(s) shown, with the current filters applied">Export CSV</button>
    </div>
    <div class="filters">
      <label class="filterfield">Device
        <select id="f-device"><option value="">Any device</option>
          ${devices.map((d) => `<option value="${esc(d)}" ${deviceFilter === d ? "selected" : ""}>${esc(d)}</option>`).join("")}
        </select></label>
      <label class="filterfield">From <input type="date" id="f-from" value="${esc(fromFilter)}"></label>
      <label class="filterfield">To <input type="date" id="f-to" value="${esc(toFilter)}"></label>
      ${anyFilter ? `<button class="btn ghost small" id="f-clear">Clear filters</button>` : ""}
    </div>
    <div class="filters" id="saved-views">
      ${viewChips || '<span class="muted small">No saved views yet.</span>'}
      <button class="btn ghost small" id="view-save">Save this view</button>
    </div>
    <div class="card wide">
      <div class="tablewrap k-table k-stack"><table>
        <thead><tr><th>Date</th><th>Crop</th><th>Plot</th><th>Device</th><th>Summary</th><th>Score</th><th>Review</th><th></th></tr></thead>
        <tbody>${rows}</tbody></table></div>
      ${scanRows.length ? "" : `<p class="empty">${empty}</p>`}
      <p class="muted small" style="margin-top:10px">
        <strong>j</strong>/<strong>k</strong> move · <strong>Enter</strong> open ·
        <strong>a</strong> accept · <strong>f</strong> flag · <strong>x</strong> exclude.
        Excluding keeps a scan out of the regional baselines other growers are compared against — admin only.
      </p>
    </div>`;

  // G17 — export what the reviewer is actually looking at.
  //
  // This screen is innerHTML rather than UI.dataTable (see the row template
  // above) and G17's export lives INSIDE dataTable, so it never reached the one
  // list people work from all day. The header button is no substitute: it calls
  // /api/v1/export/scans.csv, which reads neither chip — measured on a running
  // instance with 8 scans, 4 wheat, filtering to wheat exported all 8, silently.
  //
  // `scanRows` is the filtered set (review chip server-side via the query above,
  // crop chip client-side), so this is exactly the rows on screen. UI.toCsv
  // rather than a local join because it carries the formula-injection guard: a
  // crop or plot beginning = + - @ is executed on open by Excel and Sheets, and
  // quoting does not stop it.
  const exportBtn = $("scan-export");
  if (exportBtn) exportBtn.addEventListener("click", () => {
    UI.downloadCsv(
      `phytospex-scans-${new Date().toISOString().slice(0, 10)}.csv`,
      UI.toCsv(
        ["Date", "Crop", "Plot", "Device", "Summary", "Score", "Review"],
        scanRows.map((s) => [
          fmtDate(s.capturedAt), s.crop || "", s.plot || "", s.deviceSerial || "",
          s.headline || "", s.score == null ? "" : s.score,
          (s.review && s.review.state) || "unreviewed",
        ]),
      ),
    );
  });

  // G11 — every control writes the URL and nothing else, so a chip, a shared
  // link, a saved view and the Back button all take one path into this view.
  document.querySelectorAll("#view-scans .chip[data-crop]").forEach((c) =>
    c.addEventListener("click", () => { scanFilter = c.dataset.crop || null; applyScanFilters(); }));
  document.querySelectorAll("#view-scans .chip[data-review]").forEach((c) =>
    c.addEventListener("click", () => { reviewFilter = c.dataset.review; applyScanFilters(); }));
  $("f-device").addEventListener("change", (e) => { deviceFilter = e.target.value; applyScanFilters(); });
  $("f-from").addEventListener("change", (e) => { fromFilter = e.target.value; applyScanFilters(); });
  $("f-to").addEventListener("change", (e) => { toFilter = e.target.value; applyScanFilters(); });
  const clear = $("f-clear");
  if (clear) clear.addEventListener("click", () => {
    scanFilter = null; reviewFilter = "unreviewed"; deviceFilter = ""; fromFilter = ""; toFilter = "";
    applyScanFilters();
  });

  $("view-save").addEventListener("click", saveCurrentView);
  document.querySelectorAll("#saved-views .chip[data-view-i]").forEach((c) =>
    c.addEventListener("click", (ev) => {
      if (ev.target.dataset.viewDel !== undefined) return;   // the × is its own action
      const v = savedViews[Number(c.dataset.viewI)];
      if (v) ROUTE.go(v.view, { query: v.query, replace: true });
    }));
  document.querySelectorAll("#saved-views [data-view-del]").forEach((b) =>
    b.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      const i = Number(b.dataset.viewDel);
      const v = savedViews[i];
      if (!v) return;
      if (!(await UI.confirm(`Forget the saved view "${v.name}"?`, { confirmLabel: "Forget" }))) return;
      await persistViews(savedViews.filter((_, n) => n !== i));
      renderScans();
    }));
  document.querySelectorAll("#view-scans .rev-actions button").forEach((b) =>
    b.addEventListener("click", async (ev) => {
      ev.stopPropagation();                       // do not also open the detail
      if (await reviewScan(b.dataset.id, b.dataset.act)) renderScans();
    }));
  wireScanClicks("view-scans");
  paintCursor();
}

async function showScanDetail(id) {
  const s = await api("/api/v1/scans/" + id);
  // G14 — how the advice this scan carries stands against the corpus TODAY.
  // Soft-failed: a review panel that cannot load must not take the scan with it.
  const adv = await api("/api/v1/advisory/review/" + id).catch(() => null);
  const params = (s.parameters || []).map((p) => `<div class="row"><span class="lbl">${disp(p.key)}</span>
    <span>${num(p.value)} ${esc(p.unit)} <span class="pill" style="background:${levelColor(p.level)}22;color:${levelColor(p.level)}">${esc(p.level)}</span></span></div>`).join("");
  const recs = (s.recommendations || []).map((r) => `<div class="rec"><div class="t">${esc(r.title)}</div>${r.dose ? `<div class="d">${esc(r.dose)}</div>` : ""}<div class="r">${esc(r.reason)}</div></div>`).join("");
  // Only the items that need a second look are listed, each naming the source
  // its verdict rests on. A verdict without provenance is just an assertion.
  const flagged = adv ? adv.items.filter((i) => i.needsAttention) : [];
  const advice = !adv ? "" : `<div class="sectionhead">Advice against today's sources</div>
    <div class="row"><span class="lbl">Corpus</span><span>${esc(adv.corpusVersion)}${
      adv.corpusMoved === null ? ' <span class="muted">· version at issue not recorded</span>' : adv.corpusMoved ? ' <span class="muted">· moved since issue</span>' : ""}</span></div>
    ${flagged.length ? flagged.map((i) => `<div class="rec"><div class="t">${esc(i.input || i.product)} — ${esc(i.status.replace(/_/g, " "))}</div>${
      i.note ? `<div class="r">${esc(i.note)}</div>` : ""}${
      i.citations.length ? `<div class="r muted">Source: ${i.citations.map((c) => esc(c.id)).join(", ")}</div>` : ""}</div>`).join("")
      : '<p class="muted">Every dose still sits inside the envelopes as they stand today.</p>'}`;
  const spectrum = s.spectrum && s.spectrum.channels ? `<div class="sectionhead">Spectrum</div><div class="spectrum">${
    s.spectrum.channels.map((c) => `<div><div class="bar" style="height:${Math.round((c.reflectance || 0) * 80)}px;background:${wavelengthColor(c.nm)}"></div><div class="lbl">${c.nm}</div></div>`).join("")}</div>` : "";
  const leaf = (s.leafFindings || []).length ? `<div class="sectionhead">Leaf check (AI)</div>${s.leafFindings.map((f) => `<div class="r" style="padding:4px 0">${esc(f)}</div>`).join("")}` : "";
  const loc = s.lat != null && s.lon != null ? `<div class="row"><span class="lbl">Location</span><a href="https://maps.google.com/?q=${s.lat},${s.lon}" target="_blank" rel="noopener">${s.lat.toFixed(3)}, ${s.lon.toFixed(3)} ↗</a></div>` : "";
  $("view-scans").innerHTML = `
    <span class="back" id="back">← Back to scans</span>
    <div class="detailgrid">
      <div class="card"><h2>${esc(s.headline) || "Soil result"}</h2>
        <div class="row"><span class="lbl">Captured</span><span>${fmtDate(s.capturedAt)}</span></div>
        <div class="row"><span class="lbl">Crop / plot</span><span>${esc(s.crop) || "—"}${s.plot ? " · " + esc(s.plot) : ""}</span></div>
        <div class="row"><span class="lbl">Device</span><span>${esc(s.deviceSerial) || "—"}</span></div>
        ${loc}
        <div class="sectionhead">Soil readings</div>${params || '<p class="muted">—</p>'}${spectrum}</div>
      <div class="card"><h2>Score ${dot(s.score)}</h2>
        ${advice}
        <div class="sectionhead">Review</div>
        <div class="row"><span class="lbl">State</span><span>${reviewPill(s.review)}</span></div>
        ${s.review && s.review.by ? `<div class="row"><span class="lbl">By</span><span>${esc(s.review.by)} · ${fmtDay(s.review.at)}</span></div>` : ""}
        ${s.review && s.review.note ? `<div class="rec"><div class="r">${esc(s.review.note)}</div></div>` : ""}
        <div class="row" style="border:0;gap:8px">
          <button class="btn ghost small" id="rev-accept">Accept</button>
          <button class="btn ghost small" id="rev-flag">Flag</button>
          <button class="btn ghost small danger" id="rev-exclude">Exclude</button>
        </div>
        <div class="sectionhead">Recommendations</div>${recs || '<p class="muted">—</p>'}${leaf}</div>
    </div>`;
  $("back").addEventListener("click", () => ROUTE.go("scans"));
  // G10 — the same three decisions available from the queue, for when the
  // reviewer has opened the reading to judge it properly.
  for (const [id, state] of [["rev-accept", "accepted"], ["rev-flag", "flagged"], ["rev-exclude", "excluded"]]) {
    const b = $(id);
    if (b) b.addEventListener("click", async () => { if (await reviewScan(s.id, state)) showScanDetail(s.id); });
  }
}
function wireScanClicks(viewId) {
  document.querySelectorAll("#" + viewId + " tr.click").forEach((tr) => tr.addEventListener("click", () => ROUTE.go(`scans/${encodeURIComponent(tr.dataset.id)}`)));
}

// ---------- growers ----------
async function renderGrowers() {
  const g = await api("/api/v1/growers");
  // G18 — the palette lands on a row, so a row needs an identity. tabindex="-1"
  // makes it focusable programmatically without adding it to the tab order.
  // G15 — `data-key` falls back to the id. An imported roster entry has no email
  // by design, and G18's palette lands on a row by this key: leaving it empty
  // would give every imported grower the same one and send the palette to
  // whichever matched first.
  const rows = g.map((u) => `<tr data-key="${esc(u.email || u.id)}" tabindex="-1">
    <td>${esc(u.name) || "—"}</td>
    <td>${esc(u.email) || `<span class="muted">—</span>`}</td>
    <td>${esc(u.phone) || "—"}</td>
    <td>${u.registered ? '<span class="tag good">Registered</span>' : '<span class="tag">Roster</span>'}</td>
    <td>${fmtDay(u.createdAt)}</td>
    <td>${u.scanCount}</td><td>${u.lastScanAt ? fmtDate(u.lastScanAt) : "—"}</td>
    <td>${u.lastScore != null ? dot(u.lastScore) : "—"}</td></tr>`).join("");
  const roster = g.filter((u) => !u.registered).length;
  $("view-growers").innerHTML = `<div class="card wide">
    <div class="filters" style="justify-content:space-between">
      <h2 style="margin:0">Growers <span class="muted">· ${g.length}${roster ? ` · ${roster} not yet registered` : ""}</span></h2>
      <button class="btn ghost small" id="growers-import">Import from CSV</button>
    </div>
    <div class="tablewrap"><table><thead><tr><th>Name</th><th>Email</th><th>Phone</th><th>Status</th><th>Added</th><th>Scans</th><th>Last scan</th><th>Last score</th></tr></thead>
    <tbody>${rows}</tbody></table></div>${g.length ? "" : '<p class="empty">No growers yet. Import a list, or wait for the first sign-up.</p>'}</div>`;
  $("growers-import").addEventListener("click", () => ROUTE.go("growers/import"));
}

// ---------- devices / fleet ----------
// G05 — this screen was a flat serial/scans/last-seen table while /api/v1/ops
// already knew every device's status, org and staleness. One derivation now
// (fleet.deviceRollup), so the screen called Fleet is no longer the poorer of
// the two views of the same units. Cadence and the deficiency leader are on the
// drill-down, where there is room to say what they mean.
//
// `status` is SCAN-SYNC RECENCY and the heading says so: the device's battery
// and calibration state go to the phone over its local API and never reach the
// portal. Calling a silent unit "unhealthy" would be a guess about hardware
// drawn from an observation about network.
const DEV_TONE = { active: "good", idle: "warn", stale: "bad" };
let deviceStatusFilter = "";

async function renderDevices() {
  const d = await api("/api/v1/devices");
  const counts = { total: d.length, active: 0, idle: 0, stale: 0 };
  d.forEach((x) => counts[x.status]++);
  if (deviceStatusFilter && !counts[deviceStatusFilter]) deviceStatusFilter = "";
  const shown = deviceStatusFilter ? d.filter((x) => x.status === deviceStatusFilter) : d;

  const chips = [["", "All units", counts.total], ["active", "Active", counts.active], ["idle", "Idle", counts.idle], ["stale", "Stale", counts.stale]]
    .map(([k, label, n]) => `<button type="button" class="chip ${deviceStatusFilter === k ? "on" : ""}" data-status="${k}" aria-pressed="${deviceStatusFilter === k}">${label} <strong>${n}</strong></button>`).join(" ");

  $("view-devices").innerHTML = `<div class="card wide">
    <h2>Device fleet <span class="muted">· ${counts.total} units · active &lt; 24h · idle &lt; 7d · stale after that, measured on last sync</span></h2>
    <div class="filters" role="group" aria-label="Filter by sync status">${chips}</div>
    <div id="dev-table"></div></div>`;

  const tbl = UI.table(
    [{ label: "Name" }, { label: "Serial" }, { label: "Where" }, { label: "Sync status" }, { label: "Last seen" },
     { label: "Scans", num: true }, { label: "Avg score", num: true }, { label: "30d trend", num: true }, { label: "Crops" }],
    shown.map((x) => [
      // Name first. A serial answers "which unit"; a name answers "whose field",
      // and that is the question somebody opening this screen actually has.
      x.name || { text: "—", value: "zzz" },
      x.serial,
      // Where it WORKS, not where it was sold: the modal geo cell of its own
      // located scans. Blank when none of them carried a position.
      x.region
        ? { text: `${x.region.lat.toFixed(2)}, ${x.region.lon.toFixed(2)}`, value: x.region.cell, title: `${x.region.scans} of ${x.region.located} located scans in this cell` }
        : { text: "—", value: "" },
      { node: UI.tag(x.status, DEV_TONE[x.status]), text: x.status, value: x.status },
      { text: x.lastSeenAgo, value: x.lastSeen },
      x.scans,
      x.avgScore == null ? { text: "—", value: -1 } : x.avgScore,
      x.trend == null
        ? { text: "—", value: -999 }
        : { node: UI.tag((x.trend.delta >= 0 ? "+" : "") + x.trend.delta, x.trend.delta >= 0 ? "good" : "bad"), text: String(x.trend.delta), value: x.trend.delta },
      x.crops.join(", ") || "—",
    ]),
    {
      rowKeys: shown.map((x) => x.serial), // the palette flashes a row by serial
      exportName: "fleet",
      empty: counts.total
        ? { title: "No units with that status", message: "Every device you can see is in another state — clear the filter to list them all." }
        : { title: "No devices have synced yet", message: "A device appears here the first time a scan carrying its serial reaches the portal." },
    },
  );
  $("dev-table").append(tbl);

  $("view-devices").querySelectorAll(".filters button").forEach((b) =>
    b.addEventListener("click", () =>
      ROUTE.go("devices", { query: b.dataset.status ? { status: b.dataset.status } : {}, replace: true })));
  tbl.querySelectorAll("tbody tr").forEach((tr) => {
    if (!tr.dataset.key) return;
    tr.classList.add("click");
    tr.addEventListener("click", () => ROUTE.go(`devices/${encodeURIComponent(tr.dataset.key)}`));
  });
}

// ---------- team (admin only) ----------
// ---------- go ----------
boot();
