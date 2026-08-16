/*
 * I28 / G18 — the command palette, once, for any portal.
 *
 * G18 built it for the grower portal; I28 wants the same box over sales nouns.
 * Copying it would recreate the drift R01 and R02 exist to stop, so it lives here
 * and each portal supplies only its own entities: a `load()` returning
 * { kind, label, hint, terms, go }, where `terms` is matched beyond the visible
 * text (an id, a serial, a GSTIN) and `go` runs after the dialog closes.
 *
 * NOT in kit.js: the kit is at a ceiling raised twice already, and a palette is a
 * feature, not a primitive — this is the natural thing to split out. Loaded with
 * `defer`, so it costs no render-blocking request.
 */
(function (global) {
  "use strict";

  const UI = global.UI;
  if (!UI) return;                       // kit.js must load first; it always does

  /**
   * This file's own stylesheet, which used to live in kit.css.
   *
   * Resolved from currentScript.src, not a literal path: the portals load this
   * as /shared/palette.js and the R13 fixture over a relative file:// path.
   * Read during evaluation — currentScript is null once anything is async.
   *
   * The request starts at load so it overlaps the first index build; the promise
   * is what show() awaits. Opening without awaiting would paint the dialog
   * against whichever rules had arrived, and an unstyled full-screen overlay is
   * the worst possible first frame for a feature meant to appear instantly.
   * Resolves on error too: no stylesheet is bad, a ⌘K that never opens is worse.
   */
  const cssReady = new Promise((ok) => {
    const here = (document.currentScript && document.currentScript.src) || "";
    const link = UI.el("link", { rel: "stylesheet", href: here.replace(/palette\.js(\?.*)?$/, "palette.css") });
    link.onload = ok;
    link.onerror = ok;
    document.head.append(link);
  });

  /**
   * Open a view, then put the named row in front of the user. Both portals have
   * exactly one entity with a real detail route — scans here, customers in sales —
   * so for everything else this is the honest maximum. Focus moves, not just
   * colour, because focus is what a screen reader follows.
   */
  function flashRow(rootSelector, key) {
    const wanted = `${rootSelector} tr[data-key="${(global.CSS && CSS.escape) ? CSS.escape(key) : key}"]`;
    let tries = 0;
    const look = () => {
      const row = document.querySelector(wanted);
      if (row) {
        row.scrollIntoView({ block: "center", behavior: "auto" });
        row.classList.add("flash");
        row.focus({ preventScroll: true });
        setTimeout(() => row.classList.remove("flash"), 1600);
        return;
      }
      // Wait for the row rather than guess a delay; give up rather than poll on.
      if (++tries < 40) setTimeout(look, 50);
    };
    look();
  }

  function score(item, q) {
    const hay = `${item.label} ${item.hint || ""} ${item.terms || ""}`.toLowerCase();
    const i = hay.indexOf(q);
    if (i < 0) return -1;
    // Exact then prefix: a full serial wants that serial, not the twenty
    // invoices mentioning it.
    if (String(item.terms || item.label).toLowerCase() === q) return 0;
    return i === 0 ? 1 : 2 + Math.min(i, 40);
  }

  /** { load, placeholder, buttonId?, ttl? } — see the file header. */
  function palette({ load, placeholder, buttonId, ttl = 30000, bind = true }) {
    let index = null;
    let builtAt = 0;
    let open = false;

    async function data() {
      // Rebuilt at most twice a minute: opened far more often than the data
      // changes, and a round of requests per open beats being briefly stale.
      if (index && Date.now() - builtAt < ttl) return index;
      index = await load();
      builtAt = Date.now();
      return index;
    }

    async function show() {
      if (open || document.querySelector(".k-backdrop")) return;  // one dialog at a time
      open = true;
      // Before the first frame, not after it — see cssReady. Already resolved on
      // every open but the first.
      await cssReady;
      try {
        await UI.modal({
          title: "Go to",
          size: "34rem",
          actions: [],
          body: ({ close }) => {
            const wrap = UI.el("div", { className: "palette" });
            const input = UI.el("input", { type: "search", className: "palette-input", placeholder });
            input.setAttribute("aria-label", placeholder);
            const list = UI.el("ul", { className: "palette-list" });
            list.setAttribute("role", "listbox");
            const note = UI.el("p", { className: "muted small", textContent: "Loading…" });
            wrap.append(input, list, note);

            let items = [];
            let shown = [];
            let cursor = 0;

            const paint = () => {
              list.innerHTML = "";
              shown.forEach((it, i) => {
                const li = UI.el("li", { className: `palette-item${i === cursor ? " on" : ""}` });
                li.setAttribute("role", "option");
                li.setAttribute("aria-selected", String(i === cursor));
                li.append(UI.el("span", { className: "palette-kind", textContent: it.kind }));
                li.append(UI.el("span", { className: "palette-label", textContent: it.label }));
                if (it.hint) li.append(UI.el("span", { className: "palette-hint muted small", textContent: it.hint }));
                li.onclick = () => { close(null); it.go(); };
                list.append(li);
              });
              note.hidden = shown.length > 0;
            };

            const search = () => {
              const q = input.value.trim().toLowerCase();
              shown = !q ? [] : items
                .map((it) => ({ it, s: score(it, q) }))
                .filter((x) => x.s >= 0)
                .sort((a, b) => a.s - b.s)
                .slice(0, 20)
                .map((x) => x.it);
              cursor = 0;
              paint();
            };

            input.oninput = search;
            input.onkeydown = (ev) => {
              if (ev.key === "ArrowDown") { ev.preventDefault(); cursor = Math.min(cursor + 1, shown.length - 1); paint(); }
              else if (ev.key === "ArrowUp") { ev.preventDefault(); cursor = Math.max(cursor - 1, 0); paint(); }
              else if (ev.key === "Enter" && shown[cursor]) {
                ev.preventDefault();
                const chosen = shown[cursor];
                close(null);
                chosen.go();
              }
            };

            // Opens EMPTY and fills in: waiting on the data first meant ⌘K did
            // nothing while the requests ran, which reads as a broken shortcut.
            data().then((loaded) => {
              items = loaded;
              note.textContent = "Type to search. ↑ ↓ to move, Enter to open.";
              search();
            }).catch(() => {
              note.textContent = "Could not load the index. Close this and try again.";
            });

            setTimeout(() => input.focus(), 0);
            return wrap;
          },
        });
      } finally {
        open = false;
      }
    }

    // `bind: false` when UI.lazyPalette already owns the shortcut — it has to,
    // because it listens before this file exists.
    if (bind) {
      document.addEventListener("keydown", (e) => {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); show(); }
      });
      if (buttonId) {
        const b = document.getElementById(buttonId);
        if (b) b.addEventListener("click", show);
      }
    }
    return { open: show, invalidate: () => { index = null; } };
  }

  UI.palette = palette;
  UI.flashRow = flashRow;
})(window);
