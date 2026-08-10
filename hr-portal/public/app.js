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
const TABS = [
  { id: "people", label: "People", show: () => true, render: renderPeople },
  { id: "leave", label: "Leave", show: () => can("leave:read.self"), render: renderLeave },
  { id: "attendance", label: "Attendance", show: () => can("attendance:read.self"), render: renderAttendance },
  { id: "assets", label: "Assets", show: () => can("asset:read.self"), render: renderAssets },
  { id: "lifecycle", label: "Joiners & leavers", show: () => can("lifecycle:read"), render: renderLifecycle },
  { id: "letters", label: "Documents", show: () => can("letter:read"), render: renderLetters },
  { id: "audit", label: "Audit", show: () => can("audit:read"), render: renderAudit },
  // B07 — only a superadmin or an admin ever sees this.
  { id: "accounts", label: "Accounts", show: () => ACCOUNTS.canManage, render: renderAccounts },
];

function buildTabs() {
  const nav = $("tabs");
  nav.innerHTML = "";
  const active = TABS.filter((t) => t.show());
  active.forEach((t, i) => {
    const b = el("button", { textContent: t.label, type: "button" });
    b.setAttribute("aria-selected", String(i === 0));
    b.onclick = () => {
      [...nav.children].forEach((c) => c.setAttribute("aria-selected", "false"));
      b.setAttribute("aria-selected", "true");
      open(t);
    };
    nav.append(b);
  });
  if (active.length) open(active[0]);
}

async function open(tab) {
  $("panel").innerHTML = '<p class="muted">Loading…</p>';
  try { await tab.render(); }
  catch (e) { $("panel").innerHTML = ""; $("panel").append(el("div", { className: "notice bad", textContent: e.message })); }
}

/* R04 — tables come from the shared kit. Same signature, so the call sites
 * below read as they did, but every table now states its row count and gains
 * sorting, filtering and paging once it is long enough to need them.
 * `opts` passes through to UI.dataTable — { pageSize, searchable, empty }. */
const table = (headers, rows, opts) => UI.table(headers, rows, opts);

// ─────────────────────────────── people ───────────────────────────────
async function renderPeople() {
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
      esc(e.name),
      esc(e.designation || "—"),
      esc(e.department || "—"),
      el("span", { className: "mono", textContent: esc(e.phone || "—") }),
      el("span", { className: `tag ${e.status === "active" ? "good" : e.status === "exited" ? "bad" : "warn"}`, textContent: e.status }),
    ]),
  ));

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

// ──────────────────────────────── leave ───────────────────────────────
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
    const grid = el("div", { className: "grid two" }, [
      el("label", { textContent: "Type" }, sel),
      el("label", { textContent: "Reason" }, reason),
      el("label", { textContent: "From" }, from),
      el("label", { textContent: "To" }, to),
    ]);
    const msg = el("div");
    const btn = el("button", { className: "btn", textContent: "Apply", type: "button" });
    btn.onclick = async () => {
      try {
        await api("POST", "/api/v1/leave", { typeId: sel.value, from: from.value, to: to.value, reason: reason.value.trim() });
        renderLeave();
      } catch (e) { msg.innerHTML = ""; msg.append(el("div", { className: "notice bad", textContent: e.message })); }
    };
    apply.append(grid, el("div", { className: "row" }, btn), msg);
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
  card.append(rows.length ? table(["Employee", "Type", "Dates", "Days", "Status", ""], rows)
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
  })));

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
  ])));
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
    ]),
  ));
}
