/*
 * ENTOVE — traps, for technicians, FPO admins and HQ. Fetched the first time the
 * Traps screen opens, like team.js: most portal sessions never open it, and the
 * nav entry exists only when the server runs with ENTOVE_ENABLED.
 *
 *   #/traps                 the org's traps (HQ: all, plus stock)
 *   #/traps/install?s=&c=   install form; the QR inside a trap's box opens this
 *   #/traps/<serial>        one trap: position, queued commands, history
 *
 * The install code arrives in the URL because the phone's own camera app opens
 * the QR as a link: no camera permission and no scanner code in this portal. It
 * is moved into the form and wiped from the address bar straight away, so it is
 * not left in history or in a screenshot of the URL.
 *
 * A classic script sharing app.js's globals (api, esc, fmtDate, staffMe, C, $).
 * In no index.html, so it is watched by name in check-portal-budget.js.
 */
const TRAP_STATE = {
  stock: ["In stock", "muted"],
  awaiting_first_report: ["Waiting for first report", "info"],
  reporting: ["Reporting", "good"],
  silent: ["Silent over 2 days", "bad"],
  retired: ["Retired", "muted"],
};
let trapCaps = null;
let trapCatalog = null;
// The last batch of install codes. Kept here, not only in the DOM, because the
// portal re-renders list screens every 15 s (autoRefresh) and the codes exist
// nowhere else: the server keeps only their hashes. Cleared by "Done".
let trapStockBatch = null;

const trapPill = (s) => {
  const [label, tone] = TRAP_STATE[s] || [s, "muted"];
  return `<span class="pill" style="background:${C[tone]}22;color:${C[tone]}">${esc(label)}</span>`;
};
const cropName = (id) => {
  const c = trapCatalog && trapCatalog.crops.find((x) => x.id === id);
  return c ? c.name.en : id || "—";
};
const mapLink = (loc) => (loc
  ? `<a href="https://www.google.com/maps?q=${loc.lat},${loc.lon}" target="_blank" rel="noopener noreferrer">${loc.lat.toFixed(5)}, ${loc.lon.toFixed(5)}</a>${loc.accuracyM != null ? ` <span class="muted small">±${loc.accuracyM} m</span>` : ""}`
  : '<span class="muted">not recorded</span>');

