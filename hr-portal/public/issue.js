/* The letter issue screen — pick a document kind, fill what it needs, preview
 * or issue. Split out of app.js by the J24 groundwork.
 *
 * WHY THIS ONE. At 8.3 kB it was the largest screen in app.js that is not part
 * of the daily path: attendance, leave and People are opened constantly, and a
 * letter is issued when somebody joins, leaves or asks for proof. Carrying the
 * whole issue form — eleven kinds' worth of field building — in the file every
 * role downloads on sign-in was paying for it on every page load.
 *
 * It runs in the same global scope as app.js and uses its helpers rather than
 * re-declaring them, exactly as dashboard.js does.
 */
/* global api, el, can, table, esc, note, soft, UI, ME */
(function (global) {
  "use strict";

  const LONG_FIELD = /details|address|clearance|conduct|purpose|subject|correction|body/i;
  // A notice body is the whole document, not a line of it. Three rows is right
  // for "reason for clearance"; it is not right for something that may run to
  // two printed pages, and a textarea you cannot see the start of is how
  // paragraph breaks get lost.
  const TALL_FIELD = /^body$/;

  async function renderLetters() {
    const [{ kinds, blocked, note }, { employees }, org, mark, sig] = await Promise.all([
      api("GET", "/api/v1/letters/kinds"),
      api("GET", "/api/v1/employees"),
      api("GET", "/api/v1/organisation"),
      // Metadata only — whether a mark is set, not 160 kB of it.
      api("GET", "/api/v1/organisation/logo").catch(() => ({ logo: null })),
      api("GET", "/api/v1/organisation/signature").catch(() => ({ signature: null })),
    ]);
    const p = $("panel"); p.innerHTML = "";
    p.append(el("h1", { textContent: "Documents" }));

    const configured = !!(org.organisation && org.organisation.legalName);
    if (!configured && !can("account:manage")) {
      p.append(el("div", { className: "notice bad", textContent:
        "No issuing entity is configured, so there is no letterhead to print on. An administrator must set it "
        + "under Documents → Letterhead before any letter can be issued." }));
    }
    // The letterhead was API-only, so the error pointing at PUT /organisation
    // was a dead end for anybody using the portal. Open when it is unset, so
    // the thing blocking every letter is the first thing on the screen.
    if (can("account:manage")) p.append(letterheadCard(org.organisation, mark.logo, sig.signature, !configured));

    if (can("letter:issue")) {
      const card = el("div", { className: "card" });
      card.append(el("h2", { textContent: "Issue a document" }));
      card.append(el("div", { className: "notice", textContent: note }));

      const kindSel = el("select");
      kinds.forEach((k) => kindSel.append(el("option", { value: k.key, textContent: k.label })));
      const empSel = el("select");
      employees.forEach((e) => empSel.append(el("option", { value: e.id, textContent: `${e.name} (${e.empCode})` })));

      card.append(el("div", { className: "grid two" }, [
        el("label", { textContent: "Document" }, kindSel),
        el("label", { textContent: "Employee" }, empSel),
      ]));

      const about = el("p", { className: "muted small" });
      const fieldBox = el("div", { className: "grid two" });
      const msg = el("div");
      let inputs = {};

      // Rebuild the field set whenever the template changes: each one declares
      // what it needs, and showing a "joining date" box on a warning letter would
      // only invite somebody to fill it in.
      // J09 -> J17. The Recruitment screen sets this when somebody is hired, so
      // the letter opens on the right kind, for the right person, with the
      // dates and title already in it. Consumed once and cleared: a stale
      // prefill silently filling a later, unrelated letter would be worse than
      // no prefill at all.
      const handover = global.HRIssuePrefill || null;
      global.HRIssuePrefill = null;
      if (handover) {
        if (kinds.some((k) => k.key === handover.kind)) kindSel.value = handover.kind;
        if (handover.employeeId && employees.some((e) => e.id === handover.employeeId))
          empSel.value = handover.employeeId;
      }

      const buildFields = () => {
        const k = kinds.find((x) => x.key === kindSel.value);
        fieldBox.innerHTML = ""; inputs = {};
        about.textContent = k.summary
          + (k.requiresStatus ? ` Requires the employee to be "${k.requiresStatus}".` : "");

        const dates = new Set(k.dateFields || []);
        const monies = new Set(k.moneyFields || []);
        const bools = new Set(k.boolFields || []);
        const add = (name, required) => {
          let input;
          if (bools.has(name)) {
            input = el("select");
            [["", "No"], ["true", "Yes"]].forEach(([v, t]) =>
              input.append(el("option", { value: v, textContent: t })));
          } else if (LONG_FIELD.test(name)) {
            input = el("textarea", { rows: TALL_FIELD.test(name) ? 12 : 3 });
          } else {
            input = el("input", dates.has(name) ? { type: "date" }
              : monies.has(name) || /Months$|Days$|Warnings$/.test(name) ? { type: "number", min: "0" }
                : { type: "text" });
          }
          inputs[name] = input;
          fieldBox.append(el("label", { textContent: fieldLabel(name, k.labels) + (required ? " *" : "") }, input));
        };
        k.needs.forEach((f) => add(f, true));
        (k.optional || []).forEach((f) => add(f, false));

        if (k.carriesCompensation)
          fieldBox.append(el("div", { className: "notice", textContent:
            "Any figure you enter is printed on the letter and then discarded. It is never saved, so reissuing "
            + "this letter means typing it again." }));

        // Only on the kind the handover was meant for — switching kinds by hand
        // afterwards should give a clean form, not somebody else's dates.
        if (handover && handover.kind === kindSel.value) {
          for (const [name, value] of Object.entries(handover.prefill || {}))
            if (inputs[name] && value != null && value !== "") inputs[name].value = String(value);
          if (!fieldBox.querySelector(".cf-handover"))
            fieldBox.append(el("div", { className: "notice good cf-handover", textContent:
              "Role and dates carried over from the application this hire came from. Compensation is not, and "
              + "never is — type it here and it is printed and discarded." }));
        }
      };
      kindSel.onchange = buildFields;
      buildFields();

      card.append(about, fieldBox);

      // Send the issued PDF from the HR mailbox as well as opening it here.
      const emailSel = el("select");
      [["", "Don't email"], ["work", "Employee's work email"], ["personal", "Employee's personal email"]]
        .forEach(([v, t]) => emailSel.append(el("option", { value: v, textContent: t })));
      if (can("mail:send"))
        card.append(el("div", { className: "grid two" }, [el("label", { textContent: "Email it to" }, emailSel)]));

      const collect = () => {
        const body = { employeeId: empSel.value };
        Object.entries(inputs).forEach(([k, i]) => {
          const v = String(i.value ?? "").trim();
          if (!v) return;
          body[k] = /^(true|false)$/.test(v) ? v === "true" : v;
        });
        return body;
      };

      const preview = el("button", { className: "btn ghost", type: "button", textContent: "Preview (specimen)" });
      preview.onclick = async () => {
        msg.innerHTML = "";
        try { await fetchLetter(kindSel.value, { ...collect(), draft: true }, preview); }
        catch (e) { msg.append(el("div", { className: "notice bad", textContent: e.message })); }
      };

      const issue = el("button", { className: "btn", type: "button", textContent: "Issue" });
      issue.onclick = async () => {
        msg.innerHTML = "";
        try {
          const body = collect();
          if (emailSel.value) body.emailTo = emailSel.value;
          const { docNo: no, mail } = await fetchLetter(kindSel.value, body, issue);
          // R03 — a toast outlives the panel re-render below. The inline notice
          // this replaces was destroyed by the refresh before it could be read,
          // so the document number never reached the person who issued it.
          UI.toast(`Issued as ${no}. The PDF has opened in a new tab.`, "good", { timeout: 9000 });
          if (mail) UI.toast(mail.message, mail.ok ? "good" : "bad", { timeout: 12000 });
          renderLetters();
        } catch (e) { msg.append(el("div", { className: "notice bad", textContent: e.message })); }
      };

      card.append(el("div", { className: "row" }, [preview, issue]), msg);
      p.append(card);
    }

    if (can("mail:send")) p.append(await mailCard(employees));

    // --- the register ---
    const { documents, count } = await api("GET", "/api/v1/letters/register");
    const reg = el("div", { className: "card" });
    reg.append(el("div", { className: "spread" }, [
      el("h2", { textContent: "Issued documents" }),
      el("span", { className: "muted small", textContent: `${count} on record` }),
    ]));

    if (!documents.length) {
      reg.append(el("p", { className: "muted", textContent: "Nothing has been issued yet." }));
    } else {
      reg.append(table(
        ["Number", "Document", "Employee", "Issued", "By", "Fingerprint", ""],
        documents.map((d) => {
          const actions = el("div", { className: "row" });
          if (can("letter:issue") && !d.revokedAt) {
            const b = el("button", { className: "btn small ghost", type: "button", textContent: "Revoke" });
            b.onclick = async () => {
              // The server refuses a revocation with no reason, so `required`
              // here matches it rather than letting the request fail. A null
              // result means cancelled; an empty string can no longer happen.
              const reason = await UI.prompt("Why is this document being revoked?", {
                title: `Revoke ${d.docNo}`,
                multiline: true,
                required: true,
                placeholder: "e.g. superseded by a corrected offer",
                confirmLabel: "Revoke document",
              });
              if (reason == null) return;
              try {
                await api("POST", `/api/v1/letters/${d.id}/revoke`, { reason });
                UI.toast(`${d.docNo} revoked. It stays on the register and verification now reports it.`, "good");
                renderLetters();
              } catch (e) { UI.toast(e.message, "bad"); }
            };
            actions.append(b);
          }
          return [
            el("span", { className: "mono", textContent: esc(d.docNo) }),
            el("span", {}, [
              el("span", { textContent: esc(d.kindLabel) }),
              ...(d.revokedAt ? [el("span", { className: "tag bad", textContent: "revoked" })] : []),
            ]),
            `${esc(d.employeeName)} (${esc(d.employeeCode || "—")})`,
            el("span", { className: "small", textContent: new Date(d.issuedAt).toLocaleDateString() }),
            el("span", { className: "small", textContent: esc(d.issuedByEmail || "—") }),
            // The SHA-256 is what makes a letter somebody produces years later
            // checkable — the portal keeps this instead of the document.
            el("span", { className: "mono small", title: d.sha256, textContent: String(d.sha256).slice(0, 12) + "…" }),
            actions,
          ];
        }),
      ));
      reg.append(el("p", { className: "muted small", textContent:
        "The register records that a document was issued and the fingerprint of the exact file. It does not keep "
        + "the document, and it never keeps a salary figure — so a letter carrying compensation cannot be "
        + "regenerated from here." }));
    }
    p.append(reg);

    // --- what is refused, and why ---
    const b = el("div", { className: "card" });
    b.append(el("h2", { textContent: "Not available" }));
    b.append(el("p", { className: "small muted", textContent:
      "These are computed from payroll, and payroll does not exist yet. The portal refuses them by name rather "
      + "than printing a figure no payroll run ever produced." }));
    const ul = el("ul", { className: "small" });
    blocked.forEach((x) => ul.append(el("li", {
      textContent: `${x.name} — blocked by ${x.blockedBy.join(", ")}`,
    })));
    b.append(ul);
    p.append(b);
  }

  const ORG_FIELDS = [
    ["legalName", "Legal name *"],
    ["address", "Registered address"],
    ["cin", "CIN"],
    ["gstin", "GSTIN"],
    ["email", "Email"],
    ["phone", "Phone (Companies Act s.12 requires it on letters)"],
    ["website", "Website"],
    ["docPrefix", "Document number prefix"],
    ["signatoryName", "Signatory name"],
    ["signatoryRole", "Signatory designation"],
    ["jurisdiction", "Courts for disputes (e.g. Sikar, Rajasthan)"],
  ];

  /** The issuing entity and its mark — what every letter is printed under. */
  function letterheadCard(org, logo, signature, open) {
    const card = el("details", { className: "card", open });
    card.append(el("summary", {}, [el("h2", { textContent: "Letterhead", style: "display:inline" })]));
    if (open)
      card.append(el("div", { className: "notice bad", textContent:
        "No issuing entity is configured, so no letter can be issued. Fill in at least the legal name and save." }));

    const inputs = {};
    const grid = el("div", { className: "grid two" });
    ORG_FIELDS.forEach(([k, label]) => {
      const i = k === "address" ? el("textarea", { rows: 2 }) : el("input", { type: "text" });
      i.value = (org && org[k]) || "";
      inputs[k] = i;
      grid.append(el("label", { textContent: label }, i));
    });
    if (!inputs.docPrefix.value) inputs.docPrefix.placeholder = "DA";

    const msg = el("div");
    const save = el("button", { className: "btn", type: "button", textContent: "Save letterhead" });
    save.onclick = async () => {
      msg.innerHTML = "";
      const body = {};
      Object.entries(inputs).forEach(([k, i]) => { body[k] = i.value.trim(); });
      save.disabled = true;
      try {
        await api("PUT", "/api/v1/organisation", body);
        UI.toast("Letterhead saved.", "good");
        renderLetters();
      } catch (e) { msg.append(el("div", { className: "notice bad", textContent: e.message })); }
      finally { save.disabled = false; }
    };
    card.append(grid, el("div", { className: "row" }, [save]), msg);

    card.append(...imageSetting({
      title: "Company logo", noun: "logo", url: "/api/v1/organisation/logo", record: logo,
      unset: "None set — letters print on a text-only letterhead. PNG or JPEG, up to 160 kB.",
    }));
    card.append(...imageSetting({
      title: "Signatory's signature", noun: "signature", url: "/api/v1/organisation/signature", record: signature,
      unset: "None set — letters print a blank line to sign by hand. A PNG with a transparent background looks best.",
    }));
    return card;
  }

  /** Compose a plain email to one employee, sent from the HR mailbox. */
  async function mailCard(employees) {
    const status = await api("GET", "/api/v1/mail/status").catch(() => null);
    const card = el("details", { className: "card" });
    card.append(el("summary", {}, [el("h2", { textContent: "Email an employee", style: "display:inline" })]));
    card.append(el("p", { className: "muted small", textContent: status
      ? `Sent from ${status.sender}. ${status.configured ? "" : "Email is not configured on this deployment yet, so nothing will actually be sent."}`
      : "" }));

    const empSel = el("select");
    employees.forEach((e) => empSel.append(el("option", { value: e.id, textContent: `${e.name} (${e.empCode})` })));
    const toSel = el("select");
    [["work", "Work email"], ["personal", "Personal email"]]
      .forEach(([v, t]) => toSel.append(el("option", { value: v, textContent: t })));
    const subj = el("input", { type: "text", maxLength: 200 });
    const body = el("textarea", { rows: 8 });
    card.append(el("div", { className: "grid two" }, [
      el("label", { textContent: "Employee" }, empSel),
      el("label", { textContent: "Send to" }, toSel),
    ]), el("label", { textContent: "Subject" }, subj), el("label", { textContent: "Message" }, body));

    const msg = el("div");
    const send = el("button", { className: "btn", type: "button", textContent: "Send email" });
    send.onclick = async () => {
      msg.innerHTML = "";
      send.disabled = true;
      try {
        const r = await api("POST", "/api/v1/mail/employee", {
          employeeId: empSel.value, to: toSel.value, subject: subj.value, body: body.value,
        });
        UI.toast(r.message, "good");
        subj.value = ""; body.value = "";
      } catch (e) { msg.append(el("div", { className: "notice bad", textContent: e.message })); }
      finally { send.disabled = false; }
    };
    card.append(el("div", { className: "row" }, [send]), msg);
    return card;
  }

  /** Upload / replace / remove one stored image (logo or signature). */
  function imageSetting({ title, noun, url, record, unset }) {
    const hint = el("p", { className: "muted small", textContent: record
      ? `Set: ${record.width}×${record.height} ${record.mime}.` : unset });
    const file = el("input", { type: "file", accept: "image/png,image/jpeg" });
    const msg = el("div");
    file.onchange = () => {
      const f = file.files && file.files[0];
      if (!f) return;
      msg.innerHTML = "";
      const r = new FileReader();
      r.onload = async () => {
        try {
          await api("PUT", url, { image: r.result });
          UI.toast(`${title} saved.`, "good");
          renderLetters();
        } catch (e) { msg.append(el("div", { className: "notice bad", textContent: e.message })); }
      };
      r.readAsDataURL(f);
    };
    const row = el("div", { className: "row" }, [file]);
    if (record) {
      const clear = el("button", { className: "btn small ghost", type: "button", textContent: `Remove ${noun}` });
      clear.onclick = async () => {
        try { await api("DELETE", url); renderLetters(); }
        catch (e) { UI.toast(e.message, "bad"); }
      };
      row.append(clear);
    }
    return [el("h3", { textContent: title }), hint, row, msg];
  }

  global.HRIssue = { render: renderLetters };
}(window));
