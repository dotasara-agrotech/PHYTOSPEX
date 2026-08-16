/* J20 — the team calendar, the holiday list and the working week.
 *
 * WHY ITS OWN FILE. app.js had 1,944 bytes of raw-JS budget left and a month
 * grid is not that small. This screen is opened when somebody is planning leave
 * or approving it, not on every page load, so it passes the budget script's
 * split test rather than gaming the first-load number. Watched by name in
 * LAZY_BUDGETS — a file in no index.html is invisible to the per-portal walk.
 *
 * WHY THE GRID IS A TABLE. It is a calendar of dates, which is tabular data,
 * and a <table> gets keyboard and screen-reader behaviour for free that a grid
 * of <div>s would have to reimplement badly. Each day cell states its own date
 * and status in text, so the colour is a second signal rather than the only one.
 *
 * The month shown is state, not a URL — R09 governs tabs, and a calendar month
 * is a scroll position within one, not a place you link somebody to.
 */
/* global api, el, can */
(function (global) {
  "use strict";

  // This file's own stylesheet, resolved from currentScript.src rather than a
  // literal path — read during evaluation, because currentScript is null once
  // anything is async. Same shape as shared/ui/palette.js. It resolves on error
  // too by simply never being checked: an unstyled month grid is still a
  // readable table, and a calendar that refuses to open because a stylesheet
  // 404'd is worse than an ugly one.
  const here = (document.currentScript && document.currentScript.src) || "";
  document.head.append(el("link", { rel: "stylesheet", href: here.replace(/calendar\.js(\?.*)?$/, "calendar.css") }));

  const MONTHS = ["January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December"];
  const iso = (y, m, d) => `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const today = new Date();
  let year = today.getUTCFullYear();
  let month = today.getUTCMonth();

  const p = (text, cls) => el("p", { className: cls || "muted", textContent: text });

  /** One month of day cells, marked with holidays, weekly offs and who is away. */
  function grid(data) {
    const first = new Date(Date.UTC(year, month, 1)).getUTCDay();
    const count = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const holByDate = Object.fromEntries((data.holidays || []).map((h) => [h.date, h]));
    const weeklyOff = data.weeklyOff || [];

    const table = el("table", { className: "cal" });
    const head = el("tr");
    for (const d of data.dayNames) head.append(el("th", { scope: "col", textContent: d.slice(0, 3) }));
    table.append(el("thead", {}, head));

    const body = el("tbody");
    let row = el("tr");
    for (let i = 0; i < first; i++) row.append(el("td", { className: "cal-pad" }));

    for (let d = 1; d <= count; d++) {
      const date = iso(year, month, d);
      const hol = holByDate[date];
      const dow = new Date(Date.UTC(year, month, d)).getUTCDay();
      const off = weeklyOff.includes(dow);
      const away = (data.away && data.away[date]) || [];

      const cell = el("td", { className: "cal-day" });
      cell.append(el("span", { className: "cal-num", textContent: String(d) }));

      // The state of the day in words, for anyone not reading the colours.
      let note = null;
      if (off) note = "weekly off";
      else if (hol) note = hol.kind === "restricted" ? `${hol.name} (restricted)` : hol.name;
      if (note) cell.append(el("span", { className: "cal-note", textContent: note }));
      if (hol) cell.classList.add(hol.kind === "restricted" ? "cal-rh" : "cal-holiday");
      if (off) cell.classList.add("cal-off");

      for (const a of away) {
        cell.append(el("span", {
          className: `cal-away${a.status === "pending" ? " pending" : ""}`,
          textContent: `${a.name || "—"}${a.status === "pending" ? " (pending)" : ""}`,
        }));
      }
      // Screen readers get the whole story from one label rather than piecing
      // it together from three spans.
      cell.setAttribute("aria-label",
        `${d} ${MONTHS[month]} ${year}${note ? `, ${note}` : ""}`
        + (away.length ? `, ${away.length} away: ${away.map((a) => a.name).join(", ")}` : ""));

      row.append(cell);
      if ((first + d) % 7 === 0) { body.append(row); row = el("tr"); }
    }
    if (row.children.length) {
      while (row.children.length < 7) row.append(el("td", { className: "cal-pad" }));
      body.append(row);
    }
    table.append(body);
    return table;
  }

  function holidayAdmin(data, refresh) {
    const card = el("div", { className: "card" });
    card.append(el("h2", { textContent: "Holidays" }));
    card.append(p("Public holidays close the office and cost nobody a day of leave. "
      + "Restricted holidays are a menu — an employee who takes one spends their own entitlement, "
      + "so they show in the calendar but still count."));

    const list = el("div");
    const rows = (data.holidays || []).filter((h) => h.date.startsWith(String(year)));
    if (!rows.length) list.append(p(`Nothing declared for ${year}.`));
    for (const h of rows) {
      const line = el("div", { className: "row" });
      line.append(el("span", { textContent: `${h.date} · ${h.name}${h.kind === "restricted" ? " (restricted)" : ""}` }));
      if (can("leave:config")) {
        const rm = el("button", { className: "btn small ghost", type: "button", textContent: "Remove" });
        rm.onclick = async () => {
          if (!(await global.UI.confirm(`Remove ${h.name} on ${h.date}? Leave already applied for keeps the cost it was granted at.`))) return;
          await api("DELETE", `/api/v1/holidays/${h.id}`);
          global.UI.toast("Holiday removed.", "good");
          refresh();
        };
        line.append(rm);
      }
      list.append(line);
    }
    card.append(list);

    if (can("leave:config")) {
      const date = el("input", { type: "date" });
      const name = el("input", { type: "text", placeholder: "Independence Day" });
      const kind = el("select");
      kind.append(el("option", { value: "public", textContent: "Public — office closed" }));
      kind.append(el("option", { value: "restricted", textContent: "Restricted — optional, costs the employee" }));
      const msg = el("div");
      const add = el("button", { className: "btn", type: "button", textContent: "Add holiday" });
      add.onclick = async () => {
        msg.innerHTML = "";
        try {
          await api("POST", "/api/v1/holidays", { date: date.value, name: name.value.trim(), kind: kind.value });
          global.UI.toast("Holiday added.", "good");
          refresh();
        } catch (e) { msg.append(el("div", { className: "notice bad", textContent: e.message })); }
      };
      card.append(el("div", { className: "grid two" }, [
        el("label", { textContent: "Date" }, date),
        el("label", { textContent: "Name" }, name),
        el("label", { textContent: "Kind" }, kind),
      ]), el("div", { className: "row" }, add), msg);
    }
    return card;
  }

  function workWeek(data, refresh) {
    const card = el("div", { className: "card" });
    card.append(el("h2", { textContent: "Working week" }));
    card.append(p("Days marked here are never charged as leave. Alternate-Saturday weeks are not "
      + "modelled — this is a flat set of weekdays, so a 1st-and-3rd-Saturday office cannot be "
      + "expressed and would have to be handled as holidays."));

    const boxes = data.dayNames.map((n, i) => {
      const cb = el("input", { type: "checkbox" });
      cb.checked = (data.weeklyOff || []).includes(i);
      cb.disabled = !can("leave:config");
      return { i, cb, label: el("label", { textContent: n }, cb) };
    });
    card.append(el("div", { className: "row" }, boxes.map((b) => b.label)));

    if (can("leave:config")) {
      const msg = el("div");
      const save = el("button", { className: "btn", type: "button", textContent: "Save working week" });
      save.onclick = async () => {
        msg.innerHTML = "";
        try {
          await api("PUT", "/api/v1/leave/work-week", { weeklyOff: boxes.filter((b) => b.cb.checked).map((b) => b.i) });
          global.UI.toast("Working week saved.", "good");
          refresh();
        } catch (e) { msg.append(el("div", { className: "notice bad", textContent: e.message })); }
      };
      card.append(el("div", { className: "row" }, save), msg);
    }
    return card;
  }

  async function render(panel) {
    panel.innerHTML = "";
    panel.append(el("h1", { textContent: "Calendar" }));

    const from = iso(year, month, 1);
    const to = iso(year, month, new Date(Date.UTC(year, month + 1, 0)).getUTCDate());
    const [cal, allHol] = await Promise.all([
      api("GET", `/api/v1/leave/calendar?from=${from}&to=${to}`),
      api("GET", `/api/v1/holidays?year=${year}`),
    ]);

    const nav = el("div", { className: "row" });
    const move = (delta) => () => {
      month += delta;
      if (month < 0) { month = 11; year--; }
      if (month > 11) { month = 0; year++; }
      render(panel);
    };
    const prev = el("button", { className: "btn small ghost", type: "button", textContent: "← Previous" });
    const next = el("button", { className: "btn small ghost", type: "button", textContent: "Next →" });
    prev.onclick = move(-1); next.onclick = move(1);
    nav.append(prev, el("strong", { textContent: `${MONTHS[month]} ${year}` }), next);

    const monthCard = el("div", { className: "card" });
    monthCard.append(nav);
    monthCard.append(grid(cal));
    const awayCount = Object.values(cal.away || {}).reduce((n, a) => n + a.length, 0);
    monthCard.append(p(awayCount
      ? `${cal.requests.length} leave request${cal.requests.length === 1 ? "" : "s"} overlap this month.`
      : "Nobody you can see is away this month."));
    panel.append(monthCard);

    const refresh = () => render(panel);
    panel.append(holidayAdmin(allHol, refresh));
    panel.append(workWeek(allHol, refresh));
  }

  global.HRCalendar = { render };
}(window));
