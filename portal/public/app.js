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
function startApp() {
  $("login").hidden = true;
  $("app").hidden = false;
  const org = staffMe && staffMe.orgName ? ` · ${staffMe.orgName}` : "";
  $("staff-name").textContent = staffMe ? `${staffMe.name} · ${staffMe.role}${org}` : "";
  $("nav-team").hidden = !(staffMe && (staffMe.role === "admin" || staffMe.role === "superadmin"));
  setupOrgFilter();
  if (!started) { wireApp(); started = true; }
  if (!ROUTE) ROUTE = UI.router(onRoute);
  ROUTE.start();
  if (!ticker) ticker = setInterval(autoRefresh, 15000);
}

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
  render(view);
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
  LOGIN_STAGES.forEach((x) => { $(`login-step-${x}`).hidden = x !== s; });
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
  if (r.ok && j.staff && j.staff.mustChangePassword) {
    setStage("changepw");
    $("login-pw-current").focus();
    return;
  }
  localStorage.setItem(TOKEN_KEY, token);
  staffMe = j.staff || staffMe;
  setStage("password");
  startApp();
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
      await afterMfa();
      return;
    }

    if (loginStage === "verify") {
      const code = $("login-verify-code").value.trim();
      // A recovery code is xxxx-xxxx; a TOTP code is six digits.
      const url = /^\d{6}$/.test(code) ? "/api/v1/staff/totp/verify" : "/api/v1/staff/totp/recovery";
      const r = await postJson(url, { code }, token);
      if (!r.ok) return fail(r.body.message);
      $("login-verify-code").value = "";
      await afterMfa();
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
      await afterMfa();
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

// ---------- nav ----------
const views = ["overview", "scans", "growers", "devices", "analytics", "fleetlearning", "ops", "team"];
const titles = { overview: "Overview", scans: "Scans", growers: "Growers", devices: "Fleet", analytics: "Analytics", fleetlearning: "Fleet learning", ops: "Ops", team: "Team" };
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
function onRoute({ view, id }) {
  const target = views.includes(view) ? view : "overview";
  if (target !== view) return ROUTE.go(target, { replace: true });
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
    else if (view === "analytics") await renderAnalytics();
    else if (view === "fleetlearning") await renderFleetLearning();
    else if (view === "ops") await renderOps();
    else if (view === "team") await renderTeam();
  } catch (e) { /* unauthorized handled in api(); other errors = server starting */ }
}

// Wire one-time listeners once the panel is live.
function wireApp() {
  document.querySelectorAll("#nav button").forEach((a) => a.addEventListener("click", () => ROUTE.go(a.dataset.view)));
  const pal = $("palette-open");
  if (pal) pal.addEventListener("click", openPalette);
  $("refresh").addEventListener("click", () => { const a = document.querySelector("#nav button.active"); if (a) render(a.dataset.view); });
  $("logout").addEventListener("click", logout);
  $("export-csv").addEventListener("click", exportCsv);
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
// WHAT IT CAN JUMP TO is limited by the product, not the palette. `scans/<id>` is
// the only detail route here (R09), so a scan opens properly. Growers, devices and
// orgs have no detail view — G13, the device timeline, is not built — so the
// palette opens the owning view, scrolls the row into sight and focuses it. Those
// become real links when the detail views exist.
let paletteIndex = null;
let paletteFetchedAt = 0;

async function paletteData() {
  // Rebuilt at most twice a minute: it is opened far more often than the data
  // changes, and four requests per open is worse than half a minute of stale.
  if (paletteIndex && Date.now() - paletteFetchedAt < 30000) return paletteIndex;
  const [scans, growers, devices, orgs] = await Promise.all([
    api("/api/v1/scans").catch(() => []),
    api("/api/v1/growers").catch(() => []),
    api("/api/v1/devices").catch(() => []),
    api("/api/v1/orgs").catch(() => []),
  ]);
  const items = [];
  // `terms: v` because the id and the label differ — the "devices" view is titled
  // "Fleet", so searching the word a URL uses found nothing until this was here.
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
      terms: `${g.name || ""} ${g.email}`, go: () => flashRow("growers", g.email) });
  }
  for (const d of devices) {
    items.push({ kind: "device", label: d.serial, hint: `${d.scans} scan(s)`,
      terms: d.serial, go: () => flashRow("devices", d.serial) });
  }
  for (const o of orgs) {
    items.push({ kind: "org", label: o.name || o.slug, hint: "scope every view to this org",
      terms: `${o.name || ""} ${o.slug || ""}`,
      go: () => {
        const sel = $("org-filter");
        if (sel) { sel.value = o.slug; sel.dispatchEvent(new Event("change")); }
      } });
  }
  paletteIndex = items;
  paletteFetchedAt = Date.now();
  return items;
}

