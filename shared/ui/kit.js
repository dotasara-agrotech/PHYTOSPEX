/*
 * R02/R03/R04 — the shared component kit for the three staff portals.
 *
 * Plain functions on `window.UI`. No framework, no build step, no CDN: the
 * portals run under `script-src 'self'`, which is a security property rather
 * than a taste, so the kit lives within it too.
 *
 * WHY THIS EXISTS
 * Each portal grew its own `el`, its own `table`, and its own idea of how to
 * report an error. The three had drifted the same way the palette had, and two
 * of the resulting behaviours were bad enough to be worth naming:
 *
 *   • The sales portal's inventory rendered `serials.slice(0, 200)` and said
 *     nothing. A store with 250 units showed 200 and told nobody which 50 were
 *     missing. `UI.dataTable` cannot do that — the row count is always stated,
 *     and a server-side cap is announced in --status-warn-ink.
 *
 *   • A revocation reason — an audited action — was collected with `prompt()`.
 *     `UI.prompt` is a real dialog: labelled, escapable, focus-trapped, and it
 *     returns null on cancel so the caller can tell "cancelled" from "empty".
 *
 * Everything here is namespaced `k-` in the DOM so it cannot collide with the
 * portals' existing class names.
 */
(function (global) {
  "use strict";

  // ── elements ────────────────────────────────────────────────────────────
  /** el("div", { className: "x" }, [child, "text"]) */
  function el(tag, props, kids) {
    const n = Object.assign(document.createElement(tag), props || {});
    for (const k of [].concat(kids == null ? [] : kids)) {
      if (k == null || k === false) continue;
      n.append(k);
    }
    return n;
  }

  /** Set attributes Object.assign cannot reach (aria-*, data-*, role). */
  function attrs(node, map) {
    for (const [k, v] of Object.entries(map)) {
      if (v == null) node.removeAttribute(k);
      else node.setAttribute(k, String(v));
    }
    return node;
  }

  const text = (s) => document.createTextNode(s == null ? "" : String(s));

  // ── toasts (R03) ────────────────────────────────────────────────────────
  let toastHost = null;
  function toastLayer() {
    if (!toastHost) {
      toastHost = el("div", { className: "k-toasts" });
      // polite, not assertive: a success confirmation should not interrupt a
      // screen reader mid-sentence. Errors raise it to assertive below.
      attrs(toastHost, { role: "status", "aria-live": "polite" });
      document.body.append(toastHost);
    }
    return toastHost;
  }

  /**
   * A transient message. Returns a dismiss function.
   * `kind` is one of "" | "good" | "warn" | "bad". Errors persist until
   * dismissed — an error that vanishes before it is read is not a report.
   */
  function toast(message, kind = "", { timeout } = {}) {
    const host = toastLayer();
    attrs(host, { "aria-live": kind === "bad" ? "assertive" : "polite" });
    const node = el("div", { className: `k-toast ${kind}`.trim() });
    const close = () => { node.remove(); if (!host.childElementCount) attrs(host, { "aria-live": "polite" }); };
    const btn = el("button", { type: "button", textContent: "×", title: "Dismiss" });
    btn.setAttribute("aria-label", "Dismiss notification");
    btn.onclick = close;
    node.append(el("p", { textContent: message }), btn);
    host.append(node);
    const ms = timeout != null ? timeout : (kind === "bad" ? 0 : 5000);
    if (ms > 0) setTimeout(close, ms);
    return close;
  }

  // ── modal (R03) ─────────────────────────────────────────────────────────
  let openModals = 0;

  /**
   * A focus-trapped, escapable dialog. Resolves with whatever `actions`
   * returns, or `null` if dismissed.
   *
   * Focus handling is the whole reason this is not twenty lines: the element
   * that opened the dialog must get focus back when it closes, or a keyboard
   * user is dumped at the top of the document.
   */
  function modal({ title, body, actions = [], size, dismissible = true } = {}) {
    return new Promise((resolve) => {
      const opener = document.activeElement;
      const backdrop = el("div", { className: "k-backdrop" });
      const box = el("div", { className: "k-modal" });
      if (size) box.style.maxWidth = size;
      const titleId = `k-modal-title-${++openModals}`;
      attrs(box, { role: "dialog", "aria-modal": "true", "aria-labelledby": titleId, tabindex: "-1" });

      const h = el("h2", { textContent: title || "" });
      h.id = titleId;
      box.append(h);

      const bodyBox = el("div", { className: "k-modal-body" });
      box.append(bodyBox);

      let settled = false;
      const close = (value) => {
        if (settled) return;
        settled = true;
        document.removeEventListener("keydown", onKey, true);
        backdrop.remove();
        if (opener && typeof opener.focus === "function") opener.focus();
        resolve(value);
      };

      // `body` may be a function, so content that is itself interactive can close
      // the dialog it sits in. G18's command palette closes on its own Enter, not
      // on an action button, and without this it would have to fake an Escape.
      const content = typeof body === "function" ? body({ close }) : body;
      if (typeof content === "string") bodyBox.append(el("p", { textContent: content }));
      else if (content) bodyBox.append(content);

      const actionRow = el("div", { className: "k-modal-actions" });
      for (const a of actions) {
        const b = el("button", {
          type: "button",
          className: `btn${a.variant === "ghost" ? " ghost" : ""}`,
          textContent: a.label,
        });
        if (a.danger) b.classList.add("danger");
        b.onclick = async () => {
          // An action may validate and refuse to close by returning UI.KEEP_OPEN.
          const v = a.onClick ? await a.onClick({ close, box }) : a.value;
          if (v !== KEEP_OPEN) close(v === undefined ? a.value : v);
        };
        actionRow.append(b);
      }
      box.append(actionRow);
      backdrop.append(box);

      function onKey(e) {
        if (e.key === "Escape" && dismissible) { e.stopPropagation(); close(null); return; }
        if (e.key !== "Tab") return;
        // Trap: cycle focus inside the dialog.
        const focusables = box.querySelectorAll(
          'a[href], button:not([disabled]), textarea, input, select, [tabindex]:not([tabindex="-1"])',
        );
        if (!focusables.length) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
      document.addEventListener("keydown", onKey, true);

      if (dismissible) backdrop.onclick = (e) => { if (e.target === backdrop) close(null); };

      document.body.append(backdrop);
      const firstField = box.querySelector("input, textarea, select");
      (firstField || box).focus();
    });
  }

  /** Returned from an action's onClick to validate without closing. */
  const KEEP_OPEN = Symbol("keep-open");

  /** Replaces alert(). Resolves when acknowledged. */
  const alert_ = (message, { title = "Notice" } = {}) =>
    modal({ title, body: message, actions: [{ label: "OK", value: true }] });

  /**
   * Replaces confirm(). Resolves true/false.
   * A destructive action gets a red button and a deliberately non-default
   * label — "OK" on a dialog that deletes something tells the reader nothing.
   */
  const confirm_ = (message, { title = "Are you sure?", confirmLabel = "Confirm", danger = false } = {}) =>
    modal({
      title,
      body: message,
      actions: [
        { label: "Cancel", variant: "ghost", value: false },
        { label: confirmLabel, value: true, danger },
      ],
    }).then((v) => v === true);

  /**
   * Replaces prompt(). Resolves with the string, or null if cancelled —
   * the caller can distinguish "cancelled" from "submitted empty".
   * `required` refuses to close on an empty value rather than returning "".
   */
  function prompt_(label, { title = "", value = "", required = false, multiline = false, placeholder = "", confirmLabel = "Save" } = {}) {
    const field = multiline
      ? el("textarea", { rows: 3, value, placeholder })
      : el("input", { type: "text", value, placeholder });
    const error = el("p", { className: "k-sr" });
    const wrap = el("label", { textContent: label }, [field, error]);
    return modal({
      title: title || label,
      body: wrap,
      actions: [
        { label: "Cancel", variant: "ghost", value: null },
        {
          label: confirmLabel,
          onClick: () => {
            const v = field.value.trim();
            if (required && !v) {
              error.className = "";
              error.textContent = "This is required.";
              error.style.color = "var(--status-bad-ink)";
              field.focus();
              return KEEP_OPEN;
            }
            return v;
          },
        },
      ],
    });
  }

  // ── small pieces ────────────────────────────────────────────────────────
  const notice = (message, kind = "") =>
    el("div", { className: `notice ${kind}`.trim(), textContent: message });

  const tag = (label, tone = "") =>
    el("span", { className: `tag ${tone}`.trim(), textContent: label });

  /** An empty state that says what would go here and, ideally, offers the action. */
  function emptyState({ title, message, action } = {}) {
    const box = el("div", { className: "k-empty" });
    if (title) box.append(el("strong", { textContent: title }));
    if (message) box.append(text(message));
    if (action) box.append(el("div", { style: "margin-top:1rem" }, action));
    return box;
  }

  const skeleton = (rows = 4) =>
    el("div", { className: "k-skeleton" },
      Array.from({ length: rows }, (_, i) =>
        el("span", { style: `width:${[100, 82, 91, 70, 88][i % 5]}%` })));

  // ── data table (R04) ────────────────────────────────────────────────────
  /** Normalise a cell to { node, sortValue, searchText }. */
  function cell(c) {
    if (c == null) return { node: text(""), sortValue: "", searchText: "" };
    if (typeof c === "object" && !(c instanceof Node)) {
      const node = c.node != null ? c.node : text(c.text);
      const s = c.text != null ? String(c.text) : (c.node && c.node.textContent) || "";
      return { node, sortValue: c.value != null ? c.value : s, searchText: s };
    }
    if (c instanceof Node) return { node: c, sortValue: c.textContent || "", searchText: c.textContent || "" };
    return { node: text(c), sortValue: c, searchText: String(c) };
  }

  // ── CSV export (G17) ────────────────────────────────────────────────────
  // The one existing export, /api/v1/export/scans.csv, is server-side, and a
  // server cannot honour the active filter: R04 filters and sorts in the browser,
  // so those rows exist only there.
  const CSV_RISKY = /^[=+\-@\t\r]/;
  function csvCell(v) {
    const s = String(v == null ? "" : v);
    // Excel and Sheets EXECUTE a cell beginning = + - @, and quoting does not
    // stop it — the CSV parser eats the quotes before the formula parser reads
    // the text. Names arrive as free text (`clean()` only trims), which is all it
    // takes to make a spreadsheet run something on open.
    return `"${(CSV_RISKY.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
  }
  /** RFC 4180 CRLF, plus a BOM so Excel reads UTF-8 instead of mangling every
      Devanagari name and rupee sign. */
  const toCsv = (headers, rows) =>
    "\uFEFF" + [headers, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n");

  function downloadCsv(filename, csv) {
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = el("a", { href: url, download: filename });
    document.body.append(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  const collator = new Intl.Collator("en-IN", { numeric: true, sensitivity: "base" });

  /**
   * A table that cannot silently hide rows.
   *
   * @param columns  [{ label, align, num, mono, sortable, width }]
   * @param rows     array of cell arrays. A cell may be a string, a Node, or
   *                 { text, node, value } — `value` drives sorting when the
   *                 display text would sort wrongly (dates, money, status).
   * @param opts.pageSize   rows per page; 0 disables paging
   * @param opts.searchable adds a filter box
   * @param opts.total      the TRUE row count when the caller has already been
   *                        limited server-side. If it exceeds rows.length the
   *                        table says so, loudly, instead of pretending.
   * @param opts.empty      { title, message, action } when there is nothing
   * @param opts.caption    accessible description of what the table holds
   */
  function dataTable(columns, rows, opts = {}) {
    const {
      pageSize = 25, searchable = rows.length > 10, total = null,
      empty = {}, caption = null, zebra = false,
    } = opts;

    const host = el("div", { className: "k-table k-stack" });
    const live = el("div", { className: "k-sr" });
    attrs(live, { role: "status", "aria-live": "polite" });

    const normalised = rows.map((r) => r.map(cell));
    // Normalised row -> its ORIGINAL index. Filtering and sorting reorder the
    // rows, so the position on the page says nothing about which record it is.
    const indexOfRow = new Map(normalised.map((n, i) => [n, i]));
    let filtered = normalised;
    let page = 0;
    let sortCol = null;
    let sortDir = 1;

    // --- tools row
    const tools = el("div", { className: "k-table-tools" });
    const count = el("span", { className: "k-count" });
    let search = null;
    if (searchable) {
      search = el("input", { type: "search", placeholder: "Filter…" });
      search.setAttribute("aria-label", "Filter rows");
      search.oninput = () => { page = 0; apply(); };
      tools.append(search);
    }
    // R06 — the density control is OPT-IN (`density: true`).
    //
    // It was default-on, which read fine on a single-table screen and badly on
    // the customer page (I25), where three tables meant three identical
    // controls all setting the same global attribute. It belongs on the long
    // list screens it was built for — inventory, audit, the invoice and payment
    // lists — not on every sub-table of a detail page.
    if (opts.density === true) tools.append(densityControl());

    // G17 — opt-in, like the density control and for the same measured reason:
    // default-on put three identical controls on one screen (I25).
    let exportBtn = null;
    if (opts.exportName) {
      exportBtn = el("button", { type: "button", className: "btn ghost small", textContent: "Export CSV" });
      exportBtn.onclick = () => {
        // `filtered`, not the page: the page is a display detail.
        downloadCsv(
          `${opts.exportName}-${new Date().toISOString().slice(0, 10)}.csv`,
          toCsv(columns.map((c) => c.label), filtered.map((r) => r.map((c) => c.searchText))),
        );
      };
      tools.append(exportBtn);
    }
    tools.append(count);
    if (searchable || total != null || opts.density === true || exportBtn) host.append(tools);

    const scroll = el("div", { className: "k-table-scroll" });
    const table = el("table");
    if (caption) {
      const cap = el("caption", { className: "k-sr", textContent: caption });
      table.append(cap);
    }
    const thead = el("thead");
    const headRow = el("tr");
    columns.forEach((c, i) => {
      const th = el("th", { className: [c.num || c.align === "right" ? "num" : "", c.sortable !== false ? "k-sortable" : ""].filter(Boolean).join(" ") });
      if (c.width) th.style.width = c.width;
      if (c.sortable === false) {
        th.append(text(c.label));
      } else {
        const b = el("button", { type: "button", textContent: c.label });
        b.onclick = () => {
          if (sortCol === i) sortDir = -sortDir;
          else { sortCol = i; sortDir = 1; }
          page = 0;
          apply();
        };
        th.append(b);
      }
      headRow.append(th);
    });
    thead.append(headRow);
    const tbody = el("tbody");
    table.append(thead, tbody);
    scroll.append(table);
    host.append(scroll);

    // --- pager
    const pager = el("div", { className: "k-pager" });
    const info = el("span", { className: "k-page-info" });
    const prev = el("button", { type: "button", className: "btn ghost small", textContent: "← Previous" });
    const next = el("button", { type: "button", className: "btn ghost small", textContent: "Next →" });
    prev.onclick = () => { if (page > 0) { page--; apply(); } };
    next.onclick = () => { if ((page + 1) * pageSize < filtered.length) { page++; apply(); } };
    pager.append(prev, next, info);

    function apply() {
      const q = search ? search.value.trim().toLowerCase() : "";
      filtered = q
        ? normalised.filter((r) => r.some((c) => c.searchText.toLowerCase().includes(q)))
        : normalised;

      if (sortCol != null) {
        filtered = filtered.slice().sort((a, b) => {
          const x = a[sortCol] ? a[sortCol].sortValue : "";
          const y = b[sortCol] ? b[sortCol].sortValue : "";
          if (typeof x === "number" && typeof y === "number") return (x - y) * sortDir;
          return collator.compare(String(x), String(y)) * sortDir;
        });
      }
      headRow.querySelectorAll("th").forEach((th, i) =>
        attrs(th, { "aria-sort": sortCol === i ? (sortDir === 1 ? "ascending" : "descending") : null }));

      const paged = pageSize > 0 ? filtered.slice(page * pageSize, (page + 1) * pageSize) : filtered;

      tbody.innerHTML = "";
      for (const [ri, r] of paged.entries()) {
        const tr = el("tr");
        // I28 — a stable handle so a search result can land on this row.
        // `rowKeys` is a parallel array rather than a callback: the callback
        // would be handed the mapped cell array and a PAGE index, neither of
        // which identifies a record once a filter or a sort has moved it.
        // tabindex -1 keeps the row out of the tab order but lets focus() reach
        // it, which is what a screen reader follows.
        if (opts.rowKeys) {
          const k = opts.rowKeys[indexOfRow.get(r)];
          if (k) { tr.dataset.key = String(k); tr.tabIndex = -1; }
        }
        if (zebra && ri % 2) tr.style.background = "var(--cream-muted)";
        r.forEach((c, i) => {
          const col = columns[i] || {};
          const td = el("td", { className: [col.num || col.align === "right" ? "num" : "", col.mono ? "mono" : ""].filter(Boolean).join(" ") });
          // R06 — the column name travels with the cell so the card-stack
          // layout below 40rem can label it. A stacked row with no labels is
          // just a column of unexplained values.
          if (col.label) td.setAttribute("data-label", col.label);
          td.append(c.node);
          tr.append(td);
        });
        tbody.append(tr);
      }

      // --- the count. This is the whole point of the component.
      const shown = paged.length;
      const of = filtered.length;
      let msg;
      if (!normalised.length) msg = "No rows";
      else if (q) msg = `${of} of ${normalised.length} match "${search.value.trim()}"`;
      else msg = pageSize > 0 && of > pageSize
        ? `Showing ${page * pageSize + 1}–${page * pageSize + shown} of ${of}`
        : `${of} row${of === 1 ? "" : "s"}`;

      // A server-side cap is never left implicit.
      const capped = total != null && total > normalised.length;
      if (capped) msg += ` · ${total - normalised.length} more not loaded`;
      count.className = `k-count${capped ? " k-capped" : ""}`;
      count.textContent = msg;
      // The export holds only rows the browser has. When the server capped the
      // load the button says so, rather than handing over a file quietly short.
      if (exportBtn) {
        exportBtn.title = capped
          ? `Exports the ${filtered.length} row(s) shown. ${total - normalised.length} more were not loaded and will not be in the file.`
          : `Exports the ${filtered.length} row(s) shown, with the current filter and sort applied.`;
      }
      live.textContent = msg;

      const pages = pageSize > 0 ? Math.ceil(filtered.length / pageSize) : 1;
      pager.style.display = pages > 1 ? "" : "none";
      prev.disabled = page === 0;
      next.disabled = page >= pages - 1;
      info.textContent = `Page ${page + 1} of ${pages}`;

      emptyBox.style.display = filtered.length ? "none" : "";
      scroll.style.display = filtered.length ? "" : "none";
    }

    const emptyBox = emptyState({
      title: empty.title || "Nothing to show",
      message: empty.message || (searchable ? "No row matches this filter." : ""),
      action: empty.action,
    });
    host.append(emptyBox, pager, live);
    apply();

    host.refresh = apply;
    return host;
  }

  /**
   * Legacy shape: table(["A","B"], [[cell, cell]]) → element.
   * The three portals each have a helper with roughly this signature, so this
   * exists to make adoption a rename rather than a rewrite. It routes into
   * dataTable, which means even an untouched call site gets the row count.
   */
  const table = (headers, rows, opts) =>
    dataTable(
      headers.map((h) => (typeof h === "string" ? { label: h } : { label: h.label, num: h.num })),
      rows,
      opts,
    );

  // ── tablist (R05) ───────────────────────────────────────────────────────
  /**
   * Upgrade an already-built strip of tab buttons into a real tablist.
   *
   * Two things this fixes that `aria-selected` alone does not:
   *
   *   • ROVING TABINDEX. Without it, a keyboard user presses Tab once per tab
   *     just to get past the navigation — eight presses on the grower portal
   *     before reaching any content. With it the strip is ONE tab stop and the
   *     arrows move between tabs, which is what the WAI-ARIA pattern specifies
   *     and what screen-reader users expect.
   *
   *   • FOCUS FOLLOWS ACTIVATION. Selecting a tab rebuilds the panel, and
   *     without moving focus the user is left on a button whose content has
   *     changed underneath them, with no announcement. Focus goes to the panel,
   *     which is labelled by the tab that opened it.
   *
   * @param nav    the element containing the tab buttons
   * @param panel  the element the tabs swap content into
   * @param onPick optional callback(index, button) after activation
   */
  function wireTablist(nav, panel, onPick) {
    const tabs = [...nav.querySelectorAll("button")];
    if (!tabs.length) return;
    attrs(nav, { role: "tablist" });
    if (panel) attrs(panel, { role: "tabpanel", tabindex: "-1" });

    const select = (i, { focusPanel = true } = {}) => {
      tabs.forEach((t, j) => {
        const on = j === i;
        attrs(t, { role: "tab", "aria-selected": String(on), tabindex: on ? "0" : "-1" });
      });
      if (panel && tabs[i]) {
        if (!tabs[i].id) tabs[i].id = `k-tab-${i}-${Math.random().toString(36).slice(2, 7)}`;
        attrs(panel, { "aria-labelledby": tabs[i].id });
        // Focus AFTER the caller has rebuilt the panel, not before.
        // preventScroll because focusing a block-level panel scrolls it to the
        // top of the viewport, which threw the header off screen on every tab
        // change. Focus still moves for assistive tech; the page just does not
        // jump under a mouse user who can already see the panel.
        if (focusPanel) setTimeout(() => panel.focus({ preventScroll: true }), 0);
      }
      if (onPick) onPick(i, tabs[i]);
    };

    tabs.forEach((t, i) => {
      attrs(t, { role: "tab", "aria-selected": String(t.getAttribute("aria-selected") === "true"), tabindex: "-1" });
      t.addEventListener("keydown", (e) => {
        const last = tabs.length - 1;
        let next = null;
        if (e.key === "ArrowRight" || e.key === "ArrowDown") next = i === last ? 0 : i + 1;
        else if (e.key === "ArrowLeft" || e.key === "ArrowUp") next = i === 0 ? last : i - 1;
        else if (e.key === "Home") next = 0;
        else if (e.key === "End") next = last;
        if (next == null) return;
        e.preventDefault();
        tabs[next].focus();
        tabs[next].click();
      });
    });

    const current = Math.max(0, tabs.findIndex((t) => t.getAttribute("aria-selected") === "true"));
    select(current, { focusPanel: false });
    return { select, tabs };
  }

  // ── density (R06) ───────────────────────────────────────────────────────
  /**
   * Comfortable or compact rows, set on <html> so every table follows at once
   * and the choice survives a re-render. Persisted per portal origin — someone
   * who works all day in the inventory list should not have to re-pick it.
   */
  const DENSITY_KEY = "ui.density";

  function applyDensity(mode) {
    const value = mode === "compact" ? "compact" : "comfortable";
    document.documentElement.setAttribute("data-density", value);
    try { localStorage.setItem(DENSITY_KEY, value); } catch { /* private mode */ }
    return value;
  }

  function currentDensity() {
    try { return localStorage.getItem(DENSITY_KEY) === "compact" ? "compact" : "comfortable"; }
    catch { return "comfortable"; }
  }

  /** A two-button segmented control. Lives in the table tools row. */
  function densityControl() {
    const box = el("div", { className: "k-density" });
    box.setAttribute("role", "group");
    box.setAttribute("aria-label", "Row density");
    const buttons = [["comfortable", "Comfortable"], ["compact", "Compact"]].map(([value, label]) => {
      const b = el("button", { type: "button", textContent: label });
      b.setAttribute("aria-pressed", String(currentDensity() === value));
      b.onclick = () => {
        applyDensity(value);
        [...box.children].forEach((c) => c.setAttribute("aria-pressed", String(c === b)));
      };
      box.append(b);
      return b;
    });
    return box;
  }

  // ── hash router (R09) ───────────────────────────────────────────────────
  /**
   * The URL becomes the state.
   *
   * Before this, every portal kept "which tab is showing" in a JS variable, so
   * nobody could bookmark the audit trail, send a colleague a link to an
   * invoice, or press Back. Three separate portals, one missing feature.
   *
   * Deliberately hash-based rather than History API paths: these are static
   * files served by three different servers (Express twice, a hand-rolled
   * node:http router once), and path routing would need every one of them to
   * rewrite unknown paths to index.html. A hash costs nothing and never reaches
   * the server — which also means a deep link cannot leak a record id into a
   * server access log.
   *
   * `#/invoices` -> { view: "invoices", id: null }
   * `#/people/abc-123` -> { view: "people", id: "abc-123" }
   *
   * The click handlers call go(); ONLY the router opens anything. Keeping that
   * one-way avoids the classic double-render where a click renders and then the
   * hashchange renders again.
   */
  function router(onRoute) {
    const parse = () => {
      const parts = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);
      let decoded;
      try { decoded = parts.map(decodeURIComponent); } catch { decoded = parts; }
      return { view: decoded[0] || null, id: decoded[1] || null, parts: decoded };
    };

    const go = (path, { replace = false } = {}) => {
      const target = "#/" + String(path).replace(/^#?\/?/, "");
      if (location.hash === target) { onRoute(parse()); return; }
      if (replace) {
        history.replaceState(null, "", target);
        onRoute(parse());
      } else {
        location.hash = target;   // fires hashchange, which routes
      }
    };

    window.addEventListener("hashchange", () => onRoute(parse()));
    return { parse, go, start: () => onRoute(parse()) };
  }

  // ── lazy palette (I28) ──────────────────────────────────
  // A few kB most page loads never use, and carrying it put the grower portal
  // over its wire budget. The shortcut registers here; the code is fetched the
  // first time somebody reaches for it. A same-origin <script> is CSP-clean.
  function lazyPalette(src, cfg) {
    let instance = null;
    let loading = null;
    const boot = async () => {
      if (!instance) {
        if (!global.UI.palette) {
          loading = loading || new Promise((ok, no) => {
            const s = el("script", { src });
            s.onload = ok;
            s.onerror = no;
            document.head.append(s);
          });
          await loading;
        }
        instance = global.UI.palette({ ...cfg, bind: false });
      }
      instance.open();
    };
    document.addEventListener("keydown", (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); boot(); }
    });
    const b = cfg.buttonId && document.getElementById(cfg.buttonId);
    if (b) b.addEventListener("click", boot);
  }

  global.UI = {
    el, attrs, text,
    toast, modal, alert: alert_, confirm: confirm_, prompt: prompt_, KEEP_OPEN,
    notice, tag, emptyState, skeleton,
    dataTable, table, toCsv, downloadCsv,
    wireTablist, router, lazyPalette,
    applyDensity, currentDensity, densityControl,
  };
  // Restore the stored density before anything renders.
  applyDensity(currentDensity());
})(window);
