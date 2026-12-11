/*
 * G11 — the Team view, fetched when it is first opened.
 *
 * Split out of app.js on the same argument as hr-portal/public/dashboard.js:
 * `nav-team` is hidden unless the signed-in staff member is an admin or a
 * superadmin, so most people in the portal never render this screen at all, and
 * the ones who can open it a few times a week. Carrying 5 kB of it in the file
 * every advisory session downloads was the cheapest thing to stop doing when
 * G11's filters needed room in the same budget.
 *
 * It is a classic script, not a module, so it shares app.js's global lexical
 * scope and calls api/esc/fmtDay/staffMe directly — the same relationship
 * app.js already has with kit.js. Nothing here is referenced by app.js except
 * through window.renderTeam, which is what makes the file droppable.
 *
 * In no index.html, so it is watched by name in check-portal-budget.js.
 */
async function renderTeam() {
  const isSuper = staffMe && staffMe.role === "superadmin";
  const [list, orgs] = await Promise.all([api("/api/v1/staff"), api("/api/v1/orgs")]);
  const roleColor = (r) => (r === "superadmin" ? C.bad : r === "admin" ? C.info : r === "technician" ? C.good : C.muted);
  const rows = list.map((s) => `<tr>
    <td>${esc(s.name)}</td><td>${esc(s.email)}</td>
    <td><span class="pill" style="background:${roleColor(s.role)}22;color:${roleColor(s.role)}">${esc(s.role)}</span></td>
    <td>${esc(s.orgName) || "—"}</td>
    <td>${fmtDay(s.createdAt)}</td>
    <td>${s.id === (staffMe && staffMe.id) ? '<span class="muted small">you</span>' : `<button class="btn ghost small danger" data-del="${s.id}">Remove</button>`}</td></tr>`).join("");

  const orgSelect = isSuper
    ? `<label>Organization<select id="ns-org">${orgs.map((o) => `<option value="${esc(o.id)}">${esc(o.name)}</option>`).join("")}</select></label>` : "";
  const roleOptions = isSuper
    ? '<option value="staff">Staff (read-only)</option><option value="technician">Technician (installs traps)</option><option value="admin">Admin (manages org)</option><option value="superadmin">Superadmin (HQ · all orgs)</option>'
    : '<option value="staff">Staff (read-only)</option><option value="technician">Technician (installs traps)</option><option value="admin">Admin (manages org)</option>';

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

window.renderTeam = renderTeam;
