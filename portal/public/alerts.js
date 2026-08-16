/*
 * G16 — the notification centre's panel, fetched on first open.
 *
 * Split from app.js on the same argument as team.js: the badge has to be on
 * every page load, the list does not, and most sessions never open it. The
 * panel is UI.modal from the shared kit, which is itself lazily loaded, so
 * opening this costs two small requests once per session and nothing after.
 *
 * A classic script sharing app.js's globals (api, UI, alertFeed, refreshAlerts).
 */
/** A short word for where the alert comes from — more use on a row than the
    severity, which the tone already carries. */
const ALERT_KIND = { "device.offline": "device", "scan.backlog": "queue", "soil.anomaly": "soil" };

async function openAlerts() {
  if (!alertFeed) await refreshAlerts();
  const feed = alertFeed || { items: [], blocked: [] };

  await UI.modal({
    title: "Alerts",
    size: "36rem",
    actions: [{ label: "Close", value: true, variant: "ghost" }],
    // `close` comes from the modal so a row can dismiss the dialog it sits in —
    // the same mechanism the command palette uses. Without it the list stayed
    // open behind the view it had just navigated to.
    body: ({ close }) => {
      const wrap = UI.el("div", {});
      if (!feed.items.length) {
        wrap.append(UI.el("p", { className: "muted", textContent: "Nothing needs attention." }));
      }
      for (const it of feed.items) {
        const row = UI.el("div", { className: "alert-row" });
        row.append(UI.tag(ALERT_KIND[it.kind] || "alert", it.severity === "warn" ? "warn" : ""));
        const text = UI.el("div", {});
        const link = UI.el("a", { href: "#/" + it.go, textContent: it.title });
        link.onclick = () => close(true);
        text.append(UI.el("div", {}, [link]), UI.el("div", { className: "muted small", textContent: it.body }));
        row.append(text, UI.el("span", { className: "muted small when", textContent: it.unread ? "new" : "" }));
        wrap.append(row);
      }
      // Standing rule 4: a missing signal says why, rather than looking like an
      // absent menu item. Both of these are named in the roadmap.
      if (feed.blocked && feed.blocked.length) {
        wrap.append(UI.el("div", { className: "small" }, [
          UI.notice("Not reported here yet — " + feed.blocked.map((x) => `${x.kind}: ${x.why}`).join(" "), ""),
        ]));
      }
      return wrap;
    },
  });

  // Opening it is reading it.
  try {
    await api("/api/v1/notifications/read", { method: "POST" });
    await refreshAlerts();
  } catch { /* the badge simply stays until the next successful read */ }
}

window.openAlerts = openAlerts;
