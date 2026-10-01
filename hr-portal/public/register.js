/* HR's attendance: missed check-outs, the daily register, the month summary.
 *
 * Loaded by app.js for attendance:mark.others (hr_admin) only. Leave, offs,
 * holidays and self check-ins pre-fill the register; nothing is recorded
 * until HR presses Save.
 */
/* global api, el, UI, TOKEN */
(function (global) {
  "use strict";

  async function dayCard(date, rerender) {
    const r = await api("GET", `/api/v1/attendance/register${date ? `?date=${date}` : ""}`);
    const card = el("div", { className: "card" });
    const picker = el("input", { type: "date", value: r.date, max: r.today });
    picker.onchange = () => rerender(picker.value, null);
    card.append(el("div", { className: "spread" }, [
      el("h2", { textContent: "Mark attendance" }),
      el("label", { className: "small", textContent: "Day " }, picker),
    ]));
    if (!r.day.working)
      card.append(el("div", { className: "notice", textContent: r.day.reason === "holiday"
        ? `${r.date} is a holiday (${r.day.holiday.name}). Everyone is pre-filled as off.`
        : `${r.date} is a weekly off. Everyone is pre-filled as off.` }));

    const inputs = [];
    const list = el("div");
    for (const row of r.rows) {
      const sel = el("select");
      sel.append(el("option", { value: "", textContent: "— not marked —" }));
      Object.entries(r.statuses).forEach(([k, s]) => sel.append(el("option", { value: k, textContent: s.label })));
      sel.value = row.mark ? row.mark.status : row.suggestion || "";
      const note = el("input", { type: "text", maxLength: 120, placeholder: "note (optional)", value: (row.mark && row.mark.note) || "" });
      const hints = [];
      if (row.leave) hints.push(`approved ${row.leave.half ? "half-day " : ""}leave (${row.leave.typeCode})`);
      if (row.selfCheck) hints.push(`checked in ${new Date(row.selfCheck.checkIn).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`);
      if (row.mark) hints.push(`marked by ${row.mark.markedByEmail || "HR"}`);
      else if (row.suggestion) hints.push("pre-filled, not saved");
      inputs.push({ row, sel, note });
      // One line per person on a wide screen; wraps to two on a phone.
      list.append(el("div", { style: "display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:.5rem;align-items:center;border-bottom:1px solid var(--line,#ddd);padding:.4rem 0" }, [
        el("div", {}, [
          el("div", { textContent: `${row.name}${row.empCode ? ` (${row.empCode})` : ""}` }),
          el("div", { className: "muted small", textContent: hints.join(" · ") || row.designation || "" }),
        ]),
        sel, note,
      ]));
    }
    if (!r.rows.length) list.append(el("p", { className: "muted", textContent: "Nobody was on the books that day." }));

    const msg = el("div");
    const allPresent = el("button", { className: "btn ghost small", type: "button", textContent: "Mark the rest present" });
    allPresent.onclick = () => inputs.forEach((i) => { if (!i.sel.value) i.sel.value = "present"; });
    const save = el("button", { className: "btn", type: "button", textContent: "Save" });
    save.onclick = async () => {
      msg.innerHTML = "";
      const marks = inputs.filter((i) => i.sel.value)
        .map((i) => ({ employeeId: i.row.employeeId, status: i.sel.value, note: i.note.value }));
      const missing = inputs.length - marks.length;
      if (!marks.length) return msg.append(el("div", { className: "notice bad", textContent: "Mark at least one person." }));
      save.disabled = true;
      try {
        const res = await api("PUT", "/api/v1/attendance/register", { date: r.date, marks });
        UI.toast(`Saved ${res.saved} for ${r.date}${missing ? `; ${missing} still not marked` : ""}.`, missing ? "" : "good");
        rerender(r.date, null);
      } catch (e) { msg.append(el("div", { className: "notice bad", textContent: e.message })); }
      finally { save.disabled = false; }
    };
    card.append(list, el("div", { className: "row", style: "margin-top:.75rem" }, [allPresent, save]), msg);
    return card;
  }

  async function monthCard(month, rerender) {
    const r = await api("GET", `/api/v1/attendance/register/month${month ? `?month=${month}` : ""}`);
    const card = el("div", { className: "card" });
    const picker = el("input", { type: "month", value: r.month });
    picker.onchange = () => rerender(null, picker.value);
    const csv = el("button", { className: "btn ghost small", type: "button", textContent: "Download CSV" });
    csv.onclick = async () => {
      const res = await fetch(`/api/v1/attendance/register/month?month=${r.month}&format=csv`, { headers: { authorization: `Bearer ${TOKEN}` } });
      if (!res.ok) return UI.toast(`Download failed (HTTP ${res.status}).`, "bad");
      const a = el("a", { href: URL.createObjectURL(await res.blob()), download: `attendance-${r.month}.csv` });
      document.body.append(a); a.click(); a.remove();
    };
    card.append(el("div", { className: "spread" }, [
      el("h2", { textContent: "Month summary" }),
      el("div", { className: "row" }, [picker, csv]),
    ]));
    card.append(UI.table(["Code", "Name", "Present days", "Half", "Absent", "Leave", "Off", "Not marked"],
      r.rows.map((x) => [
        el("span", { className: "mono", textContent: x.empCode || "—" }), x.name,
        el("span", { className: `tag ${x.unmarked ? "" : "good"}`, textContent: String(x.presentDays) }),
        String(x.counts.half_day), String(x.counts.absent), String(x.counts.leave), String(x.counts.off),
        el("span", { className: x.unmarked ? "tag warn" : "muted", textContent: String(x.unmarked) }),
      ]), { searchable: false, pageSize: 0 }));
    card.append(el("p", { className: "muted small", textContent:
      "A half day counts as 0.5. The CSV has the daily grid (P, H, A, L, O) for payroll." }));
    return card;
  }

  /** Check-ins from earlier days that were never closed. HR sets the real time. */
  async function missedCard(redraw) {
    const { rows } = await api("GET", "/api/v1/attendance/missed-check-outs");
    if (!rows.length) return null;
    const card = el("div", { className: "card" });
    card.append(el("h2", { textContent: `Missed check-outs (${rows.length})` }),
      el("p", { className: "muted small", textContent: "Set when they actually left. The change and reason are audited." }));
    for (const r of rows) {
      const time = el("input", { type: "time", value: "18:00" });
      const reason = el("input", { type: "text", maxLength: 200, value: "Forgot to check out" });
      const save = el("button", { className: "btn small", type: "button", textContent: "Set" });
      save.onclick = async () => {
        try {
          await api("PATCH", `/api/v1/attendance/records/${r.id}/check-out`, { time: time.value, reason: reason.value });
          UI.toast(`Check-out set for ${r.name} on ${r.date}.`, "good");
          redraw();
        } catch (e) { UI.toast(e.message, "bad"); }
      };
      const inAt = new Date(r.checkIn).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      card.append(el("div", { style: "display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:.5rem;align-items:center;border-bottom:1px solid var(--line,#ddd);padding:.4rem 0" }, [
        el("div", {}, [el("div", { textContent: `${r.name}${r.empCode ? ` (${r.empCode})` : ""}` }),
          el("div", { className: "muted small", textContent: `${r.date} · in at ${inAt}` })]),
        time, reason, save,
      ]));
    }
    return card;
  }

  /** Draw the register into `box`, redrawing it whenever the day or month changes. */
  async function mount(box) {
    const state = { date: null, month: null };
    const draw = async (date, month) => {
      if (date) state.date = date;
      if (month) state.month = month;
      const missed = await missedCard(() => draw(null, null));
      box.replaceChildren(...[missed, await dayCard(state.date, draw), await monthCard(state.month, draw)].filter(Boolean));
    };
    await draw(null, null);
  }

  global.HRRegister = { mount };
}(window));