/** Open a view, then put the named row in front of the user. */
async function flashRow(view, key) {
  ROUTE.go(view);
  // The view renders async; wait for the row rather than guess a delay.
  for (let i = 0; i < 40; i++) {
    const row = document.querySelector(`#view-${view} tr[data-key="${CSS.escape(key)}"]`);
    if (row) {
      row.scrollIntoView({ block: "center", behavior: "auto" });
      row.classList.add("flash");
      // Focus announces the row to a screen reader; a colour flash does not.
      row.focus({ preventScroll: true });
      setTimeout(() => row.classList.remove("flash"), 1600);
      return;
    }
    await new Promise((r) => setTimeout(r, 50));
  }
}

function scoreMatch(item, q) {
  const hay = `${item.label} ${item.hint || ""} ${item.terms || ""}`.toLowerCase();
  const i = hay.indexOf(q);
  if (i < 0) return -1;
  // Exact then prefix: a full serial typed out wants that serial, not the twenty
  // scans mentioning it.
  if ((item.terms || item.label).toLowerCase() === q) return 0;
  return i === 0 ? 1 : 2 + Math.min(i, 40);
}

// UI.el, not a bare el(): unlike the other two portals this one has no el()
// helper — it builds with innerHTML — so the kit's must be named.
async function openPalette() {
  if (document.querySelector(".k-backdrop")) return;   // one dialog at a time
  const items = await paletteData();

  await UI.modal({
    title: "Go to",
    size: "34rem",
    body: ({ close }) => {
      const wrap = UI.el("div", { className: "palette" });
      const input = UI.el("input", { type: "search", className: "palette-input", placeholder: "Serial, grower, crop, plot or view…" });
      input.setAttribute("aria-label", "Search scans, growers, devices and views");
      const list = UI.el("ul", { className: "palette-list" });
      list.setAttribute("role", "listbox");
      const empty = UI.el("p", { className: "muted small", textContent: "Type to search. ↑ ↓ to move, Enter to open." });
      wrap.append(input, list, empty);

      let shown = [];
      let cursor = 0;

      const paint = () => {
        list.innerHTML = "";
        shown.forEach((it, i) => {
          const li = UI.el("li", { className: `palette-item${i === cursor ? " on" : ""}` });
          li.setAttribute("role", "option");
          li.setAttribute("aria-selected", String(i === cursor));
          li.append(UI.el("span", { className: "palette-kind", textContent: it.kind }));
          li.append(UI.el("span", { className: "palette-label", textContent: it.label }));
          if (it.hint) li.append(UI.el("span", { className: "palette-hint muted small", textContent: it.hint }));
          li.onclick = () => { close(null); it.go(); };
          list.append(li);
        });
        empty.hidden = shown.length > 0;
      };

      const search = () => {
        const q = input.value.trim().toLowerCase();
        shown = !q ? [] : items
          .map((it) => ({ it, s: scoreMatch(it, q) }))
          .filter((x) => x.s >= 0)
          .sort((a, b) => a.s - b.s)
          .slice(0, 20)
          .map((x) => x.it);
        cursor = 0;
        paint();
      };

      input.oninput = search;
      input.onkeydown = (ev) => {
        if (ev.key === "ArrowDown") { ev.preventDefault(); cursor = Math.min(cursor + 1, shown.length - 1); paint(); }
        else if (ev.key === "ArrowUp") { ev.preventDefault(); cursor = Math.max(cursor - 1, 0); paint(); }
        else if (ev.key === "Enter" && shown[cursor]) {
          ev.preventDefault();
          const chosen = shown[cursor];
          close(null);
          chosen.go();
        }
      };
      setTimeout(() => input.focus(), 0);
      return wrap;
    },
    actions: [],
  });
}

