/* Sales portal UI — vanilla, CSP-safe (script-src 'self'), no build step.
 * The UI hides what a role cannot do; the server enforces it again (lib/rbac.js).
 */
const $ = (id) => document.getElementById(id);
const el = (t, p = {}, k = []) => {
  const n = Object.assign(document.createElement(t), p);
  (Array.isArray(k) ? k : [k]).forEach((c) => c != null && n.append(c));
  return n;
};
const inr = (paise) => "₹" + (Number(paise || 0) / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

let TOKEN = sessionStorage.getItem("sales_token") || null;
let ME = null, PERMS = [];
const can = (p) => PERMS.includes(p);

async function api(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: { "content-type": "application/json", ...(TOKEN ? { authorization: `Bearer ${TOKEN}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let j = null;
  try { j = await res.json(); } catch { /* non-JSON */ }
  if (res.status === 401 && ME) { signOut(); throw new Error("Session ended."); }
  if (!res.ok) throw Object.assign(new Error((j && j.message) || `HTTP ${res.status}`), { body: j });
  return j;
}

const err = (target, e) => {
  const box = el("div", { className: "notice bad", textContent: e.message });
  target.innerHTML = ""; target.append(box);
};

// ───────────────────────── sign in (B02 — two steps, always)
//
// Step 1 returns a token that can do NOTHING but enrol or verify a factor, so
// the UI must not call start() until step 2 succeeds. Getting this wrong is not
// a security hole — the server refuses either way — but it looks like a broken
// login, which is how a mandatory second factor gets switched off again.
const show = (id) => $(id).classList.remove("hidden");
const hide = (id) => $(id).classList.add("hidden");
const LOGIN_STEPS = ["passwordStep", "enrolStep", "recoveryStep", "verifyStep", "pwStep"];
const loginStep = (id) => { LOGIN_STEPS.forEach(hide); if (id) show(id); $("loginMsg").innerHTML = ""; };

$("doLogin").onclick = async () => {
  try {
    const r = await api("POST", "/api/v1/staff/login", { email: $("email").value.trim(), password: $("password").value });
    TOKEN = r.token; sessionStorage.setItem("sales_token", TOKEN);
    if (r.next === "enrol") {
      const e = await api("POST", "/api/v1/staff/totp/enrol");
      // innerHTML because the payload IS markup — an inline SVG built by
      // shared/identity/qr.js on the server, with its label escaped there.
      $("enrolQr").innerHTML = e.qrSvg;
      $("enrolSecret").textContent = e.secret;
      loginStep("enrolStep");
      $("enrolCode").focus();
    } else {
      loginStep("verifyStep");
      $("verifyCode").focus();
    }
  } catch (e) { err($("loginMsg"), e); }
};

$("doEnrol").onclick = async () => {
  try {
    const r = await api("POST", "/api/v1/staff/totp/confirm", { code: $("enrolCode").value.trim() });
    $("recoveryCodes").textContent = r.recoveryCodes.join("\n");
    loginStep("recoveryStep");
  } catch (e) { err($("loginMsg"), e); }
};

$("doRecoveryDone").onclick = async () => {
  try { await afterMfa(); } catch (e) { err($("loginMsg"), e); }
};

/**
 * B01 — between clearing MFA and entering the app there is one more gate: an
 * issued password must be replaced. Checking it here (rather than letting
 * start() run and 403 on every panel) is what makes the rule visible instead
 * of looking like a broken portal.
 */
async function afterMfa() {
  const me = await api("GET", "/api/v1/staff/me");
  if (me.staff && me.staff.mustChangePassword) {
    loginStep("pwStep");
    $("pwCurrent").focus();
    return;
  }
  loginStep(null);
  await start();
}

$("doPwChange").onclick = async () => {
  try {
    const r = await api("POST", "/api/v1/staff/password",
      { current: $("pwCurrent").value, next: $("pwNext").value });
    // The server rotates the token and kills every other session, so the one
    // we hold is dead unless we take the new one.
    if (r.token) { TOKEN = r.token; sessionStorage.setItem("sales_token", TOKEN); }
    $("pwCurrent").value = ""; $("pwNext").value = "";
    loginStep(null);
    await start();
  } catch (e) { err($("loginMsg"), e); }
};

$("doVerify").onclick = async () => {
  try {
    const usingRecovery = $("doVerify").dataset.mode === "recovery";
    await api("POST", usingRecovery ? "/api/v1/staff/totp/recovery" : "/api/v1/staff/totp/verify",
      { code: $("verifyCode").value.trim() });
    await afterMfa();
  } catch (e) { err($("loginMsg"), e); }
};

$("useRecovery").onclick = (ev) => {
  ev.preventDefault();
  $("doVerify").dataset.mode = "recovery";
  $("verifyCode").value = "";
  $("verifyCode").maxLength = 9;      // xxxx-xxxx
  $("verifyCode").focus();
  err($("loginMsg"), new Error("Enter one of your recovery codes. Each works once."));
};

function signOut() {
  TOKEN = null; ME = null; PERMS = [];
  sessionStorage.removeItem("sales_token");
  $("appView").classList.add("hidden"); $("loginView").classList.remove("hidden");
  $("signout").classList.add("hidden"); $("who").textContent = "";
  $("palette-open").classList.add("hidden");
  delete $("doVerify").dataset.mode;
  $("verifyCode").maxLength = 6;
  ["email", "password", "enrolCode", "verifyCode"].forEach((f) => { $(f).value = ""; });
  loginStep("passwordStep");
}
$("signout").onclick = async () => { try { await api("POST", "/api/v1/staff/logout"); } catch {} signOut(); };

async function start() {
  const me = await api("GET", "/api/v1/staff/me");
  ME = me.staff; PERMS = me.permissions;
  // I32 — fetched NOW, while there is certainly a connection, for the roles that
  // move stock. Loading it on first use would be exactly backwards: the moment
  // it is needed is the moment the warehouse has no signal to fetch it with.
  if (can("dispatch:write") && !window.SalesOffline) {
    const s = el("script", { src: "/offline.js" });
    s.onerror = () => UI.toast("The dispatch queue could not be loaded — dispatch will need a connection.", "bad");
    document.head.append(s);
  }
  $("loginView").classList.add("hidden"); $("appView").classList.remove("hidden");
  $("signout").classList.remove("hidden");
  $("palette-open").classList.remove("hidden");
  $("who").textContent = `${ME.email} · ${ME.role}`;
  buildTabs();
}

// ───────────────────────── tabs
// R09 — `id` is the URL slug. Stable: it appears in links people paste to each
// other, so renaming one breaks their bookmarks.
const TABS = [
  { id: "overview", label: "Overview", show: () => true, render: renderOverview },
  { id: "invoices", label: "Invoices", show: () => can("invoice:read"), render: renderInvoices },
  { id: "payments", label: "Payments", show: () => can("payment:read"), render: renderPayments },
  { id: "customers", label: "Customers", show: () => can("customer:read"), render: renderCustomers },
  { id: "products", label: "Products", show: () => can("product:read"), render: renderProducts },
  { id: "inventory", label: "Inventory", show: () => can("serial:read"), render: renderSerials },
  { id: "audit", label: "Audit", show: () => can("audit:read"), render: renderAudit },
  // I30 — logo, signature and footer notes. Owner-only, opened when the company
  // is set up and rarely after, so the screen itself is fetched on demand.
  { id: "documents", label: "Documents", show: () => can("staff:manage"), render: renderTheme },
];
// R09 — a click only changes the hash; onRoute is the single thing that opens a
// tab, so Back, Forward and a pasted link all behave exactly like a click.
let ROUTE = null;
let VISIBLE_TABS = [];

function buildTabs() {
  const nav = $("tabs"); nav.innerHTML = "";
  VISIBLE_TABS = TABS.filter((t) => t.show());
  VISIBLE_TABS.forEach((t, i) => {
    const b = el("button", { type: "button", textContent: t.label });
    b.dataset.tab = t.id;
    b.setAttribute("aria-selected", String(i === 0));
    b.onclick = () => ROUTE.go(t.id);
    nav.append(b);
  });
  // R05 — see the HR portal: roving tabindex + arrow keys + focus into the panel.
  UI.wireTablist(nav, $("panel"));

  if (!ROUTE) ROUTE = UI.router(onRoute);
  ROUTE.start();
}

async function onRoute({ view, id }) {
  if (!VISIBLE_TABS.length) return;
  const tab = VISIBLE_TABS.find((t) => t.id === view) || VISIBLE_TABS[0];
  // I25 — `#/customers/<id>` opens one customer; `#/customers` is the list.
  customerView.id = tab.id === "customers" ? id : null;
  // I27 — `#/inventory/<serial>` opens one unit; `#/inventory` is the list.
  serialView.id = tab.id === "inventory" ? id : null;
  // Normalise an unknown or absent view in the URL rather than ignoring it, so
  // the address bar always describes what is actually on screen.
  if (tab.id !== view) return ROUTE.go(tab.id, { replace: true });

  const nav = $("tabs");
  [...nav.children].forEach((c) => {
    const on = c.dataset.tab === tab.id;
    c.setAttribute("aria-selected", String(on));
    c.setAttribute("tabindex", on ? "0" : "-1");
  });
  await open(tab);
  // preventScroll: focusing the panel would otherwise scroll it to the top
  // of the viewport and push the header off screen on every tab change.
  $("panel").focus({ preventScroll: true });
  window.scrollTo({ top: 0, behavior: "instant" });
}
/* R08 — see the HR portal. A failed panel states what went wrong and offers a
 * retry; the loading state is a skeleton rather than the word "Loading". */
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
/* R04 — tables come from the shared kit now.
 *
 * The signature is unchanged, so every call site below reads as it did, but the
 * kit's table states its row count, filters, sorts and pages. That is what
 * removes the defect this portal shipped with: renderSerials rendered
 * `serials.slice(0, 200)` and said nothing, so a store with 250 units showed
 * 200 and never told anyone which 50 were missing.
 *
 * `opts` passes through to UI.dataTable — { pageSize, searchable, empty, total }. */
const table = (headers, rows, opts) => UI.table(headers, rows, opts);
const num = (node) => ({ num: true, node: typeof node === "string" ? document.createTextNode(node) : node });

// ───────────────────────── overview
//
// I26 — the analytics half of this screen lives in dashboard.js, fetched the
// first time the overview is opened and only for a role that may read a report.
// `sales` and `store` get the invoice number and the honest capability list and
// never download a screen the server would refuse them.
// Its stylesheet comes with it rather than living in style.css. That is a
// budget decision with a measured reason: the chart rules are 2,720 bytes
// (792 brotli) and putting them on the critical path took the sales portal's
// first-load headroom from 1,822 to 1,030 bytes — spent on rules that two of
// the five roles can never render. Fetched here, they are paid by the people
// who see them, and neither file is a BLOCKING request either way.
let dashboardLoading = null;
function loadDashboard() {
  if (window.SalesDashboard) return Promise.resolve();
  dashboardLoading = dashboardLoading || new Promise((ok, no) => {
    const css = el("link", { rel: "stylesheet", href: "/dashboard.css" });
    const s = el("script", { src: "/dashboard.js" });
    let pending = 2;
    const done = () => { if (--pending === 0) ok(); };
    // The stylesheet resolves on error too: a dashboard with unstyled charts is
    // worth showing, a dashboard that refuses to open because a CSS file 404'd
    // is not. The script is the one that must actually arrive.
    css.onload = css.onerror = done;
    s.onload = done;
    s.onerror = () => no(new Error("The dashboard could not be loaded."));
    document.head.append(css, s);
  });
  return dashboardLoading;
}

// I30 — same on-demand shape as the dashboard above, and for the same reason:
// this screen did not fit in app.js's remaining raw-JS budget. No stylesheet
// beside it — its four presentation rules are set on the elements themselves
// rather than costing every role a critical-path file.
let themeLoading = null;
function loadTheme() {
  if (window.SalesTheme) return Promise.resolve();
  themeLoading = themeLoading || new Promise((ok, no) => {
    const s = el("script", { src: "/theme.js" });
    s.onload = ok;
    s.onerror = () => no(new Error("The documents screen could not be loaded."));
    document.head.append(s);
  });
  return themeLoading;
}

async function renderTheme() {
  await loadTheme();
  await window.SalesTheme.render($("panel"));
}

async function renderOverview() {
  const [health, caps] = await Promise.all([
    api("GET", "/api/v1/overview"), api("GET", "/api/v1/capabilities"),
  ]);
  const p = $("panel"); p.innerHTML = "";
  p.append(el("h1", { textContent: "Overview" }));

  if (!health.companyConfigured)
    p.append(el("div", { className: "notice bad", textContent:
      "Company GSTIN is not configured. No invoice can be issued until it is — this is deliberate (GST registration is phase A02)." }));

  if (can("report:read")) {
    await loadDashboard();
    await window.SalesDashboard.render(p, health);
  } else {
    p.append(el("div", { className: "grid three" },
      el("div", { className: "card" },
        el("div", { className: "kpi", textContent: `${health.nextInvoice.fy} · ${String(health.nextInvoice.next).padStart(4, "0")}` },
          el("small", { textContent: "Next invoice no." })))));
  }

  const blocked = el("div", { className: "card" });
  blocked.append(el("h2", { textContent: "Not built yet" }));
  blocked.append(el("p", { className: "small muted", textContent: "Declared honestly so nobody assumes a missing feature is hidden in a menu." }));
  const ul = el("ul", { className: "small" });
  Object.entries(caps.blocked).forEach(([id, v]) =>
    ul.append(el("li", { textContent: `${id} — ${v.name}${v.note ? ": " + v.note : ""}` })));
  blocked.append(ul);
  caps.caveats.forEach((c) => blocked.append(el("div", { className: "notice", textContent: c })));
  p.append(blocked);
}

/* The PDF endpoints need the bearer token, and a plain <a href> cannot send one
 * — a click would just 401. So fetch it with auth and hand the browser a blob.
 *
 * The server may answer with JSON instead of a PDF (a challan for a void
 * invoice, a warranty certificate for an invoice with no serials). Those
 * refusals carry the reason, so show it rather than "HTTP 409". */
function pdfLink(label, url) {
  const a = el("a", { href: "#", textContent: label, className: "small" });
  a.onclick = async (ev) => {
    ev.preventDefault();
    a.textContent = "…";
    try {
      const res = await fetch(url, { headers: { authorization: `Bearer ${TOKEN}` } });
      if (!res.ok) {
        let msg = `Could not produce the document (HTTP ${res.status}).`;
        try { const j = await res.json(); if (j && j.message) msg = j.message; } catch { /* not JSON */ }
        throw new Error(msg);
      }
      const blob = URL.createObjectURL(await res.blob());
      window.open(blob, "_blank");
      // Revoke once the new tab has had time to load it.
      setTimeout(() => URL.revokeObjectURL(blob), 60_000);
      // R03 — a toast, not alert(). The refusals this surfaces are explanatory
      // ("this invoice is void", "no serials to warrant") and deserve to be
      // readable and copyable rather than trapped in a modal OK box.
    } catch (e) { UI.toast(e.message, "bad"); } finally { a.textContent = label; }
  };
  return a;
}

/** The document set available against one invoice (I23). */
function invoiceDocs(inv) {
  const row = el("div", { className: "row" });
  row.append(pdfLink("Invoice", `/api/v1/invoices/${inv.id}/pdf`));
  // A void invoice ships nothing and warrants nothing, so only the invoice
  // itself (which must stay printable — the void copy is the record) is offered.
  if (inv.status !== "void") {
    row.append(pdfLink("Challan", `/api/v1/invoices/${inv.id}/challan.pdf`));
    row.append(pdfLink("Packing", `/api/v1/invoices/${inv.id}/packing-list.pdf`));
    if (can("serial:read")) row.append(pdfLink("Warranty", `/api/v1/invoices/${inv.id}/warranty.pdf`));
  }
  return row;
}

// ───────────────────────── bulk actions (I29)
//
// The roadmap said the UI makes the warehouse work one at a time. It was worse
// than that: the sales portal could create an invoice and then do nothing further
// to it. dispatch, deliver, void and record-payment are all implemented, tested
// and audited on the server, and NOT ONE of them had a caller in the UI — the
// only writes the portal made were customers, products, invoices and sign-in.
// So this phase has to give an invoice its actions before it can give them in
// bulk; selecting many is the easy half.
//
// Every action runs one request per invoice, sequentially, and reports what
// happened to each. There is deliberately no bulk endpoint: if the third invoice
// in a batch is refused, the two that legitimately dispatched should stay
// dispatched. A batch here is a convenience for the operator, not a transaction.
const selected = new Map();

/** Run one request per item and report the outcome of each. */
async function runBulk({ title, items, verb, run }) {
  const results = [];
  for (const it of items) {
    try {
      results.push({ it, ok: true, detail: await run(it) });
    } catch (e) {
      // The server's refusals are the useful part — "not allocated", "e-way bill
      // required", "more than the balance outstanding" — so they are shown as
      // written rather than collapsed into "failed".
      results.push({ it, ok: false, detail: e.message, error: e.body && e.body.error });
    }
  }
  const good = results.filter((r) => r.ok);
  const bad = results.filter((r) => !r.ok);

  await UI.modal({
    title: `${title}: ${good.length} of ${results.length} ${verb}`,
    size: "34rem",
    actions: [{ label: "Close", value: null }],
    body: () => {
      const wrap = el("div");
      if (bad.length) {
        wrap.append(UI.notice(
          `${bad.length} invoice(s) were not ${verb}. Nothing was rolled back — the ones that succeeded are done.`,
          "warn"));
      }
      wrap.append(table(["Invoice", "Result", "Detail"], results.map((r) => [
        { node: el("span", { className: "mono", textContent: r.it.number }) },
        { node: el("span", { className: `tag ${r.ok ? "good" : "bad"}`, textContent: r.ok ? verb : "refused" }) },
        r.detail || "",
      ])));
      return wrap;
    },
  });
  renderInvoices();
}

async function bulkDispatch(items) {
  // An e-way bill above the threshold is a legal document, not a warning to click
  // past. The server refuses without one unless `acknowledgeNoEway` is sent, and a
  // bulk action must never send that on the operator's behalf — those invoices
  // come back refused, by name, and can be dispatched singly with the number.
  const destination = await UI.prompt(
    "Destination. Each invoice is dispatched separately; any that needs an e-way bill is refused and listed, not waved through.",
    { title: `Dispatch ${items.length} invoice(s)`, value: "in transit", confirmLabel: "Dispatch" },
  );
  if (destination === null) return;
  await runBulk({
    title: "Dispatch", verb: "dispatched", items,
    run: async (inv) => {
      // I32 — through the queue, so a dead connection parks the dispatch under
      // a key it can be retried with instead of losing it. A queued dispatch is
      // reported AS queued: the stock has not moved until the server says so.
      const { queued, response } = await window.SalesOffline.send({
        method: "POST", url: `/api/v1/invoices/${inv.id}/dispatch`,
        body: { destination }, label: `Dispatch ${inv.number} to ${destination}`,
      });
      if (queued) return "queued — no connection, will send when one returns";
      return response.warning ? `challan ${response.challanNo} — ${response.warning}` : `challan ${response.challanNo}`;
    },
  });
}

async function bulkDeliver(items) {
  await runBulk({
    title: "Mark delivered", verb: "delivered", items,
    run: async (inv) => { await api("POST", `/api/v1/invoices/${inv.id}/deliver`, {}); return "received by customer"; },
  });
}

async function bulkPayment(items) {
  // Each invoice owes a different amount, so "record payment" in bulk can only
  // honestly mean "settle what is outstanding on each". The balances come from
  // the receivables report; anything not on it owes nothing and is skipped
  // rather than sent and refused as an overpayment.
  const { rows } = await api("GET", "/api/v1/reports/receivables");
  const owed = new Map((rows || []).map((r) => [r.number, r.balancePaise]));
  const mode = await UI.prompt(
    "Mode (upi, neft, rtgs, cheque, cash, card). This records the FULL outstanding balance of each selected invoice — for a part payment, record it on the invoice itself.",
    { title: `Record payment on ${items.length} invoice(s)`, value: "upi", confirmLabel: "Record" },
  );
  if (mode === null) return;
  await runBulk({
    title: "Payment", verb: "recorded", items,
    run: async (inv) => {
      const bal = owed.get(inv.number);
      if (!bal) throw new Error("nothing outstanding on this invoice");
      await api("POST", `/api/v1/invoices/${inv.id}/payments`, { amountPaise: bal, mode });
      return `${inr(bal)} recorded`;
    },
  });
}

/** Download rather than open: a batch of new tabs is blocked after the first. */
async function bulkDownload(items) {
  await runBulk({
    title: "Download", verb: "downloaded", items,
    run: async (inv) => {
      const res = await fetch(`/api/v1/invoices/${inv.id}/pdf`, { headers: { authorization: `Bearer ${TOKEN}` } });
      if (!res.ok) throw new Error(`the server would not produce it (HTTP ${res.status})`);
      const url = URL.createObjectURL(await res.blob());
      const a = el("a", { href: url, download: `${inv.number.replace(/[/\\]/g, "-")}.pdf` });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
      return "saved";
    },
  });
}

// ───────────────────────── invoices
async function renderInvoices() {
  const { invoices, nextNumber } = await api("GET", "/api/v1/invoices");
  const p = $("panel"); p.innerHTML = "";
  p.append(el("div", { className: "spread" }, [
    el("h1", { textContent: "Invoices" }),
    el("span", { className: "muted small", textContent: `Next: ${nextNumber.fy} / ${String(nextNumber.next).padStart(4, "0")}` }),
  ]));

  // I29 — selection lives here rather than in UI.dataTable. Only this list needs
  // it today, and the kit is 40 bytes under its ceiling; promoting it is the
  // conversation to have when a second list wants it, exactly as the palette was.
  selected.clear();
  const actionable = invoices.filter((i) => i.status !== "void");
  const bar = el("div", { className: "bulkbar", hidden: true });
  const count = el("span", { className: "small" });
  const boxes = new Map();

  const refresh = () => {
    count.textContent = `${selected.size} selected`;
    bar.hidden = selected.size === 0;
  };
  const toggle = (inv, on) => {
    if (on) selected.set(inv.id, inv); else selected.delete(inv.id);
    refresh();
  };

  const checkbox = (inv) => {
    const cb = el("input", { type: "checkbox" });
    cb.setAttribute("aria-label", `Select invoice ${inv.number}`);
    cb.onchange = () => toggle(inv, cb.checked);
    boxes.set(inv.id, cb);
    return cb;
  };

  const selectAll = el("button", { className: "btn ghost small", type: "button",
    textContent: `Select all ${actionable.length}` });
  selectAll.onclick = () => {
    actionable.forEach((i) => { selected.set(i.id, i); const b = boxes.get(i.id); if (b) b.checked = true; });
    refresh();
  };
  const clear = el("button", { className: "btn ghost small", type: "button", textContent: "Clear" });
  clear.onclick = () => { selected.clear(); boxes.forEach((b) => { b.checked = false; }); refresh(); };

  const act = (label, fn, allowed) => {
    if (!allowed) return null;
    const b = el("button", { className: "btn small", type: "button", textContent: label });
    b.onclick = () => fn([...selected.values()]);
    return b;
  };
  bar.append(count, selectAll, clear);
  [
    act("Download PDFs", bulkDownload, true),
    act("Dispatch", bulkDispatch, can("dispatch:write")),
    act("Mark delivered", bulkDeliver, can("dispatch:write")),
    act("Record payment", bulkPayment, can("payment:record") && can("report:read")),
  ].filter(Boolean).forEach((b) => bar.append(b));
  p.append(bar);
  refresh();

  p.append(table([" ", "Number", "Date", "Customer", { label: "Total", num: true }, "Status", "Tax", "Documents"],
    invoices.map((i) => [
      // A void invoice ships nothing and warrants nothing, so it offers no box
      // rather than a box that every action would refuse.
      { node: i.status === "void" ? el("span", { textContent: "" }) : checkbox(i), text: "" },
      { node: el("span", { className: "mono", textContent: i.number }) },
      i.date, i.customer_name || "—", num(inr(i.total_paise)),
      { node: el("span", { className: `tag ${i.status === "paid" ? "good" : i.status === "void" ? "bad" : "warn"}`, textContent: i.status }) },
      i.intra_state ? "CGST+SGST" : "IGST",
      { node: invoiceDocs(i) },
    ]), { exportName: "invoices", rowKeys: invoices.map((i) => i.number) }));

  if (can("invoice:issue")) p.append(await newInvoiceCard());
}

async function newInvoiceCard() {
  const [{ customers }, { products }] = await Promise.all([
    api("GET", "/api/v1/customers"), api("GET", "/api/v1/products"),
  ]);
  const card = el("div", { className: "card" });
  card.append(el("h2", { textContent: "Issue a tax invoice" }));
  card.append(el("div", { className: "notice", textContent:
    "Once issued an invoice cannot be edited — that is a legal requirement, not a limitation. Check it before you press Issue." }));

  const cust = el("select");
  customers.forEach((c) => cust.append(el("option", { value: c.id, textContent: `${c.legal_name} (${c.gstin || "unregistered"} · ${c.state_code})` })));
  card.append(el("label", { textContent: "Customer" }, cust));

  const lineBox = el("div");
  const lines = [];
  const addLine = () => {
    const prod = el("select");
    products.forEach((pr) => prod.append(el("option", { value: pr.id, textContent: `${pr.sku} — ${pr.name} (${pr.gst_rate_pct}%)` })));
    const qty = el("input", { type: "number", value: "1", min: "1" });
    const price = el("input", { type: "number", placeholder: "catalogue price" });
    const serials = el("input", { placeholder: "serials, comma separated" });
    const rm = el("button", { className: "btn ghost small", type: "button", textContent: "×" });
    const row = el("div", { className: "linewrap" }, [
      el("label", { textContent: "Product" }, prod),
      el("label", { textContent: "Qty" }, qty),
      el("label", { textContent: "Unit ₹" }, price),
      el("label", { textContent: "Serials" }, serials),
      rm,
    ]);
    const entry = { row, get: () => ({
      productId: prod.value,
      qty: Number(qty.value),
      ...(price.value ? { unitPriceInr: Number(price.value) } : {}),
      ...(serials.value.trim() ? { serials: serials.value.split(",").map((s) => s.trim()).filter(Boolean) } : {}),
    }) };
    rm.onclick = () => { row.remove(); lines.splice(lines.indexOf(entry), 1); };
    lines.push(entry); lineBox.append(row);
  };
  addLine();
  card.append(lineBox);

  const msg = el("div");
  const add = el("button", { className: "btn ghost small", type: "button", textContent: "+ line" });
  add.onclick = () => { addLine(); schedulePreview(); };

  /* I24 — the live preview.
   *
   * It is computed by the SERVER, by the same resolveDraft the issue route
   * runs. A preview that did the tax arithmetic here in the browser would be a
   * second implementation of the GST rules, and the first time the two
   * disagreed the operator would be the last to find out. */
  const previewBox = el("div", { className: "card", style: "background:var(--cream-muted)" });
  previewBox.append(el("p", { className: "muted small", textContent: "Fill a line to see the tax split and total." }));

  const draft = () => ({ customerId: cust.value, lines: lines.map((l) => l.get()) });
  let previewSeq = 0;
  let latest = null;

  async function runPreview() {
    const mySeq = ++previewSeq;
    let r;
    try {
      r = await api("POST", "/api/v1/invoices/preview", draft());
    } catch (e) {
      if (mySeq !== previewSeq) return; // a newer edit already superseded this
      latest = null;
      previewBox.innerHTML = "";
      // The preview refuses exactly what issuing refuses, so this is the real
      // objection, surfaced while the operator can still act on it.
      previewBox.append(el("div", { className: "notice bad", textContent: e.message }));
      issue.disabled = true;
      return;
    }
    if (mySeq !== previewSeq) return;
    latest = r;
    issue.disabled = false;
    previewBox.innerHTML = "";

    previewBox.append(el("div", { className: "spread" }, [
      el("strong", { textContent: `${r.customer.legalName}` }),
      el("span", { className: "tag", textContent: `${r.taxSplit} · place of supply ${r.placeOfSupply}` }),
    ]));

    previewBox.append(table(
      ["Description", "HSN", { label: "Qty", num: true }, { label: "Rate", num: true }, { label: "GST%", num: true }, { label: "Taxable", num: true }],
      r.lines.map((l) => [
        l.serials.length ? `${l.description}\n${l.serials.join(", ")}` : l.description,
        l.hsn || "-",
        num(String(l.qty)), num(inr(l.unitPricePaise)), num(`${l.gstRatePct}%`), num(inr(l.taxablePaise)),
      ]),
      { searchable: false, pageSize: 0 },
    ));

    const t = r.totals;
    const rows = [["Taxable value", inr(t.taxablePaise)]];
    if (r.intraState) rows.push(["CGST", inr(t.cgstPaise)], ["SGST", inr(t.sgstPaise)]);
    else rows.push(["IGST", inr(t.igstPaise)]);
    if (t.roundOffPaise) rows.push(["Round off", inr(t.roundOffPaise)]);
    const totalsBox = el("div", { style: "margin-top:.75rem" });
    for (const [k, v] of rows)
      totalsBox.append(el("div", { className: "spread small" }, [el("span", { textContent: k }), el("span", { textContent: v })]));
    totalsBox.append(el("div", { className: "spread", style: "margin-top:.35rem;font-size:1.05rem" }, [
      el("strong", { textContent: "Total" }), el("strong", { textContent: inr(t.totalPaise) }),
    ]));
    totalsBox.append(el("p", { className: "muted small", style: "margin-top:.35rem", textContent: t.amountWords }));
    previewBox.append(totalsBox);

    previewBox.append(el("p", { className: "muted small", textContent:
      `Will be issued as ${r.nextNumber.fy} / ${String(r.nextNumber.next).padStart(4, "0")}` }));

    if (r.possibleDuplicates.length) {
      previewBox.append(el("div", { className: "notice", textContent:
        `An invoice to this customer for exactly ${inr(t.totalPaise)} was already issued in the last 24 hours — `
        + `${r.possibleDuplicates.map((d) => `${d.number} on ${d.date}`).join(", ")}. `
        + "Check this is a genuine repeat order and not a second press." }));
    }
  }

  // Debounced: typing a quantity should not fire a request per keystroke.
  let previewTimer = null;
  function schedulePreview() {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(runPreview, 350);
  }
  card.addEventListener("input", schedulePreview);
  card.addEventListener("change", schedulePreview);

  const issue = el("button", { className: "btn", type: "button", textContent: "Issue invoice" });
  issue.disabled = true;
  issue.onclick = async () => {
    if (!latest) return;
    // R03 — issuing is irreversible, so the UI acts like it. The confirmation
    // states the customer, the amount and the tax split, because "Are you
    // sure?" on its own tells the reader nothing they can check.
    const okay = await UI.confirm(
      `${latest.customer.legalName} will be invoiced ${inr(latest.totals.totalPaise)} (${latest.taxSplit}).\n\n`
      + "An issued invoice cannot be edited or deleted — a correction needs a credit note, which this portal "
      + "does not have yet. The number is allocated permanently.",
      { title: "Issue this tax invoice?", confirmLabel: "Issue invoice" },
    );
    if (!okay) return;

    issue.disabled = true;
    try {
      const r = await api("POST", "/api/v1/invoices", draft());
      UI.toast(`Issued ${r.invoice.number} — ${inr(r.invoice.total_paise)}`, "good", { timeout: 9000 });
      ROUTE.go("invoices");
    } catch (e) { err(msg, e); issue.disabled = false; }
  };

  card.append(el("div", { className: "row" }, [add, issue]), msg, previewBox);
  schedulePreview();
  return card;
}

// ───────────────────────── payments & receipts (I11 / I23)
async function renderPayments() {
  const { payments, count } = await api("GET", "/api/v1/payments");
  const p = $("panel"); p.innerHTML = "";
  p.append(el("div", { className: "spread" }, [
    el("h1", { textContent: "Payments" }),
    el("span", { className: "muted small", textContent: `${count} recorded` }),
  ]));

  if (!payments.length) {
    p.append(el("p", { className: "muted", textContent: "No payments have been recorded yet." }));
    return;
  }

  p.append(table(
    ["Receipt no.", "Date", "Invoice", "Customer", { label: "Amount", num: true }, "Mode", "Reference", ""],
    payments.map((pay) => [
      { node: el("span", { className: "mono", textContent: pay.receipt_no || "—" }) },
      pay.date,
      { node: el("span", { className: "mono", textContent: pay.invoice_number || "—" }) },
      pay.customer_name || "—",
      num(inr(pay.amount_paise)),
      { node: el("span", { className: "tag", textContent: String(pay.mode || "").toUpperCase() }) },
      pay.ref_no || "—",
      { node: pdfLink("Receipt", `/api/v1/payments/${pay.id}/receipt.pdf`) },
    ]),
  ));

  p.append(el("div", { className: "notice", textContent:
    "A receipt shows the balance as it stood WHEN THAT PAYMENT WAS TAKEN, not as it stands today — so "
    + "reprinting the first of two instalments still shows the balance that remained. Payments recorded "
    + "before receipt numbering was added carry no receipt number and say so on the face of the document." }));
}

// ───────────────────────── customers
// I25 — the Customers tab is a list AND one customer's page. Which one is
// showing lives in the URL (R09); this caches the router's decision.
let customerView = { id: null };
const openCustomer = (id) => ROUTE.go(`customers/${encodeURIComponent(id)}`);

/** A text button that reads as a link, for a row that opens a detail view. */
function linkButton(label, onClick) {
  const b = el("button", { type: "button", textContent: label });
  b.style.cssText = "background:none;border:0;padding:0;font:inherit;color:var(--link);cursor:pointer;text-align:left;text-decoration:underline";
  b.onclick = onClick;
  return b;
}

async function renderCustomers() {
  if (customerView.id) return renderCustomer(customerView.id);
  const { customers } = await api("GET", "/api/v1/customers");
  const p = $("panel"); p.innerHTML = "";
  p.append(el("h1", { textContent: "Customers" }));
  p.append(table(["Name", "Type", "GSTIN", "State", "Phone", "Documents"],
    customers.map((c) => [
      { node: linkButton(c.legal_name, () => openCustomer(c.id)), text: c.legal_name },
      c.type,
      { node: el("span", { className: "mono", textContent: c.gstin || "—" }) },
      `${c.state_code} ${c.stateName || ""}`, c.phone || "—",
      // Defaults to the current financial year to date; the endpoint takes
      // ?from=&to= for any other window.
      { node: can("report:read") ? pdfLink("Statement", `/api/v1/customers/${c.id}/statement.pdf`) : "" },
    ]), { exportName: "customers", rowKeys: customers.map((c) => c.id) }));

  if (can("customer:write")) {
    const card = el("div", { className: "card" });
    card.append(el("h2", { textContent: "Add a customer" }));
    card.append(el("div", { className: "notice", textContent:
      "The state code decides CGST+SGST vs IGST on every invoice. A GSTIN sets it automatically; without one you must give it." }));
    const f = {};
    const grid = el("div", { className: "grid two" });
    [["legalName", "Legal name"], ["gstin", "GSTIN (optional)"], ["stateCode", "State code (if no GSTIN)"],
     ["phone", "Phone"], ["email", "Email"], ["billAddress", "Billing address"]].forEach(([k, lab]) => {
      f[k] = el("input"); grid.append(el("label", { textContent: lab }, f[k]));
    });
    const type = el("select");
    ["b2c", "b2b", "government", "dealer"].forEach((t) => type.append(el("option", { value: t, textContent: t })));
    grid.append(el("label", { textContent: "Type" }, type));
    const msg = el("div");
    const save = el("button", { className: "btn", type: "button", textContent: "Create" });
    save.onclick = async () => {
      const body = { type: type.value };
      Object.entries(f).forEach(([k, i]) => { if (i.value.trim()) body[k] = i.value.trim(); });
      try { await api("POST", "/api/v1/customers", body); renderCustomers(); } catch (e) { err(msg, e); }
    };
    card.append(grid, el("div", { className: "row" }, save), msg);
    p.append(card);
  }
}

// ───────────────────────── I25 — one customer, one page
//
// The server assembles this (routes/customers.js) rather than the client
// stitching it together, because the money view is gated on payment:read and a
// client-side join would have needed the raw payment list — exactly what the
// `sales` role must not have. Anything withheld arrives in `withheld` with the
// permission it needs, and is rendered as a stated omission rather than a
// blank.

function kpiTile(label, value, tone) {
  const box = el("div", { className: "card", style: "margin:0" });
  box.append(el("div", { className: "kpi", textContent: value, style: tone ? `color:var(--${tone})` : "" },
    el("small", { textContent: label })));
  return box;
}

async function renderCustomer(id) {
  const p = $("panel");
  p.innerHTML = "";
  p.append(el("div", { className: "card" }, UI.skeleton(5)));

  let d;
  try {
    d = await api("GET", `/api/v1/customers/${encodeURIComponent(id)}`);
  } catch (e) {
    p.innerHTML = "";
    const back = el("button", { className: "btn ghost small", type: "button", textContent: "← Back to customers" });
    back.onclick = () => ROUTE.go("customers");
    p.append(el("div", { className: "row" }, back), UI.notice(e.message, "bad"));
    return;
  }

  const c = d.customer;
  p.innerHTML = "";

  const back = el("button", { className: "btn ghost small", type: "button", textContent: "← Back to customers" });
  back.onclick = () => ROUTE.go("customers");
  p.append(el("div", { className: "row", style: "margin-bottom:.75rem" }, back));

  p.append(el("div", { className: "spread" }, [
    el("div", {}, [
      el("h1", { textContent: c.legal_name, style: "margin-bottom:.2rem" }),
      el("div", { className: "muted small", textContent:
        [c.type, c.gstin || "unregistered", `${c.state_code} ${c.stateName || ""}`.trim()].filter(Boolean).join(" · ") }),
    ]),
    el("div", { className: "row" }, [
      can("report:read") ? pdfLink("Statement", `/api/v1/customers/${c.id}/statement.pdf`) : null,
    ].filter(Boolean)),
  ]));

  // --- money -------------------------------------------------------------
  if (d.money) {
    const m = d.money;
    const tiles = el("div", { className: "grid three", style: "margin-bottom:1rem" });
    tiles.append(kpiTile("Invoiced", inr(m.invoicedPaise)));
    tiles.append(kpiTile("Collected", inr(m.collectedPaise)));
    tiles.append(kpiTile(
      m.overduePaise > 0 ? `Outstanding · ${inr(m.overduePaise)} overdue` : "Outstanding",
      inr(m.outstandingPaise),
      m.overduePaise > 0 ? "status-bad-ink" : null,
    ));
    p.append(tiles);
    p.append(el("p", { className: "muted small", textContent:
      `${m.openInvoices} open invoice(s) · credit terms ${m.creditTermsDays} day(s)` }));
  }

  // --- contact ------------------------------------------------------------
  const contactCard = el("div", { className: "card" });
  contactCard.append(el("h2", { textContent: "Contact" }));
  contactCard.append(table(
    ["Field", "Value"],
    [
      ["GSTIN", c.gstin || "Unregistered"],
      ["PAN", c.pan || "—"],
      ["State", `${c.state_code} ${c.stateName || ""}`.trim()],
      ["Phone", c.phone || "—"],
      ["Email", c.email || "—"],
      ["Billing address", c.bill_address || "—"],
      ["Shipping address", c.ship_address || "—"],
    ].map(([k, v]) => [k, v]),
    { searchable: false, pageSize: 0 },
  ));
  p.append(contactCard);

  // --- invoices -----------------------------------------------------------
  const invCard = el("div", { className: "card" });
  invCard.append(el("h2", { textContent: "Invoices" }));
  const invHeaders = d.money
    ? ["Number", "Date", { label: "Total", num: true }, { label: "Paid", num: true }, { label: "Balance", num: true }, "Status", "Documents"]
    : ["Number", "Date", { label: "Total", num: true }, "Status", "Documents"];
  invCard.append(table(invHeaders, d.invoices.map((i) => {
    const base = [
      { node: el("span", { className: "mono", textContent: i.number }), text: i.number },
      i.date,
      num(inr(i.total_paise)),
    ];
    const money = d.money ? [
      num(inr(i.paidPaise)),
      { num: true, node: el("span", {
        textContent: inr(i.balancePaise),
        style: i.balancePaise > 0 && i.daysOverdue > 0 ? "color:var(--status-bad-ink)" : "",
      }), value: i.balancePaise },
    ] : [];
    return [
      ...base, ...money,
      { node: el("span", { className: `tag ${i.status === "paid" ? "good" : i.status === "void" ? "bad" : "warn"}`, textContent: i.status }) },
      { node: invoiceDocs(i) },
    ];
  }), { pageSize: 10, empty: { title: "No invoices yet", message: "Nothing has been billed to this customer." } }));
  p.append(invCard);

  // --- payments -----------------------------------------------------------
  if (d.payments) {
    const payCard = el("div", { className: "card" });
    payCard.append(el("h2", { textContent: "Payments received" }));
    payCard.append(table(
      ["Receipt no.", "Date", { label: "Amount", num: true }, "Mode", "Reference", ""],
      d.payments.map((pay) => [
        { node: el("span", { className: "mono", textContent: pay.receipt_no || "—" }), text: pay.receipt_no || "" },
        pay.date,
        num(inr(pay.amount_paise)),
        { node: el("span", { className: "tag", textContent: String(pay.mode || "").toUpperCase() }) },
        pay.ref_no || "—",
        { node: pdfLink("Receipt", `/api/v1/payments/${pay.id}/receipt.pdf`) },
      ]),
      { pageSize: 10, empty: { title: "Nothing collected yet", message: "No payment has been recorded against this customer." } },
    ));
    p.append(payCard);
  }

  // --- units owned --------------------------------------------------------
  if (d.units) {
    const w = d.warranty;
    const unitCard = el("div", { className: "card" });
    unitCard.append(el("div", { className: "spread" }, [
      el("h2", { textContent: "Units owned" }),
      el("span", { className: "muted small", textContent: `${w.total} unit(s) · ${w.inWarranty} in warranty · ${w.expired} expired` }),
    ]));
    unitCard.append(table(
      ["Serial", "Product", "Status", "Invoice", "Warranty ends", "Cover", ""],
      d.units.map((u) => [
        { node: el("span", { className: "mono", textContent: u.serial_no }), text: u.serial_no },
        u.product_name || "—",
        { node: el("span", { className: `tag ${u.status === "delivered" ? "good" : ""}`, textContent: String(u.status || "").replace("_", " ") }) },
        u.invoice_number || "—",
        u.warranty_end || "—",
        { node: el("span", {
          className: `tag ${u.inWarranty ? "good" : "bad"}`,
          textContent: u.warranty_start ? (u.inWarranty ? "in warranty" : "expired") : "not started",
        }), value: u.inWarranty ? 1 : 0 },
        { node: pdfLink("Certificate", `/api/v1/warranty/${encodeURIComponent(u.serial_no)}/pdf`) },
      ]),
      { pageSize: 10, empty: { title: "No units on record", message: "Nothing serial-tracked has been sold to this customer." } },
    ));
    p.append(unitCard);
  }

  // --- what this role cannot see, and why ---------------------------------
  for (const wh of d.withheld || []) {
    p.append(UI.notice(`${wh.why} (needs ${wh.need})`, ""));
  }
}

// ───────────────────────── products
async function renderProducts() {
  const { products } = await api("GET", "/api/v1/products?all=1");
  const p = $("panel"); p.innerHTML = "";
  p.append(el("h1", { textContent: "Products" }));
  p.append(el("div", { className: "notice", textContent:
    "The catalogue is data. Adding a new device — ENTOVE, OJAS, anything later — is a record here, not a code change." }));
  p.append(table(["SKU", "Name", "Kind", "HSN", { label: "GST %", num: true }, { label: "Price", num: true }, { label: "Warranty", num: true }],
    products.map((pr) => [
      { node: el("span", { className: "mono", textContent: pr.sku }) }, pr.name, pr.kind, pr.hsn_sac,
      num(String(pr.gst_rate_pct)), num(inr(pr.price_paise)), num(`${pr.warranty_months} mo`)]),
    { exportName: "products", rowKeys: products.map((pr) => pr.sku) }));

  if (can("product:write")) {
    const card = el("div", { className: "card" });
    card.append(el("h2", { textContent: "Add a product" }));
    const f = {};
    const grid = el("div", { className: "grid two" });
    [["sku", "SKU"], ["name", "Name"], ["hsnSac", "HSN / SAC (4–8 digits)"],
     ["priceInr", "Price ₹"], ["warrantyMonths", "Warranty (months)"]].forEach(([k, lab]) => {
      f[k] = el("input"); grid.append(el("label", { textContent: lab }, f[k]));
    });
    const rate = el("select");
    [0, 0.25, 3, 5, 12, 18, 28].forEach((r) => rate.append(el("option", { value: String(r), textContent: `${r}%` })));
    rate.value = "18";
    grid.append(el("label", { textContent: "GST rate" }, rate));
    const msg = el("div");
    const save = el("button", { className: "btn", type: "button", textContent: "Create" });
    save.onclick = async () => {
      const body = { gstRatePct: Number(rate.value) };
      Object.entries(f).forEach(([k, i]) => { if (i.value.trim()) body[k] = i.value.trim(); });
      if (body.priceInr) body.priceInr = Number(body.priceInr);
      if (body.warrantyMonths) body.warrantyMonths = Number(body.warrantyMonths);
      try { await api("POST", "/api/v1/products", body); renderProducts(); } catch (e) { err(msg, e); }
    };
    card.append(grid, el("div", { className: "row" }, save), msg);
    p.append(card);
  }
}

// ───────────────────────── inventory
let serialView = { id: null };
const openSerial = (serialNo) => ROUTE.go(`inventory/${encodeURIComponent(serialNo)}`);

// I27 — the life of one unit.
//
// The five steps are the product's own state machine (routes/serials.js), not a
// guess: in_stock -> allocated -> dispatched -> delivered, with warranty running
// from the invoice date. `rma_open`, `quarantine` and `written_off` are real
// states too, but they are departures from the line rather than points on it, so
// they show as the current state instead of pretending to be a sixth step.
const LIFECYCLE = [
  { key: "in_stock", label: "In stock", note: "Entered stock from the end-of-line test import (I06)." },
  { key: "allocated", label: "Allocated", note: "Reserved for a customer by an issued invoice." },
  { key: "dispatched", label: "Dispatched", note: "Left the warehouse against a delivery challan." },
  { key: "delivered", label: "Delivered", note: "Received by the customer." },
];
const OFF_LINE = { rma_open: "RMA open", rma_closed: "RMA closed", quarantine: "Quarantined", written_off: "Written off" };

/** The audit entry that best explains a step, if the trail has one. */
function stepEvent(history, actions) {
  return history.find((h) => actions.includes(h.action)) || null;
}

const when = (iso) => (iso ? new Date(iso).toLocaleString() : null);

async function renderSerial(serialNo) {
  const { serial: s, history, allowedTransitions } = await api("GET", `/api/v1/serials/${encodeURIComponent(serialNo)}`);
  const p = $("panel"); p.innerHTML = "";

  const back = el("button", { className: "btn ghost small", type: "button", textContent: "← All inventory" });
  back.onclick = () => ROUTE.go("inventory");
  p.append(el("div", { className: "spread" }, [
    el("h1", {}, [el("span", { className: "mono", textContent: s.serial_no })]),
    back,
  ]));

  const head = el("div", { className: "card" });
  head.append(el("div", { className: "muted small", textContent:
    [s.product_name, s.hw_rev && `rev ${s.hw_rev}`, s.batch_no && `batch ${s.batch_no}`].filter(Boolean).join(" · ") }));
  if (s.customer_name) {
    const line = el("div", { className: "small" });
    line.append(document.createTextNode("Sold to "));
    line.append(linkButton(s.customer_name, () => openCustomer(s.customer_id)));
    head.append(line);
  }
  if (OFF_LINE[s.status]) head.append(UI.notice(`This unit is ${OFF_LINE[s.status].toLowerCase()}.`, s.status === "written_off" ? "bad" : "warn"));
  p.append(head);

  // Where the unit has reached. An off-line state keeps whatever it had reached
  // before, so a returned unit still shows that it was delivered.
  const reached = LIFECYCLE.findIndex((x) => x.key === s.status);
  const doneTo = reached >= 0 ? reached : (s.invoice_id ? LIFECYCLE.length - 1 : 0);

  const ol = el("ol", { className: "timeline" });
  LIFECYCLE.forEach((step, i) => {
    const li = el("li", { className: `timeline-step ${i < doneTo ? "done" : i === doneTo ? "now" : "future"}` });
    li.append(el("span", { className: "timeline-dot", "aria-hidden": "true" }));
    const body = el("div", { className: "timeline-body" });
    body.append(el("div", { className: "timeline-label", textContent: step.label }));

    const ev = stepEvent(history, {
      in_stock: ["serial.imported"],
      allocated: ["invoice.issued"],
      dispatched: ["invoice.dispatched"],
      delivered: ["invoice.delivered"],
    }[step.key] || []);
    const at = step.key === "in_stock" ? s.created_at : ev && ev.at;

    if (at) {
      const line = el("div", { className: "muted small", textContent: when(at) + (ev && ev.actor_email ? ` · ${ev.actor_email}` : "") });
      body.append(line);
      // Say where the record came from. These three steps are filed against the
      // invoice, not the unit, and pretending otherwise would misdescribe the
      // trail somebody may later have to defend.
      if (ev && ev.scope === "invoice") {
        body.append(el("div", { className: "muted small", textContent: "recorded against the invoice" }));
      }
    } else if (i <= doneTo) {
      body.append(el("div", { className: "muted small", textContent: "no entry in the trail for this step" }));
    } else {
      body.append(el("div", { className: "muted small", textContent: step.note }));
    }

    // The documents issued at each step.
    const docs = el("div", { className: "row" });
    if (i <= doneTo && s.invoice_id) {
      if (step.key === "allocated") docs.append(pdfLink("Invoice", `/api/v1/invoices/${s.invoice_id}/pdf`));
      if (step.key === "dispatched") {
        docs.append(pdfLink("Challan", `/api/v1/invoices/${s.invoice_id}/challan.pdf`));
        docs.append(pdfLink("Packing list", `/api/v1/invoices/${s.invoice_id}/packing-list.pdf`));
      }
      if (step.key === "delivered") docs.append(pdfLink("Warranty", `/api/v1/warranty/${encodeURIComponent(s.serial_no)}/pdf`));
    }
    if (docs.childNodes.length) body.append(docs);
    li.append(body);
    ol.append(li);
  });

  const card = el("div", { className: "card" });
  card.append(el("h2", { textContent: "Life of this unit" }));
  card.append(ol);
  p.append(card);

  if (s.warranty_start || s.warranty_end) {
    const w = el("div", { className: "card" });
    w.append(el("h2", { textContent: "Warranty" }));
    const ends = s.warranty_end ? new Date(s.warranty_end) : null;
    const live = ends ? ends >= new Date() : null;
    w.append(el("p", { className: "small", textContent:
      `${s.warranty_start || "—"} to ${s.warranty_end || "—"}` }));
    if (live !== null) w.append(el("span", { className: `tag ${live ? "good" : "bad"}`, textContent: live ? "in warranty" : "expired" }));
    w.append(el("div", { className: "row" }, pdfLink("Warranty certificate", `/api/v1/warranty/${encodeURIComponent(s.serial_no)}/pdf`)));
    p.append(w);
  }

  // The raw trail, because the timeline is an interpretation of it and the
  // interpretation should never be the only thing on offer.
  const trail = el("div", { className: "card" });
  trail.append(el("h2", { textContent: `Audit trail (${history.length})` }));
  trail.append(history.length
    ? table(["When", "Action", "Who", "Filed under"], history.map((h) => [
        when(h.at), h.action, h.actor_email || "—",
        { node: el("span", { className: "tag", textContent: h.scope }) },
      ]), { exportName: `serial-${s.serial_no}` })
    : UI.emptyState({ title: "Nothing recorded", message: "No audit entry mentions this unit or its invoice." }));
  p.append(trail);

  if (allowedTransitions.length && can("serial:update")) {
    p.append(el("p", { className: "muted small", textContent:
      `From ${s.status} this unit may move to: ${allowedTransitions.join(", ")}.` }));
  }
}

async function renderSerials() {
  if (serialView.id) return renderSerial(serialView.id);
  const { serials, statusCounts } = await api("GET", "/api/v1/serials");
  const p = $("panel"); p.innerHTML = "";
  p.append(el("h1", { textContent: "Serial inventory" }));
  const counts = el("div", { className: "row" });
  Object.entries(statusCounts).forEach(([k, v]) =>
    counts.append(el("span", { className: `tag ${k === "in_stock" ? "good" : k === "written_off" ? "bad" : ""}`, textContent: `${k.replace("_", " ")}: ${v}` })));
  p.append(counts, el("div", { style: "height:1rem" }));

  // R04 — every unit, paged. This used to be `serials.slice(0, 200)` with no
  // indication that anything had been dropped.
  p.append(table(["Serial", "Product", "Status", "Customer", "Warranty ends", ""],
    serials.map((s) => [
      { node: linkButton(s.serial_no, () => openSerial(s.serial_no)), text: s.serial_no },
      s.product_name || "—",
      { node: el("span", { className: `tag ${s.status === "delivered" ? "good" : s.status === "in_stock" ? "" : "warn"}`, textContent: s.status.replace("_", " ") }) },
      s.customer_name || "—", s.warranty_end || "—",
      // Reprintable for any unit — including one that was never sold, which
      // comes back stamped SPECIMEN rather than refused, because the support
      // desk sometimes needs to show a customer what the cover would have been.
      { node: pdfLink("Warranty", `/api/v1/warranty/${encodeURIComponent(s.serial_no)}/pdf`) },
    ]), {
      pageSize: 50,
      searchable: true,
      density: true,
      exportName: "inventory",
      rowKeys: serials.map((s) => s.serial_no),
      empty: {
        title: "No units in inventory",
        message: "Serials arrive from the end-of-line test import, or can be added from the production line (I06).",
      },
    }));
}

// ───────────────────────── audit
// ─────────────────────────── global search (I28) ─────────────────────────
//
// One box over the nouns this portal actually deals in: serial, invoice number,
// GSTIN, customer name, phone. The palette itself is shared/ui/palette.js — G18
// built it for the grower portal and this is the same box over different data, so
// it is one implementation rather than two that drift.
//
// Only customers have a detail route (`#/customers/<id>`, I25). Invoices, serials
// and products have lists and no page to open, so those land on the row and focus
// it — the same honest maximum the grower portal settled for. I27 gives serials a
// timeline and those become real links.
UI.lazyPalette("/shared/palette.js", {
  buttonId: "palette-open",
  placeholder: "Serial, invoice number, GSTIN, customer or phone…",
  load: async () => {
    const [customers, invoices, serials, products] = await Promise.all([
      api("GET", "/api/v1/customers").catch(() => ({ customers: [] })),
      api("GET", "/api/v1/invoices").catch(() => ({ invoices: [] })),
      api("GET", "/api/v1/serials").catch(() => ({ serials: [] })),
      api("GET", "/api/v1/products").catch(() => ({ products: [] })),
    ]);
    const items = [];
    for (const tab of TABS.filter((x) => x.show())) {
      items.push({ kind: "view", label: tab.label, hint: "view", terms: tab.id, go: () => ROUTE.go(tab.id) });
    }
    for (const c of customers.customers || []) {
      items.push({
        kind: "customer",
        label: c.legal_name,
        hint: [c.gstin, c.phone].filter(Boolean).join(" · ") || c.state_code || "",
        terms: [c.legal_name, c.gstin, c.phone, c.id].filter(Boolean).join(" "),
        go: () => openCustomer(c.id),
      });
    }
    for (const i of invoices.invoices || []) {
      items.push({
        kind: "invoice",
        label: i.number,
        hint: `${i.customer_name || "—"} · ${i.status}`,
        terms: [i.number, i.customer_name].filter(Boolean).join(" "),
        go: () => { ROUTE.go("invoices"); UI.flashRow("#panel", i.number); },
      });
    }
    for (const s of serials.serials || []) {
      items.push({
        kind: "serial",
        label: s.serial_no,
        hint: `${s.product_name || "—"} · ${String(s.status || "").replace("_", " ")}`,
        terms: [s.serial_no, s.customer_name].filter(Boolean).join(" "),
        // I27 gave serials a page, so this is a real link now rather than
        // landing on a row — which is exactly what I28 said would happen.
        go: () => openSerial(s.serial_no),
      });
    }
    for (const pr of products.products || []) {
      items.push({
        kind: "product",
        label: pr.name,
        hint: pr.sku,
        terms: [pr.sku, pr.name, pr.hsn_sac].filter(Boolean).join(" "),
        go: () => { ROUTE.go("products"); UI.flashRow("#panel", pr.sku); },
      });
    }
    return items;
  },
});

async function renderAudit() {
  const { entries, total } = await api("GET", "/api/v1/audit?limit=150");
  const p = $("panel"); p.innerHTML = "";
  p.append(el("h1", { textContent: "Audit trail" }));
  p.append(el("p", { className: "muted small", textContent: `${entries.length} of ${total} entries.` }));
  p.append(table(["When", "Who", "Action", "Detail"],
    entries.map((e) => [
      { node: el("span", { className: "small", textContent: new Date(e.at).toLocaleString() }) },
      { node: el("span", { className: "small", textContent: e.actor_email || "—" }) },
      { node: el("span", { className: "mono", textContent: e.action }) },
      { node: el("span", { className: "small muted", textContent: e.meta_json || "" }) }]),
    { exportName: "audit-trail", density: true, pageSize: 25 }));
}

if (TOKEN) start().catch(() => signOut());
