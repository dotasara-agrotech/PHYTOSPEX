/* J22 — issue one letter to a list of people.
 *
 * WHY ITS OWN FILE. app.js had ~3.2 kB left after J23 and its budget was
 * already raised once for the leave quote. The fix named in
 * check-portal-budget.js is splitting app.js, not moving that number again.
 *
 * The picker lives here rather than on the People screen because People is
 * opened constantly and this a few times a year, so the common path pays
 * nothing. The result is a ZIP fetched with the Authorization header and handed
 * over as a blob — a plain link would download a 401.
 */
/* global api, el, can */
(function (global) {
  "use strict";

  const p = (text, cls) => el("p", { className: cls || "muted", textContent: text });
  const LABELS = {
    policyName: "Policy name", policyVersion: "Version", effectiveDate: "Effective from",
    acknowledgeBy: "Acknowledge by", policyLocation: "Where to read it",
    inductionDate: "Date", inductionTime: "Time", venue: "Venue",
    hostName: "Host", hostContact: "Host contact", bringItems: "Please bring (separate with ;)",
  };
  const DATE_FIELDS = new Set(["effectiveDate", "acknowledgeBy", "inductionDate"]);

  async function render(panel) {
    panel.innerHTML = "";
    panel.append(el("h1", { textContent: "Batch letters" }));

    if (!can("letter:issue")) {
      panel.append(p("You can see the register but not issue letters.", "notice"));
      return;
    }

    const [{ kinds, max }, { employees }] = await Promise.all([
      api("GET", "/api/v1/letters/batch/kinds"),
      api("GET", "/api/v1/employees"),
    ]);

    panel.append(p(`Sends the same letter to up to ${max} people at once, with one register entry each. `
      + "Only letters whose wording is the same for everybody can be batched — an offer letter states terms "
      + "that belong to one person, so it is issued individually."));

    // --- which letter -------------------------------------------------------
    const kindSel = el("select");
    kinds.forEach((k) => kindSel.append(el("option", { value: k.key, textContent: k.label })));
    const kindCard = el("div", { className: "card" });
    kindCard.append(el("h2", { textContent: "Letter" }));
    kindCard.append(el("label", { className: "field" }, [el("span", { textContent: "Kind" }), kindSel]));
    const kindNote = p("");
    kindCard.append(kindNote);
    const fields = el("div", { className: "grid two" });
    kindCard.append(fields);
    panel.append(kindCard);

    const inputs = {};
    const drawFields = () => {
      const k = kinds.find((x) => x.key === kindSel.value);
      kindNote.textContent = k.summary || "";
      fields.innerHTML = "";
      for (const key of [...k.needs, ...k.optional]) {
        const required = k.needs.includes(key);
        const i = el("input", { type: DATE_FIELDS.has(key) ? "date" : "text" });
        if (required) i.required = true;
        inputs[key] = i;
        fields.append(el("label", { className: "field" },
          [el("span", { textContent: LABELS[key] || key + (required ? "" : " (optional)") }), i]));
      }
      // Inputs for the previous kind must not travel with the request.
      for (const key of Object.keys(inputs)) if (!k.needs.includes(key) && !k.optional.includes(key)) delete inputs[key];
    };
    kindSel.onchange = drawFields;
    drawFields();

    // --- who ----------------------------------------------------------------
    const peopleCard = el("div", { className: "card" });
    peopleCard.append(el("h2", { textContent: "Who" }));
    const filter = el("input", { type: "search", placeholder: "Filter by name, code or department" });
    peopleCard.append(el("label", { className: "field" }, [el("span", { textContent: "Filter" }), filter]));

    const count = p("");
    const list = el("div");
    const boxes = new Map();
    const active = employees.filter((e) => e.status !== "exited");

    const recount = () => {
      const n = [...boxes.values()].filter((b) => b.checked).length;
      count.textContent = `${n} selected of ${active.length} current employees`
        + (n > max ? ` — that is over the limit of ${max}` : "");
    };
    const draw = () => {
      const q = filter.value.trim().toLowerCase();
      list.innerHTML = "";
      const shown = active.filter((e) => !q
        || [e.name, e.empCode, e.department].filter(Boolean).some((v) => String(v).toLowerCase().includes(q)));
      if (!shown.length) list.append(p("Nobody matches that filter."));
      for (const e of shown) {
        const cb = boxes.get(e.id) || el("input", { type: "checkbox" });
        boxes.set(e.id, cb);
        cb.onchange = recount;
        list.append(el("label", { className: "row" },
          [cb, el("span", { textContent: `${e.name} · ${e.empCode || "—"}${e.department ? ` · ${e.department}` : ""}` })]));
      }
      recount();
    };
    filter.oninput = draw;

    const all = el("button", { className: "btn small ghost", type: "button", textContent: "Select all shown" });
    all.onclick = () => {
      const q = filter.value.trim().toLowerCase();
      active.filter((e) => !q || [e.name, e.empCode, e.department].filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q)))
        .forEach((e) => { const cb = boxes.get(e.id); if (cb) cb.checked = true; });
      recount();
    };
    const none = el("button", { className: "btn small ghost", type: "button", textContent: "Clear" });
    none.onclick = () => { boxes.forEach((cb) => { cb.checked = false; }); recount(); };
    peopleCard.append(el("div", { className: "row" }, [all, none]), count, list);
    panel.append(peopleCard);
    draw();

    // --- issue --------------------------------------------------------------
    const issueCard = el("div", { className: "card" });
    issueCard.append(el("h2", { textContent: "Issue" }));
    issueCard.append(p("Every letter is numbered and recorded separately, and the archive holds exactly the "
      + "bytes that were recorded — so a letter pulled out of it years later still verifies against the "
      + "register. If anybody in the list cannot be sent this letter, nothing is issued at all."));
    const msg = el("div");
    const go = el("button", { className: "btn", type: "button", textContent: "Issue and download" });
    go.onclick = async () => {
      msg.innerHTML = "";
      const employeeIds = [...boxes.entries()].filter(([, cb]) => cb.checked).map(([id]) => id);
      if (!employeeIds.length) { msg.append(el("div", { className: "notice bad", textContent: "Nobody is selected." })); return; }
      const params = {};
      for (const [k, i] of Object.entries(inputs)) if (i.value.trim()) params[k] = i.value.trim();

      go.disabled = true;
      try {
        const res = await fetch("/api/v1/letters/batch", {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${sessionStorage.getItem("hr_token")}` },
          body: JSON.stringify({ kind: kindSel.value, employeeIds, params }),
        });
        if (!res.ok) {
          const j = await res.json().catch(() => ({}));
          const lines = (j.problems || []).map((x) => `${x.employeeCode || x.employeeId}: ${x.message}`);
          throw new Error([j.message || `HTTP ${res.status}`, ...lines].join("\n"));
        }
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = el("a", { href: url, download: (res.headers.get("content-disposition") || "")
          .replace(/.*filename="?([^"]+)"?.*/, "$1") || "letters.zip" });
        document.body.append(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
        global.UI.toast(`${res.headers.get("x-batch-count")} letters issued.`, "good");
        none.onclick();
      } catch (e) {
        msg.append(el("div", { className: "notice bad", textContent: e.message }));
      }
      go.disabled = false;
    };
    issueCard.append(el("div", { className: "row" }, go), msg);
    panel.append(issueCard);
  }

  global.HRBatch = { render };
}(window));
