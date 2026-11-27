/* I26 — the sales dashboard. Loaded on demand with dashboard.css beside it.
 *
 * WHAT WAS ON THE SCREEN. Three KPI tiles and a ten-row table. Measured against
 * a seeded ledger of 22 invoices across twelve months, 90 units and 15 unpaid
 * invoices, the overview rendered zero charts and answered none of the
 * questions the data could already answer:
 *
 *   • "10 rows" — the aging table was handed `rows.slice(0, 10)` of 15, so the
 *     count line from R04 stated a number that was true of the array and false
 *     of the business, and Export CSV exported the same two-thirds.
 *   • the `buckets` object — the whole point of an AGING report — was returned
 *     by the server on every request and rendered nowhere. Whether Rs.5,90,000
 *     outstanding was all current or all 90-days-plus took reading the rows.
 *   • no trend of any kind, and no unit count anywhere, though the ledger knew
 *     both.
 *
 * WHY IT IS ITS OWN FILE. sales-portal/public/app.js had 3,698 bytes of raw-JS
 * budget left (R12) and this does not fit in that. It is fetched when the
 * overview is first opened and only for a role that may read a report — owner,
 * manager and viewer — so `sales` and `store` never download a screen the
 * server would refuse them anyway. Same shape as hr-portal/public/dashboard.js
 * (J21), and it is watched by name in LAZY_BUDGETS for the same reason: a file
 * in no index.html is invisible to the budget script's per-portal walk.
 *
 * WHY THE CHARTS ARE HAND-BUILT SVG. `script-src 'self'`, no build step, no
 * CDN — a charting library is not available at any price. It is not much of a
 * loss: two bar charts are sixty lines of createElementNS, and because they
 * take every colour from a token, dark mode (R07) and the print stylesheet
 * (R11) work without either knowing this screen exists.
 *
 * ACCESSIBILITY. Each chart is role="img" with an aria-label stating the
 * FINDING rather than describing the picture, and each is accompanied by the
 * same numbers as text — the aging legend, the trend's <details> table. A chart
 * nobody can read is decoration, and this screen is about money.
 *
 * It runs in the same global scope as app.js and uses its helpers rather than
 * re-declaring them.
 */
