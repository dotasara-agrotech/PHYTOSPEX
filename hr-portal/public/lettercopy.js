/* J23 — the letter wording screen.
 *
 * WHY ITS OWN FILE. Eleven templates' worth of slots, a version history and a
 * preview. app.js is already the portal's largest file and this is opened when
 * somebody rewords a letter, which is rarer than never — it passes the budget
 * script's split test comfortably.
 *
 * WHAT THIS SCREEN IS CAREFUL ABOUT. It is editing the text of legal documents,
 * so it shows three things it would be easy to leave out: the standard wording
 * beneath every box, so an editor can see what they are replacing; the exact
 * placeholders that slot accepts, because a typo'd one is refused on save; and
 * the clauses that CANNOT be edited, listed plainly rather than simply absent,
 * so the boundary reads as a decision instead of an oversight.
 *
 * The preview is fetch-then-blob, not an <a href>: this portal authenticates
 * with a header rather than a cookie, so a plain link opens a tab with no token
 * and gets a 401. Learnt the hard way on the sales portal's specimen invoice.
 */
/* global api, el, can */
(function (global) {
  "use strict";

  const KIND_LABEL = {
    shared: "Used by every letter",
    offer_letter: "Offer letter", appointment_letter: "Appointment letter",
    internship_offer: "Internship offer", internship_completion: "Internship completion",
    ppo: "Pre-placement offer", confirmation_letter: "Confirmation letter",
    experience_letter: "Experience letter", relieving_letter: "Relieving letter",
    employment_verification: "Employment verification", noc: "No objection certificate",
    warning_letter: "Warning letter",
  };

  const p = (text, cls) => el("p", { className: cls || "muted", textContent: text });
  const edits = {};            // kind -> slot -> textarea
  let state = null;

  function slotRow(kind, s) {
    const wrap = el("div", { className: "card" });
    wrap.append(el("h3", { textContent: s.label }));
    if (s.help) wrap.append(p(s.help, "muted small"));

    const ta = el("textarea", { rows: "3", value: s.current || "" });
    ta.placeholder = s.default;
    ta.setAttribute("aria-label", `${KIND_LABEL[kind] || kind} — ${s.label}`);
    (edits[kind] = edits[kind] || {})[s.slot] = ta;
    wrap.append(ta);

    wrap.append(p(`Placeholders: ${s.vars.map((v) => `{{${v}}}`).join(" ")}`, "muted small"));
    // The standard wording stays on screen: somebody rewording a letter should
    // be able to see what they are replacing without leaving the page.
    const std = el("details");
    std.append(el("summary", { textContent: s.current ? "Standard wording (replaced)" : "Standard wording (in use)" }));
    std.append(p(s.default, "muted small"));
    wrap.append(std);
    return wrap;
  }

  function collect() {
    const slots = {};
    for (const [kind, bySlot] of Object.entries(edits)) {
      for (const [slot, ta] of Object.entries(bySlot)) {
        const v = ta.value.trim();
        if (v) (slots[kind] = slots[kind] || {})[slot] = v;
      }
    }
    return slots;
  }

  async function preview(kind, msg) {
    const tab = global.open("", "_blank");
    try {
      const res = await fetch(`/api/v1/letter-copy/preview/${kind}`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${sessionStorage.getItem("hr_token")}` },
        body: JSON.stringify({ slots: collect() }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.message || `The preview could not be rendered (HTTP ${res.status}).`);
      }
      const url = URL.createObjectURL(await res.blob());
      if (tab) tab.location = url;
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch (e) {
      if (tab) tab.close();
      msg.innerHTML = "";
      msg.append(el("div", { className: "notice bad", textContent: e.message }));
    }
  }

  async function render(panel) {
    panel.innerHTML = "";
    panel.append(el("h1", { textContent: "Letter wording" }));
    state = await api("GET", "/api/v1/letter-copy");
    for (const k of Object.keys(edits)) delete edits[k];

    panel.append(p(`Version ${state.version} in force`
      + (state.updatedAt ? `, saved ${String(state.updatedAt).slice(0, 10)}` : " — the standard wording")
      + (state.note ? ` · ${state.note}` : "")
      + ". Every letter issued records the version it was rendered from, so a document can always be "
      + "explained by the wording that was live when it went out."));

    const editable = can("letter:copy");
    if (!editable) panel.append(p("You can read this wording but not change it.", "notice"));

    const msg = el("div");

    for (const [kind, slots] of Object.entries(state.slots)) {
      const section = el("div", { className: "card" });
      section.append(el("h2", { textContent: KIND_LABEL[kind] || kind }));
      for (const s of slots) section.append(slotRow(kind, s));

      if (editable && kind !== "shared") {
        const btn = el("button", { className: "btn small ghost", type: "button", textContent: "Preview this letter" });
        btn.onclick = () => preview(kind, msg);
        section.append(el("div", { className: "row" }, btn));
      }
      panel.append(section);
    }

    // Named, not shown as disabled boxes: a greyed-out textarea invites someone
    // to ask who can enable it. These are not editable by anyone, here.
    const locked = el("div", { className: "card" });
    locked.append(el("h2", { textContent: "Fixed clauses" }));
    locked.append(p(state.locked.note));
    const ul = el("ul");
    for (const c of state.locked.clauses) ul.append(el("li", { textContent: c }));
    locked.append(ul);
    panel.append(locked);

    if (editable) {
      const save = el("div", { className: "card" });
      save.append(el("h2", { textContent: "Save a new version" }));
      save.append(p("Saving appends a version; nothing is overwritten and nothing is deleted. Clear a box to "
        + "go back to the standard wording for that paragraph."));
      const note = el("input", { type: "text", placeholder: "What changed, and why" });
      save.append(el("label", { className: "field" }, [el("span", { textContent: "Note" }), note]));
      const btn = el("button", { className: "btn", type: "button", textContent: "Save wording" });
      btn.onclick = async () => {
        msg.innerHTML = "";
        btn.disabled = true;
        try {
          const r = await api("PUT", "/api/v1/letter-copy", { slots: collect(), note: note.value.trim() });
          global.UI.toast(`Saved as version ${r.version}.`, "good");
          await render(panel);
        } catch (e) {
          msg.append(el("div", { className: "notice bad", textContent: e.message }));
          btn.disabled = false;
        }
      };
      save.append(el("div", { className: "row" }, btn), msg);
      panel.append(save);
    }

    const hist = await api("GET", "/api/v1/letter-copy/history");
    if (hist.versions.length) {
      const card = el("div", { className: "card" });
      card.append(el("h2", { textContent: "History" }));
      for (const v of hist.versions) {
        const row = el("div", { className: "row" });
        row.append(el("span", { textContent:
          `v${v.version} · ${String(v.createdAt).slice(0, 10)} · ${v.createdByEmail || "—"}`
          + `${v.note ? ` · ${v.note}` : ""}${v.changed.length ? ` · ${v.changed.join(", ")}` : " · standard wording"}` }));
        if (editable) {
          const b = el("button", { className: "btn small ghost", type: "button", textContent: "Revert to this" });
          b.onclick = async () => {
            if (!(await global.UI.confirm(`Restore the wording of version ${v.version}? This is saved as a new `
              + "version — nothing already issued changes."))) return;
            await api("POST", `/api/v1/letter-copy/revert/${v.version}`);
            global.UI.toast("Reverted.", "good");
            await render(panel);
          };
          row.append(b);
        }
        card.append(row);
      }
      panel.append(card);
    }
  }

  global.HRLetterCopy = { render };
}(window));
