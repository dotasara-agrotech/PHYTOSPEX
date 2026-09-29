/* Letterhead settings and the HR email card, for the Documents screen.
 *
 * Split out of issue.js, which had grown 6 kB past its budget carrying them:
 * both are for account:manage / mail:send only, so everybody who merely
 * issues letters stopped downloading them. issue.js loads this on demand.
 */
/* global api, el, UI */
(function (global) {
  "use strict";

  // Set by the caller: re-render the Documents screen after a save.
  let refresh = () => {};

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
  ];

  /** The issuing entity and its mark — what every letter is printed under. */
  async function letterheadCard(org, open) {
    // Metadata only — whether a mark is set, not the image itself.
    const [{ logo }, { signature }] = await Promise.all([
      api("GET", "/api/v1/organisation/logo").catch(() => ({ logo: null })),
      api("GET", "/api/v1/organisation/signature").catch(() => ({ signature: null })),
    ]);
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
        refresh();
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
          refresh();
        } catch (e) { msg.append(el("div", { className: "notice bad", textContent: e.message })); }
      };
      r.readAsDataURL(f);
    };
    const row = el("div", { className: "row" }, [file]);
    if (record) {
      const clear = el("button", { className: "btn small ghost", type: "button", textContent: `Remove ${noun}` });
      clear.onclick = async () => {
        try { await api("DELETE", url); refresh(); }
        catch (e) { UI.toast(e.message, "bad"); }
      };
      row.append(clear);
    }
    return [el("h3", { textContent: title }), hint, row, msg];
  }


  /** "Email it to" on the issue form: send the issued PDF from the HR mailbox too. */
  function emailSelect(card) {
    const sel = el("select");
    [["", "Don't email"], ["work", "Employee's work email"], ["personal", "Employee's personal email"]]
      .forEach(([v, t]) => sel.append(el("option", { value: v, textContent: t })));
    card.append(el("div", { className: "grid two" }, [el("label", { textContent: "Email it to" }, sel)]));
    return sel;
  }

  global.HROrgSettings = {
    emailSelect,
    letterheadCard: (...a) => letterheadCard(...a),
    mailCard: (...a) => mailCard(...a),
    onChange(fn) { refresh = fn; },
  };
}(window));