// ⌘K / Ctrl+K, deliberately OUTSIDE the scans-only handler below: the palette is
// how you leave a view, so it cannot be scoped to one. It fires inside a text box
// too, which is the convention every editor already teaches.
document.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    openPalette();
  }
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

async function renderScans() {
  const q = reviewFilter ? `?review=${encodeURIComponent(reviewFilter)}` : "";
  const [scans, stats] = await Promise.all([api("/api/v1/scans" + q), api("/api/v1/stats")]);
  // Counts come from the unfiltered set so the queue can show how much is left.
  const allScans = reviewFilter ? await api("/api/v1/scans") : scans;
  const counts = { unreviewed: 0, accepted: 0, flagged: 0, excluded: 0 };
  allScans.forEach((s) => { counts[(s.review && s.review.state) || "unreviewed"]++; });

  const crops = Object.keys(stats.byCrop || {});
  scanRows = scans.filter((s) => !scanFilter || s.crop === scanFilter);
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

  $("view-scans").innerHTML = `
    <div class="filters">${stateChips}</div>
    <div class="filters">${cropChips}</div>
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

  document.querySelectorAll("#view-scans .chip[data-crop]").forEach((c) =>
    c.addEventListener("click", () => { scanFilter = c.dataset.crop || null; scanCursor = 0; renderScans(); }));
  document.querySelectorAll("#view-scans .chip[data-review]").forEach((c) =>
    c.addEventListener("click", () => { reviewFilter = c.dataset.review; scanCursor = 0; renderScans(); }));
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
  const params = (s.parameters || []).map((p) => `<div class="row"><span class="lbl">${disp(p.key)}</span>
    <span>${num(p.value)} ${esc(p.unit)} <span class="pill" style="background:${levelColor(p.level)}22;color:${levelColor(p.level)}">${esc(p.level)}</span></span></div>`).join("");
  const recs = (s.recommendations || []).map((r) => `<div class="rec"><div class="t">${esc(r.title)}</div>${r.dose ? `<div class="d">${esc(r.dose)}</div>` : ""}<div class="r">${esc(r.reason)}</div></div>`).join("");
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
  const rows = g.map((u) => `<tr data-key="${esc(u.email)}" tabindex="-1">
    <td>${esc(u.name) || "—"}</td><td>${esc(u.email)}</td><td>${fmtDay(u.createdAt)}</td>
    <td>${u.scanCount}</td><td>${u.lastScanAt ? fmtDate(u.lastScanAt) : "—"}</td>
    <td>${u.lastScore != null ? dot(u.lastScore) : "—"}</td></tr>`).join("");
  $("view-growers").innerHTML = `<div class="card wide"><h2>Registered growers <span class="muted">· ${g.length}</span></h2>
    <div class="tablewrap"><table><thead><tr><th>Name</th><th>Email</th><th>Joined</th><th>Scans</th><th>Last scan</th><th>Last score</th></tr></thead>
    <tbody>${rows}</tbody></table></div>${g.length ? "" : '<p class="empty">No growers registered yet.</p>'}</div>`;
}

// ---------- devices / fleet ----------
async function renderDevices() {
  const d = await api("/api/v1/devices");
  const rows = d.map((x) => `<tr data-key="${esc(x.serial)}" tabindex="-1"><td>${esc(x.serial)}</td><td>${x.scans}</td><td>${fmtDate(x.lastSeen)}</td><td>${esc((x.crops || []).join(", ")) || "—"}</td></tr>`).join("");
  $("view-devices").innerHTML = `<div class="card wide"><h2>Device fleet <span class="muted">· ${d.length} units</span></h2>
    <div class="tablewrap"><table><thead><tr><th>Serial</th><th>Scans</th><th>Last seen</th><th>Crops tested</th></tr></thead>
    <tbody>${rows}</tbody></table></div>${d.length ? "" : '<p class="empty">No devices have synced yet.</p>'}</div>`;
}

// ---------- analytics ----------
async function renderAnalytics() {
  const a = await api("/api/v1/analytics");
  const paramRows = a.paramAverages.map((p) => `<tr><td>${disp(p.key)}</td><td>${num(p.avg)}</td>
    <td><span class="pill" style="background:${p.deficientPct > 40 ? C.bad : p.deficientPct > 15 ? C.low : C.good}22;color:${p.deficientPct > 40 ? C.bad : p.deficientPct > 15 ? C.low : C.good}">${p.deficientPct}%</span></td>
    <td>${p.samples}</td></tr>`).join("");
  $("view-analytics").innerHTML = `
    <div class="cards">
      <div class="card"><h2>Parameter averages <span class="muted">· across ${a.total} scans</span></h2>
        <div class="tablewrap"><table><thead><tr><th>Parameter</th><th>Avg</th><th>Deficient</th><th>Samples</th></tr></thead><tbody>${paramRows || ""}</tbody></table></div>
        ${a.total ? "" : '<p class="empty">No scans yet.</p>'}</div>
      <div class="card"><h2>Scan locations <span class="muted">· ${a.geo.length} geotagged</span></h2>${geoSvg(a.geo)}</div>
      <div class="card wide"><h2>Scans over time</h2>${timeBars(a.timeSeries)}</div>
    </div>`;
}

function geoSvg(pts) {
  if (!pts.length) return '<p class="empty">No geotagged scans yet.</p>';
  const lats = pts.map((p) => p.lat), lons = pts.map((p) => p.lon);
  let minLa = Math.min(...lats), maxLa = Math.max(...lats), minLo = Math.min(...lons), maxLo = Math.max(...lons);
  const padLa = (maxLa - minLa || 0.02) * 0.2, padLo = (maxLo - minLo || 0.02) * 0.2;
  minLa -= padLa; maxLa += padLa; minLo -= padLo; maxLo += padLo;
  const W = 560, H = 260;
  const x = (lo) => ((lo - minLo) / (maxLo - minLo || 1)) * (W - 40) + 20;
  const y = (la) => H - (((la - minLa) / (maxLa - minLa || 1)) * (H - 40) + 20);
  const circles = pts.map((p) => `<circle cx="${x(p.lon).toFixed(0)}" cy="${y(p.lat).toFixed(0)}" r="7" fill="${scoreColor(p.score)}" fill-opacity="0.8"><title>${esc(p.crop)} · score ${p.score}</title></circle>`).join("");
  return `<svg class="geo" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">
    <rect x="0" y="0" width="${W}" height="${H}" rx="14" fill="#F0E8DA"/>${circles}</svg>
    <p class="muted" style="font-size:12px;margin-top:8px">Point colour = soil score (red poor → sage healthy). Hover for detail.</p>`;
}

function timeBars(series) {
  if (!series.length) return '<p class="empty">No scans yet.</p>';
  const max = Math.max(...series.map((s) => s.count), 1);
  return `<div class="spectrum" style="height:110px">${series.map((s) => `<div>
    <div class="bar" style="height:${Math.round((s.count / max) * 100)}px;background:${C.sage}"></div>
    <div class="lbl">${new Date(s.date).toLocaleDateString(undefined, { day: "numeric", month: "short" })}</div></div>`).join("")}</div>`;
}

// ---------- fleet learning ----------
const paramBaselineRow = (key, p) => `<div class="brow">
  <span class="bk">${disp(key)}</span>
  <span class="bv">${num(p.mean)} ${esc(p.unit)}</span>
  <span class="brange muted">${num(p.p10)}–${num(p.p90)}</span>
  <span class="pill" style="background:${p.deficientPct > 40 ? C.bad : p.deficientPct > 15 ? C.low : C.good}22;color:${p.deficientPct > 40 ? C.bad : p.deficientPct > 15 ? C.low : C.good}">${p.deficientPct}% def</span>
  <span class="bn muted">n=${p.n}</span></div>`;

function regionCard(r) {
  const params = Object.entries(r.params).sort((a, b) => b[1].n - a[1].n).map(([k, p]) => paramBaselineRow(k, p)).join("");
  const cropChips = (r.crops || []).map((c) => `<span class="chip small">${esc(c.crop)} · ${c.samples}</span>`).join("");
  return `<div class="card region">
    <div class="region-head">
      <div><h2 style="margin:0">Cell ${esc(r.cell)}</h2>
        <div class="muted small">center ${r.center.lat}, ${r.center.lon} · ${r.samples} scan${r.samples === 1 ? "" : "s"}${r.score ? " · avg score " + r.score.mean : ""}</div></div>
    </div>
    <div class="baselines">${params}</div>
    ${cropChips ? `<div class="sectionhead">By crop</div><div class="filters">${cropChips}</div>` : ""}
  </div>`;
}

async function renderFleetLearning() {
  const m = await api("/api/v1/fleet/model");
  const kpis = [["Regions learned", m.regions.length], ["Geotagged scans", m.geotaggedCount], ["Total scans", m.scanCount], ["Grid size", m.gridSize + "°"]]
    .map(([l, n]) => `<div class="kpi"><div class="num">${n}</div><div class="label">${l}</div></div>`).join("");

  const regions = m.regions.length ? m.regions.map(regionCard).join("") : '<p class="empty">No geotagged scans yet — regional baselines appear once growers sync located scans.</p>';

  const cropRows = m.crops.map((c) => {
    const cells = ["Ph", "Nitrogen", "OrganicCarbon", "Potassium"].map((k) => c.params[k] ? `${num(c.params[k].mean)}` : "—");
    return `<tr><td>${esc(c.crop)}</td><td>${c.samples}</td><td>${c.score ? c.score.mean : "—"}</td><td>${cells.join("</td><td>")}</td></tr>`;
  }).join("");

  const hist = (m.history || []).slice().reverse().map((h) => `<tr>
    <td>${fmtDate(h.trainedAt)}</td><td><span class="chip small">${esc(h.trigger)}</span></td>
    <td>${h.scanCount}</td><td>${h.geotagged ?? "—"}</td><td>${h.regions}</td><td class="muted">${h.durationMs} ms</td></tr>`).join("");

  $("view-fleetlearning").innerHTML = `
    <div class="trainbar">
      <div class="muted small">Model v${m.version} · last trained ${fmtDate(m.trainedAt)} · publishes baselines at ≥ ${m.minSamples} samples</div>
      <button id="retrain" class="btn">Retrain now</button>
    </div>
    <div class="kpis">${kpis}</div>
    <div class="card wide"><h2>Regional soil baselines <span class="muted">· learned from the fleet, served back to the app</span></h2>
      <div class="regions">${regions}</div></div>
    <div class="cards">
      <div class="card"><h2>Crop baselines <span class="muted">· mean value across all regions</span></h2>
        <div class="tablewrap"><table><thead><tr><th>Crop</th><th>n</th><th>Score</th><th>pH</th><th>N</th><th>OC</th><th>K</th></tr></thead>
        <tbody>${cropRows || ""}</tbody></table></div>${m.crops.length ? "" : '<p class="empty">No scans yet.</p>'}</div>
      <div class="card"><h2>Training history <span class="muted">· last ${(m.history || []).length} runs</span></h2>
        <div class="tablewrap"><table><thead><tr><th>When</th><th>Trigger</th><th>Scans</th><th>Geo</th><th>Regions</th><th>Time</th></tr></thead>
        <tbody>${hist || ""}</tbody></table></div></div>
    </div>`;

  $("retrain").addEventListener("click", async () => {
    const btn = $("retrain"); btn.disabled = true; btn.textContent = "Retraining…";
    try { await api("/api/v1/fleet/retrain", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }); } catch {}
    renderFleetLearning();
  });
}

// ---------- ops / observability ----------
const timeAgo = (ms) => {
  if (ms == null || !isFinite(ms)) return "—";
  const s = Math.floor(ms / 1000); if (s < 60) return "just now";
  const m = Math.floor(s / 60); if (m < 60) return m + "m ago";
  const h = Math.floor(m / 60); if (h < 24) return h + "h ago";
  return Math.floor(h / 24) + "d ago";
};
const AGO = (iso) => (iso ? timeAgo(Date.now() - Date.parse(iso)) : "—");
const fmtUptime = (ms) => {
  const s = Math.floor(ms / 1000), d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
};
const opsStatusColor = (s) => (s === "active" ? C.good : s === "idle" ? C.low : C.bad);
const evIcon = (t) => ({ "scan.ingested": "🌾", "grower.registered": "👤", "org.created": "🏢", "staff.created": "➕", "staff.login": "🔑" }[t] || "•");

async function renderOps() {
  const o = await api("/api/v1/ops");
  const sys = o.system;
  const kpis = [
    ["Scans", sys.scans], ["Growers", sys.growers], ["Devices", sys.devices],
    ["Last sync", sys.lastIngestAgo], ["Uptime", fmtUptime(sys.uptimeMs)], ["Events", sys.events],
  ].map(([l, n]) => `<div class="kpi"><div class="num">${esc(String(n))}</div><div class="label">${l}</div></div>`).join("");

  const f = o.fleet.summary, ftot = f.total || 1;
  const health = [["Active", "active", f.active], ["Idle", "idle", f.idle], ["Stale", "stale", f.stale]]
    .map(([l, k, v]) => bar(l, (v / ftot) * 100, v, opsStatusColor(k))).join("");
  const devRows = o.fleet.devices.map((d) => `<tr>
    <td>${esc(d.serial)}</td><td>${esc(d.org) || "—"}</td><td>${d.scans}</td>
    <td>${esc((d.crops || []).join(", ")) || "—"}</td>
    <td><span class="pill" style="background:${opsStatusColor(d.status)}22;color:${opsStatusColor(d.status)}">${d.status}</span> <span class="muted small">${esc(d.lastSeenAgo)}</span></td></tr>`).join("");

  const series = o.usage.byDay, maxc = Math.max(...series.map((s) => s.count), 1);
  const usageBars = series.length ? `<div class="spectrum" style="height:92px">${series.map((s) => `<div>
    <div class="bar" style="height:${Math.round((s.count / maxc) * 80)}px;background:${C.sage}"></div>
    <div class="lbl">${new Date(s.date).toLocaleDateString(undefined, { day: "numeric", month: "short" })}</div></div>`).join("")}</div>`
    : '<p class="empty">No scans yet.</p>';

  const feed = o.events.length ? o.events.map((e) => `<div class="evrow">
    <span class="evico">${evIcon(e.type)}</span><span class="evmsg">${esc(e.message)}</span>
    <span class="muted small">${AGO(e.at)}</span></div>`).join("") : '<p class="empty">No activity yet.</p>';

  const trained = sys.training ? `${AGO(sys.training.trainedAt)} · ${sys.training.scanCount} scans · ${sys.training.regions} regions` : "not trained yet";

  const pv = o.privacy || {};
  const consentPct = pv.totalGrowers ? Math.round((pv.consentedGrowers / pv.totalGrowers) * 100) : 0;
  const canPurge = staffMe && (staffMe.role === "admin" || staffMe.role === "superadmin");
  const retentionText = pv.retentionDays > 0 ? `${pv.retentionDays} days` : "kept until the grower erases it";

  $("view-ops").innerHTML = `
    <div class="opskpis">${kpis}</div>
    <div class="cards">
      <div class="card"><h2>Fleet health <span class="muted">· ${f.total} device${f.total === 1 ? "" : "s"}</span></h2>
        <div class="bars">${health}</div>
        <div class="tablewrap" style="margin-top:12px"><table><thead><tr><th>Device</th><th>Org</th><th>Scans</th><th>Crops</th><th>Status</th></tr></thead>
        <tbody>${devRows}</tbody></table></div>${o.fleet.devices.length ? "" : '<p class="empty">No devices have synced yet.</p>'}</div>
      <div class="card"><h2>System</h2>
        <div class="row"><span class="lbl">Transport</span><span>${sys.tls ? "HTTPS 🔒" : "HTTP (dev)"}</span></div>
        <div class="row"><span class="lbl">Uptime</span><span>${fmtUptime(sys.uptimeMs)}</span></div>
        <div class="row"><span class="lbl">Last scan sync</span><span>${esc(sys.lastIngestAgo)}</span></div>
        <div class="row"><span class="lbl">Fleet model</span><span>${trained}</span></div>
        <div class="sectionhead">Usage <span class="muted">· ${o.usage.last24hScans} in 24h · ${o.usage.last7dScans} in 7d</span></div>
        ${usageBars}</div>
      <div class="card"><h2>Privacy &amp; retention <span class="muted">· DPDP</span></h2>
        <div class="row"><span class="lbl">Consent coverage</span><span>${pv.consentedGrowers || 0} / ${pv.totalGrowers || 0} growers</span></div>
        <div class="bars" style="margin:4px 0 8px">${bar("Consented", consentPct, consentPct + "%", consentPct >= 80 ? C.good : consentPct >= 50 ? C.low : C.bad)}</div>
        <div class="row"><span class="lbl">Policy version</span><span>${esc(pv.policyVersion || "—")}</span></div>
        <div class="row"><span class="lbl">Scan retention</span><span>${esc(retentionText)}</span></div>
        <div class="sectionhead">Grower rights</div>
        <p class="muted small">Growers can export or erase their data from the app (erasure anonymises scans, keeping aggregate baselines).</p>
        ${canPurge ? '<button id="purge" class="btn ghost small">Run retention purge</button><span id="purge-msg" class="muted small" style="margin-left:10px"></span>' : ""}</div>
      <div class="card wide"><h2>Recent activity <span class="muted">· last ${o.events.length}</span></h2>
        <div class="feed">${feed}</div></div>
    </div>`;

  if (canPurge) $("purge").addEventListener("click", async () => {
    const btn = $("purge"); btn.disabled = true;
    try {
      const r = await api("/api/v1/admin/retention/purge", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      $("purge-msg").textContent = r.removed > 0 ? `Purged ${r.removed} old scan(s).` : (r.message || "Nothing to purge.");
    } catch { $("purge-msg").textContent = "Purge failed."; }
    btn.disabled = false;
  });
}

// ---------- team (admin only) ----------
async function renderTeam() {
  const isSuper = staffMe && staffMe.role === "superadmin";
  const [list, orgs] = await Promise.all([api("/api/v1/staff"), api("/api/v1/orgs")]);
  const roleColor = (r) => (r === "superadmin" ? C.bad : r === "admin" ? C.info : C.muted);
  const rows = list.map((s) => `<tr>
    <td>${esc(s.name)}</td><td>${esc(s.email)}</td>
    <td><span class="pill" style="background:${roleColor(s.role)}22;color:${roleColor(s.role)}">${esc(s.role)}</span></td>
    <td>${esc(s.orgName) || "—"}</td>
    <td>${fmtDay(s.createdAt)}</td>
    <td>${s.id === (staffMe && staffMe.id) ? '<span class="muted small">you</span>' : `<button class="btn ghost small danger" data-del="${s.id}">Remove</button>`}</td></tr>`).join("");

  const orgSelect = isSuper
    ? `<label>Organization<select id="ns-org">${orgs.map((o) => `<option value="${esc(o.id)}">${esc(o.name)}</option>`).join("")}</select></label>` : "";
  const roleOptions = isSuper
    ? '<option value="staff">Staff (read-only)</option><option value="admin">Admin (manages org)</option><option value="superadmin">Superadmin (HQ · all orgs)</option>'
    : '<option value="staff">Staff (read-only)</option><option value="admin">Admin (manages org)</option>';

  const orgsCard = isSuper ? `
      <div class="card"><h2>Organizations <span class="muted">· ${orgs.length}</span></h2>
        <div class="tablewrap"><table><thead><tr><th>Name</th><th>Growers</th><th>Scans</th><th>Staff</th></tr></thead>
        <tbody>${orgs.map((o) => `<tr><td>${esc(o.name)} ${o.kind === "hq" ? '<span class="chip small">HQ</span>' : ""}</td><td>${o.growers}</td><td>${o.scans}</td><td>${o.staff}</td></tr>`).join("")}</tbody></table></div>
        <form id="add-org" class="stackform" style="margin-top:14px">
          <label>New organization<input id="no-name" type="text" placeholder="e.g. Nashik FPO" required /></label>
          <p id="no-error" class="login-error" hidden></p>
          <button type="submit" class="btn">Create organization</button>
        </form></div>` : "";

  $("view-team").innerHTML = `
    <div class="cards">
      <div class="card wide"><h2>Staff accounts <span class="muted">· ${list.length}</span></h2>
        <div class="tablewrap"><table><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Org</th><th>Added</th><th></th></tr></thead>
        <tbody>${rows}</tbody></table></div></div>
      ${orgsCard}
      <div class="card"><h2>Add staff member</h2>
        <form id="add-staff" class="stackform">
          <label>Name<input id="ns-name" type="text" /></label>
          <label>Email<input id="ns-email" type="email" required /></label>
          <label>Password <span class="muted small">· 8+ chars</span><input id="ns-pass" type="password" required minlength="8" /></label>
          ${orgSelect}
          <label>Role<select id="ns-role">${roleOptions}</select></label>
          <p id="ns-error" class="login-error" hidden></p>
          <button type="submit" class="btn">Add member</button>
        </form></div>
    </div>`;

  document.querySelectorAll("#view-team [data-del]").forEach((b) => b.addEventListener("click", async () => {
    if (!confirm("Remove this staff member? They will be signed out immediately.")) return;
    try {
      const r = await fetch("/api/v1/staff/" + b.dataset.del, { method: "DELETE", headers: authHeaders() });
      if (!r.ok) { const j = await r.json().catch(() => ({})); alert(j.message || "Could not remove."); return; }
    } catch {}
    renderTeam();
  }));

  $("add-staff").addEventListener("submit", async (e) => {
    e.preventDefault();
    const err = $("ns-error"); err.hidden = true;
    const body = { name: $("ns-name").value.trim(), email: $("ns-email").value.trim(), password: $("ns-pass").value, role: $("ns-role").value };
    if (isSuper && $("ns-org")) body.orgId = $("ns-org").value;
    try {
      const r = await fetch("/api/v1/staff", { method: "POST", headers: { "Content-Type": "application/json", ...authHeaders() }, body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { err.textContent = j.message || "Could not add member."; err.hidden = false; return; }
      renderTeam();
    } catch { err.textContent = "Network error."; err.hidden = false; }
  });

  if (isSuper) $("add-org").addEventListener("submit", async (e) => {
    e.preventDefault();
    const err = $("no-error"); err.hidden = true;
    try {
      const r = await fetch("/api/v1/orgs", { method: "POST", headers: { "Content-Type": "application/json", ...authHeaders() }, body: JSON.stringify({ name: $("no-name").value.trim() }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { err.textContent = j.message || "Could not create organization."; err.hidden = false; return; }
      setupOrgFilter(); // refresh the top-bar org filter
      renderTeam();
    } catch { err.textContent = "Network error."; err.hidden = false; }
  });
}

// ---------- go ----------
boot();
