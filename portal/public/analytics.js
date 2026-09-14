/*
 * The Analytics screen — parameter averages, the geotagged scatter and the scan
 * time series — fetched when that tab is first opened.
 *
 * Split out on the same argument that moved Ops and Fleet learning into ops.js:
 * it is a reporting screen, not the daily queue. The landing view is Overview
 * and advisory staff live on Scans. renderOverview already calls
 * /api/v1/analytics for its own KPI row, so the DATA was never the weight here —
 * only the three chart renderers, and geoSvg and timeBars have no caller outside
 * this screen (checked, not assumed).
 *
 * This is not the budget being gamed. The screen genuinely is occasional, and
 * the split is what paid for G05's fleet table rather than a raised ceiling.
 *
 * A classic script sharing app.js's globals, like ops.js and device.js. In no
 * index.html, so watched by name in check-portal-budget.js.
 */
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

window.renderAnalytics = renderAnalytics;
