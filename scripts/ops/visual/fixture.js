// R13 — builds the visual fixture and measures itself.
//
// The self-measurement is the point. The alternative was to have the CDP driver
// walk the DOM from outside, which means shipping a long selector list that
// drifts from the page it selects against. Here the element and the key it is
// recorded under are declared in the same place, so a component added to the
// gallery is measured without touching the harness.
//
// Determinism rules for anything added here:
//   • no Date, no Math.random, no toLocaleString
//   • no network, no localStorage-dependent output
//   • fixed row counts and fixed strings
// A fingerprint that moves on its own trains everyone to ignore this gate.
(function () {
  "use strict";

  const root = document.getElementById("vr-root");
  const params = new URLSearchParams(location.search);
  const portal = params.get("portal") || "portal";

  // Portal stylesheets are named inconsistently — the grower portal's is
  // styles.css and the other two are style.css. That is not worth a rename;
  // it is worth not guessing.
  const SHEETS = {
    "portal": "../../../portal/public/styles.css",
    "hr-portal": "../../../hr-portal/public/style.css",
    "sales-portal": "../../../sales-portal/public/style.css",
  };

  /** Mark an element for measurement under a stable key. */
  function vr(key, node) {
    node.setAttribute("data-vr", key);
    return node;
  }

  /**
   * `block: true` lays the children out as blocks instead of in a flex row.
   * It matters for anything sized in percentages: UI.skeleton's bars are 100%,
   * 82%, 91%… of their container, and inside a shrink-to-fit flex item that
   * container has no width, so the whole component collapses to a sliver. A
   * baseline recorded that way pins a fixture artefact rather than the component.
   */
  function section(title, nodes, { block = false } = {}) {
    const s = document.createElement("section");
    s.className = "vr-section";
    const h = document.createElement("h2");
    h.textContent = title;
    s.append(h);
    const row = document.createElement("div");
    row.className = block ? "vr-block" : "vr-row";
    for (const n of [].concat(nodes)) row.append(n);
    s.append(row);
    return s;
  }

  const el = (tag, cls, txt) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (txt != null) n.textContent = txt;
    return n;
  };

  function build() {
    // --- app chrome ---------------------------------------------------------
    // The header and tab strip every portal renders. They are here for one
    // reason: R11's headline fix is that they do NOT print, and without them in
    // the fixture that rule is guarded by nothing — the print capture would stay
    // green with the chrome-hiding block deleted. They pick up each portal's own
    // `header` and `nav.tabs` rules, so this is the real thing, not a mock.
    const chrome = document.createElement("div");
    const head = document.createElement("header");
    head.innerHTML = '<div class="wrap"><div class="brand">Dotasara Agrotech</div>'
      + '<div class="who muted">staff@dotasaraagrotech.in \u00b7 admin</div></div>';
    vr("chrome.header", head);
    const tabstrip = document.createElement("nav");
    tabstrip.className = "tabs";
    tabstrip.innerHTML = ["People", "Leave", "Audit"]
      .map((l) => `<button type="button">${l}</button>`).join("");
    vr("chrome.nav", tabstrip);
    chrome.append(head, tabstrip);
    root.append(chrome);

    // --- surfaces -----------------------------------------------------------
    const card = vr("card", el("div", "card"));
    card.append(el("h3", null, "Card surface"));
    card.append(el("p", null, "Body copy inside a card, long enough to wrap at the narrow viewport and expose a padding change."));
    root.append(section("card", card, { block: true }));

    const kpi = vr("kpi", el("div", "kpi"));
    kpi.append(el("div", null, "Scans today"));
    kpi.append(el("strong", null, "1,284"));
    root.append(section("kpi", kpi));

    // --- buttons ------------------------------------------------------------
    root.append(section("buttons", [
      vr("btn", el("button", "btn", "Primary")),
      vr("btn.ghost", el("button", "btn ghost", "Ghost")),
      vr("btn.small", el("button", "btn small", "Small")),
    ]));

    // --- form control -------------------------------------------------------
    const label = vr("label", el("label", null, "Email"));
    label.htmlFor = "vr-input";
    const input = vr("input", el("input"));
    input.id = "vr-input";
    input.type = "email";
    input.value = "staff@dotasaraagrotech.in";
    const stack = el("div");
    stack.style.cssText = "display:flex;flex-direction:column;gap:4px;min-width:240px";
    stack.append(label, input);
    root.append(section("field", stack));

    // --- kit: notice / tag --------------------------------------------------
    root.append(section("notice", [
      vr("notice", UI.notice("A plain notice.")),
      vr("notice.good", UI.notice("A good notice.", "good")),
      vr("notice.bad", UI.notice("A bad notice.", "bad")),
    ]));

    root.append(section("tag", [
      vr("tag", UI.tag("neutral")),
      vr("tag.good", UI.tag("in stock", "good")),
      vr("tag.warn", UI.tag("due", "warn")),
      vr("tag.bad", UI.tag("overdue", "bad")),
    ]));

    // --- kit: toast and modal (R03), rendered flat ---------------------------
    // These moved to dialog.css when it was split out of kit.css, and until now
    // nothing here rendered either — 2.9 kB of CSS moved with no capture able to
    // say whether it still applied. Both live in overlays the fixture cannot
    // open (a toast times out, a modal traps focus and would swallow the run),
    // so the markup is built by hand in its visible state, exactly as the
    // palette above already is.
    {
      const toasts = el("div", "k-toasts");
      for (const [key, kind, msg] of [
        ["toast", "", "Saved."],
        ["toast.good", "good", "Invoice INV-2026-27-0001 issued."],
        ["toast.bad", "bad", "Could not reach the server."],
      ]) {
        const t = vr(key, el("div", "k-toast " + kind));
        t.append(el("p", "", msg), el("button", "", "\u00d7"));
        toasts.append(t);
      }
      root.append(section("toast (R03)", toasts, { block: true }));

      const box = vr("modal", el("div", "k-modal"));
      box.append(el("h2", "", "Void this invoice?"));
      const mbody = vr("modal.body", el("div", "k-modal-body"));
      mbody.append(el("p", "", "Voiding is recorded on the register and cannot be undone."));
      const acts = vr("modal.actions", el("div", "k-modal-actions"));
      acts.append(el("button", "btn ghost", "Cancel"), el("button", "btn danger", "Void"));
      box.append(mbody, acts);
      // The backdrop is position:fixed and would cover every other capture, so
      // only the dialog itself is rendered — it is where all the type, spacing
      // and border rules live anyway.
      root.append(section("modal (R03)", box, { block: true }));
    }

    // --- kit: empty state and skeleton -------------------------------------
    root.append(section("emptyState", vr("empty", UI.emptyState({
      title: "No scans yet",
      message: "Scans appear here once a device uploads.",
      action: el("button", "btn", "Add a device"),
    })), { block: true }));

    // Inside a card, because that is where the portals show one. On the bare
    // page background the shimmer gradient (--cream-muted -> --beige-alt) is
    // within about 1% lightness of --beige and effectively invisible; measuring
    // it there would describe a situation the product does not have.
    const skelCard = el("div", "card");
    const skel = vr("skeleton", UI.skeleton(4));
    skelCard.append(skel);
    // The shimmer is declared on `.k-skeleton span`, not on the container, so a
    // bar has to be measured directly. Measuring only the container was the first
    // version of this and it recorded animationName: none whatever the CSS said —
    // deleting the reduced-motion block passed the gate. A bar is the only place
    // that contract, and the gradient itself, are visible.
    const bar = skel.querySelector("span");
    if (bar) bar.setAttribute("data-vr", "skeleton.bar1");
    root.append(section("skeleton", skelCard, { block: true }));

    // --- HR's org chart (J19) -----------------------------------------------
    // Only for the portal that owns it: rendering it against the grower or sales
    // stylesheet would measure unstyled boxes and call it a baseline. The branch
    // below is built COLLAPSED on purpose — the print rule that re-opens a
    // collapsed branch is the one whose failure is silent and serious, because a
    // printed chart that quietly drops staff still looks complete.
    if (portal === "hr-portal") {
      const chart = el("div", "card org-chart");
      const rootUl = el("ul", "org-root");
      const li = el("li", "org-li");
      const box = vr("org.node", el("div", "org-node"));
      const head = el("div", "org-head");
      const toggle = vr("org.toggle", el("button", "org-toggle", "+"));
      toggle.type = "button";
      toggle.setAttribute("aria-expanded", "false");
      head.append(toggle, el("span", null, "Asha Verma"), el("span", "mono small muted", "E001"));
      box.append(head, el("div", "org-meta small muted", "Managing Director \u00b7 Ops"),
        el("span", "tag org-count", "2 direct \u00b7 5 in total"));
      li.append(box);
      const kids = vr("org.children", el("ul", "org-children"));
      kids.hidden = true; // collapsed
      for (const [n, c] of [["Rohit Sharma", "E002"], ["Neha Gupta", "E003"]]) {
        const kli = el("li", "org-li");
        const kbox = el("div", "org-node");
        const khead = el("div", "org-head");
        khead.append(el("span", "org-toggle org-toggle-empty"), el("span", null, n),
          el("span", "mono small muted", c));
        kbox.append(khead);
        kli.append(kbox);
        kids.append(kli);
      }
      li.append(kids);
      rootUl.append(li);
      chart.append(rootUl);
      root.append(section("orgChart (J19)", chart, { block: true }));
    }

    // --- the command palette (G18, shared by I28) ----------------------------
    // Both portals that have one, now that the styling is shared: I28 moved the
    // palette into shared/ui and its CSS into kit.css, and leaving the fixture on
    // one portal would have left the other's rendering unguarded. The palette lives
    // in a modal the fixture cannot open, so its inner markup is rendered flat:
    // what needs guarding is the selected-row highlight, a token tint that would
    // vanish silently if that token moved.
    if (portal === "portal" || portal === "sales-portal") {
      const pal = el("div", "card palette");
      const inp = vr("palette.input", el("input", "palette-input"));
      inp.type = "search";
      inp.value = "PHX-0001";
      const ul = el("ul", "palette-list");
      const on = vr("palette.item.on", el("li", "palette-item on"));
      on.append(el("span", "palette-kind", "device"), el("span", "palette-label", "PHX-0001"),
        el("span", "palette-hint muted small", "14 scan(s)"));
      const off = vr("palette.item", el("li", "palette-item"));
      off.append(el("span", "palette-kind", "scan"), el("span", "palette-label", "wheat \u00b7 north plot"),
        el("span", "palette-hint muted small", "12 Aug"));
      ul.append(on, off);
      pal.append(inp, ul);
      root.append(section("commandPalette (G18)", pal, { block: true }));
    }

    // --- the sales portal's bulk action bar (I29) ----------------------------
    // It only exists while something is selected, so the fixture renders it in
    // its visible state: the thing worth guarding is that it reads as a distinct
    // surface above the list rather than as another row of the table.
    if (portal === "sales-portal") {
      const bar = vr("bulkbar", el("div", "bulkbar"));
      bar.append(el("span", "small", "2 selected"));
      bar.append(el("button", "btn ghost small", "Select all 24"));
      bar.append(el("button", "btn small", "Dispatch"));
      root.append(section("bulkActions (I29)", bar, { block: true }));
    }

    // --- the sales portal's serial timeline (I27) ----------------------------
    // Sales-only, like the org chart is HR-only. The three step states are the
    // whole visual grammar — a done step, the one it has reached, and one still
    // ahead — and each is a different token, so a palette change that flattened
    // them would show up here as three identical dots.
    if (portal === "sales-portal") {
      const card = el("div", "card");
      const ol = el("ol", "timeline");
      [["In stock", "done"], ["Allocated", "done"], ["Dispatched", "now"], ["Delivered", "future"]]
        .forEach(([label, state]) => {
          const li = el("li", `timeline-step ${state}`);
          // The DOT is where the three states differ — background, border and the
          // tint ring on the current one. Measuring the <li> recorded the same
          // inherited black three times and would have guarded nothing.
          li.append(vr(`timeline.${state}.dot`, el("span", "timeline-dot")));
          const body = el("div", "timeline-body");
          body.append(vr(`timeline.${state}.label`, el("div", "timeline-label", label)));
          body.append(el("div", "muted small", "15/08/2026, 15:08 · staff@dotasaraagrotech.in"));
          li.append(body);
          ol.append(li);
        });
      card.append(ol);
      root.append(section("serialTimeline (I27)", card, { block: true }));
    }

    // --- kit: density control ----------------------------------------------
    root.append(section("densityControl", vr("density", UI.densityControl())));

    // --- kit: data table ----------------------------------------------------
    // `total` above the row count exercises the capped-count path (R04), which is
    // the state that used to be a silent slice(0, 200).
    const rows = [
      // A cell that Excel and Sheets would EXECUTE on open. It is here so the CSV
      // export's injection guard is exercised by CI rather than by hand.
      ["PHX-0000", '=HYPERLINK("http://evil.example","x")', "in stock", "1"],
      ["PHX-0001", "Kangra FPO", "in stock", "14"],
      ["PHX-0002", "Solan Growers", "allocated", "9"],
      ["PHX-0003", "Mandi Collective", "dispatched", "31"],
      ["PHX-0004", "Una Farms", "delivered", "7"],
      ["PHX-0005", "Bilaspur Co-op", "warranty", "22"],
    ];
    // UI.table, not UI.dataTable — the wrapper is what all three portals call,
    // and it is the thing that turns a string column into { label }. Calling
    // dataTable directly with bare strings (the first version of this fixture)
    // renders the mobile card-stack with no column labels but still reserves the
    // 8.5rem label gutter, so a third of a 390px screen goes to blank space.
    // The fixture has to exercise the path the portals take, not a path nothing
    // uses.
    const table = UI.table(
      ["Serial", "Customer", "Status", "Scans"],
      rows,
      { pageSize: 5, searchable: false, total: 247, zebra: true, exportName: "fixture" },
    );
    root.append(section("dataTable", vr("table", table), { block: true }));

    // The capped count is rendered inside the table; measure it by class so a
    // change in its colour (it warns in --status-warn-ink) is caught.
    const capped = table.querySelector(".k-count");
    if (capped) capped.setAttribute("data-vr", "table.count");

    // One header and two body cells, because the card-stack breakpoint changes
    // all three: below 40rem the thead is removed from the flow and each td
    // grows a ::before carrying its column name.
    const th = table.querySelector("thead th");
    if (th) th.setAttribute("data-vr", "table.th1");
    const tds = table.querySelectorAll("tbody tr:first-child td");
    if (tds[0]) tds[0].setAttribute("data-vr", "table.td1");
    if (tds[2]) tds[2].setAttribute("data-vr", "table.td3");
  }

  // G17 — press the export button and keep what came out. The Blob is intercepted
  // rather than downloaded, so nothing touches the filesystem.
  let csvSample = "(not captured)";
  function captureCsv() {
    const btn = [...document.querySelectorAll(".k-table-tools button")]
      .find((b) => b.textContent === "Export CSV");
    if (!btn) { csvSample = "(no export button)"; return; }
    const origUrl = URL.createObjectURL;
    const origClick = HTMLAnchorElement.prototype.click;
    let blob = null;
    URL.createObjectURL = (b) => { blob = b; return origUrl.call(URL, b); };
    HTMLAnchorElement.prototype.click = function () { /* never actually download */ };
    try { btn.click(); } finally {
      URL.createObjectURL = origUrl;
      HTMLAnchorElement.prototype.click = origClick;
    }
    if (!blob) { csvSample = "(no blob)"; return; }
    return blob.text().then((txt) => { csvSample = txt.split("\r\n")[1] || "(no data row)"; });
  }

  /**
   * The font-weight DECLARATIONS that apply to this element, as written.
   *
   * Not the computed value, and that is the whole point. Chromium's computed
   * weight is not reproducible across environments here: `button.btn` in the HR
   * and sales stylesheets is `font: inherit`, which must resolve to the body's
   * 300, and from one commit and one pinned image digest it computed 300 on the
   * CI runner and 400 in the same container on a laptop. The field was dropped
   * from this fingerprint once already for firing at random, re-added guarded by
   * "does a rule set it", and failed again the same way — because that guard
   * asks whether a declaration exists and then still reads the number Chromium
   * resolved for it.
   *
   * Reading the STYLESHEET instead removes Chromium's resolution from the
   * comparison entirely. Every value here is a string a human typed, so two
   * machines cannot disagree about it, and the signal survives: editing a
   * declaration changes the text, adding one where there was none moves
   * "inherit" to a value, and a heading turning bold fails the gate. What it
   * deliberately cannot see is a token changing underneath `var(--weight-ui)` —
   * bodyFont still carries the computed weight for the document, and R01's token
   * gate re-measures the tokens themselves.
   *
   * Cheap per element: five stylesheets, a few hundred rules.
   */
  function declaredWeight(node) {
    const found = [];
    if (node.style && node.style.fontWeight) found.push(node.style.fontWeight);
    const scan = (rules) => {
      for (let i = 0; i < rules.length; i++) {
        const rule = rules[i];
        // `&& .length` is load-bearing. A plain CSSStyleRule exposes an EMPTY
        // CSSRuleList, not undefined, and an empty list is truthy — so a bare
        // `if (rule.cssRules)` treats every ordinary rule as a container,
        // recurses into nothing and never tests it. That version reported zero
        // font-weight declarations across all five stylesheets, which is what
        // made the whole field read "inherit" everywhere.
        if (rule.cssRules && rule.cssRules.length) {
          const q = rule.media ? rule.media.mediaText : rule.conditionText;
          if (q && !matchMedia(q).matches) continue;
          scan(rule.cssRules);
          continue;
        }
        if (!rule.style || !rule.selectorText) continue;
        // cssText, not getPropertyValue: the portals write
        // `font-weight: var(--weight-ui)`, and for a value that references a
        // custom property Chromium returns "" from the longhand getter. Reading
        // the serialised text also catches the `font:` shorthand, which is how
        // .k-toast button sets its weight.
        const m = /font-weight:\s*([^;}]+)/.exec(rule.cssText);
        if (!m) continue;
        // A selector this element cannot match now (:hover) is simply false; an
        // unsupported one throws and is skipped rather than failing the capture.
        try { if (node.matches(rule.selectorText)) found.push(m[1].trim()); } catch { /* skip */ }
      }
    };
    for (const sheet of document.styleSheets) {
      // Same-origin only. Everything here is local, but a sheet that refuses
      // .cssRules must not take the capture down with it.
      let rules = null;
      try { rules = sheet.cssRules; } catch { continue; }
      if (rules) scan(rules);
    }
    // Document order, every match, so a new rule anywhere in the cascade shows
    // up even when it loses to one already there.
    return found.length ? found.join(" | ") : "inherit";
  }

  /** Everything worth diffing about one element. */
  function measure(node) {
    const r = node.getBoundingClientRect();
    const cs = getComputedStyle(node);
    const round = (n) => Math.round(n * 100) / 100;
    const before = getComputedStyle(node, "::before");
    return {
      box: [round(r.x), round(r.y), round(r.width), round(r.height)],
      color: cs.color,
      background: cs.backgroundColor,
      // The skeleton's shimmer and any future tinted surface are background
      // IMAGES, so backgroundColor reports `rgba(0, 0, 0, 0)` for them and a
      // token change underneath would have been invisible to this fingerprint.
      backgroundImage: cs.backgroundImage,
      // The mobile card-stack puts the column name in a ::before. Losing those
      // labels is a silent regression the box geometry cannot show, because the
      // empty label still occupies its 8.5rem track.
      beforeContent: before.content,
      border: `${cs.borderTopWidth} ${cs.borderTopStyle} ${cs.borderTopColor}`,
      borderLeftColor: cs.borderLeftColor,
      radius: cs.borderTopLeftRadius,
      // Size and line-height. Weight is recorded separately and read from the
      // stylesheet — see declaredWeight for why the computed value cannot be
      // trusted here.
      font: `${cs.fontSize}/${cs.lineHeight}`,
      // The weight signal this fingerprint used to lack, read from the
      // stylesheet rather than from Chromium — see declaredWeight.
      fontWeight: declaredWeight(node),
      display: cs.display,
      // Pins the reduced-motion contract: with prefers-reduced-motion emulated
      // (as the harness does), kit.css sets this to none. If that media block
      // were removed, this would read k-shimmer and the gate would fire.
      animation: cs.animationName,
      // A zero-area or hidden element that used to be visible is the loudest
      // possible layout regression, so it is recorded explicitly rather than
      // inferred from the box.
      visible: cs.visibility !== "hidden" && cs.display !== "none" && r.width > 0 && r.height > 0,
    };
  }

  function fingerprint() {
    const nodes = {};
    for (const node of document.querySelectorAll("[data-vr]")) {
      nodes[node.getAttribute("data-vr")] = measure(node);
    }
    const doc = document.documentElement;
    return {
      portal,
      // Echoed back so the harness can prove this fingerprint belongs to the
      // navigation it just made. See the note on staleness in loadPortalSheet.
      nonce: params.get("n") || "",
      viewport: { width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio },
      dark: matchMedia("(prefers-color-scheme: dark)").matches,
      reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches,
      // Horizontal overflow is the defect R06 was sized against (245px of it on
      // mobile). It is a document-level fact, so it is recorded once.
      overflow: {
        scrollWidth: doc.scrollWidth,
        clientWidth: doc.clientWidth,
        overflowing: doc.scrollWidth > doc.clientWidth,
      },
      surface: getComputedStyle(document.body).backgroundColor,
      // G17 — the first data row of the real export. Pins the escaping and the
      // injection guard: drop the guard and this line loses its leading
      // apostrophe, which is a one-line, obvious diff in the baseline.
      csvFirstRow: csvSample,
      // Body typography as a document-level fact, because the per-element `font`
      // below cannot be trusted to carry it. Under the pinned Chromium 124 a plain
      // <div> reports font-weight 400 while its <section> parent reports the
      // inherited 300, with no rule anywhere setting 400 — confirmed by walking the
      // ancestor chain and by matching every rule in every sheet, media blocks
      // included, and it survives a forced style+layout flush. The portals
      // themselves compute 300 correctly in a real browser, so this is how the
      // fixture reports it, not what the product does. Recording body here means a
      // genuine weight regression still fails the gate.
      bodyFont: (() => {
        const cs = getComputedStyle(document.body);
        return `${cs.fontSize}/${cs.lineHeight} ${cs.fontWeight} ${cs.fontFamily.split(",")[0]}`;
      })(),
      nodes,
    };
  }

  // The portal stylesheet is injected rather than hard-coded so one fixture file
  // serves all three. The load must be awaited: measuring before it applies
  // would record the unstyled layout and bake that into the baseline.
  function loadPortalSheet() {
    return new Promise((resolve, reject) => {
      const href = SHEETS[portal];
      if (!href) return reject(new Error(`unknown portal: ${portal}`));
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = href;
      link.onload = resolve;
      link.onerror = () => reject(new Error(`could not load ${href}`));
      // Inserted BEFORE the print stylesheet, not appended. The portals load
      // print.css last so its equal-specificity rules win; appending the portal
      // sheet to the end of head would put it after print.css and invert that,
      // which quietly made the print capture unable to see the body background
      // rule at all.
      const printLink = document.getElementById("vr-print");
      if (printLink) document.head.insertBefore(link, printLink);
      else document.head.append(link);
    });
  }

  /**
   * Wait until the injected sheet has actually TAKEN EFFECT, not merely loaded.
   *
   * `link.onload` was not enough, and the baseline it produced was wrong in a way
   * that looked plausible: every portal recorded `body` at font-weight 400 when
   * all three stylesheets set 300. Literal declarations from the sheet (line-height
   * 1.6 -> 25.6px) had applied while `font-weight: var(--weight-body)` had not, so
   * the numbers looked styled and were not. A fresh page in the same pinned image
   * computes 300 every time; only the harness, which drives 18 captures through one
   * reused page, saw 400 — and CI disagreed with the committed baseline on exactly
   * one capture, which is what exposed it.
   *
   * So readiness is now defined as the observable the fixture actually depends on:
   * body's computed weight equals the token the portal stylesheets set it from.
   * If that never happens, this fails loudly rather than recording 400 forever.
   */
  function sheetApplied() {
    const want = getComputedStyle(document.documentElement)
      .getPropertyValue("--weight-body").trim();
    return new Promise((resolve, reject) => {
      let tries = 0;
      const check = () => {
        const got = getComputedStyle(document.body).fontWeight;
        if (want && got === want) return resolve();
        if (++tries > 120) {
          return reject(new Error(
            `portal stylesheet never took effect: body font-weight ${got}, --weight-body ${want || "(unset)"}`,
          ));
        }
        requestAnimationFrame(check);
      };
      check();
    });
  }

  loadPortalSheet()
    .then(sheetApplied)
    .then(() => {
      build();
      // Two frames: one for the appended DOM to lay out, one for fonts and the
      // kit's own density attribute to settle before anything is measured.
      return new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)));
    })
    .then(captureCsv)
    .then(() => {
      // Force a synchronous style and layout flush before reading anything.
      // Without it Chromium hands back computed values from a partially recalced
      // tree: `.card` reported font-weight 400 under a parent that reported 300,
      // with no rule anywhere setting 400 — verified by walking the ancestor chain
      // and by matching every stylesheet rule against the element. Reading
      // offsetHeight forces the recalc that makes the tree self-consistent.
      void document.documentElement.offsetHeight;
      document.getElementById("vr-fingerprint").textContent = JSON.stringify(fingerprint());
      document.documentElement.setAttribute("data-vr-ready", "1");
    })
    .catch((e) => {
      document.getElementById("vr-fingerprint").textContent = JSON.stringify({ error: e.message });
      document.documentElement.setAttribute("data-vr-ready", "error");
    });
})();
