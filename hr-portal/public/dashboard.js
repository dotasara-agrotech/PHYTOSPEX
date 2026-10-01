/* J21 — the manager's landing page.
 *
 * A manager's first screen was People: a directory, sorted by nothing they were
 * about to do. Everything they actually owe someone — a leave request waiting on
 * a decision, a report who has not checked in, an onboarding item nobody has
 * ticked — was reachable only by opening a tab and reading a mixed table for the
 * rows that happened to be pending.
 *
 * WHY IT IS ITS OWN FILE. hr-portal/public/app.js had 920 bytes of raw-JavaScript
 * budget left, and this does not fit in that. Growing the number again was the
 * wrong answer twice over: an `employee` account can never open this screen, so
 * shipping it to everyone would be paying for a page most people cannot see. It
 * loads when the tab is first opened, into the skeleton R08 already shows while
 * the data is being fetched.
 *
 * It runs in the same global scope as app.js and uses its helpers (api, el, table,
 * can, ME, UI) rather than re-declaring them.
 */
/* global api, el, table, can, ME, UI, $ */
(function (global) {
  "use strict";

  const fmtDate = (d) => (d ? new Date(d).toLocaleDateString() : "—");
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

  /** A heading with a count and a way through to the full screen. */
  function card(title, count, tabId, linkLabel) {
    const c = el("div", { className: "card" });
    const head = el("div", { className: "spread" });
    head.append(el("h2", { textContent: count == null ? title : `${title} (${count})` }));
    if (tabId) {
      const go = el("button", { className: "btn ghost small", type: "button", textContent: linkLabel });
      go.onclick = () => ROUTE.go(tabId);
      head.append(go);
    }
    c.append(head);
    return c;
  }

  async function render() {
    const p = $("panel");
    // Only what this manager may see: every one of these is team-scoped on the
    // server by rbac.visibleTo, so an hr_manager gets their reports and an
    // hr_admin gets everyone, without the client choosing.
    const [pending, attendance, upcoming, lifecycle] = await Promise.all([
      api("GET", "/api/v1/leave?status=pending").catch(() => ({ requests: [] })),
      can("attendance:read.team") ? api("GET", "/api/v1/attendance/today").catch(() => ({ rows: [] })) : { rows: [] },
      api("GET", "/api/v1/leave?status=approved").catch(() => ({ requests: [] })),
      can("lifecycle:read") ? api("GET", "/api/v1/lifecycle").catch(() => ({ workflows: [] })) : { workflows: [] },
    ]);

    p.innerHTML = "";
    p.append(el("div", { className: "spread" }, [
      el("h1", { textContent: "Today" }),
      el("span", { className: "muted small", textContent: ME.email }),
    ]));

    // ── approvals ──────────────────────────────────────────────────────────
    // Nobody decides their own leave — the server refuses it with a 403 and audits
    // the attempt — so a manager's own request is not offered here as something to
    // action. It stays visible under Leave, where cancelling it is the thing they
    // can actually do.
    const mine = (r) => r.employeeId === ME.employeeId;
    const decidable = (pending.requests || []).filter((r) => !mine(r));
    const approvals = card("Waiting on you", decidable.length, "leave", "All leave");
    if (!decidable.length) {
      approvals.append(UI.emptyState({
        title: "Nothing waiting",
        message: (pending.requests || []).length
          ? "The only pending request is your own, and nobody decides their own leave."
          : "No leave requests need a decision.",
      }));
    } else {
      approvals.append(table(["Employee", "Type", "Dates", "Days", ""], decidable.map((r) => {
        const actions = el("div", { className: "row" });
        ["approved", "rejected"].forEach((d) => {
          const b = el("button", {
            className: `btn small${d === "rejected" ? " ghost" : ""}`,
            type: "button",
            textContent: d === "approved" ? "Approve" : "Reject",
          });
          b.onclick = async () => {
            b.disabled = true;
            try {
              await api("POST", `/api/v1/leave/${r.id}/decision`, { decision: d });
              UI.toast(`${r.employeeName || "Request"} ${d}.`, "good");
              render();
            } catch (e) { UI.toast(e.message, "bad"); b.disabled = false; }
          };
          actions.append(b);
        });
        return [r.employeeName || "—", r.typeCode, `${r.from} → ${r.to}`, String(r.days), actions];
      }), { exportName: "pending-approvals" }));
    }
    p.append(approvals);

    // ── attendance today ───────────────────────────────────────────────────
    if (can("attendance:read.team")) {
      const rows = attendance.rows || [];
      const absent = rows.filter((r) => r.status === "absent");
      // Leave and off (HR's register) are neither in nor missing.
      const inToday = rows.filter((r) => ["present", "half_day", "checked_in", "complete"].includes(r.status));
      const att = card("Attendance today", null, "attendance", "All attendance");
      att.append(el("p", { className: "small", textContent:
        `${plural(inToday.length, "person", "people")} marked in, ${absent.length} not yet.` }));
      if (absent.length) {
        // Named rather than counted: "3 absent" is a number, and the manager's
        // next question is always which three.
        const list = el("div", { className: "row" });
        absent.forEach((r) => list.append(el("span", { className: "tag warn", textContent: r.name })));
        att.append(list);
      }
      p.append(att);
    }

    // ── upcoming absence ───────────────────────────────────────────────────
    const todayStr = new Date().toISOString().slice(0, 10);
    const soon = (upcoming.requests || [])
      .filter((r) => r.from >= todayStr)
      .sort((a, b) => String(a.from).localeCompare(String(b.from)))
      .slice(0, 10);
    const away = card("Approved absence coming up", soon.length, "leave", "All leave");
    away.append(soon.length
      ? table(["Employee", "Type", "From", "To", "Days"],
        soon.map((r) => [r.employeeName || "—", r.typeCode, r.from, r.to, String(r.days)]))
      : el("p", { className: "muted small", textContent: "Nobody is away in the approved leave on record." }));
    p.append(away);

    // ── open lifecycle work ────────────────────────────────────────────────
    if (can("lifecycle:read")) {
      const open = (lifecycle.workflows || []).filter((w) => w.status === "open");
      const wf = card("Joining and leaving", open.length, "lifecycle", "All workflows");
      if (open.length) {
        // `openItems` is counted by the server, so the count on screen and the
        // count in the record cannot drift apart. What matters is what is NOT
        // done: an onboarding at 6 of 8 is nearly finished, one at 1 of 8 is not.
        wf.append(table(["Employee", "Kind", "Outstanding", "Started"], open.map((w) => [
          w.employeeName || w.employeeId,
          w.kind,
          plural(w.openItems, "item", "items"),
          fmtDate(w.createdAt),
        ])));
      } else {
        wf.append(el("p", { className: "muted small", textContent: "No onboarding or offboarding is open." }));
      }
      p.append(wf);
    }
  }

  global.HRDashboard = { render };
})(window);
