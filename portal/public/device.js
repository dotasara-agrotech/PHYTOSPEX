/*
 * G05 — one device in depth, fetched the first time a fleet row is opened.
 *
 * Split from app.js on the rule the budget note states: the fleet LIST is a
 * daily screen and stays in the first load; a single unit is a drill-down that
 * many sessions never open. Splitting the list to move bytes would game the
 * metric while the user still paid for them.
 *
 * WHAT THIS SCREEN IS NOT. It is not device health. The unit reports battery,
 * calibration state and board temperature over its own local API (API_CONTRACT
 * Part A) to the phone standing in front of it, and nothing forwards that to the
 * portal — so every number below is derived from the scans the device has
 * synced. "Last seen" is a sync time, not a heartbeat. A device sitting on a
 * shelf, fully charged and freshly calibrated, reads exactly like one at the
 * bottom of a well: the portal cannot tell them apart and does not pretend to.
 *
 * A classic script sharing app.js's globals, like ops.js and team.js. In no
 * index.html, so watched by name in check-portal-budget.js.
 */
const DEV_DETAIL_TONE = { active: "good", idle: "warn", stale: "bad" };

// A score bar per scan, oldest left. Reuses the .spectrum/.bar pair the scans
// screen already styles rather than shipping a second chart idiom.
function scoreBars(series) {
  if (!series.length) return '<p class="empty">No scored scans yet.</p>';
  return `<div class="spectrum" style="height:120px">${series.map((p) => `<div>
    <div class="bar" style="height:${Math.max(Math.round((p.score / 100) * 110), 3)}px;background:${scoreColor(p.score)}"
         title="${esc(p.crop || "")} · score ${esc(p.score)} · ${fmtDate(p.at)}"></div>
    <div class="lbl">${new Date(p.at).toLocaleDateString(undefined, { day: "numeric", month: "short" })}</div></div>`).join("")}</div>`;
}

// The device's own reading of a parameter beside what the fleet has learned is
// typical for the cell it works in — the same baseline its growers are served,
// so staff see the comparison the farmer saw.
//
// `baselineFor` returns the APP-FACING shape: `parameters` is an array keyed by
// a `key` field, not the `params` object `statsFor` builds. Reading it as the
// latter silently produced "no regional baseline" on a device that had one.
//
// The comparison rides in `.brange`, which the portal hides below 900px — the
// same treatment Fleet learning gives its p10–p90 column. On a phone the row is
// parameter, reading, deficiency; the regional comparison is a wide-screen
// column, deliberately, rather than a fourth cell crushing the other three.
function paramRow(key, p, base) {
  const tone = p.deficientPct > 40 ? C.bad : p.deficientPct > 15 ? C.low : C.good;
  const b = base && (base.parameters || []).find((x) => x.key === key);
  return `<div class="brow">
    <span class="bk">${disp(key)}</span>
    <span class="bv">${num(p.mean)} ${esc(p.unit || "")}</span>
    <span class="brange muted">${b ? `region ${num(b.mean)} (${num(b.p10)}–${num(b.p90)})` : "no regional baseline"}</span>
    <span class="pill" style="background:${tone}22;color:${tone}">${p.deficientPct}% def</span>
    <span class="bn muted">n=${p.n}</span></div>`;
}

