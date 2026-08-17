/* HR portal UI.
 *
 * Deliberately plain: no framework, no build step, no CDN — the CSP is
 * script-src 'self' and this is an internal tool, not a product surface.
 *
 * The UI hides what a role cannot do, but that is convenience only. Every rule
 * shown here is enforced again on the server (lib/rbac.js); nothing below is a
 * security control.
 */
const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, kids = []) => {
  const n = Object.assign(document.createElement(tag), props);
  (Array.isArray(kids) ? kids : [kids]).forEach((k) => n.append(k));
  return n;
};
const esc = (s) => String(s ?? "");

let TOKEN = sessionStorage.getItem("hr_token") || null;
let ME = null;
let PERMS = [];
// B07 — account-administration scope, answered by the server at sign-in.
let ACCOUNTS = { canManage: false, services: [], levels: [] };
// Held only between sign-in and the forced password change, never stored.
let ISSUED_PASSWORD = null;
const can = (p) => PERMS.includes(p);

async function api(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: { "content-type": "application/json", ...(TOKEN ? { authorization: `Bearer ${TOKEN}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null;
  try { json = await res.json(); } catch { /* no body */ }
  if (res.status === 401 && ME) return signOut(), Promise.reject(new Error("Session ended."));
  if (!res.ok) throw Object.assign(new Error((json && json.message) || `HTTP ${res.status}`), { body: json, status: res.status });
  return json;
}

const note = (target, msg, kind = "bad") => {
  $(target).innerHTML = "";
  $(target).append(el("div", { className: `notice ${kind}`, textContent: msg }));
};

// ─────────────────────────────── sign-in ───────────────────────────────
const show = (id) => ["stepPassword", "stepEnrol", "stepCodes", "stepVerify", "stepNewPassword"].forEach((s) => $(s).classList.toggle("hidden", s !== id));

$("doLogin").onclick = async () => {
  try {
    const r = await api("POST", "/api/v1/auth/login", { email: $("email").value.trim(), password: $("password").value });
    TOKEN = r.token;
    ISSUED_PASSWORD = $("password").value;
    $("loginMsg").innerHTML = "";
    if (r.next === "enrol") {
      const e = await api("POST", "/api/v1/auth/totp/enrol");
      // innerHTML because the payload IS markup — an inline SVG built by
      // shared/identity/qr.js on the server, with its label escaped there.
      $("qr").innerHTML = e.qrSvg;
      $("secret").textContent = e.secret;
      show("stepEnrol");
      $("enrolCode").focus();
    } else show("stepVerify");
  } catch (e) { note("loginMsg", e.message); }
};

$("doEnrol").onclick = async () => {
  try {
    const r = await api("POST", "/api/v1/auth/totp/confirm", { code: $("enrolCode").value.trim() });
    $("codes").innerHTML = "";
    r.recoveryCodes.forEach((c) => $("codes").append(el("li", { textContent: c })));
    show("stepCodes");
  } catch (e) { note("loginMsg", e.message); }
};

$("doCodesDone").onclick = () => start();

// B01 — set your own password. The server ROTATES the bearer token here (B08),
// so the new one must replace the old or every later request is unauthenticated.
$("doNewPassword").onclick = async () => {
  const next = $("newPassword").value;
  if (next !== $("newPassword2").value) return note("loginMsg", "Those two passwords do not match.");
  if (next.length < 12) return note("loginMsg", "Use at least 12 characters.");
  try {
    const r = await api("POST", "/api/v1/auth/password", { current: ISSUED_PASSWORD, next });
    if (r.token) TOKEN = r.token;
    ISSUED_PASSWORD = null;
    $("newPassword").value = $("newPassword2").value = "";
    start();
  } catch (e) { note("loginMsg", e.message); }
};

let recoveryMode = false;
$("useRecovery").onclick = (ev) => {
  ev.preventDefault();
  recoveryMode = true;
  $("verifyCode").placeholder = "xxxx-xxxx";
  note("loginMsg", "Enter one of your recovery codes.", "good");
};

$("doVerify").onclick = async () => {
  try {
    const path = recoveryMode ? "/api/v1/auth/totp/recovery" : "/api/v1/auth/totp/verify";
    await api("POST", path, { code: $("verifyCode").value.trim() });
    start();
  } catch (e) { note("loginMsg", e.message); }
};

function signOut() {
  TOKEN = null; ME = null; PERMS = [];
  ACCOUNTS = { canManage: false, services: [], levels: [] };
  ISSUED_PASSWORD = null;
  sessionStorage.removeItem("hr_token");
  $("appView").classList.add("hidden");
  $("loginView").classList.remove("hidden");
  $("signout").classList.add("hidden");
  $("who").textContent = "";
  show("stepPassword");
}
$("signout").onclick = async () => {
  try { await api("POST", "/api/v1/auth/logout"); } catch { /* already gone */ }
  signOut();
};

async function start() {
  const me = await api("GET", "/api/v1/auth/me");
  ME = me.account; PERMS = me.permissions;
  // Straight to the password step — the panel behind it is unusable until then.
  if (ME.mustChangePassword) {
    $("loginView").classList.remove("hidden");
    $("appView").classList.add("hidden");
    show("stepNewPassword");
    $("newPassword").focus();
    return;
  }
  // B07 — what account administration (if any) this person may do. The server
  // answers { canManage:false } for a manager or staff member, which is what
  // hides the Accounts tab. The hiding is convenience; every route re-checks.
  try { ACCOUNTS = await api("GET", "/api/v1/accounts/meta"); }
  catch { ACCOUNTS = { canManage: false, services: [], levels: [] }; }
  sessionStorage.setItem("hr_token", TOKEN);
  $("loginView").classList.add("hidden");
  $("appView").classList.remove("hidden");
  $("signout").classList.remove("hidden");
  $("who").textContent = `${ME.email} · ${(ACCOUNTS.yourLevel || ME.role || "").replace("_", " ")}`;
  buildTabs();
}

// ──────────────────────────────── tabs ────────────────────────────────
// J21 — fetched when the tab is first opened, not shipped in the page: an
// `employee` can never reach this screen. R08's skeleton covers the fetch.
let dashboardLoading = null;
async function renderToday() {
  if (!window.HRDashboard) {
    dashboardLoading = dashboardLoading || new Promise((ok, no) => {
      const s = el("script", { src: "/dashboard.js" });
      s.onload = ok;
      s.onerror = () => no(new Error("The dashboard could not be loaded."));
      document.head.append(s);
    });
    await dashboardLoading;
  }
  return window.HRDashboard.render();
}

const TABS = [
  // First, and therefore the landing screen: a manager arriving at the portal
  // was being shown a directory rather than the decisions waiting on them.
  { id: "today", label: "Today", show: () => can("leave:decide"), render: renderToday },
  { id: "people", label: "People", show: () => true, render: renderPeople },
  // J19 — its own route so it deep-links and prints on its own (R09, R11). The
  // endpoint is structure-only and deliberately readable by any signed-in
  // employee, so the tab follows the same permission rather than an admin one.
  { id: "orgchart", label: "Org chart", show: () => can("employee:read.self"), render: renderOrgChart },
  { id: "leave", label: "Leave", show: () => can("leave:read.self"), render: renderLeave },
  // J20 — the team calendar and, for hr_admin, the holiday list behind it.
  { id: "calendar", label: "Calendar", show: () => can("leave:read.self"), render: renderCalendar },
  { id: "attendance", label: "Attendance", show: () => can("attendance:read.self"), render: renderAttendance },
  { id: "assets", label: "Assets", show: () => can("asset:read.self"), render: renderAssets },
  { id: "lifecycle", label: "Joiners & leavers", show: () => can("lifecycle:read"), render: renderLifecycle },
  { id: "letters", label: "Documents", show: () => can("letter:read"), render: renderLetters },
  // J22 — one letter to many people.
  { id: "batch", label: "Batch letters", show: () => can("letter:issue"), render: renderBatch },
  // J23 — the wording of the letters this company issues.
  { id: "lettercopy", label: "Letter wording", show: () => can("letter:read"), render: renderLetterCopy },
  { id: "audit", label: "Audit", show: () => can("audit:read"), render: renderAudit },
  // B07 — only a superadmin or an admin ever sees this.
  { id: "accounts", label: "Accounts", show: () => ACCOUNTS.canManage, render: renderAccounts },
];

// R09 — the URL is the state. A click only changes the hash; the router below
// is the single thing that opens a tab, which is what keeps Back, Forward and a
// pasted link behaving identically to a click.
let ROUTE = null;
let VISIBLE_TABS = [];

function buildTabs() {
  const nav = $("tabs");
  nav.innerHTML = "";
  VISIBLE_TABS = TABS.filter((t) => t.show());
  VISIBLE_TABS.forEach((t, i) => {
    const b = el("button", { textContent: t.label, type: "button" });
    b.dataset.tab = t.id;
    b.setAttribute("aria-selected", String(i === 0));
    b.onclick = () => ROUTE.go(t.id);
    nav.append(b);
  });
  // R05 — roving tabindex, arrow-key movement, and focus into the panel when a
  // tab is activated. Without it the strip is one Tab press per tab before a
  // keyboard user reaches any content.
  UI.wireTablist(nav, $("panel"));

  if (!ROUTE) ROUTE = UI.router(onRoute);
  ROUTE.start();
}

/** The only place a tab is opened. */
async function onRoute({ view, id }) {
  if (!VISIBLE_TABS.length) return;
  const tab = VISIBLE_TABS.find((t) => t.id === view) || VISIBLE_TABS[0];
  // An unknown or absent view is normalised in the URL rather than silently
  // ignored, so the address bar always describes what is actually showing.
  if (tab.id !== view) return ROUTE.go(tab.id, { replace: true });

  const nav = $("tabs");
  [...nav.children].forEach((c) => {
    const on = c.dataset.tab === tab.id;
    c.setAttribute("aria-selected", String(on));
    c.setAttribute("tabindex", on ? "0" : "-1");
  });

  peopleView.id = tab.id === "people" ? id : null;
  await open(tab);
  // preventScroll: focusing the panel would otherwise scroll it to the top
  // of the viewport and push the header off screen on every tab change.
  $("panel").focus({ preventScroll: true });
  window.scrollTo({ top: 0, behavior: "instant" });
}

/* R08 — a panel that fails must not become a dead end.
 *
 * This used to replace the whole panel with a red box: the user lost their
 * place, lost any form input, and had no way to try again short of reloading.
 * Now the failure states what went wrong and offers a retry, and the loading
 * state is a skeleton of the shape that is coming rather than the word
 * "Loading". */
async function open(tab) {
  const p = $("panel");
  p.innerHTML = "";
  p.append(el("div", { className: "card" }, UI.skeleton(5)));
  try {
    await tab.render();
  } catch (e) {
    p.innerHTML = "";
    const retry = el("button", { className: "btn", type: "button", textContent: "Try again" });
    retry.onclick = () => open(tab);
    p.append(el("div", { className: "card" }, [
      el("h2", { textContent: `${tab.label} could not be loaded` }),
      UI.notice(e.message, "bad"),
      el("div", { className: "row" }, retry),
    ]));
  }
}

/* R04 — tables come from the shared kit. Same signature, so the call sites
 * below read as they did, but every table now states its row count and gains
 * sorting, filtering and paging once it is long enough to need them.
 * `opts` passes through to UI.dataTable — { pageSize, searchable, empty }. */
const table = (headers, rows, opts) => UI.table(headers, rows, opts);

/** A text button that reads as a link. Used where a row opens a detail view. */
function linkButton(label, onClick) {
  const b = el("button", { type: "button", textContent: label });
  b.style.cssText = "background:none;border:0;padding:0;font:inherit;color:var(--link);cursor:pointer;text-align:left;text-decoration:underline";
  b.onclick = onClick;
  return b;
}

// ─────────────────────────────── people ───────────────────────────────
//
// J18 — the People tab is a list AND a record. R09 moved the choice into the
// URL: `#/people` is the list, `#/people/<id>` is one person. `peopleView` is
// now just the router's decision cached for the renderer, never set directly.
let peopleView = { id: null };

const openEmployee = (id) => ROUTE.go(`people/${encodeURIComponent(id)}`);
const closeEmployee = () => ROUTE.go("people");

async function renderPeople() {
  if (peopleView.id) return renderEmployee(peopleView.id);
  return renderPeopleList();
}

async function renderPeopleList() {
  const { employees, count } = await api("GET", "/api/v1/employees");
  const p = $("panel"); p.innerHTML = "";

  p.append(el("div", { className: "spread" }, [
    el("h1", { textContent: "People" }),
    el("span", { className: "muted small", textContent: `${count} record(s) visible to you` }),
  ]));

  if (!can("employee:read.all"))
    p.append(el("div", { className: "notice", textContent:
      "You see only your own record and, if you manage people, your direct reports. Personal fields are masked unless they are yours." }));

  p.append(table(
    ["Code", "Name", "Designation", "Department", "Phone", "Status"],
    employees.map((e) => [
      el("span", { className: "mono", textContent: esc(e.empCode) }),
      // J18 — the name opens the person's record. A button rather than a link
      // because there is no URL to go to yet: deep linking arrives with R09.
      { node: linkButton(e.name, () => openEmployee(e.id)), text: e.name },
      esc(e.designation || "—"),
      esc(e.department || "—"),
      el("span", { className: "mono", textContent: esc(e.phone || "—") }),
      el("span", { className: `tag ${e.status === "active" ? "good" : e.status === "exited" ? "bad" : "warn"}`, textContent: e.status }),
    ]), { exportName: "people" }));

  if (can("employee:create")) {
    const form = el("div", { className: "card" });
    form.append(el("h2", { textContent: "Add an employee" }));
    form.append(el("div", { className: "notice", textContent:
      "Aadhaar, PAN, bank and salary fields are refused by this service until the encrypted vault (J08) exists. Do not put them in any box here." }));
    const grid = el("div", { className: "grid two" });
    const fields = [
      ["empCode", "Employee code"], ["name", "Full name"], ["designation", "Designation"],
      ["department", "Department"], ["workEmail", "Work email"], ["phone", "Phone"],
      ["joinedOn", "Joined on (YYYY-MM-DD)"], ["location", "Location"],
    ];
    const inputs = {};
    fields.forEach(([k, label]) => {
      const i = el("input", { id: `f_${k}` });
      inputs[k] = i;
      grid.append(el("label", { textContent: label }, i));
    });
    const mgr = el("select");
    mgr.append(el("option", { value: "", textContent: "— no manager —" }));
    employees.forEach((e) => mgr.append(el("option", { value: e.id, textContent: `${e.name} (${e.empCode})` })));
    grid.append(el("label", { textContent: "Reports to" }, mgr));
    form.append(grid);

    const msg = el("div");
    const save = el("button", { className: "btn", textContent: "Create", type: "button" });
    save.onclick = async () => {
      const body = Object.fromEntries(Object.entries(inputs).map(([k, i]) => [k, i.value.trim()]).filter(([, v]) => v));
      if (mgr.value) body.managerId = mgr.value;
      try {
        await api("POST", "/api/v1/employees", body);
        renderPeople();
      } catch (e) {
        msg.innerHTML = "";
        const extra = e.body && e.body.fields ? ` (${e.body.fields.join(", ")})` : "";
        msg.append(el("div", { className: "notice bad", textContent: e.message + extra }));
      }
    };
    form.append(el("div", { className: "row" }, save), msg);
    p.append(form);
  }
}

// ─────────────────────── J18 — one person's record ────────────────────
//
// Everything on this screen comes from endpoints that ALREADY existed and were
// already scoped: /employees/:id, /leave, /leave/balances?employeeId=,
// /attendance?employeeId=, /assets, /letters/register?employeeId= and
// /lifecycle. Each re-checks `visibleTo` server-side and masks sensitive fields
// for anyone who is neither HR admin nor the subject. So this page adds a view,
// not a permission — there is no new way to reach data here.
//
// Sections load independently and fail independently. A manager can read their
// report's attendance but not the document register; that must render the page
// minus one card, not an error where the page should be (R08).

/** Fetch that resolves to null instead of throwing, for optional sections. */
const soft = (url) => api("GET", url).catch(() => null);

/** A labelled block of key/value pairs. */
function detailGrid(pairs) {
  const grid = el("div", { className: "grid two" });
  for (const [label, value] of pairs) {
    if (value == null) continue;
    const box = el("div", { style: "margin-bottom:.4rem" });
    box.append(el("div", { className: "muted", style: "font-size:.7rem;letter-spacing:.06em;text-transform:uppercase", textContent: label }));
    box.append(value instanceof Node ? value : el("div", { textContent: String(value) }));
    grid.append(box);
  }
  return grid;
}

function section(title, node, { note = null } = {}) {
  const card = el("div", { className: "card" });
  card.append(el("h2", { textContent: title }));
  if (note) card.append(el("p", { className: "muted small", textContent: note }));
  card.append(node);
  return card;
}

async function renderEmployee(id) {
  const p = $("panel");
  p.innerHTML = "";
  p.append(el("div", { className: "card" }, UI.skeleton(5)));

  let rec;
  try {
    rec = await api("GET", `/api/v1/employees/${id}`);
  } catch (e) {
    p.innerHTML = "";
    const back = el("button", { className: "btn ghost small", type: "button", textContent: "← Back to People" });
    back.onclick = closeEmployee;
    p.append(el("div", { className: "row" }, back), UI.notice(e.message, "bad"));
    return;
  }

  const emp = rec.employee;
  const reports = rec.reports || [];

  // Everything else is optional — a role may legitimately be refused any of it.
  const [leave, balances, attendance, assetsRes, docs, lifecycle] = await Promise.all([
    soft("/api/v1/leave"),
    soft(`/api/v1/leave/balances?employeeId=${encodeURIComponent(emp.id)}`),
    soft(`/api/v1/attendance?employeeId=${encodeURIComponent(emp.id)}`),
    soft("/api/v1/assets"),
    can("letter:read") ? soft(`/api/v1/letters/register?employeeId=${encodeURIComponent(emp.id)}`) : Promise.resolve(null),
    can("lifecycle:read") ? soft("/api/v1/lifecycle") : Promise.resolve(null),
  ]);

  p.innerHTML = "";

  // --- header -------------------------------------------------------------
  const back = el("button", { className: "btn ghost small", type: "button", textContent: "← Back to People" });
  back.onclick = closeEmployee;
  p.append(el("div", { className: "row", style: "margin-bottom:.75rem" }, back));

  const statusTone = emp.status === "active" ? "good" : emp.status === "exited" ? "bad" : "warn";
  p.append(el("div", { className: "spread" }, [
    el("div", {}, [
      el("h1", { textContent: emp.name, style: "margin-bottom:.2rem" }),
      el("div", { className: "muted small", textContent:
        [emp.designation, emp.department, emp.location].filter(Boolean).join(" · ") || "No role recorded" }),
    ]),
    el("div", { className: "row" }, [
      el("span", { className: "mono", textContent: emp.empCode || "—" }),
      el("span", { className: `tag ${statusTone}`, textContent: emp.status }),
      el("span", { className: "tag", textContent: (emp.employmentType || "").replace("_", " ") || "—" }),
    ]),
  ]));

  // --- employment ---------------------------------------------------------
  const manager = emp.managerId
    ? linkButton("View manager", () => openEmployee(emp.managerId))
    : el("div", { className: "muted", textContent: "—" });

  p.append(section("Employment", detailGrid([
    ["Employee code", emp.empCode || "—"],
    ["Work email", emp.workEmail || "—"],
    ["Designation", emp.designation || "—"],
    ["Department", emp.department || "—"],
    ["Joined on", emp.joinedOn || "—"],
    [emp.exitedOn ? "Exited on" : "Location", emp.exitedOn || emp.location || "—"],
    ["Reports to", manager],
    ["Employment type", (emp.employmentType || "").replace("_", " ") || "—"],
  ])));

  // --- personal (masked unless self or HR admin) ---------------------------
  const personal = [
    ["Personal email", emp.personalEmail],
    ["Phone", emp.phone],
    ["Date of birth", emp.dob],
    ["Address", emp.address],
    ["Emergency contact", emp.emergencyContact],
  ].filter(([, v]) => v);
  // The server masks by replacing characters with bullets, so their presence is
  // how the client knows to explain why a field looks like that.
  const masked = personal.some(([, v]) => String(v).includes("•"));
  if (personal.length) {
    p.append(section("Personal", detailGrid(personal), {
      note: masked
        ? "Some values are masked. Full personal data is visible only to HR admins and to the person themselves — and every unmasked read is written to the audit trail."
        : "You are seeing these in full. This read has been recorded in the audit trail.",
    }));
  }
  p.append(UI.notice(
    "Aadhaar, PAN, bank and salary are not shown because this service does not store them — "
    + "field-level encryption (J08) and managed keys (B10) must land first.",
  ));

  // --- direct reports ------------------------------------------------------
  if (reports.length) {
    p.append(section(`Direct reports (${reports.length})`,
      el("div", { className: "row" },
        reports.map((r) => linkButton(r.name, () => openEmployee(r.id))))));
  }

  // --- leave ---------------------------------------------------------------
  if (balances || leave) {
    const box = el("div");
    if (balances && balances.balances) {
      box.append(table(["Type", "Entitlement", "Used", "Remaining"],
        balances.balances.map((b) => [esc(b.name), String(b.entitlement), String(b.used), String(b.remaining)]),
        { searchable: false, pageSize: 0 }));
    }
    const mine = leave && leave.requests ? leave.requests.filter((r) => r.employeeId === emp.id) : [];
    box.append(el("div", { style: "height:.75rem" }));
    box.append(table(["Type", "Dates", "Days", "Status"],
      mine.map((r) => [
        esc(r.typeCode), `${r.from} → ${r.to}`, String(r.days),
        el("span", { className: `tag ${{ approved: "good", rejected: "bad", pending: "warn" }[r.status] || ""}`, textContent: r.status }),
      ]),
      { pageSize: 10, empty: { title: "No leave requests", message: "Nothing has been applied for." } }));
    p.append(section("Leave", box));
  }

  // --- attendance ----------------------------------------------------------
  if (attendance && attendance.records) {
    const s = attendance.summary || {};
    const box = el("div");
    box.append(el("p", { className: "muted small", textContent:
      `${s.days || 0} day(s) recorded · ${Math.round((s.totalMinutes || 0) / 60)}h total${s.openRecord ? " · currently checked in" : ""}` }));
    box.append(table(["Date", "In", "Out", "Minutes"],
      attendance.records.map((r) => [
        r.date,
        r.checkIn ? new Date(r.checkIn).toLocaleTimeString() : "—",
        r.checkOut ? new Date(r.checkOut).toLocaleTimeString() : "—",
        r.minutesWorked == null ? "—" : String(r.minutesWorked),
      ]),
      { pageSize: 10, empty: { title: "No attendance recorded", message: "This person has not checked in yet." } }));
    p.append(section("Attendance", box));
  }

  // --- assets --------------------------------------------------------------
  if (assetsRes && assetsRes.assets) {
    const held = assetsRes.assets.filter((a) => a.assignedTo === emp.id && !a.returnedAt);
    p.append(section("Assets held", table(
      ["Tag", "Kind", "Model / serial", "Status"],
      held.map((a) => [
        el("span", { className: "mono", textContent: esc(a.tag) }),
        esc((a.kind || "").replace("_", " ")),
        el("span", { className: "mono", textContent: esc(a.serial || a.model || "—") }),
        el("span", { className: `tag ${a.status === "assigned" ? "warn" : "good"}`, textContent: (a.status || "").replace("_", " ") }),
      ]),
      { searchable: false, pageSize: 0, empty: { title: "No assets issued", message: "Nothing is currently assigned to this person." } },
    ), { note: "Outstanding assets block an offboarding from being completed." }));
  }

  // --- documents issued (J17) ---------------------------------------------
  if (docs && docs.documents) {
    p.append(section("Documents issued", table(
      ["Number", "Document", "Issued", "By"],
      docs.documents.map((d) => [
        el("span", { className: "mono", textContent: esc(d.docNo) }),
        el("span", {}, [
          el("span", { textContent: esc(d.kindLabel) }),
          ...(d.revokedAt ? [el("span", { className: "tag bad", textContent: "revoked" })] : []),
        ]),
        new Date(d.issuedAt).toLocaleDateString(),
        esc(d.issuedByEmail || "—"),
      ]),
      { pageSize: 10, empty: { title: "No documents issued", message: "Letters and certificates issued to this person will appear here." } },
    ), { note: "The register keeps a fingerprint of each issued file, never the file or any salary figure it stated." }));
  }

  // --- lifecycle -----------------------------------------------------------
  if (lifecycle && lifecycle.workflows) {
    const mine = lifecycle.workflows.filter((w) => w.employeeId === emp.id);
    if (mine.length) {
      const box = el("div");
      for (const wf of mine) {
        box.append(el("div", { className: "spread" }, [
          el("strong", { textContent: wf.kind }),
          el("span", { className: `tag ${wf.status === "complete" ? "good" : "warn"}`, textContent: `${wf.status} · ${wf.openItems} open` }),
        ]));
        const done = wf.items.filter((i) => i.done).length;
        box.append(el("p", { className: "muted small", textContent: `${done} of ${wf.items.length} items ticked` }));
      }
      p.append(section("Joiner / leaver", box, { note: "Manage these on the Joiners & leavers tab." }));
    }
  }
}

// ──────────────────────────────── leave ───────────────────────────────
// J20 — month grid, holiday list, work-week editor. Fetched on demand: app.js
// had 1,944 bytes of raw-JS budget left and this is nowhere near that small.
// J22 — the batch issue screen, fetched on demand.
let batchLoading = null;
async function renderBatch() {
  batchLoading = batchLoading || new Promise((ok, no) => {
    const s = el("script", { src: "/batch.js" });
    s.onload = ok; s.onerror = () => no(new Error("The batch screen could not be loaded."));
    document.head.append(s);
  });
  await batchLoading;
  await window.HRBatch.render($("panel"));
}

// J23 — eleven templates' worth of editable prose, plus history and preview.
// Opened when somebody rewords a letter, which is rarer than never.
let letterCopyLoading = null;
async function renderLetterCopy() {
  letterCopyLoading = letterCopyLoading || new Promise((ok, no) => {
    const s = el("script", { src: "/lettercopy.js" });
    s.onload = ok; s.onerror = () => no(new Error("The letter wording screen could not be loaded."));
    document.head.append(s);
  });
  await letterCopyLoading;
  await window.HRLetterCopy.render($("panel"));
}

let calendarLoading = null;
async function renderCalendar() {
  calendarLoading = calendarLoading || new Promise((ok, no) => {
    const s = el("script", { src: "/calendar.js" });
    s.onload = ok; s.onerror = () => no(new Error("The calendar could not be loaded."));
    document.head.append(s);
  });
  await calendarLoading;
  await window.HRCalendar.render($("panel"));
}

async function renderLeave() {
  const [{ requests }, types] = await Promise.all([
    api("GET", "/api/v1/leave"),
    api("GET", "/api/v1/leave/types"),
  ]);
  const p = $("panel"); p.innerHTML = "";
  p.append(el("h1", { textContent: "Leave" }));

  if (ME.employeeId) {
    const { balances } = await api("GET", "/api/v1/leave/balances");
    const card = el("div", { className: "card" });
    card.append(el("h2", { textContent: "Your balance" }));
    card.append(table(["Type", "Entitlement", "Used", "Remaining"],
      balances.map((b) => [esc(b.name), String(b.entitlement), String(b.used), String(b.remaining)])));
    p.append(card);

    const apply = el("div", { className: "card" });
    apply.append(el("h2", { textContent: "Apply for leave" }));
    const sel = el("select");
    types.types.forEach((t) => sel.append(el("option", { value: t.id, textContent: t.name })));
    const from = el("input", { type: "date" }), to = el("input", { type: "date" }), reason = el("input");
    const startHalf = el("input", { type: "checkbox" }), endHalf = el("input", { type: "checkbox" });
    const grid = el("div", { className: "grid two" }, [
      el("label", { textContent: "Type" }, sel),
      el("label", { textContent: "Reason" }, reason),
      el("label", { textContent: "From" }, from),
      el("label", { textContent: "To" }, to),
      el("label", { textContent: "First day is a half day" }, startHalf),
      el("label", { textContent: "Last day is a half day" }, endHalf),
    ]);
    const msg = el("div");
    // J20 — quote the cost before it is spent, from the same engine that does
    // the deducting. Friday to Monday used to take four days off a balance.
    const quote = el("div", { className: "muted small" });
    const requote = async () => {
      quote.textContent = "";
      if (!from.value || !to.value) return;
      const q = new URLSearchParams({ from: from.value, to: to.value, startHalf: startHalf.checked, endHalf: endHalf.checked });
      try {
        const r = await api("GET", `/api/v1/leave/preview?${q}`);
        if (r.error) { quote.textContent = r.error; return; }
        const off = [r.weeklyOff ? `${r.weeklyOff} weekly off` : null]
          .concat(r.holidays.map((h) => `${h.date} ${h.name}`)).filter(Boolean);
        quote.textContent = `${r.days} day${r.days === 1 ? "" : "s"} from your balance`
          + (off.length ? ` — not counted: ${off.join(", ")}` : "");
      } catch { /* advisory only; Apply reports properly */ }
    };
    [from, to, startHalf, endHalf].forEach((i) => { i.onchange = requote; });
    const btn = el("button", { className: "btn", textContent: "Apply", type: "button" });
    btn.onclick = async () => {
      try {
        await api("POST", "/api/v1/leave", {
          typeId: sel.value, from: from.value, to: to.value, reason: reason.value.trim(),
          startHalf: startHalf.checked, endHalf: endHalf.checked,
        });
        renderLeave();
      } catch (e) { msg.innerHTML = ""; msg.append(el("div", { className: "notice bad", textContent: e.message })); }
    };
    apply.append(grid, quote, el("div", { className: "row" }, btn), msg);
    p.append(apply);
  }

  const rows = requests.map((r) => {
    const actions = el("div", { className: "row" });
    const mine = r.employeeId === ME.employeeId;
    if (r.status === "pending" && can("leave:decide") && !mine) {
      ["approved", "rejected"].forEach((d) => {
        const b = el("button", { className: `btn small${d === "rejected" ? " ghost" : ""}`, textContent: d === "approved" ? "Approve" : "Reject", type: "button" });
        b.onclick = async () => { await api("POST", `/api/v1/leave/${r.id}/decision`, { decision: d }); renderLeave(); };
        actions.append(b);
      });
    } else if (r.status === "pending" && mine) {
      const b = el("button", { className: "btn small ghost", textContent: "Cancel", type: "button" });
      b.onclick = async () => { await api("POST", `/api/v1/leave/${r.id}/cancel`); renderLeave(); };
      actions.append(b);
    }
    const tone = { approved: "good", rejected: "bad", pending: "warn", cancelled: "" }[r.status] || "";
    return [
      esc(r.employeeName || "—"), esc(r.typeCode), `${r.from} → ${r.to}`, String(r.days),
      el("span", { className: `tag ${tone}`, textContent: r.status }), actions,
    ];
  });
  const card = el("div", { className: "card" });
  card.append(el("h2", { textContent: "Requests" }));
  card.append(rows.length ? table(["Employee", "Type", "Dates", "Days", "Status", ""], rows, { exportName: "leave-requests" })
    : el("p", { className: "muted", textContent: "No requests." }));
  p.append(card);
}

// ───────────────────────────── attendance ─────────────────────────────
async function renderAttendance() {
  const p = $("panel"); p.innerHTML = "";
  p.append(el("h1", { textContent: "Attendance" }));

  if (ME.employeeId) {
    const mine = await api("GET", "/api/v1/attendance");
    const card = el("div", { className: "card" });
    const open = mine.summary.openRecord;
    const btn = el("button", { className: "btn", textContent: open ? "Check out" : "Check in", type: "button" });
    const msg = el("div");
    btn.onclick = async () => {
      try { await api("POST", `/api/v1/attendance/check-${open ? "out" : "in"}`); renderAttendance(); }
      catch (e) { msg.innerHTML = ""; msg.append(el("div", { className: "notice bad", textContent: e.message })); }
    };
    card.append(el("h2", { textContent: "Today" }),
      el("p", { className: "muted small", textContent: `${mine.summary.days} day(s) recorded · ${Math.round(mine.summary.totalMinutes / 60)}h total` }),
      el("div", { className: "row" }, btn), msg);
    card.append(table(["Date", "In", "Out", "Minutes"],
      mine.records.slice(0, 10).map((r) => [
        r.date,
        r.checkIn ? new Date(r.checkIn).toLocaleTimeString() : "—",
        r.checkOut ? new Date(r.checkOut).toLocaleTimeString() : "—",
        r.minutesWorked == null ? "—" : String(r.minutesWorked),
      ])));
    p.append(card);
  }

  if (can("attendance:read.team")) {
    const t = await api("GET", "/api/v1/attendance/today");
    const card = el("div", { className: "card" });
    card.append(el("h2", { textContent: `Team — ${t.date}` }));
    card.append(table(["Code", "Name", "Status"], t.rows.map((r) => [
      el("span", { className: "mono", textContent: esc(r.empCode) }),
      esc(r.name),
      el("span", { className: `tag ${r.status === "complete" ? "good" : r.status === "checked_in" ? "warn" : ""}`, textContent: r.status.replace("_", " ") }),
    ])));
    p.append(card);
  }
}

// ─────────────────────────────── assets ───────────────────────────────
async function renderAssets() {
  const { assets } = await api("GET", "/api/v1/assets");
  const p = $("panel"); p.innerHTML = "";
  p.append(el("h1", { textContent: "Assets" }));

  p.append(table(["Tag", "Kind", "Model / serial", "Assigned to", "Status", ""], assets.map((a) => {
    const actions = el("div", { className: "row" });
    if (can("asset:assign")) {
      if (a.assignedTo) {
        const b = el("button", { className: "btn small ghost", textContent: "Return", type: "button" });
        b.onclick = async () => { await api("POST", `/api/v1/assets/${a.id}/return`); renderAssets(); };
        actions.append(b);
      }
    }
    return [
      el("span", { className: "mono", textContent: esc(a.tag) }),
      esc(a.kind.replace("_", " ")),
      el("span", { className: "mono", textContent: esc(a.serial || a.model || "—") }),
      esc(a.assignedToName || "—"),
      el("span", { className: `tag ${a.status === "assigned" ? "warn" : "good"}`, textContent: a.status.replace("_", " ") }),
      actions,
    ];
  }), { exportName: "assets" }));

  if (can("asset:assign")) {
    const card = el("div", { className: "card" });
    card.append(el("h2", { textContent: "Register an asset" }));
    const tag = el("input"), model = el("input"), serial = el("input");
    const kind = el("select");
    (await api("GET", "/api/v1/assets/kinds")).kinds.forEach((k) => kind.append(el("option", { value: k, textContent: k.replace("_", " ") })));
    const msg = el("div");
    const btn = el("button", { className: "btn", textContent: "Register", type: "button" });
    btn.onclick = async () => {
      try { await api("POST", "/api/v1/assets", { tag: tag.value.trim(), kind: kind.value, model: model.value.trim(), serial: serial.value.trim() }); renderAssets(); }
      catch (e) { msg.innerHTML = ""; msg.append(el("div", { className: "notice bad", textContent: e.message })); }
    };
    card.append(el("div", { className: "grid two" }, [
      el("label", { textContent: "Asset tag" }, tag),
      el("label", { textContent: "Kind" }, kind),
      el("label", { textContent: "Model" }, model),
      el("label", { textContent: "Serial (device serials link to the fleet)" }, serial),
    ]), el("div", { className: "row" }, btn), msg);
    p.append(card);
  }
}

// ────────────────────────────── lifecycle ─────────────────────────────
async function renderLifecycle() {
  const [{ workflows }, { employees }] = await Promise.all([
    api("GET", "/api/v1/lifecycle"), api("GET", "/api/v1/employees"),
  ]);
  const p = $("panel"); p.innerHTML = "";
  p.append(el("h1", { textContent: "Joiners & leavers" }));
  p.append(el("div", { className: "notice", textContent:
    "Offboarding disables the HR account and kills its sessions immediately. Every other system is still manual until joiner–leaver automation (B19) exists — a workflow cannot be closed while any access item is open." }));

  if (can("lifecycle:manage")) {
    const card = el("div", { className: "card" });
    const sel = el("select");
    employees.filter((e) => e.status !== "exited").forEach((e) => sel.append(el("option", { value: e.id, textContent: `${e.name} (${e.empCode})` })));
    const lwd = el("input", { type: "date" });
    const msg = el("div");
    const mk = (label, path, extra) => {
      const b = el("button", { className: `btn${label === "Start onboarding" ? "" : " ghost"}`, textContent: label, type: "button" });
      b.onclick = async () => {
        try { await api("POST", path, { employeeId: sel.value, ...extra() }); renderLifecycle(); }
        catch (e) { msg.innerHTML = ""; msg.append(el("div", { className: "notice bad", textContent: e.message })); }
      };
      return b;
    };
    card.append(el("h2", { textContent: "Start a workflow" }),
      el("div", { className: "grid two" }, [
        el("label", { textContent: "Employee" }, sel),
        el("label", { textContent: "Last working day (offboarding)" }, lwd),
      ]),
      el("div", { className: "row" }, [
        mk("Start onboarding", "/api/v1/lifecycle/onboard", () => ({})),
        mk("Start offboarding", "/api/v1/lifecycle/offboard", () => ({ lastWorkingDay: lwd.value })),
      ]), msg);
    p.append(card);
  }

  for (const wf of workflows) {
    const card = el("div", { className: "card" });
    card.append(el("div", { className: "spread" }, [
      el("h2", { textContent: `${wf.kind} — ${wf.employeeName || wf.employeeId}` }),
      el("span", { className: `tag ${wf.status === "complete" ? "good" : "warn"}`, textContent: `${wf.status} · ${wf.openItems} open` }),
    ]));
    const list = el("div");
    wf.items.forEach((item) => {
      const row = el("div", { className: "row", style: "padding:.35rem 0;border-bottom:1px solid var(--hairline)" });
      row.append(el("span", { textContent: item.done ? "✓" : "○", className: item.done ? "" : "muted", style: "width:1.2rem" }));
      row.append(el("span", { textContent: item.label, className: item.done ? "muted small" : "small" }));
      if (item.access) row.append(el("span", { className: "tag bad", textContent: "access" }));
      if (!item.done && wf.status === "open" && can("lifecycle:manage")) {
        const b = el("button", { className: "btn small ghost", textContent: "Done", type: "button" });
        b.onclick = async () => {
          try { await api("POST", `/api/v1/lifecycle/${wf.id}/items/${item.key}`); renderLifecycle(); }
          catch (e) { UI.toast(e.message, "bad"); }
        };
        row.append(b);
      }
      list.append(row);
    });
    card.append(list);
    if (wf.status === "open" && can("lifecycle:manage")) {
      const done = el("button", { className: "btn", textContent: "Complete workflow", type: "button", style: "margin-top:.75rem" });
      done.onclick = async () => {
        try { await api("POST", `/api/v1/lifecycle/${wf.id}/complete`); renderLifecycle(); }
        catch (e) { UI.toast(e.message, "bad"); }
      };
      card.append(done);
    }
    p.append(card);
  }
}

// ─────────────────────── documents & letters (J17) ────────────────────
//
// The form is built from the server's own template catalogue rather than a
// hard-coded list, so adding a template in lib/letters.js makes it appear here
// without touching this file.
//
// Compensation is typed in each time on purpose. The portal never stored it,
// so there is nothing to pre-fill from — see the header of lib/letters.js.

/**
 * Form label for a template parameter. The server supplies a written label for
 * the fields whose camelCase does not survive being un-camel-cased; everything
 * else gets the generic transform ("joiningDate" → "Joining date").
 */
function fieldLabel(name, labels = {}) {
  if (labels[name]) return labels[name];
  const pretty = name.replace(/([A-Z])/g, " $1").replace(/\s+/g, " ").trim().toLowerCase();
  return pretty.charAt(0).toUpperCase() + pretty.slice(1);
}

// Which fields are dates and which are money comes from the SERVER's own
// declaration (kinds[].dateFields / moneyFields), not from a regex over the
// field name — /to$/i also matches "reportingTo", which turned a text box into
// a date picker and made the server reject a valid offer letter.
const LONG_FIELD = /details|address|clearance|conduct|purpose|subject|correction/i;

/* The letter endpoint is a POST that answers with a PDF, so it cannot be a
 * plain link — fetch it with the bearer token and open the blob. */
async function fetchLetter(kind, body, buttonEl) {
  const label = buttonEl.textContent;
  buttonEl.textContent = "…"; buttonEl.disabled = true;
  try {
    const res = await fetch(`/api/v1/letters/${kind}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      let msg = `Could not produce the document (HTTP ${res.status}).`;
      try {
        const j = await res.json();
        if (j && j.message) msg = j.message + (j.fields ? ` (${j.fields.join(", ")})` : "");
      } catch { /* not JSON */ }
      throw new Error(msg);
    }
    const url = URL.createObjectURL(await res.blob());
    window.open(url, "_blank");
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return res.headers.get("x-document-number");
  } finally { buttonEl.textContent = label; buttonEl.disabled = false; }
}

async function renderLetters() {
  const [{ kinds, blocked, note }, { employees }, org] = await Promise.all([
    api("GET", "/api/v1/letters/kinds"),
    api("GET", "/api/v1/employees"),
    api("GET", "/api/v1/organisation"),
  ]);
  const p = $("panel"); p.innerHTML = "";
  p.append(el("h1", { textContent: "Documents" }));

  if (!org.organisation || !org.organisation.legalName) {
    p.append(el("div", { className: "notice bad", textContent:
      "No issuing entity is configured, so there is no letterhead to print on. An administrator must set it "
      + "(PUT /api/v1/organisation) before any letter can be issued." }));
  }

  if (can("letter:issue")) {
    const card = el("div", { className: "card" });
    card.append(el("h2", { textContent: "Issue a document" }));
    card.append(el("div", { className: "notice", textContent: note }));

    const kindSel = el("select");
    kinds.forEach((k) => kindSel.append(el("option", { value: k.key, textContent: k.label })));
    const empSel = el("select");
    employees.forEach((e) => empSel.append(el("option", { value: e.id, textContent: `${e.name} (${e.empCode})` })));

    card.append(el("div", { className: "grid two" }, [
      el("label", { textContent: "Document" }, kindSel),
      el("label", { textContent: "Employee" }, empSel),
    ]));

    const about = el("p", { className: "muted small" });
    const fieldBox = el("div", { className: "grid two" });
    const msg = el("div");
    let inputs = {};

    // Rebuild the field set whenever the template changes: each one declares
    // what it needs, and showing a "joining date" box on a warning letter would
    // only invite somebody to fill it in.
    const buildFields = () => {
      const k = kinds.find((x) => x.key === kindSel.value);
      fieldBox.innerHTML = ""; inputs = {};
      about.textContent = k.summary
        + (k.requiresStatus ? ` Requires the employee to be "${k.requiresStatus}".` : "");

      const dates = new Set(k.dateFields || []);
      const monies = new Set(k.moneyFields || []);
      const bools = new Set(k.boolFields || []);
      const add = (name, required) => {
        let input;
        if (bools.has(name)) {
          input = el("select");
          [["", "No"], ["true", "Yes"]].forEach(([v, t]) =>
            input.append(el("option", { value: v, textContent: t })));
        } else if (LONG_FIELD.test(name)) {
          input = el("textarea", { rows: 3 });
        } else {
          input = el("input", dates.has(name) ? { type: "date" }
            : monies.has(name) || /Months$|Days$|Warnings$/.test(name) ? { type: "number", min: "0" }
              : { type: "text" });
        }
        inputs[name] = input;
        fieldBox.append(el("label", { textContent: fieldLabel(name, k.labels) + (required ? " *" : "") }, input));
      };
      k.needs.forEach((f) => add(f, true));
      (k.optional || []).forEach((f) => add(f, false));

      if (k.carriesCompensation)
        fieldBox.append(el("div", { className: "notice", textContent:
          "Any figure you enter is printed on the letter and then discarded. It is never saved, so reissuing "
          + "this letter means typing it again." }));
    };
    kindSel.onchange = buildFields;
    buildFields();

    card.append(about, fieldBox);

    const collect = () => {
      const body = { employeeId: empSel.value };
      Object.entries(inputs).forEach(([k, i]) => {
        const v = String(i.value ?? "").trim();
        if (!v) return;
        body[k] = /^(true|false)$/.test(v) ? v === "true" : v;
      });
      return body;
    };

    const preview = el("button", { className: "btn ghost", type: "button", textContent: "Preview (specimen)" });
    preview.onclick = async () => {
      msg.innerHTML = "";
      try { await fetchLetter(kindSel.value, { ...collect(), draft: true }, preview); }
      catch (e) { msg.append(el("div", { className: "notice bad", textContent: e.message })); }
    };

    const issue = el("button", { className: "btn", type: "button", textContent: "Issue" });
    issue.onclick = async () => {
      msg.innerHTML = "";
      try {
        const no = await fetchLetter(kindSel.value, collect(), issue);
        // R03 — a toast outlives the panel re-render below. The inline notice
        // this replaces was destroyed by the refresh before it could be read,
        // so the document number never reached the person who issued it.
        UI.toast(`Issued as ${no}. The PDF has opened in a new tab.`, "good", { timeout: 9000 });
        renderLetters();
      } catch (e) { msg.append(el("div", { className: "notice bad", textContent: e.message })); }
    };

    card.append(el("div", { className: "row" }, [preview, issue]), msg);
    p.append(card);
  }

  // --- the register ---
  const { documents, count } = await api("GET", "/api/v1/letters/register");
  const reg = el("div", { className: "card" });
  reg.append(el("div", { className: "spread" }, [
    el("h2", { textContent: "Issued documents" }),
    el("span", { className: "muted small", textContent: `${count} on record` }),
  ]));

  if (!documents.length) {
    reg.append(el("p", { className: "muted", textContent: "Nothing has been issued yet." }));
  } else {
    reg.append(table(
      ["Number", "Document", "Employee", "Issued", "By", "Fingerprint", ""],
      documents.map((d) => {
        const actions = el("div", { className: "row" });
        if (can("letter:issue") && !d.revokedAt) {
          const b = el("button", { className: "btn small ghost", type: "button", textContent: "Revoke" });
          b.onclick = async () => {
            // The server refuses a revocation with no reason, so `required`
            // here matches it rather than letting the request fail. A null
            // result means cancelled; an empty string can no longer happen.
            const reason = await UI.prompt("Why is this document being revoked?", {
              title: `Revoke ${d.docNo}`,
              multiline: true,
              required: true,
              placeholder: "e.g. superseded by a corrected offer",
              confirmLabel: "Revoke document",
            });
            if (reason == null) return;
            try {
              await api("POST", `/api/v1/letters/${d.id}/revoke`, { reason });
              UI.toast(`${d.docNo} revoked. It stays on the register and verification now reports it.`, "good");
              renderLetters();
            } catch (e) { UI.toast(e.message, "bad"); }
          };
          actions.append(b);
        }
        return [
          el("span", { className: "mono", textContent: esc(d.docNo) }),
          el("span", {}, [
            el("span", { textContent: esc(d.kindLabel) }),
            ...(d.revokedAt ? [el("span", { className: "tag bad", textContent: "revoked" })] : []),
          ]),
          `${esc(d.employeeName)} (${esc(d.employeeCode || "—")})`,
          el("span", { className: "small", textContent: new Date(d.issuedAt).toLocaleDateString() }),
          el("span", { className: "small", textContent: esc(d.issuedByEmail || "—") }),
          // The SHA-256 is what makes a letter somebody produces years later
          // checkable — the portal keeps this instead of the document.
          el("span", { className: "mono small", title: d.sha256, textContent: String(d.sha256).slice(0, 12) + "…" }),
          actions,
        ];
      }),
    ));
    reg.append(el("p", { className: "muted small", textContent:
      "The register records that a document was issued and the fingerprint of the exact file. It does not keep "
      + "the document, and it never keeps a salary figure — so a letter carrying compensation cannot be "
      + "regenerated from here." }));
  }
  p.append(reg);

  // --- what is refused, and why ---
  const b = el("div", { className: "card" });
  b.append(el("h2", { textContent: "Not available" }));
  b.append(el("p", { className: "small muted", textContent:
    "These are computed from payroll, and payroll does not exist yet. The portal refuses them by name rather "
    + "than printing a figure no payroll run ever produced." }));
  const ul = el("ul", { className: "small" });
  blocked.forEach((x) => ul.append(el("li", {
    textContent: `${x.name} — blocked by ${x.blockedBy.join(", ")}`,
  })));
  b.append(ul);
  p.append(b);
}

// ─────────────────────────────── org chart ────────────────────────────
//
// J19 — GET /api/v1/employees/org-chart has existed since J02 and nothing has
// ever drawn it. It returns a flat node list plus `roots` (the ids with no
// manager), and the obvious implementation — walk from `roots` — loses people.
//
// Measured against this service: seed nine employees, then offboard one middle
// manager through the portal's own /lifecycle/offboard flow. The endpoint filters
// `status === "exited"`, and offboarding does NOT reassign that manager's reports,
// so afterwards 8 nodes came back with 1 root and only 6 reachable. Two employees
// held a managerId pointing at a record no longer in the list. A chart drawn from
// `roots` would have shown 6 of 8 people and said nothing about the other two.
//
// So the tree is built from every node, not from `roots`: anyone whose manager is
// missing becomes a root of their own subtree and is reported separately, by name.
// An org chart that quietly omits staff is worse than no org chart, because it
// looks complete.
function buildForest(nodes) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const children = new Map();
  const roots = [];
  const orphans = [];

  for (const n of nodes) {
    const hasManager = n.managerId && byId.has(n.managerId);
    if (!n.managerId) roots.push(n);
    else if (!hasManager) orphans.push(n);
    if (hasManager) {
      if (!children.has(n.managerId)) children.set(n.managerId, []);
      children.get(n.managerId).push(n);
    }
  }
  const byName = (a, b) => a.name.localeCompare(b.name);
  roots.sort(byName);
  orphans.sort(byName);
  for (const list of children.values()) list.sort(byName);
  return { byId, children, roots, orphans };
}

/** Count a subtree, cycle-safe. */
function subtreeSize(id, children, seen = new Set()) {
  if (seen.has(id)) return 0;
  seen.add(id);
  let n = 0;
  for (const c of children.get(id) || []) n += 1 + subtreeSize(c.id, children, seen);
  return n;
}

function orgNode(node, children, seen) {
  const li = el("li", { className: "org-li" });

  // A cycle is a data fault, not an impossibility: managerId is a free-form id
  // and nothing in the service refuses A -> B -> A. Rendering it would recurse
  // until the tab died, so it is stated and stopped.
  if (seen.has(node.id)) {
    li.append(el("div", { className: "org-node org-node-cycle" }, [
      el("span", { className: "org-name", textContent: esc(node.name) }),
      el("span", { className: "muted small", textContent: "already shown above — reporting line loops back" }),
    ]));
    return li;
  }
  seen.add(node.id);

  const kids = children.get(node.id) || [];
  const box = el("div", { className: "org-node" });

  const head = el("div", { className: "org-head" });
  if (kids.length) {
    // A real button with aria-expanded, so the keyboard and a screen reader get
    // the same control the mouse does (R05).
    const toggle = el("button", { type: "button", className: "org-toggle", textContent: "−" });
    toggle.setAttribute("aria-expanded", "true");
    toggle.setAttribute("aria-label", `Collapse the ${kids.length} report(s) under ${node.name}`);
    head.append(toggle);
    li.dataset.hasKids = "1";
  } else {
    head.append(el("span", { className: "org-toggle org-toggle-empty", "aria-hidden": "true" }));
  }

  head.append(linkButton(node.name, () => openEmployee(node.id)));
  head.append(el("span", { className: "mono small muted", textContent: esc(node.empCode) }));
  box.append(head);

  const meta = [node.designation, node.department].filter(Boolean).map(esc).join(" · ");
  if (meta) box.append(el("div", { className: "org-meta small muted", textContent: meta }));
  if (kids.length) {
    const total = subtreeSize(node.id, children, new Set());
    box.append(el("span", { className: "tag org-count", textContent:
      kids.length === total ? `${kids.length} report(s)` : `${kids.length} direct · ${total} in total` }));
  }
  li.append(box);

  if (kids.length) {
    const ul = el("ul", { className: "org-children" });
    kids.forEach((c) => ul.append(orgNode(c, children, seen)));
    li.append(ul);
    const toggle = head.querySelector(".org-toggle");
    toggle.onclick = () => {
      const open = toggle.getAttribute("aria-expanded") === "true";
      toggle.setAttribute("aria-expanded", String(!open));
      toggle.textContent = open ? "+" : "−";
      ul.hidden = open;
    };
  }
  return li;
}

async function renderOrgChart() {
  const { nodes } = await api("GET", "/api/v1/employees/org-chart");
  const p = $("panel"); p.innerHTML = "";
  const { children, roots, orphans } = buildForest(nodes);

  p.append(el("div", { className: "spread" }, [
    el("h1", { textContent: "Org chart" }),
    el("span", { className: "muted small", textContent: `${nodes.length} current employee(s)` }),
  ]));

  if (!nodes.length) {
    p.append(UI.emptyState({
      title: "Nobody to chart yet",
      message: "The chart draws itself from who reports to whom. Add employees and set their manager.",
    }));
    return;
  }

  const seen = new Set();
  const chart = el("div", { className: "card org-chart" });
  if (roots.length) {
    const ul = el("ul", { className: "org-root" });
    roots.forEach((r) => ul.append(orgNode(r, children, seen)));
    chart.append(ul);
  }
  p.append(chart);

  // The measured case, surfaced rather than swallowed.
  if (orphans.length) {
    const box = el("div", { className: "card org-orphans" });
    box.append(el("h2", { textContent: `Reporting line broken (${orphans.length})` }));
    box.append(UI.notice(
      "These employees report to someone who has exited, so they hang off no part of the chart above. "
      + "Set a current manager on each record and they will appear in the tree.", "warn"));
    const ul = el("ul", { className: "org-root" });
    orphans.forEach((o) => ul.append(orgNode(o, children, seen)));
    box.append(ul);
    p.append(box);
  }

  // Anything still unseen would be a defect in this renderer rather than in the
  // data, so it fails loudly here instead of going missing in a printout.
  const missing = nodes.filter((n) => !seen.has(n.id));
  if (missing.length) {
    p.append(UI.notice(
      `${missing.length} employee(s) could not be placed in the chart: `
      + `${missing.map((m) => `${m.name} (${m.empCode})`).join(", ")}. This is a bug in the chart, not in the data.`,
      "bad"));
  }
}

// ──────────────────────────────── audit ───────────────────────────────
async function renderAudit() {
  const [{ entries, total }, chain] = await Promise.all([
    api("GET", "/api/v1/audit?limit=100"), api("GET", "/api/v1/audit/verify"),
  ]);
  const p = $("panel"); p.innerHTML = "";
  p.append(el("h1", { textContent: "Audit trail" }));
  p.append(el("div", {
    className: `notice ${chain.ok ? "good" : "bad"}`,
    textContent: chain.ok
      ? `Hash chain intact across all ${chain.length} entries.`
      : `CHAIN BROKEN at entry ${chain.brokenAt} (${chain.reason}). Someone edited or deleted history.`,
  }));
  p.append(el("p", { className: "muted small", textContent: `Showing the most recent ${entries.length} of ${total}. Reads are logged as well as writes.` }));
  p.append(table(["When", "Who", "Action", "Subject", "Result"], entries.map((e) => [
    el("span", { className: "small", textContent: new Date(e.at).toLocaleString() }),
    el("span", { className: "small", textContent: esc(e.actorEmail || "—") }),
    el("span", { className: "mono", textContent: esc(e.action) }),
    el("span", { className: "small", textContent: esc(e.detail || e.subjectId || "—") }),
    el("span", { className: `tag ${e.outcome === "ok" ? "good" : "bad"}`, textContent: e.outcome }),
  ]), { exportName: "audit-trail", density: true, pageSize: 25 }));
}

// Resume an existing session if the tab was reloaded.
if (TOKEN) start().catch(() => signOut());


// ────────────────────────────── accounts (B07) ──────────────────────────
// Create staff and decide what they can reach. Superadmins see every portal
// and every level; an admin sees only the HR portal and can only hand out
// Manager or Staff. A manager or staff member never reaches this tab at all —
// and if they call the endpoints directly, the server refuses them too.
async function renderAccounts() {
  const { accounts } = await api("GET", "/api/v1/accounts");
  const p = $("panel"); p.innerHTML = "";

  p.append(el("div", { className: "spread" }, [
    el("h1", { textContent: "Accounts" }),
    el("span", { className: "muted small", textContent: `${accounts.length} account(s) you can manage` }),
  ]));

  p.append(el("div", { className: "notice", textContent:
    ACCOUNTS.yourLevel === "superadmin"
      ? "You can create accounts for any portal at any level. One person gets ONE login and ONE authenticator entry across everything you grant them."
      : "You can add Manager and Staff accounts to the HR portal. Only a superadmin can grant the grower or sales portals, or create another admin." }));

  // --- create ---
  const msg = el("div");
  const f = { name: el("input", { type: "text", placeholder: "Full name" }),
              email: el("input", { type: "email", placeholder: "name@dotasaraagrotech.in" }),
              password: el("input", { type: "text", placeholder: "at least 12 characters" }) };

  // One level picker per portal this actor may grant. "No access" is the
  // default for every portal — access should be chosen, never inherited.
  const pickers = ACCOUNTS.services.map((svc) => {
    const sel = el("select");
    sel.append(el("option", { value: "", textContent: "No access" }));
    ACCOUNTS.levels.forEach((l) => sel.append(el("option", { value: l.key, textContent: l.label })));
    return { svc, sel, row: el("label", { textContent: svc.label || svc.key }, [sel]) };
  });

  const create = el("button", { className: "btn", type: "button", textContent: "Create account" });
  create.onclick = async () => {
    const grants = {};
    pickers.forEach(({ svc, sel }) => { if (sel.value) grants[svc.key] = sel.value; });
    try {
      const r = await api("POST", "/api/v1/accounts", {
        name: f.name.value.trim(), email: f.email.value.trim(),
        password: f.password.value, grants,
      });
      note(msg.id || "panel", "");
      msg.innerHTML = "";
      msg.append(el("div", { className: "notice good", textContent: r.message }));
      renderAccounts();
    } catch (e) {
      msg.innerHTML = "";
      msg.append(el("div", { className: "notice bad", textContent: e.message }));
    }
  };

  const form = el("div", { className: "card" }, [
    el("h2", { textContent: "Add someone" }),
    el("p", { className: "muted small", textContent:
      "You choose the password and give it to them. They must change it and enrol an authenticator at their first sign-in." }),
    el("label", { textContent: "Name" }, [f.name]),
    el("label", { textContent: "Work email" }, [f.email]),
    el("label", { textContent: "Temporary password" }, [f.password]),
    ...pickers.map((x) => x.row),
    create, msg,
  ]);
  p.append(form);

  // --- existing ---
  const levelNames = Object.fromEntries(ACCOUNTS.levels.map((l) => [l.key, l.label]));
  const describe = (grants) => Object.entries(grants)
    .map(([svc, lvl]) => `${svc}: ${levelNames[lvl] || lvl}`).join(" · ") || "no access";

  p.append(el("h2", { textContent: "Existing accounts" }));
  p.append(table(
    ["Name", "Email", "Access", "2FA", "Status"],
    accounts.map((a) => [
      esc(a.name),
      el("span", { className: "mono", textContent: esc(a.email) }),
      el("span", { className: "small", textContent: describe(a.grants) }),
      el("span", { className: `tag ${a.totpEnabled ? "good" : "warn"}`,
                   textContent: a.totpEnabled ? "enrolled" : "not yet" }),
      el("span", { className: `tag ${a.disabledAt ? "bad" : "good"}`,
                   textContent: a.disabledAt ? "disabled" : "active" }),
    ]), { exportName: "accounts" }));
}
