/*
 * G16 — the Ops and Fleet-learning screens, fetched when either is first opened.
 *
 * Split from app.js for the room the notification centre needed, on the same
 * argument as team.js: these are the portal's two specialist screens. Ops is
 * uptime, fleet health, the event log and the privacy counters; Fleet learning
 * is the model's training state. Advisory staff working the scan queue open
 * neither in a normal day, and neither is the landing view.
 *
 * The helpers below (timeAgo, opsStatusColor, evIcon, regionCard, …) come with
 * them because nothing outside these two screens referenced them — checked, not
 * assumed.
 *
 * A classic script sharing app.js's globals, like team.js and alerts.js. In no
 * index.html, so watched by name in check-portal-budget.js.
 */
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

window.renderOps = renderOps;
window.renderFleetLearning = renderFleetLearning;