async function renderDevice(serial) {
  const host = $("view-devices");
  host.innerHTML = '<div class="card wide"><p class="empty">Loading…</p></div>';

  let d;
  try {
    d = await api(`/api/v1/devices/${encodeURIComponent(serial)}`);
  } catch (e) {
    host.innerHTML = `<div class="card wide">
      <button class="btn ghost small" id="dev-back">← Fleet</button>
      <p class="empty">${esc(e.message || "That device could not be loaded.")}</p></div>`;
    $("dev-back").addEventListener("click", () => ROUTE.go("devices"));
    return;
  }

  const kpi = (label, value, hint) => `<div class="kpi"><div class="num">${value}</div>
    <div class="label">${label}</div>${hint ? `<div class="muted small">${hint}</div>` : ""}</div>`;

  const trend = d.trend
    ? `${d.trend.delta >= 0 ? "+" : ""}${d.trend.delta}`
    : "—";
  const trendHint = d.trend
    ? `${d.trend.prior} → ${d.trend.recent} · n=${d.trend.priorN}/${d.trend.recentN}`
    : "needs 3 scans in each 30-day window";

  const params = Object.entries(d.stats.params || {}).sort((a, b) => b[1].n - a[1].n)
    .map(([k, p]) => paramRow(k, p, d.regionBaseline)).join("");

  const cropChips = (d.cropBreakdown || [])
    .map((c) => `<span class="chip small">${esc(c.crop)} · ${c.scans}</span>`).join("");

  const recentRows = (d.recent || []).map((s) => `<tr class="click" data-id="${esc(s.id)}">
    <td data-label="Date">${fmtDate(s.at)}</td>
    <td data-label="Crop">${esc(s.crop) || "—"}</td>
    <td data-label="Plot">${esc(s.plot) || "—"}</td>
    <td data-label="Summary">${esc(s.headline)}</td>
    <td data-label="Score">${s.score == null ? "—" : dot(s.score)}</td></tr>`).join("");

  host.innerHTML = `
    <div class="card wide">
      <button class="btn ghost small" id="dev-back">← Fleet</button>
      <h2 style="margin-top:10px">${esc(d.serial)}
        <span class="tag ${DEV_DETAIL_TONE[d.status]}">${d.status}</span></h2>
      <div class="muted small">${esc(d.org || "Unassigned")} · last synced ${esc(d.lastSeenAgo)} · in service since ${fmtDate(d.firstSeen)}</div>
      <div class="kpis" style="margin-top:14px">
        ${kpi("Scans synced", d.scans)}
        ${kpi("Per week", d.perWeek == null ? "—" : d.perWeek, d.perWeek == null ? "under a week in service" : "over its service life")}
        ${kpi("Average score", d.avgScore == null ? "—" : d.avgScore)}
        ${kpi("30-day trend", trend, trendHint)}
      </div>
      <p class="muted small" style="margin-top:12px">Sync status is when this unit last reached the portal. The device's own
        battery and calibration state are read by the app over the local connection and are not sent here.</p>
    </div>

    <div class="card wide"><h2>Soil score over time <span class="muted">· ${d.series.length} scored scan${d.series.length === 1 ? "" : "s"}</span></h2>
      ${scoreBars(d.series)}</div>

    <div class="card wide"><h2>What this unit measures
        <span class="muted">· against the regional baseline its growers are served</span></h2>
      ${params ? `<div class="baselines">${params}</div>` : '<p class="empty">No parameter data yet.</p>'}
      ${d.region ? `<p class="muted small" style="margin-top:10px">Works mostly in cell ${esc(d.region.cell)}
        (${d.region.scans} of ${d.region.located} located scans)${d.regionBaseline ? "" : " — too few scans in that cell for a published baseline yet"}.</p>`
      : '<p class="muted small" style="margin-top:10px">No located scans, so no region can be attributed.</p>'}
      ${cropChips ? `<div class="sectionhead">Crops tested</div><div class="filters">${cropChips}</div>` : ""}
    </div>

    <div class="card wide"><h2>Recent scans</h2>
      ${recentRows ? `<div class="tablewrap"><table><thead><tr><th>Date</th><th>Crop</th><th>Plot</th><th>Summary</th><th>Score</th></tr></thead>
        <tbody>${recentRows}</tbody></table></div>` : '<p class="empty">No scans yet.</p>'}</div>`;

  $("dev-back").addEventListener("click", () => ROUTE.go("devices"));
  host.querySelectorAll("tr.click").forEach((tr) =>
    tr.addEventListener("click", () => ROUTE.go(`scans/${encodeURIComponent(tr.dataset.id)}`)));
}

window.renderDevice = renderDevice;
