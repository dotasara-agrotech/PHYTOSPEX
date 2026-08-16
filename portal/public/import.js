/*
 * G15 — bulk grower import, fetched when somebody opens it.
 *
 * Split out of app.js for the reason team.js and alerts.js are: onboarding an
 * FPO's roster is something an advisory team does a few times a season, and
 * every other session should not download the CSV parser to not use it. In no
 * index.html, so it is watched by name in check-portal-budget.js.
 *
 * NOTHING HERE DECIDES ANYTHING. The parser turns text into rows; every
 * judgement about what a row means — matched, duplicate, conflicting, new —
 * comes from POST /api/v1/growers/import with `apply: false`, which is the same
 * code path that later writes. A preview computed in the browser would be a
 * preview of a different program.
 */
(function (global) {
  "use strict";

  /**
   * RFC 4180 enough for a spreadsheet export: quoted fields, embedded commas,
   * doubled quotes, and CRLF or LF. Written out rather than split(",") because
   * a village called "Rampur, Sirmaur" is the ordinary case, not the exotic one,
   * and splitting on commas would shift every column after it.
   */
  function parseCsv(text) {
    const rows = [];
    let row = [], cell = "", quoted = false;
    const t = text.replace(/^﻿/, "");            // Excel's BOM
    for (let i = 0; i < t.length; i++) {
      const c = t[i];
      if (quoted) {
        if (c === '"' && t[i + 1] === '"') { cell += '"'; i++; }
        else if (c === '"') quoted = false;
        else cell += c;
      } else if (c === '"') quoted = true;
      else if (c === ",") { row.push(cell); cell = ""; }
      else if (c === "\n" || c === "\r") {
        if (c === "\r" && t[i + 1] === "\n") i++;
        row.push(cell); rows.push(row); row = []; cell = "";
      } else cell += c;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return rows.filter((r) => r.some((v) => String(v).trim()));
  }

  /** Header synonyms, because nobody's spreadsheet says `name,email,phone`. */
  const HEADERS = {
    name: ["name", "grower", "farmer", "full name", "grower name", "farmer name", "नाम"],
    email: ["email", "e-mail", "email address", "mail"],
    phone: ["phone", "mobile", "phone number", "mobile number", "contact", "फ़ोन", "मोबाइल"],
  };

  function mapColumns(headerRow) {
    const norm = headerRow.map((h) => String(h).trim().toLowerCase());
    const idx = {};
    for (const [field, names] of Object.entries(HEADERS)) {
      const at = norm.findIndex((h) => names.includes(h));
      if (at >= 0) idx[field] = at;
    }
    return idx;
  }

  function toRows(text) {
    const grid = parseCsv(text);
    if (!grid.length) return { rows: [], error: "That file has no rows in it." };
    const idx = mapColumns(grid[0]);
    // A header is only a header if it names something we understand; otherwise
    // the first line is data and the columns are positional, which is what a
    // list pasted out of a message looks like.
    const hasHeader = Object.keys(idx).length > 0;
    const cols = hasHeader ? idx : { name: 0, phone: 1, email: 2 };
    if (!hasHeader && grid[0].length < 2)
      return { rows: [], error: "No recognisable columns. Give the file a header row with name, phone and email." };
    const body = hasHeader ? grid.slice(1) : grid;
    const rows = body.map((r, i) => ({
      line: (hasHeader ? 2 : 1) + i,
      name: cols.name != null ? r[cols.name] : "",
      email: cols.email != null ? r[cols.email] : "",
      phone: cols.phone != null ? r[cols.phone] : "",
    }));
    return { rows, hasHeader, cols };
  }

  const ACTIONS = {
    create: { label: "Create", tone: "good" },
    merge: { label: "Merge", tone: "good" },
    unchanged: { label: "No change", tone: "" },
    duplicate: { label: "Duplicate in file", tone: "warn" },
    conflict: { label: "Conflict", tone: "bad" },
    invalid: { label: "Cannot import", tone: "bad" },
  };

  async function preview(rows) {
    return global.api("/api/v1/growers/import", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ rows, apply: false }),
    });
  }

  async function render(host) {
    host.innerHTML = `
      <div class="card wide">
        <h2>Import growers</h2>
        <p class="muted small">
          Paste a CSV, or choose a file. Columns are matched by header name —
          <strong>name</strong>, <strong>phone</strong>, <strong>email</strong> — in any order.
          Nothing is written until you have seen what it would do.
        </p>
        <p><input type="file" id="imp-file" accept=".csv,text/csv,text/plain"></p>
        <p><textarea id="imp-text" rows="7" placeholder="name,phone,email&#10;Asha Verma,9876543210,"></textarea></p>
        <p>
          <button class="btn" id="imp-check">Check this list</button>
          <span class="muted small" id="imp-note"></span>
        </p>
        <div id="imp-plan"></div>
      </div>`;

    const note = (msg, bad) => {
      const el = document.getElementById("imp-note");
      el.textContent = msg || "";
      el.className = bad ? "small" : "muted small";
      if (bad) el.style.color = "var(--bad)"; else el.style.removeProperty("color");
    };

    document.getElementById("imp-file").addEventListener("change", async (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      document.getElementById("imp-text").value = await f.text();
      note(`${f.name} loaded — press Check.`);
    });

    document.getElementById("imp-check").addEventListener("click", async () => {
      const text = document.getElementById("imp-text").value.trim();
      if (!text) return note("Paste a list or choose a file first.", true);
      const parsed = toRows(text);
      if (parsed.error) return note(parsed.error, true);
      if (!parsed.rows.length) return note("No rows found.", true);
      note(`${parsed.rows.length} row(s) read${parsed.hasHeader ? "" : " — no header row, so columns were read as name, phone, email"}.`);
      try {
        const res = await preview(parsed.rows);
        renderPlan(res, parsed.rows);
      } catch (err) { note(err.message || "Could not check the list.", true); }
    });
  }

  function renderPlan(res, rows) {
    const host = document.getElementById("imp-plan");
    const c = res.counts || {};
    const willWrite = (c.create || 0) + (c.merge || 0);
    const dropping = res.plan.filter((r) => r.dropsEmail).length;

    const summary = Object.entries(ACTIONS)
      .filter(([k]) => c[k])
      .map(([k, a]) => `<span class="tag ${a.tone}">${a.label}: ${c[k]}</span>`).join(" ");

    host.innerHTML = `
      <div class="sectionhead">What this would do</div>
      <p class="filters">${summary || '<span class="muted">Nothing to do.</span>'}</p>
      ${dropping ? `<div class="notice">
        <strong>${dropping} row(s) have an email address that will not be stored.</strong>
        An imported row is a roster entry, not an account: growers create their own
        account in the app, and a record holding their address would refuse that
        registration with no way back. Their phone number is kept, so the next
        import matches them instead of creating a second record.</div>` : ""}
      <div class="tablewrap"><table>
        <thead><tr><th>Row</th><th>Name</th><th>Phone</th><th>Email</th><th>Outcome</th><th>Why</th></tr></thead>
        <tbody>${res.plan.map((r) => `<tr>
          <td>${r.line}</td><td>${esc(r.name) || "—"}</td><td>${esc(r.phone) || "—"}</td>
          <td>${esc(r.email) || "—"}</td>
          <td><span class="tag ${ACTIONS[r.action] ? ACTIONS[r.action].tone : ""}">${ACTIONS[r.action] ? ACTIONS[r.action].label : r.action}</span></td>
          <td class="muted small">${esc(r.reason || "")}</td></tr>`).join("")}</tbody>
      </table></div>
      <p>
        <button class="btn" id="imp-apply" ${willWrite ? "" : "disabled"}>
          ${willWrite ? `Import ${willWrite} row(s)` : "Nothing to import"}</button>
        <span class="muted small">Rows marked anything else are left alone.</span>
      </p>`;

    const btn = document.getElementById("imp-apply");
    if (!btn || !willWrite) return;
    btn.addEventListener("click", async () => {
      // R03 — writing a couple of hundred grower records is not an OK button.
      const ok = await UI.confirm(
        `Create ${c.create || 0} grower(s) and update ${c.merge || 0}. This cannot be undone from here.`,
        { title: "Import growers", confirmLabel: "Import" });
      if (!ok) return;
      btn.disabled = true;
      try {
        const done = await global.api("/api/v1/growers/import", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ rows, apply: true }),
        });
        UI.toast(`Imported ${done.created}, merged ${done.merged}.`, "good");
        host.innerHTML = `<div class="notice good">Imported ${done.created} grower(s) and updated ${done.merged}.
          They are in the growers list now.</div>`;
      } catch (err) {
        btn.disabled = false;
        UI.toast(err.message || "The import failed.", "bad");
      }
    });
  }

  global.renderImport = render;
  global.__parseCsvForTests = parseCsv;
})(window);