async function trapPost(url, body, method = "POST") {
  const r = await fetch(url, { method, headers: { "Content-Type": "application/json", ...authHeaders() }, body: JSON.stringify(body || {}) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.message || `Request failed (${r.status}).`);
  return j;
}

/** One reading from the phone's GPS. Asked only when the technician taps the button. */
function phonePosition() {
  return new Promise((ok, fail) => {
    if (!navigator.geolocation) return fail(new Error("This browser cannot read a position."));
    navigator.geolocation.getCurrentPosition(
      (p) => ok({ lat: p.coords.latitude, lon: p.coords.longitude, accuracyM: Math.round(p.coords.accuracy) }),
      (e) => fail(new Error(e.code === 1 ? "Location permission was refused." : "No position yet. Stand in the open and try again.")),
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
  });
}

async function renderTraps(id, query) {
  const host = $("view-traps");
  if (!trapCaps) [trapCaps, trapCatalog] = await Promise.all([api("/api/v1/entove/status"), api("/api/v1/entove/catalog")]);
  if (id === "install") return renderTrapInstall(host, query || {});
  if (id) return renderTrapDetail(host, id);

  const traps = await api("/api/v1/entove/traps");
  const count = (s) => traps.filter((t) => t.state === s).length;
  const rows = traps.map((t) => `<tr data-serial="${esc(t.serial)}" class="click">
    <td><strong>${esc(t.serial)}</strong><br><span class="muted small">${esc(t.name || "")}</span></td>
    <td>${esc(t.villageName || "—")}<br><span class="muted small">${esc(t.orgName || "")}</span></td>
    <td>${esc(cropName(t.crop))}</td>
    <td>${trapPill(t.state)}</td>
    <td>${t.lastReportAt ? fmtDate(t.lastReportAt) : '<span class="muted">—</span>'}</td></tr>`).join("");

  host.innerHTML = `
    <div class="cards">
      <div class="card wide">
        <div class="filters" style="justify-content:space-between;flex-wrap:wrap;gap:8px"><h2 style="margin:0">Traps <span class="muted">· ${traps.length}</span></h2>
          ${trapCaps.canInstall ? '<a class="btn" href="#/traps/install">Install a trap</a>' : ""}</div>
        <p class="muted small">${count("reporting")} reporting · ${count("awaiting_first_report")} waiting for first report · ${count("silent")} silent${trapCaps.canAddStock ? ` · ${count("stock")} in stock` : ""}</p>
        ${traps.length ? `<div class="tablewrap"><table><thead><tr><th>Trap</th><th>Village</th><th>Crop</th><th>State</th><th>Last report</th></tr></thead>
          <tbody>${rows}</tbody></table></div>` : '<p class="empty">No traps yet.</p>'}
      </div>
      ${trapCaps.canAddStock ? `<div class="card"><h2>Add traps to stock <span class="muted">· HQ</span></h2>
        <form id="stock-form" class="stackform">
          <label>How many<input id="stock-count" type="number" min="1" max="50" value="1" required /></label>
          <p class="muted small">Each trap gets a serial and an install code. The codes are shown <strong>once</strong>: download the CSV for the label printer before leaving this screen.</p>
          <p id="stock-error" class="login-error" hidden></p>
          <button type="submit" class="btn">Add to stock</button>
        </form><div id="stock-out"></div></div>` : ""}
    </div>`;

  host.querySelectorAll("tr[data-serial]").forEach((tr) => tr.addEventListener("click", () => { location.hash = `#/traps/${tr.dataset.serial}`; }));
  if (!trapCaps.canAddStock) return;
  showStockBatch();
  $("stock-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const err = $("stock-error"); err.hidden = true;
    try {
      trapStockBatch = await trapPost("/api/v1/entove/traps/stock", { count: Number($("stock-count").value) });
      renderTraps(); // the list now counts the new stock; the batch is redrawn from memory
    } catch (ex) { err.textContent = ex.message; err.hidden = false; }
  });
}

function showStockBatch() {
  const made = trapStockBatch;
  if (!made || !$("stock-out")) return;
  const csv = "serial,install_code,install_qr_url,farmer_qr_url\n" + made.map((m) => [m.serial, m.code, m.installUrl, m.farmerUrl].join(",")).join("\n") + "\n";
  const href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  $("stock-out").innerHTML = `<p><a class="btn" href="${href}" download="entove-stock-${made[0].serial}.csv">Download CSV (${made.length})</a>
      <button type="button" id="stock-done" class="btn ghost">Done, hide codes</button></p>
    <div class="tablewrap"><table><thead><tr><th>Serial</th><th>Install code</th></tr></thead>
    <tbody>${made.map((m) => `<tr><td>${esc(m.serial)}</td><td><code>${esc(m.code)}</code></td></tr>`).join("")}</tbody></table></div>`;
  $("stock-done").addEventListener("click", () => {
    if (!confirm("Hide the codes? They cannot be shown again. Make sure the CSV is saved.")) return;
    trapStockBatch = null;
    $("stock-out").innerHTML = "";
  });
}

async function renderTrapInstall(host, query) {
  // Take the code out of the address bar at once (see the header comment).
  const serial = String(query.s || "").toUpperCase();
  const code = String(query.c || "");
  if (code) history.replaceState(null, "", serial ? `#/traps/install?s=${encodeURIComponent(serial)}` : "#/traps/install");

  if (!trapCaps.canInstall) {
    host.innerHTML = '<div class="card wide"><p class="empty">Installing traps needs the technician or admin role. Ask your organization admin.</p></div>';
    return;
  }
  const villages = await api("/api/v1/entove/villages");
  const vOpts = villages.map((v) => `<option value="${esc(v.id)}">${esc(v.name)}${v.district ? `, ${esc(v.district)}` : ""}${trapCaps.canAddStock && v.orgName ? ` · ${esc(v.orgName)}` : ""}</option>`).join("");
  const cOpts = trapCatalog.crops.map((c) => `<option value="${esc(c.id)}">${esc(c.name.en)} · ${esc(c.name.hi)}</option>`).join("");

  host.innerHTML = `
    <div class="cards">
      <div class="card wide"><h2>Install a trap</h2>
        <p class="muted small">Mount the trap and switch it on first. The serial and install code are on the label inside the trap box.</p>
        <form id="inst-form" class="stackform">
          <label>Serial<input id="inst-serial" type="text" value="${esc(serial)}" placeholder="ENT-000123" autocomplete="off" autocapitalize="characters" required /></label>
          <label>Install code<input id="inst-code" type="text" value="${esc(code)}" placeholder="8 letters and numbers" autocomplete="off" autocapitalize="characters" required /></label>
          <label>Village<select id="inst-village"><option value="">Choose…</option>${vOpts}<option value="__new">+ Add a village</option></select></label>
          <div id="inst-newv" hidden class="stackform">
            <label>Village name<input id="nv-name" type="text" /></label>
            <label>District<input id="nv-district" type="text" /></label>
            <label>State<input id="nv-state" type="text" list="nv-states" /></label>
            <datalist id="nv-states"><option value="Punjab"><option value="Haryana"><option value="Rajasthan"></datalist>
          </div>
          <label>Crop<select id="inst-crop" required>${cOpts}</select></label>
          <label>Trap name <span class="muted small">· optional, e.g. "North field"</span><input id="inst-name" type="text" maxlength="60" /></label>
          <div><button type="button" id="inst-gps" class="btn ghost">Use this phone's location</button>
            <span id="inst-pos" class="muted small" style="margin-left:8px">Stand next to the trap.</span></div>
          <p id="inst-error" class="login-error" hidden></p>
          <button type="submit" class="btn">Install</button>
        </form>
      </div>
    </div>`;

  let position = null;
  $("inst-village").addEventListener("change", (e) => { $("inst-newv").hidden = e.target.value !== "__new"; });
  $("inst-gps").addEventListener("click", async () => {
    $("inst-pos").textContent = "Reading position…";
    try {
      position = await phonePosition();
      $("inst-pos").textContent = `${position.lat.toFixed(5)}, ${position.lon.toFixed(5)} ±${position.accuracyM} m`;
    } catch (ex) { position = null; $("inst-pos").textContent = ex.message; }
  });

  $("inst-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const err = $("inst-error"); err.hidden = true;
    const fail = (m) => { err.textContent = m; err.hidden = false; };
    try {
      let villageId = $("inst-village").value;
      if (!villageId) return fail("Choose a village.");
      if (villageId === "__new") {
        const v = await trapPost("/api/v1/entove/villages", { name: $("nv-name").value, district: $("nv-district").value, state: $("nv-state").value });
        villageId = v.id;
      }
      if (!position && !confirm("No phone position was recorded. Install without it? You can add it later from the trap screen.")) return;
      const t = await trapPost(`/api/v1/entove/traps/${encodeURIComponent($("inst-serial").value.trim().toUpperCase())}/install`, {
        code: $("inst-code").value, villageId, crop: $("inst-crop").value, name: $("inst-name").value, location: position,
      });
      host.innerHTML = `<div class="cards"><div class="card wide"><h2>Installed: ${esc(t.serial)}</h2>
        <p>${esc(t.name)} · ${esc(t.villageName)} · ${esc(cropName(t.crop))}</p>
        <p>The trap picks up its settings at its next call to the server. Its light turns <strong>green</strong> once it is registered; until then it shows <strong>blue</strong>.</p>
        <p><button id="inst-photo" class="btn">Request a test photo</button> <a class="btn ghost" href="#/traps/${esc(t.serial)}">Open trap</a> <a class="btn ghost" href="#/traps/install">Install another</a></p>
        <p id="inst-photo-msg" class="muted small"></p></div></div>`;
      $("inst-photo").addEventListener("click", async () => {
        try {
          const q = await trapPost(`/api/v1/entove/traps/${encodeURIComponent(t.serial)}/test-photo`);
          $("inst-photo-msg").textContent = q.alreadyQueued ? "A test photo is already waiting for the trap." : "Queued. The photo appears on the trap screen after the trap's next call.";
        } catch (ex) { $("inst-photo-msg").textContent = ex.message; }
      });
    } catch (ex) { fail(ex.message); }
  });
}

