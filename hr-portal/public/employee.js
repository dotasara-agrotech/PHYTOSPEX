/* One employee's editable record and their document vault (J08).
 *
 * Loaded by renderEmployee() in app.js, only for a role that can use it: HR
 * admins edit records (employee:update) and hold the vault (vault:read/write).
 * Nobody else downloads a byte of this.
 *
 * Opening a vault file or revealing a full identifier needs a fresh
 * authenticator code (step-up) and a reason — withStepUp() asks for the code
 * and retries once, so the rule costs one dialog rather than a re-login.
 */
/* global api, el, UI, TOKEN */
(function (global) {
  "use strict";

  const EDITABLE = [
    ["name", "Name"], ["workEmail", "Work email"], ["personalEmail", "Personal email"],
    ["phone", "Phone"], ["designation", "Designation"], ["department", "Department"],
    ["location", "Location"], ["joinedOn", "Joined on", "date"], ["dob", "Date of birth", "date"],
    ["emergencyContact", "Emergency contact"], ["address", "Address", "textarea"],
  ];
  const TYPES = { employmentType: ["full_time", "part_time", "contract", "intern"], status: ["onboarding", "active", "exited"] };

  /** Run fn; if the server wants a fresh factor, ask for a code, confirm it, and run fn once more. */
  async function withStepUp(fn) {
    try { return await fn(); } catch (e) {
      if (!e.body || e.body.error !== "step_up_required") throw e;
      const code = await UI.prompt("Enter the 6-digit code from your authenticator app.", {
        title: "Confirm it's you", required: true, placeholder: "123456", confirmLabel: "Confirm",
      });
      if (code == null) return null;
      await api("POST", "/api/v1/auth/step-up", { code: code.trim() });
      return fn();
    }
  }

  const askReason = (what) => UI.prompt(`Why are you opening ${what}? This is recorded in the audit trail.`, {
    title: "Reason", required: true, placeholder: "e.g. verifying documents for joining", confirmLabel: "Continue",
  });

  function editCard(emp, reload) {
    const card = el("details", { className: "card" });
    card.append(el("summary", {}, [el("h2", { textContent: "Edit details", style: "display:inline" })]));
    const grid = el("div", { className: "grid two" });
    const inputs = {};
    for (const [key, label, kind] of EDITABLE) {
      const i = kind === "textarea" ? el("textarea", { rows: 2 }) : el("input", { type: kind || "text" });
      i.value = emp[key] || "";
      inputs[key] = i;
      grid.append(el("label", { textContent: label }, i));
    }
    for (const [key, options] of Object.entries(TYPES)) {
      const sel = el("select");
      options.forEach((o) => sel.append(el("option", { value: o, textContent: o.replace("_", " ") })));
      sel.value = emp[key] || options[0];
      inputs[key] = sel;
      grid.append(el("label", { textContent: key === "status" ? "Status" : "Employment type" }, sel));
    }
    const msg = el("div");
    const save = el("button", { className: "btn", type: "button", textContent: "Save changes" });
    save.onclick = async () => {
      msg.innerHTML = "";
      const patch = {};
      for (const [k, i] of Object.entries(inputs)) {
        const v = i.value.trim();
        // A masked value was never shown in full, so it cannot have been edited.
        if (v !== (emp[k] || "") && !v.includes("•")) patch[k] = v;
      }
      if (!Object.keys(patch).length) return msg.append(el("div", { className: "notice", textContent: "Nothing has changed." }));
      try {
        await api("PATCH", `/api/v1/employees/${emp.id}`, patch);
        UI.toast(`Saved: ${Object.keys(patch).join(", ")}.`, "good");
        reload();
      } catch (e) { msg.append(el("div", { className: "notice bad", textContent: e.message })); }
    };
    card.append(grid, el("div", { className: "row" }, [save]), msg);
    return card;
  }

  async function vaultCard(emp, reload) {
    const card = el("div", { className: "card" });
    card.append(el("h2", { textContent: "Documents & identifiers" }));
    let data, meta;
    try {
      [data, meta] = await Promise.all([
        api("GET", `/api/v1/employees/${emp.id}/vault`), api("GET", "/api/v1/documents/status"),
      ]);
    } catch (e) {
      card.append(el("div", { className: "notice bad", textContent: e.message }));
      return card;
    }
    card.append(el("p", { className: "muted small", textContent:
      "Encrypted. Opening a document or a full number needs your authenticator code and a reason, and is audited. "
      + "Only the last 4 Aadhaar digits are kept — upload a masked Aadhaar as the copy." }));

    // --- identifiers ---
    const ids = el("div", { className: "grid two" });
    const idInputs = {};
    for (const [k, d] of Object.entries(meta.identifiers)) {
      const cur = data.identifiers[k];
      const i = el("input", { type: "text", placeholder: cur ? `${cur.masked} — type to replace` : d.hint });
      idInputs[k] = i;
      ids.append(el("label", { textContent: d.label }, i));
    }
    const idMsg = el("div");
    const saveIds = el("button", { className: "btn small", type: "button", textContent: "Save identifiers" });
    saveIds.onclick = async () => {
      idMsg.innerHTML = "";
      const body = {};
      for (const [k, i] of Object.entries(idInputs)) if (i.value.trim()) body[k] = i.value.trim();
      if (!Object.keys(body).length) return;
      try { await api("PUT", `/api/v1/employees/${emp.id}/identifiers`, body); UI.toast("Identifiers saved.", "good"); reload(); }
      catch (e) { idMsg.append(el("div", { className: "notice bad", textContent: e.message })); }
    };
    const reveal = el("button", { className: "btn small ghost", type: "button", textContent: "Show full numbers" });
    reveal.onclick = async () => {
      const reason = await askReason("these numbers");
      if (reason == null) return;
      try {
        const r = await withStepUp(() => api("POST", `/api/v1/employees/${emp.id}/identifiers/reveal`, { reason }));
        if (!r) return;
        const lines = Object.entries(r.identifiers).map(([k, v]) => `${meta.identifiers[k].label}: ${v}`);
        UI.toast(lines.join("  ·  ") || "Nothing is stored.", "good", { timeout: 20000 });
      } catch (e) { UI.toast(e.message, "bad"); }
    };
    card.append(el("h3", { textContent: "Identifiers" }), ids, el("div", { className: "row" }, [saveIds, reveal]), idMsg);

    // --- files ---
    card.append(el("h3", { textContent: "Files" }));
    const live = data.files.filter((f) => !f.deletedAt);
    if (!data.files.length) card.append(el("p", { className: "muted small", textContent: "Nothing stored yet." }));
    for (const f of data.files) {
      const row = el("div", { className: "row", style: "justify-content:space-between;border-bottom:1px solid var(--line,#ddd);padding:.35rem 0" });
      row.append(el("span", { textContent: `${f.typeLabel} — ${f.filename} (${Math.ceil(f.bytes / 1024)} kB)${f.note ? ` · ${f.note}` : ""}` }));
      if (f.deletedAt) { row.append(el("span", { className: "tag bad", textContent: "deleted" })); card.append(row); continue; }
      const open = el("button", { className: "btn small ghost", type: "button", textContent: "Open" });
      open.onclick = () => openFile(f);
      const del = el("button", { className: "btn small ghost", type: "button", textContent: "Delete" });
      del.onclick = async () => {
        const reason = await UI.prompt("Why is this document being deleted? The file is destroyed; the record stays.", {
          title: `Delete ${f.typeLabel}`, required: true, confirmLabel: "Delete file",
        });
        if (reason == null) return;
        try { await api("DELETE", `/api/v1/documents/${f.id}`, { reason }); reload(); }
        catch (e) { UI.toast(e.message, "bad"); }
      };
      row.append(el("span", { className: "row" }, [open, del]));
      card.append(row);
    }

    // --- upload ---
    const type = el("select");
    Object.entries(meta.types).forEach(([v, t]) => type.append(el("option", { value: v, textContent: t })));
    const note = el("input", { type: "text", maxLength: 200, placeholder: "optional, e.g. offer ref DA/OFR/2026-27/0001" });
    const file = el("input", { type: "file", accept: "application/pdf,image/jpeg,image/png" });
    const upMsg = el("div");
    const up = el("button", { className: "btn small", type: "button", textContent: "Upload" });
    up.onclick = async () => {
      upMsg.innerHTML = "";
      if (!file.files[0]) return upMsg.append(el("div", { className: "notice bad", textContent: "Choose a file first." }));
      const form = new FormData();
      form.append("type", type.value);
      form.append("note", note.value);
      form.append("file", file.files[0]);
      up.disabled = true;
      try {
        const res = await fetch(`/api/v1/employees/${emp.id}/vault`, { method: "POST", headers: { authorization: `Bearer ${TOKEN}` }, body: form });
        const j = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(j.message || `HTTP ${res.status}`);
        UI.toast("Stored, encrypted.", "good");
        reload();
      } catch (e) { upMsg.append(el("div", { className: "notice bad", textContent: e.message })); }
      finally { up.disabled = false; }
    };
    card.append(el("h3", { textContent: "Add a document" }),
      el("div", { className: "grid two" }, [el("label", { textContent: "Type" }, type), el("label", { textContent: "Note" }, note)]),
      el("div", { className: "row" }, [file, up]), upMsg,
      el("p", { className: "muted small", textContent: `PDF, JPEG or PNG, up to ${meta.maxBytes / 1048576} MB. ${live.length} on file.` }));
    return card;
  }

  async function openFile(f) {
    const reason = await askReason(`the ${f.typeLabel.toLowerCase()}`);
    if (reason == null) return;
    try {
      const blob = await withStepUp(async () => {
        const res = await fetch(`/api/v1/documents/${f.id}/open`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
          body: JSON.stringify({ reason }),
        });
        if (!res.ok) {
          const j = await res.json().catch(() => ({}));
          throw Object.assign(new Error(j.message || `HTTP ${res.status}`), { body: j });
        }
        return res.blob();
      });
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      window.open(url, "_blank");
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e) { UI.toast(e.message, "bad"); }
  }

  /** Everything this file adds to an employee's page, for the current role. */
  async function sections(emp, { canEdit, canVault, reload }) {
    const out = [];
    if (canEdit) out.push(editCard(emp, reload));
    if (canVault) out.push(await vaultCard(emp, reload));
    return out;
  }

  global.HREmployee = { sections, withStepUp };
}(window));
