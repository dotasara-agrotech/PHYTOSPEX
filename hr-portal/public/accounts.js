/* The accounts screen — who can sign in, at what level, and the invite and
 * reset flows. Split out of app.js by the J24 groundwork.
 *
 * WHY THIS ONE. Its tab is shown only when ACCOUNTS.canManage, so every role
 * below admin downloaded 3.7 kB of a screen the server would refuse them. Same
 * profile as portal/public/team.js, which was split for exactly this reason.
 *
 * It runs in the same global scope as app.js and uses its helpers rather than
 * re-declaring them.
 */
/* global api, el, can, table, esc, note, UI, ME, ACCOUNTS, ISSUED_PASSWORD */
(function (global) {
  "use strict";

  async function renderAccounts() {
    const { accounts } = await api("GET", "/api/v1/accounts");
    const p = $("panel"); p.innerHTML = "";

    p.append(el("div", { className: "spread" }, [
      el("h1", { textContent: "Accounts" }),
      el("span", { className: "muted small", textContent: `${accounts.length} account(s) you can manage` }),
    ]));

    p.append(el("div", { className: "notice", textContent:
      ACCOUNTS.yourLevel === "superadmin"
        ? "You can create accounts for any portal at any level. One person gets ONE login and ONE authenticator entry across everything you grant them."
        : "You can add Manager and Staff accounts to the HR portal. Only a superadmin can grant the grower or sales portals, or create another admin." }));

    // --- create ---
    const msg = el("div");
    const f = { name: el("input", { type: "text", placeholder: "Full name" }),
                email: el("input", { type: "email", placeholder: "name@dotasaraagrotech.in" }),
                password: el("input", { type: "text", placeholder: "at least 12 characters" }) };

    // One level picker per portal this actor may grant. "No access" is the
    // default for every portal — access should be chosen, never inherited.
    const pickers = ACCOUNTS.services.map((svc) => {
      const sel = el("select");
      sel.append(el("option", { value: "", textContent: "No access" }));
      ACCOUNTS.levels.forEach((l) => sel.append(el("option", { value: l.key, textContent: l.label })));
      return { svc, sel, row: el("label", { textContent: svc.label || svc.key }, [sel]) };
    });

    const create = el("button", { className: "btn", type: "button", textContent: "Create account" });
    create.onclick = async () => {
      const grants = {};
      pickers.forEach(({ svc, sel }) => { if (sel.value) grants[svc.key] = sel.value; });
      try {
        const r = await api("POST", "/api/v1/accounts", {
          name: f.name.value.trim(), email: f.email.value.trim(),
          password: f.password.value, grants,
        });
        note(msg.id || "panel", "");
        msg.innerHTML = "";
        msg.append(el("div", { className: "notice good", textContent: r.message }));
        renderAccounts();
      } catch (e) {
        msg.innerHTML = "";
        msg.append(el("div", { className: "notice bad", textContent: e.message }));
      }
    };

    const form = el("div", { className: "card" }, [
      el("h2", { textContent: "Add someone" }),
      el("p", { className: "muted small", textContent:
        "You choose the password and give it to them. They must change it and enrol an authenticator at their first sign-in." }),
      el("label", { textContent: "Name" }, [f.name]),
      el("label", { textContent: "Work email" }, [f.email]),
      el("label", { textContent: "Temporary password" }, [f.password]),
      ...pickers.map((x) => x.row),
      create, msg,
    ]);
    p.append(form);

    // --- existing ---
    const levelNames = Object.fromEntries(ACCOUNTS.levels.map((l) => [l.key, l.label]));
    const describe = (grants) => Object.entries(grants)
      .map(([svc, lvl]) => `${svc}: ${levelNames[lvl] || lvl}`).join(" · ") || "no access";

    p.append(el("h2", { textContent: "Existing accounts" }));
    p.append(table(
      ["Name", "Email", "Access", "Employee record", "2FA", "Status"],
      accounts.map((a) => [
        esc(a.name),
        el("span", { className: "mono", textContent: esc(a.email) }),
        el("span", { className: "small", textContent: describe(a.grants) }),
        a.employeeLink ? el("span", { className: `small${a.employeeLink.ok ? "" : " tag warn"}`, textContent: a.employeeLink.text }) : "—",
        el("span", { className: `tag ${a.totpEnabled ? "good" : "warn"}`,
                     textContent: a.totpEnabled ? "enrolled" : "not yet" }),
        el("span", { className: `tag ${a.disabledAt ? "bad" : "good"}`,
                     textContent: a.disabledAt ? "disabled" : "active" }),
      ]), { exportName: "accounts" }));
  }

  global.HRAccounts = { render: renderAccounts };
}(window));