/* global api, el, table, num, can, inr */
(function (global) {
  "use strict";

  const SVG = "http://www.w3.org/2000/svg";
  const svgEl = (t, attrs) => {
    const n = document.createElementNS(SVG, t);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    return n;
  };
  /** Rupees, rounded to whole units — axis labels do not want paise. */
  const short = (paise) => {
    const r = Math.round(Number(paise || 0) / 100);
    if (r >= 1e7) return `₹${(r / 1e7).toFixed(1)}Cr`;
    if (r >= 1e5) return `₹${(r / 1e5).toFixed(1)}L`;
    if (r >= 1e3) return `₹${Math.round(r / 1e3)}k`;
    return `₹${r}`;
  };
  const monthLabel = (key) => {
    const [y, m] = key.split("-");
    return `${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(m) - 1]} ${y.slice(2)}`;
  };

  /* The five aging buckets, oldest last, with the token each paints from.
     Order is the reading order of the bar and of the legend, so "how far right
     is the weight" is the question the picture answers. */
  const AGING = [
    ["current", "Not yet due", "ok"],
    ["d30", "1–30 days", "warn"],
    ["d60", "31–60 days", "warn"],
    ["d90", "61–90 days", "bad"],
    ["over90", "Over 90 days", "bad"],
  ];

  /**
   * Aged receivables as one stacked bar.
   *
   * Segments narrower than a couple of percent are still drawn rather than
   * dropped: a hairline that reads as "almost nothing" is the truth, and an
   * omitted segment silently changes what the bar sums to.
   */
  function agingChart(buckets, total) {
    const wrap = el("div", { className: "chart-aging" });
    if (!total) return el("p", { className: "muted small", textContent: "Nothing is outstanding." });

    const worst = (buckets.d90 || 0) + (buckets.over90 || 0);
    const bar = svgEl("svg", {
      viewBox: "0 0 100 8", preserveAspectRatio: "none", class: "chart chart--bar",
      role: "img",
      "aria-label": `${inr(total)} outstanding. ${Math.round(worst / total * 100)}% of it is more than 60 days overdue.`,
    });
    let x = 0;
    for (const [key, , tone] of AGING) {
      const v = buckets[key] || 0;
      if (!v) continue;
      const w = v / total * 100;
      bar.append(svgEl("rect", { x, y: 0, width: w, height: 8, class: `seg seg--${tone}` }));
      x += w;
    }
    wrap.append(bar);

    // The legend carries the amounts, so the numbers do not live only in a
    // picture. It is also what a screen reader and a printout get.
    const legend = el("ul", { className: "legend small" });
    for (const [key, label, tone] of AGING) {
      const v = buckets[key] || 0;
      legend.append(el("li", { className: v ? "" : "muted" }, [
        el("span", { className: `swatch swatch--${tone}` }),
        el("span", { className: "legend-label", textContent: label }),
        el("span", { className: "legend-value", textContent: inr(v) }),
      ]));
    }
    wrap.append(legend);
    return wrap;
  }

  /**
   * Invoiced against collected, one pair of bars per month.
   *
   * The two series are bucketed differently on purpose — invoiced by invoice
   * date, collected by payment date (see the route) — so they are NOT two
   * views of the same money and the caption says so. Adding them would produce
   * a number that means nothing.
   */
  function trendChart(series) {
    const peak = Math.max(1, ...series.map((s) => Math.max(s.invoicedPaise, s.collectedPaise)));
    const W = 100, H = 46, pad = 1;
    const slot = W / series.length;
    const barW = (slot - pad * 2) / 2;

    const totalInv = series.reduce((a, s) => a + s.invoicedPaise, 0);
    const totalCol = series.reduce((a, s) => a + s.collectedPaise, 0);
    const quiet = series.filter((s) => !s.invoiceCount).length;

    const svg = svgEl("svg", {
      viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: "none", class: "chart chart--trend",
      role: "img",
      "aria-label": `${series.length} months to ${monthLabel(series[series.length - 1].month)}: `
        + `${inr(totalInv)} invoiced, ${inr(totalCol)} collected, `
        + (quiet ? `${quiet} month${quiet === 1 ? "" : "s"} with no invoices. ` : "no month without an invoice. ")
        + `Busiest month ${monthLabel(series.reduce((a, s) => (s.invoicedPaise > a.invoicedPaise ? s : a)).month)}.`,
    });
    series.forEach((s, i) => {
      const x = i * slot + pad;
      const hi = (v) => Math.max(v > 0 ? 0.5 : 0, v / peak * (H - 2)); // a non-zero month never disappears
      const a = hi(s.invoicedPaise), b = hi(s.collectedPaise);
      svg.append(svgEl("rect", { x, y: H - a, width: barW, height: a, class: "seg seg--invoiced" }));
      svg.append(svgEl("rect", { x: x + barW, y: H - b, width: barW, height: b, class: "seg seg--collected" }));
    });
    // A baseline, so a run of empty months reads as "zero" and not as "no chart".
    svg.append(svgEl("line", { x1: 0, y1: H, x2: W, y2: H, class: "axis" }));

    const wrap = el("div", { className: "chart-trend" });
    wrap.append(svg);

    // Month labels outside the SVG: inside a preserveAspectRatio="none" viewBox
    // the glyphs stretch with the box, which at 1180px wide made them illegible.
    const axis = el("div", { className: "chart-axis small muted" });
    series.forEach((s, i) => axis.append(el("span", {
      // Every other label below 44rem: twelve fit on a laptop and collide at
      // 375px, and a chart unreadable on the phone in the warehouse is not much
      // of a dashboard. Counted from the END, not the start — the first version
      // counted from the start and on a twelve-month series that dropped the
      // most recent month, which is the one a reader orients from.
      className: (series.length - 1 - i) % 2 === 0 ? "" : "hide-narrow",
      textContent: monthLabel(s.month),
    })));
    wrap.append(axis);

    wrap.append(el("p", { className: "small" }, [
      el("span", { className: "swatch swatch--invoiced" }),
      document.createTextNode(`Invoiced ${short(totalInv)} · `),
      el("span", { className: "swatch swatch--collected" }),
      document.createTextNode(`Collected ${short(totalCol)} — invoiced counts in the month of the invoice, `
        + "collected in the month the money arrived. An invoice raised in one month and paid in another appears "
        + "in both, so the two do not sum to anything."),
    ]));

    // The numbers, for anyone the picture does not serve — and through the
    // shared table rather than a hand-rolled one, which is both less code and
    // an export of the trend (G17) that a bespoke <table> would not have.
    const det = el("details", { className: "small" });
    det.append(el("summary", { textContent: "Show the monthly figures" }));
    det.append(table(
      ["Month", { label: "Invoiced", num: true }, { label: "Collected", num: true },
        { label: "Invoices", num: true }, { label: "Units", num: true }],
      series.map((s) => [monthLabel(s.month), num(inr(s.invoicedPaise)), num(inr(s.collectedPaise)),
        num(String(s.invoiceCount)), num(String(s.unitsInvoiced))]),
      { exportName: "revenue-by-month", searchable: false, pageSize: 12 }));
    wrap.append(det);
    return wrap;
  }

  /**
   * Stock cover: how long the units in stock last at the recent selling rate.
   *
   * Deliberately refuses to answer rather than guessing. With no units invoiced
   * in the window there is no rate, and "∞ months of cover" would be a
   * confident way of saying "we have sold nothing" — so it says that instead.
   */
  function cover(counts, series) {
    const recent = series.slice(-6);
    const units = recent.reduce((a, s) => a + s.unitsInvoiced, 0);
    const stock = counts.in_stock || 0;
    const held = `${stock} in stock, ${counts.allocated || 0} allocated, ${counts.dispatched || 0} in transit`;
    if (!units) return { text: "—", note: `${held}. Nothing invoiced in ${recent.length} months, so there is no rate to project from.` };
    const perMonth = units / recent.length;
    return {
      text: `${(stock / perMonth).toFixed(1)} mo`,
      note: `${held} · selling ${perMonth.toFixed(1)} a month over the last ${recent.length}`,
    };
  }

  const kpi = (label, value, note) => el("div", { className: "card" }, [
    el("div", { className: "kpi", textContent: value }, el("small", { textContent: label })),
    note ? el("p", { className: "muted small kpi-note", textContent: note }) : null,
  ]);

  /**
   * @param {HTMLElement} panel  the overview panel, already carrying its heading
   * @param {object} health      GET /api/v1/overview, already fetched by app.js
   */
  async function render(panel, health) {
    const [recv, rev, stock] = await Promise.all([
      api("GET", "/api/v1/reports/receivables"),
      api("GET", "/api/v1/reports/revenue?months=12"),
      // ?counts=1 rather than the full list: measured at 90 units the list is
      // 47,916 bytes and the four integers this uses are 153 of them.
      can("serial:read") ? api("GET", "/api/v1/serials?counts=1") : Promise.resolve(null),
    ]);

    const thisMonth = rev.series[rev.series.length - 1];
    const overdue = (recv.buckets.d90 || 0) + (recv.buckets.over90 || 0);

    // Not `grid three`: the tile count varies with role and with whether there
    // are open RMAs, and a fixed three-column grid left a fourth tile stranded
    // alone on its own row at full width. auto-fit lays out whatever it is given.
    const tiles = el("div", { className: "grid dash-kpis" });
    tiles.append(kpi("Next invoice no.", `${health.nextInvoice.fy} · ${String(health.nextInvoice.next).padStart(4, "0")}`));
    tiles.append(kpi("Outstanding", inr(recv.outstandingPaise),
      overdue ? `${inr(overdue)} of it more than 60 days overdue` : "none of it more than 60 days overdue"));
    tiles.append(kpi(`Collected in ${monthLabel(thisMonth.month)}`, inr(thisMonth.collectedPaise),
      `${inr(thisMonth.invoicedPaise)} invoiced, ${thisMonth.invoiceCount} invoice${thisMonth.invoiceCount === 1 ? "" : "s"}`));
    if (stock) {
      const c = cover(stock.statusCounts, rev.series);
      tiles.append(kpi("Stock cover", c.text, c.note));
      const open = stock.statusCounts.rma_open || 0;
      if (open) tiles.append(kpi("Open RMAs", String(open), "returned and not yet closed"));
    }
    panel.append(tiles);

    // --- aged receivables --------------------------------------------------
    const aging = el("div", { className: "card" });
    aging.append(el("div", { className: "spread" }, el("h2", { textContent: "Aged receivables" })));
    aging.append(agingChart(recv.buckets, recv.outstandingPaise));
    if (recv.rows.length) {
      // Every row, not the first ten. The kit paginates and states its own
      // count, which is the whole reason R04 exists — handing it a slice made
      // it report the size of the slice.
      aging.append(table(
        ["Invoice", "Customer", { label: "Balance", num: true }, { label: "Days overdue", num: true }, "Bucket"],
        recv.rows.map((r) => [
          r.number, r.customer, num(inr(r.balancePaise)), num(String(r.daysOverdue)),
          { node: el("span", { className: `tag ${r.bucket === "current" ? "" : r.bucket === "over90" ? "bad" : "warn"}`, textContent: r.bucket }) },
        ]),
        { exportName: "receivables", pageSize: 10 }));
    }
    panel.append(aging);

    // --- revenue trend -----------------------------------------------------
    const trend = el("div", { className: "card" });
    trend.append(el("h2", { textContent: "Invoiced and collected" }));
    trend.append(trendChart(rev.series));
    panel.append(trend);

    // --- top customers -----------------------------------------------------
    if (rev.topCustomers.length) {
      const top = el("div", { className: "card" });
      top.append(el("h2", { textContent: "Top customers" }));
      top.append(el("p", { className: "muted small", textContent:
        "Ranked by what they have been billed, with what they still owe beside it — "
        + "the biggest customer and the biggest debtor are usually different rows." }));
      top.append(table(
        ["Customer", { label: "Invoiced", num: true }, { label: "Outstanding", num: true }, { label: "Invoices", num: true }],
        rev.topCustomers.map((c) => [
          // A real href, not a click handler: R09 made the customer record a
          // hash route, so this is bookmarkable and middle-clickable for free.
          can("customer:read")
            ? { node: el("a", { href: `#/customers/${encodeURIComponent(c.id)}`, textContent: c.name }) }
            : c.name,
          num(inr(c.invoicedPaise)),
          num(c.outstandingPaise ? inr(c.outstandingPaise) : "—"),
          num(String(c.invoiceCount)),
        ]),
        { exportName: "top-customers", searchable: false }));
      panel.append(top);
    }
  }

  global.SalesDashboard = { render };
}(window));
