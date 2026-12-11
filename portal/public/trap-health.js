// ENTOVE slice 2 on the trap screen: what the trap itself reports — its key,
// health, GNSS fix and photos. Lazy: loaded by traps.js when a trap is opened,
// and it uses that file's helpers (mapLink, fmtDate, esc) from the shared scope.

const trapSignal = (dbm) => (dbm == null ? "—" : `${dbm} dBm · ${dbm >= -85 ? "good" : dbm >= -100 ? "fair" : "weak"}`);

/** Metres between two fixes (haversine); fine at field scale. */
function trapDistM(a, b) {
  const r = (d) => (d * Math.PI) / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lon - a.lon) / 2) ** 2;
  return Math.round(12_742_000 * Math.asin(Math.sqrt(h)));
}

/** Photos need the staff token, so they come through fetch and show as data: URLs (CSP allows data:, not blob:). */
async function trapPhotoSrc(serial, id) {
  const r = await fetch(`/api/v1/entove/traps/${encodeURIComponent(serial)}/photos/${encodeURIComponent(id)}`, { headers: authHeaders() });
  if (!r.ok) throw new Error(`photo ${r.status}`);
  const blob = await r.blob();
  return new Promise((ok) => { const f = new FileReader(); f.onload = () => ok(f.result); f.readAsDataURL(blob); });
}

window.renderTrapHealth = function renderTrapHealth(host, t) {
  const h = t.health || {};
  const v = (x, unit) => (x == null ? '<span class="muted">—</span>' : `${esc(String(x))}${unit}`);
  const faults = [h.gridFault && "grid", h.servoFault && "plate servo", h.tiltDeg > 10 && `tilted ${h.tiltDeg}°`].filter(Boolean);
  const apart = t.gnss && t.location ? trapDistM(t.location, t.gnss) : null;
  const key = t.deviceKey
    ? `registered <span class="muted small">${esc(t.deviceKey.alg)} · ${esc(t.deviceKey.fingerprint)}</span>`
    : '<span class="danger">none — this trap cannot check in. HQ registers its key at the factory.</span>';
  const stored = t.photos.filter((p) => p.state === "stored");
  const waiting = t.photos.filter((p) => p.state !== "stored");
  host.innerHTML = `
    <div class="card wide"><h2>The trap reports ${t.health ? `<span class="muted">· ${fmtDate(h.at)}</span>` : ""}</h2>
      <div class="tablewrap"><table><tbody>
        <tr><th>Device key</th><td>${key}</td></tr>
        <tr><th>Firmware</th><td>${v(t.fw, "")}${t.firstReportAt ? ` <span class="muted small">· first report ${fmtDate(t.firstReportAt)}</span>` : ""}</td></tr>
        <tr><th>Battery</th><td>${h.batteryMv == null ? v(null) : `${(h.batteryMv / 1000).toFixed(2)} V`} ${h.socPct == null ? "" : `· ${h.socPct}%`} ${h.powerLevel ? `<span class="muted small">· power level ${esc(h.powerLevel)} (L0 full … L3 lowest)</span>` : ""}</td></tr>
        <tr><th>Solar today</th><td>${v(h.solarWhToday, " Wh")}</td></tr>
        <tr><th>Inside the box</th><td>${v(h.boxTempC, " °C")} ${h.boxRhPct == null ? "" : `· ${h.boxRhPct}% RH`}</td></tr>
        <tr><th>Signal</th><td>${trapSignal(h.rssiDbm)}</td></tr>
        <tr><th>Faults</th><td>${t.health ? (faults.length ? `<span class="danger">${esc(faults.join(", "))}</span>` : "none") : v(null)}</td></tr>
        <tr><th>Lure pods</th><td>${h.lureAgeH == null ? v(null) : `changed ${Math.floor(h.lureAgeH / 24)} days ago`}</td></tr>
        <tr><th>Trap GPS</th><td>${t.gnss ? mapLink(t.gnss) : v(null)}${apart == null ? "" : ` <span class="${apart > 150 ? "danger" : "muted"} small">· ${apart} m from the phone position${apart > 150 ? " — check the trap is where it was installed" : ""}</span>`}</td></tr>
      </tbody></table></div>
    </div>
    <div class="card wide"><h2>Photos</h2>
      ${stored.length ? `<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:12px">
        ${stored.slice(0, 6).map((p) => `<figure style="margin:0"><img data-photo="${esc(p.id)}" alt="${esc(p.kind)} photo from ${esc(t.serial)}" style="width:100%;aspect-ratio:4/3;object-fit:cover;border-radius:8px;background:var(--cream-muted)" />
          <figcaption class="muted small">${p.kind === "test" ? "Test photo" : "Night photo"} · ${fmtDate(p.takenAt || p.storedAt)}</figcaption></figure>`).join("")}</div>`
        : '<p class="empty">No photos yet. A requested test photo arrives after the trap\'s next call.</p>'}
      ${waiting.length ? `<p class="muted small">${waiting.length} photo(s) announced by the trap, upload not finished yet.</p>` : ""}
    </div>`;
  host.querySelectorAll("img[data-photo]").forEach((img) =>
    trapPhotoSrc(t.serial, img.dataset.photo).then((src) => { img.src = src; }, () => { img.alt = "Photo could not be loaded"; }));
};