async function renderTrapDetail(host, serial) {
  let t;
  try { t = await api(`/api/v1/entove/traps/${encodeURIComponent(serial)}`); } catch {
    host.innerHTML = '<div class="card wide"><p class="empty">Trap not found.</p></div>';
    return;
  }
  const isAdmin = staffMe && (staffMe.role === "admin" || staffMe.role === "superadmin");
  const installed = t.state !== "stock" && t.state !== "retired";
  host.innerHTML = `
    <div class="cards">
      <div class="card wide">
        <div class="filters" style="justify-content:space-between;flex-wrap:wrap;gap:8px"><h2 style="margin:0">${esc(t.serial)} ${t.name ? `<span class="muted">· ${esc(t.name)}</span>` : ""}</h2>${trapPill(t.state)}</div>
        <div class="tablewrap"><table><tbody>
          <tr><th>Village</th><td>${esc(t.villageName || "—")} ${t.orgName ? `<span class="muted small">· ${esc(t.orgName)}</span>` : ""}</td></tr>
          <tr><th>Crop</th><td>${esc(cropName(t.crop))}</td></tr>
          <tr><th>Phone position</th><td>${t.location || !t.gnss ? mapLink(t.location) : '<span class="muted">not recorded · the trap\'s own GPS is below</span>'}</td></tr>
          <tr><th>Installed</th><td>${t.installedAt ? `${fmtDate(t.installedAt)} by ${esc(t.installedBy || "—")}` : "—"}</td></tr>
          <tr><th>Last report</th><td>${t.lastReportAt ? fmtDate(t.lastReportAt) : '<span class="muted">none yet</span>'}</td></tr>
          <tr><th>Waiting for the trap</th><td>${t.pendingCommands.length ? t.pendingCommands.map((c) => `${esc(c.type.replace("_", " "))} <span class="muted small">${fmtDate(c.at)} · ${c.state === "sent" ? "handed to the trap" : "at its next call"}</span>`).join("<br>") : '<span class="muted">nothing</span>'}</td></tr>
          <tr><th>Farmer QR</th><td><span class="muted small">${esc(t.farmerUrl)}</span></td></tr>
        </tbody></table></div>
        ${installed && trapCaps.canInstall ? `<p style="margin-top:12px"><button id="td-photo" class="btn">Request a test photo</button>
          <button id="td-gps" class="btn ghost">Update position from this phone</button>
          ${isAdmin ? '<button id="td-uninstall" class="btn ghost danger">Uninstall</button>' : ""}</p>` : ""}
        <p id="td-msg" class="muted small"></p>
      </div>
      <div id="td-device" class="cards" style="grid-column:1/-1"></div>
      <div class="card wide"><h2>History</h2>
        ${t.history.length ? `<ul class="muted small">${t.history.map((h) => `<li>${fmtDate(h.at)} · ${esc(h.what)}</li>`).join("")}</ul>` : '<p class="empty">Nothing yet.</p>'}
      </div>
    </div>`;
  const msg = (m) => { $("td-msg").textContent = m; };
  const again = () => renderTrapDetail(host, serial);
  loadOnce("/trap-health.js").then(() => window.renderTrapHealth($("td-device"), t)).catch(() => {});
  if (!(installed && trapCaps.canInstall)) return;
  $("td-photo").addEventListener("click", async () => {
    try { await trapPost(`/api/v1/entove/traps/${encodeURIComponent(serial)}/test-photo`); again(); } catch (ex) { msg(ex.message); }
  });
  $("td-gps").addEventListener("click", async () => {
    msg("Reading position…");
    try { await trapPost(`/api/v1/entove/traps/${encodeURIComponent(serial)}/location`, await phonePosition(), "PUT"); again(); } catch (ex) { msg(ex.message); }
  });
  if (isAdmin) $("td-uninstall").addEventListener("click", async () => {
    const reason = prompt("Why is this trap being uninstalled? (moved, broken, end of season…)");
    if (reason === null) return;
    try { await trapPost(`/api/v1/entove/traps/${encodeURIComponent(serial)}/uninstall`, { reason }); again(); } catch (ex) { msg(ex.message); }
  });
}

window.renderTraps = renderTraps;
