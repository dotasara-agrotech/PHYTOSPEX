/* J09 — the recruitment screen. Applications on the left of the mind, the form
 * that produced them on the right.
 *
 * WHY THIS IS A LAZY SCREEN. Same reason as issue.js and accounts.js: hiring is
 * not the daily path. Leave, attendance and People are opened constantly; the
 * careers pipeline is opened when a role is open. Carrying the form builder —
 * which is most of the weight here — in the file every role downloads at sign-in
 * would make every page load pay for it.
 *
 * TWO THINGS IN HERE ARE NOT COSMETIC:
 *
 *   1. THE LIST SHOWS MASKED CONTACT DETAILS and there is no way to unmask them
 *      in place. Opening a record is what reveals them, and opening a record is
 *      audited server-side naming the fields revealed. A "show all emails"
 *      button here would quietly defeat that, so there isn't one.
 *
 *   2. THE FORM BUILDER REFUSES SOME FIELDS. The server rejects a question that
 *      would collect Aadhaar, PAN, bank or salary data (J08/B10 do not exist),
 *      and this screen says so BEFORE the save rather than letting somebody type
 *      out a whole form and then meet a 422. The server is still the authority;
 *      this is only an early warning.
 */
/* global $, api, el, can, table, esc, UI, TOKEN, ROUTE */
(function (global) {
  "use strict";

  const STATUS_TONE = {
    new: "", screening: "", shortlisted: "good", interview: "warn",
    offer: "good", hired: "good", rejected: "bad",
  };
  const title = (s) => String(s || "").replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
  const dateOf = (iso) => (iso ? new Date(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—");

  // View state. Kept in the closure rather than the URL because this screen is
  // one tab with a filter bar, not a set of addressable records — the People
  // tab's deep links exist because a colleague sends you a person, and nobody
  // sends you "screening applications sorted by domain".
  const view = { status: "", domain: "", q: "", sort: "newest", openId: null, tab: "applications" };

  /**
   * Download something that needs the session token.
   *
   * A plain <a href> cannot carry an Authorization header, and the résumé and
   * the CSV are both behind auth — deliberately, since one is a stranger's CV
   * and the other is the whole applicant table. So they are fetched and handed
   * to the browser as a blob.
   */
  async function download(url, fallbackName) {
    const res = await fetch(url, { headers: { authorization: `Bearer ${TOKEN}` } });
    if (!res.ok) {
      let msg = `Download failed (${res.status})`;
      try { const j = await res.json(); if (j && j.message) msg = j.message; } catch { /* not json */ }
      throw new Error(msg);
    }
    const disposition = res.headers.get("content-disposition") || "";
    const named = /filename="([^"]+)"/.exec(disposition);
    const href = URL.createObjectURL(await res.blob());
    const a = el("a", { href, download: (named && named[1]) || fallbackName });
    document.body.append(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(href);
  }

  const query = () => {
    const p = new URLSearchParams();
    if (view.status) p.set("status", view.status);
    if (view.domain) p.set("domain", view.domain);
    if (view.q) p.set("q", view.q);
    if (view.sort) p.set("sort", view.sort);
    return p.toString();
  };

  // ───────────────────────────── applications ─────────────────────────────

  async function renderApplications(host) {
    const data = await api("GET", `/api/v1/careers/applications?${query()}`);
    host.innerHTML = "";

    // --- filter bar
    const bar = el("div", { className: "card" });
    const statusSel = el("select");
    statusSel.append(el("option", { value: "", textContent: `All statuses (${data.total})` }));
    data.statuses.forEach((s) =>
      statusSel.append(el("option", { value: s, textContent: `${title(s)} (${data.counts[s] || 0})`, selected: view.status === s })));
    statusSel.onchange = () => { view.status = statusSel.value; view.openId = null; renderApplications(host); };

    const domainSel = el("select");
    domainSel.append(el("option", { value: "", textContent: "All domains" }));
    data.domains.forEach((d) => domainSel.append(el("option", { value: d, textContent: d, selected: view.domain === d })));
    domainSel.onchange = () => { view.domain = domainSel.value; view.openId = null; renderApplications(host); };

    const sortSel = el("select");
    [["newest", "Newest first"], ["oldest", "Oldest first"], ["name", "Name A–Z"],
      ["domain", "Domain"], ["status", "Pipeline stage"], ["updated", "Recently updated"]]
      .forEach(([v, label]) => sortSel.append(el("option", { value: v, textContent: label, selected: view.sort === v })));
    sortSel.onchange = () => { view.sort = sortSel.value; renderApplications(host); };

    const search = el("input", { type: "search", value: view.q, placeholder: "Name or answer…" });
    search.setAttribute("aria-label", "Search applications");
    let typing = null;
    search.oninput = () => {
      clearTimeout(typing);
      typing = setTimeout(() => { view.q = search.value.trim(); view.openId = null; renderApplications(host); }, 250);
    };

    bar.append(el("div", { className: "grid two" }, [
      el("label", { textContent: "Stage" }, statusSel),
      el("label", { textContent: "Domain" }, domainSel),
      el("label", { textContent: "Sort by" }, sortSel),
      el("label", { textContent: "Search" }, search),
    ]));

    const actions = el("div", { className: "row", style: "margin-top:.75rem" });
    const msg = el("div");

    if (can("careers:export")) {
      const csv = el("button", { className: "btn ghost small", type: "button", textContent: "Export CSV (all columns)" });
      csv.onclick = async () => {
        csv.disabled = true;
        try {
          await download(`/api/v1/careers/applications/export.csv?${query()}`, "applications.csv");
        } catch (e) {
          msg.innerHTML = ""; msg.append(UI.notice(e.message, "bad"));
        } finally { csv.disabled = false; }
      };
      actions.append(csv);
      actions.append(el("span", { className: "muted small", textContent:
        "Unmasked, and recorded in the audit trail as an export." }));
    }

    const print = el("button", { className: "btn ghost small", type: "button", textContent: "Print / save as PDF" });
    print.onclick = () => window.print();
    actions.append(print);
    bar.append(actions, msg);
    host.append(bar);

    // --- the list
    const rows = data.applications.map((a) => {
      const open = el("button", { type: "button", textContent: esc(a.name) });
      open.style.cssText = "background:none;border:0;padding:0;font:inherit;color:var(--link);cursor:pointer;text-align:left;text-decoration:underline";
      open.onclick = () => { view.openId = view.openId === a.id ? null : a.id; renderApplications(host); };
      return [
        // `value` sorts; the node is what is shown. Without it the column would
        // sort by the rendered date string, which puts April before January.
        { node: el("span", { textContent: dateOf(a.createdAt) }), value: a.createdAt },
        open,
        esc(a.domain || "—"),
        { node: el("span", { className: `tag ${STATUS_TONE[a.status] || ""}`, textContent: title(a.status) }), value: String(data.statuses.indexOf(a.status)).padStart(2, "0") },
        // Masked, and not unmaskable from here — see the header of this file.
        el("span", { className: "mono small muted", textContent: esc(a.email) }),
        a.resume ? el("span", { className: "small", textContent: a.resume.size }) : el("span", { className: "muted small", textContent: "none" }),
      ];
    });

    host.append(table(
      ["Received", "Name", "Domain", "Stage", "Email", "Résumé"],
      rows,
      {
        exportName: "applications-on-screen",
        total: data.total,
        pageSize: 25,
        searchable: false, // the filter bar above searches the server, not the page
        caption: "Applications received through the public careers page",
        empty: {
          title: view.status || view.domain || view.q ? "Nothing matches that filter." : "No applications yet.",
          message: view.status || view.domain || view.q
            ? "Clear the filters above to see everything that has come in."
            : "Applications sent through the careers page land here.",
        },
      },
    ));

    if (data.capped)
      host.append(UI.notice(`Showing the first ${data.applications.length} of ${data.total}. Narrow the filters to see the rest.`, "warn"));

    if (view.openId) {
      const found = data.applications.find((a) => a.id === view.openId);
      if (found) host.append(await renderOne(view.openId, host));
    }
  }

  /** One application, opened. This is the call that reveals contact details. */
  async function renderOne(id, host) {
    const { application: a, form } = await api("GET", `/api/v1/careers/applications/${encodeURIComponent(id)}`);
    const card = el("div", { className: "card" });

    card.append(el("div", { className: "spread" }, [
      el("h2", { textContent: esc(a.name) }),
      el("span", { className: `tag ${STATUS_TONE[a.status] || ""}`, textContent: title(a.status) }),
    ]));

    const mail = el("a", { href: `mailto:${a.email}`, textContent: esc(a.email) });
    const tel = el("a", { href: `tel:${String(a.phone).replace(/\s+/g, "")}`, textContent: esc(a.phone) });
    card.append(el("div", { className: "grid two" }, [
      el("div", {}, [el("div", { className: "muted small", textContent: "EMAIL" }), mail]),
      el("div", {}, [el("div", { className: "muted small", textContent: "PHONE" }), tel]),
    ]));

    // The answers, labelled by the form version this person actually answered —
    // not by the form as it stands today.
    const answers = el("div", { className: "grid two", style: "margin-top:1rem" });
    for (const field of form.fields) {
      const raw = a.answers[field.key];
      const value = Array.isArray(raw) ? raw.join(", ") : raw === true ? "Yes" : raw === false ? "No" : raw;
      if (value === null || value === undefined || value === "") continue;
      const box = el("div", { style: "margin-bottom:.4rem" });
      box.append(el("div", { className: "muted", style: "font-size:.7rem;letter-spacing:.06em;text-transform:uppercase", textContent: field.label }));
      // A url field is rendered as a link, which is why lib/careers.js refuses
      // anything that is not http(s) — a javascript: answer would otherwise be
      // stored XSS aimed squarely at whoever is screening.
      box.append(field.type === "url"
        ? el("a", { href: value, textContent: value, rel: "noopener noreferrer nofollow", target: "_blank" })
        : el("div", { textContent: String(value) }));
      answers.append(box);
    }
    // Answers to questions that have since been deleted from the form. Shown
    // rather than dropped: the person did answer them.
    for (const [k, v] of Object.entries(a.answers || {})) {
      if (form.fields.some((f) => f.key === k)) continue;
      const box = el("div", { style: "margin-bottom:.4rem" });
      box.append(el("div", { className: "muted", style: "font-size:.7rem;letter-spacing:.06em;text-transform:uppercase", textContent: `${k} (question removed)` }));
      box.append(el("div", { textContent: String(Array.isArray(v) ? v.join(", ") : v) }));
      answers.append(box);
    }
    card.append(answers);

    const msg = el("div");

    // --- résumé
    const row = el("div", { className: "row", style: "margin-top:1rem" });
    if (a.resume && can("careers:resume")) {
      const get = el("button", { className: "btn small", type: "button", textContent: `Download ${a.resume.originalName} (${a.resume.size})` });
      get.onclick = async () => {
        get.disabled = true;
        try { await download(`/api/v1/careers/applications/${encodeURIComponent(a.id)}/resume`, a.resume.originalName); }
        catch (e) { msg.innerHTML = ""; msg.append(UI.notice(e.message, "bad")); }
        finally { get.disabled = false; }
      };
      row.append(get);
      row.append(el("span", { className: "muted small mono", title: "SHA-256 of the file as it was received", textContent: `sha256 ${a.resume.sha256.slice(0, 16)}…` }));
    } else if (!a.resume) {
      row.append(el("span", { className: "muted small", textContent: "No résumé attached." }));
    }
    card.append(row);

    // --- move through the pipeline
    if (can("careers:decide")) {
      const stages = el("div", { className: "row", style: "margin-top:1rem" });
      for (const s of ["new", "screening", "shortlisted", "interview", "offer", "hired", "rejected"]) {
        if (s === a.status) continue;
        const b = el("button", { className: "btn ghost small", type: "button", textContent: title(s) });
        b.onclick = async () => {
          try { await api("PATCH", `/api/v1/careers/applications/${encodeURIComponent(a.id)}`, { status: s }); renderApplications(host); }
          catch (e) { msg.innerHTML = ""; msg.append(UI.notice(e.message, "bad")); }
        };
        stages.append(b);
      }
      card.append(el("p", { className: "muted small", style: "margin-bottom:.25rem", textContent: "Move to" }), stages);
    }

    // --- notes
    const notes = el("div", { style: "margin-top:1rem" });
    notes.append(el("div", { className: "muted small", textContent: "ACTIVITY" }));
    if (!(a.notes || []).length) notes.append(el("p", { className: "muted small", textContent: "Nothing recorded yet." }));
    [...(a.notes || [])].reverse().forEach((n) => {
      const li = el("div", { style: "border-left:2px solid var(--hairline);padding-left:.6rem;margin:.4rem 0" });
      li.append(el("div", { className: n.system ? "small muted" : "small", textContent: n.text }));
      li.append(el("div", { className: "muted", style: "font-size:.7rem", textContent: `${n.by} · ${dateOf(n.at)}` }));
      notes.append(li);
    });
    if (can("careers:decide")) {
      const input = el("input", { placeholder: "Add a note…" });
      const add = el("button", { className: "btn small ghost", type: "button", textContent: "Add" });
      const send = async () => {
        if (!input.value.trim()) return;
        try { await api("PATCH", `/api/v1/careers/applications/${encodeURIComponent(a.id)}`, { note: input.value.trim() }); renderApplications(host); }
        catch (e) { msg.innerHTML = ""; msg.append(UI.notice(e.message, "bad")); }
      };
      input.onkeydown = (ev) => { if (ev.key === "Enter") send(); };
      add.onclick = send;
      notes.append(el("div", { className: "row" }, [input, add]));
    }
    card.append(notes);

    // --- hire: the bridge from an application to an employee to a letter
    if (a.hiredEmployeeId) {
      const done = el("div", { style: "margin-top:1rem;border:1px solid var(--hairline);padding:.75rem" });
      done.append(el("div", { className: "muted small", textContent: "HIRED" }));
      done.append(el("p", { className: "small", style: "margin:.3rem 0",
        textContent: "An employee record was created from this application." }));
      const open = el("button", { className: "btn ghost small", type: "button", textContent: "Open the employee record" });
      open.onclick = () => ROUTE.go(`people/${encodeURIComponent(a.hiredEmployeeId)}`);
      const letter = el("button", { className: "btn ghost small", type: "button", textContent: "Issue a document" });
      letter.onclick = () => {
        global.HRIssuePrefill = { kind: null, employeeId: a.hiredEmployeeId, prefill: {} };
        ROUTE.go("letters");
      };
      done.append(el("div", { className: "row" }, [open, can("letter:issue") ? letter : null].filter(Boolean)));
      card.append(done);
    } else if (can("careers:hire")) {
      const box = el("div", { style: "margin-top:1rem;border:1px solid var(--hairline);padding:.75rem" });
      box.append(el("div", { className: "muted small", textContent: "HIRE" }));
      box.append(el("p", { className: "small muted", style: "margin:.3rem 0", textContent:
        "Creates the employee record from this application — name, email and phone carry over, so nobody re-types "
        + "them onto a letter. What the job is, rather than what they applied for, is asked here." }));

      const appliedFor = String((a.answers || {}).opening_type || "");
      const code = el("input", { placeholder: "DA-014" });
      const desig = el("input", { placeholder: "Embedded firmware intern" });
      const joined = el("input", { type: "date" });
      const endDate = el("input", { type: "date" });
      const loc = el("input", { placeholder: "Hamirpur" });
      const type = el("select");
      [["intern", "Intern"], ["full_time", "Full time"], ["part_time", "Part time"], ["contract", "Contract"]]
        .forEach(([v, t]) => type.append(el("option", { value: v, textContent: t })));
      // Defaulted from what they applied for; still changeable, because people
      // are hired full-time off an internship application.
      type.value = /intern/i.test(appliedFor) ? "intern" : "full_time";

      const mgr = el("select");
      mgr.append(el("option", { value: "", textContent: "No manager" }));

      const endRow = el("label", { textContent: "Internship ends" }, endDate);
      const syncEnd = () => { endRow.hidden = type.value !== "intern"; };
      type.onchange = syncEnd;
      syncEnd();

      box.append(el("div", { className: "grid two" }, [
        el("label", { textContent: "Employee code *" }, code),
        el("label", { textContent: "Designation *" }, desig),
        el("label", { textContent: "Joining date *" }, joined),
        el("label", { textContent: "Employment type" }, type),
        el("label", { textContent: "Location" }, loc),
        el("label", { textContent: "Reports to" }, mgr),
        endRow,
      ]));

      // The manager list is the employee directory — fetched here rather than
      // with the screen, because most applications are never hired and every
      // one of them would otherwise pay for the request.
      api("GET", "/api/v1/employees").then(({ employees }) => {
        employees.filter((e) => e.status !== "exited")
          .forEach((e) => mgr.append(el("option", { value: e.id, textContent: `${e.name} (${e.empCode})` })));
      }).catch(() => { /* leave it as "No manager" — hiring must not be blocked on this */ });

      const hmsg = el("div");
      const go = el("button", { className: "btn", type: "button", textContent: "Create employee record" });
      go.onclick = async () => {
        hmsg.innerHTML = "";
        if (!code.value.trim() || !desig.value.trim() || !joined.value) {
          msg.append(UI.notice("Employee code, designation and joining date are all required.", "bad"));
          return;
        }
        go.disabled = true;
        try {
          const r = await api("POST", `/api/v1/careers/applications/${encodeURIComponent(a.id)}/hire`, {
            empCode: code.value.trim(),
            designation: desig.value.trim(),
            joinedOn: joined.value,
            employmentType: type.value,
            location: loc.value.trim() || undefined,
            managerId: mgr.value || undefined,
            endDate: type.value === "intern" && endDate.value ? endDate.value : undefined,
          });
          // Hand the letter form everything it would otherwise be re-typed.
          global.HRIssuePrefill = r.nextLetter;
          hmsg.append(UI.notice(
            `${r.employee.name} is now ${r.employee.empCode}. ${r.nextLetter.note}`, "good"));
          const next = el("button", { className: "btn", type: "button",
            textContent: `Issue the ${r.nextLetter.kind.replace(/_/g, " ")} now` });
          next.onclick = () => ROUTE.go("letters");
          hmsg.append(el("div", { className: "row", style: "margin-top:.5rem" }, next));
          // Lock the form so the hire cannot be submitted twice — but NOT the
          // follow-up button, which lives in hmsg inside this same box. It was
          // disabled along with everything else and silently swallowed the
          // click that is the entire point of this panel.
          box.querySelectorAll("input,select,button").forEach((n) => {
            if (!hmsg.contains(n)) n.disabled = true;
          });
        } catch (e) {
          hmsg.append(UI.notice(e.message, "bad"));
          go.disabled = false;
        }
      };
      box.append(el("div", { className: "row", style: "margin-top:.5rem" }, go), hmsg);
      card.append(box);
    }

    // --- erasure
    if (can("careers:erase")) {
      const del = el("button", { className: "btn ghost small", type: "button", textContent: "Delete application and résumé" });
      del.onclick = async () => {
        const sure = await UI.confirm(
          `Delete ${a.name}'s application? This removes the record and the résumé file permanently. The audit trail keeps that it was deleted, by whom.`,
          { confirmLabel: "Delete permanently", danger: true },
        );
        if (!sure) return;
        try {
          await api("DELETE", `/api/v1/careers/applications/${encodeURIComponent(a.id)}`);
          view.openId = null;
          renderApplications(host);
        } catch (e) { msg.innerHTML = ""; msg.append(UI.notice(e.message, "bad")); }
      };
      card.append(el("div", { className: "row", style: "margin-top:1rem" }, del));
    }

    card.append(msg);
    return card;
  }

  // ─────────────────────────────── the form ───────────────────────────────

  async function renderForm(host) {
    const meta = await api("GET", "/api/v1/careers/form");
    host.innerHTML = "";

    const editable = meta.canEdit;
    // Deep copy: the draft must be discardable without having already mutated
    // what is on screen.
    const draft = JSON.parse(JSON.stringify(meta.form));
    const msg = el("div");

    const head = el("div", { className: "card" });
    head.append(el("div", { className: "spread" }, [
      el("h2", { textContent: "The careers form" }),
      el("span", { className: "tag", textContent: `version ${draft.version}` }),
    ]));
    head.append(el("p", { className: "muted small", textContent:
      "This is what the public careers page shows. Questions here are data, not code — add or remove one and the "
      + "page follows on its next load. Saving writes a new version; the version each application answered is kept "
      + "with it, so deleting a question never rewrites what somebody was asked." }));

    if (!editable) {
      head.append(UI.notice("You can read this form but not change it. Editing what the company asks strangers is an administrator action.", ""));
      host.append(head);
      host.append(readOnlyFields(draft));
      return;
    }

    const titleIn = el("input", { value: draft.title });
    const introIn = el("textarea", { rows: 3, value: draft.intro || "" });
    const statusSel = el("select");
    [["open", "Open — accepting applications"], ["closed", "Closed — the page says so and the API refuses"]]
      .forEach(([v, label]) => statusSel.append(el("option", { value: v, textContent: label, selected: draft.status === v })));
    const closedIn = el("input", { value: draft.closedMessage || "" });
    head.append(el("div", { className: "grid two" }, [
      el("label", { textContent: "Heading" }, titleIn),
      el("label", { textContent: "Status" }, statusSel),
    ]));
    head.append(el("label", { textContent: "Introduction" }, introIn));
    head.append(el("label", { textContent: "Message shown when closed" }, closedIn));
    host.append(head);

    // --- the fixed part
    const fixed = el("div", { className: "card" });
    fixed.append(el("h2", { textContent: "Always asked" }));
    fixed.append(el("p", { className: "muted small", textContent:
      "Name, email, phone and the consent tick are on every application and cannot be removed — the list, the "
      + "duplicate check and the audit entries all rely on them existing." }));
    const resumeReq = el("input", { type: "checkbox", checked: draft.resume.required !== false });
    const resumeLabel = el("input", { value: draft.resume.label });
    fixed.append(el("div", { className: "grid two" }, [
      el("label", { textContent: "Résumé label" }, resumeLabel),
      el("label", { className: "row" }, [resumeReq, el("span", { textContent: "Résumé required" })]),
    ]));
    fixed.append(el("p", { className: "muted small", textContent:
      `Accepted: PDF, DOC, DOCX, up to ${Math.floor(meta.resumeLimitBytes / 1024 / 1024)} MB. The file type is checked by its actual bytes, not by its name.` }));
    host.append(fixed);

    // --- the editable questions
    const card = el("div", { className: "card" });
    card.append(el("div", { className: "spread" }, [
      el("h2", { textContent: "Questions" }),
      el("span", { className: "muted small", textContent: `${draft.fields.length} of ${meta.maxFields}` }),
    ]));

    const list = el("div");
    const paint = () => {
      list.innerHTML = "";
      draft.fields.forEach((f, i) => list.append(fieldEditor(f, i, draft, paint, meta)));
      if (!draft.fields.length)
        list.append(el("p", { className: "muted small", textContent: "No questions. The form would ask only for name, email, phone and a résumé." }));
    };
    paint();
    card.append(list);

    const add = el("button", { className: "btn ghost small", type: "button", textContent: "+ Add a question" });
    add.onclick = () => {
      if (draft.fields.length >= meta.maxFields) return;
      draft.fields.push({ key: "", label: "", type: "text", required: false, options: [], help: null, placeholder: null });
      paint();
    };
    card.append(el("div", { className: "row", style: "margin-top:.75rem" }, add));
    host.append(card);

    // --- save
    const save = el("button", { className: "btn", type: "button", textContent: "Save as a new version" });
    save.onclick = async () => {
      save.disabled = true;
      msg.innerHTML = "";
      try {
        const body = {
          title: titleIn.value,
          intro: introIn.value,
          status: statusSel.value,
          closedMessage: closedIn.value,
          resume: { required: resumeReq.checked, label: resumeLabel.value, help: draft.resume.help },
          fields: draft.fields,
        };
        const saved = await api("PUT", "/api/v1/careers/form", body);
        msg.append(UI.notice(
          `Saved as version ${saved.form.version}.`
          + (saved.added.length ? ` Added ${saved.added.join(", ")}.` : "")
          + (saved.removed.length ? ` Removed ${saved.removed.join(", ")} — existing applications keep their answers.` : ""),
          "good",
        ));
        renderForm(host);
      } catch (e) {
        // The server's refusal is the useful message, including the D08 one that
        // names the blocking phases.
        const extra = e.body && e.body.terms ? ` (${e.body.terms.join(", ")})` : "";
        msg.append(UI.notice(e.message + extra, "bad"));
      } finally { save.disabled = false; }
    };
    host.append(el("div", { className: "row" }, save), msg);
  }

  /** One question's editor row. */
  function fieldEditor(f, i, draft, paint, meta) {
    const box = el("div", { style: "border:1px solid var(--hairline);padding:.75rem;margin-bottom:.5rem" });

    const key = el("input", { value: f.key, placeholder: "domain" });
    key.oninput = () => { f.key = key.value.trim().toLowerCase(); };
    const label = el("input", { value: f.label, placeholder: "Which domain are you applying for?" });
    const warn = el("div");
    const checkLabel = () => {
      f.label = label.value;
      // Early warning only — the server decides. See the file header.
      const words = String(f.label).toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/);
      const hit = words.find((w) => meta.restrictedTerms.includes(w));
      warn.innerHTML = "";
      if (hit) warn.append(UI.notice(
        `"${hit}" is data this portal is not allowed to store yet (J08 field-level encryption, B10 managed keys). `
        + "This question will be refused when you save.", "bad"));
    };
    label.oninput = checkLabel;
    checkLabel();

    const type = el("select");
    meta.fieldTypes.forEach((t) => type.append(el("option", { value: t, textContent: t, selected: f.type === t })));
    type.onchange = () => { f.type = type.value; paint(); };

    const required = el("input", { type: "checkbox", checked: !!f.required });
    required.onchange = () => { f.required = required.checked; };

    box.append(el("div", { className: "grid two" }, [
      el("label", { textContent: "Question" }, label),
      el("label", { textContent: "Key (column name in the export)" }, key),
      el("label", { textContent: "Type" }, type),
      el("label", { className: "row" }, [required, el("span", { textContent: "Required" })]),
    ]));
    box.append(warn);

    if (f.type === "select" || f.type === "multiselect") {
      const opts = el("input", { value: (f.options || []).join(", "), placeholder: "Full stack web, Hardware, CAD design, App development" });
      opts.oninput = () => { f.options = opts.value.split(",").map((s) => s.trim()).filter(Boolean); };
      box.append(el("label", { textContent: "Options, separated by commas" }, opts));
      box.append(el("p", { className: "muted small", textContent:
        "An answer must be one of these. A submission naming anything else is refused, so this list is the allowlist as well as the menu." }));
    }

    // Bounds, for the types where "no bounds" is how -1 years of experience got
    // into a stored record. Shown only where they mean something.
    if (f.type === "number" || f.type === "date") {
      const isDate = f.type === "date";
      const lo = el("input", {
        type: isDate ? "date" : "number",
        value: f.min == null ? "" : f.min === "today" ? "" : f.min,
      });
      const hi = el("input", {
        type: isDate ? "date" : "number",
        value: f.max == null ? "" : f.max === "today" ? "" : f.max,
      });
      lo.oninput = () => { f.min = lo.value === "" ? null : (isDate ? lo.value : Number(lo.value)); };
      hi.oninput = () => { f.max = hi.value === "" ? null : (isDate ? hi.value : Number(hi.value)); };

      const row = [
        el("label", { textContent: isDate ? "Earliest date" : "Minimum" }, lo),
        el("label", { textContent: isDate ? "Latest date" : "Maximum" }, hi),
      ];

      if (isDate) {
        // "today" is stored as a literal and resolved when the form is
        // answered, so a window set once does not go stale tomorrow.
        const rolling = el("input", { type: "checkbox", checked: f.min === "today" });
        rolling.onchange = () => {
          f.min = rolling.checked ? "today" : (lo.value || null);
          lo.disabled = rolling.checked;
        };
        lo.disabled = rolling.checked;
        row.push(el("label", { className: "row" }, [rolling, el("span", { textContent: "No earlier than today" })]));
      }
      box.append(el("div", { className: "grid two" }, row));
      box.append(el("p", { className: "muted small", textContent: isDate
        ? "Leave both blank to accept any date. A year more than a century away is refused regardless."
        : "Leave blank for no limit. Without a minimum, a negative answer is accepted — which is how -1 years of experience got stored." }));
    }

    const help = el("input", { value: f.help || "", placeholder: "Optional hint shown under the question" });
    help.oninput = () => { f.help = help.value; };
    box.append(el("label", { textContent: "Hint" }, help));

    const row = el("div", { className: "row" });
    const up = el("button", { className: "btn ghost small", type: "button", textContent: "↑", disabled: i === 0 });
    up.setAttribute("aria-label", `Move "${f.label || f.key}" up`);
    up.onclick = () => { draft.fields.splice(i - 1, 0, draft.fields.splice(i, 1)[0]); paint(); };
    const down = el("button", { className: "btn ghost small", type: "button", textContent: "↓", disabled: i === draft.fields.length - 1 });
    down.setAttribute("aria-label", `Move "${f.label || f.key}" down`);
    down.onclick = () => { draft.fields.splice(i + 1, 0, draft.fields.splice(i, 1)[0]); paint(); };
    const rm = el("button", { className: "btn ghost small", type: "button", textContent: "Remove" });
    rm.onclick = () => { draft.fields.splice(i, 1); paint(); };
    row.append(up, down, rm);
    box.append(row);
    return box;
  }

  function readOnlyFields(form) {
    return table(
      ["Question", "Key", "Type", "Required", "Options"],
      form.fields.map((f) => [
        esc(f.label), el("span", { className: "mono small", textContent: f.key }), f.type,
        f.required ? "yes" : "no", esc((f.options || []).join(", ") || "—"),
      ]),
      { pageSize: 0, searchable: false },
    );
  }

  // ─────────────────────────────── the screen ──────────────────────────────

  async function render() {
    const p = $("panel");
    p.innerHTML = "";
    p.append(el("h1", { textContent: "Recruitment" }));

    // Two sub-screens, because they are two jobs: working the pipeline, and
    // deciding what to ask. Most days only the first is wanted.
    const strip = el("div", { className: "row", style: "margin-bottom:1rem" });
    const body = el("div");
    const tabs = [["applications", "Applications"], ["form", "The form"]];
    const paint = () => {
      strip.innerHTML = "";
      tabs.forEach(([id, label]) => {
        const b = el("button", { className: `btn small ${view.tab === id ? "" : "ghost"}`, type: "button", textContent: label });
        b.setAttribute("aria-pressed", String(view.tab === id));
        b.onclick = () => { view.tab = id; paint(); };
        strip.append(b);
      });
      body.innerHTML = "";
      body.append(el("div", { className: "card" }, UI.skeleton(4)));
      const draw = view.tab === "form" ? renderForm : renderApplications;
      draw(body).catch((e) => { body.innerHTML = ""; body.append(UI.notice(e.message, "bad")); });
    };
    paint();
    p.append(strip, body);
  }

  global.HRCareers = { render };
}(window));
