/*
 * R03 — the dialog subsystem: toasts, the modal, and the alert/confirm/prompt
 * replacements built on it. Split out of kit.js and kit.css.
 *
 * WHY IT IS SPLIT. It was 7.1 kB of kit.js and 2.9 kB of kit.css charged to
 * every portal on first load, for markup that cannot exist until somebody
 * clicks something: all fifteen call sites across the three portals are inside
 * event handlers, and none runs during render. That made it the largest thing
 * in the kit that first paint never needs.
 *
 * WHY THAT IS SAFE HERE AND WOULD NOT HAVE BEEN ANYWHERE ELSE. A dialog is the
 * one thing you cannot afford to fetch late, because the commonest reason to
 * open one is that something already went wrong. Two things answer that:
 *
 *   1. kit.js warms this file on the FIRST pointerdown or keydown, not on the
 *      first dialog. Every call site is behind a user action, so by the time
 *      anything needs a dialog the fetch has long since finished — while a
 *      session that never interacts still pays nothing.
 *   2. If it cannot be fetched at all, kit.js does not swallow the message. It
 *      falls back to an inline `role="alert"` notice for toast and alert, and
 *      to the SAFE answer for the two that ask a question: confirm resolves
 *      false and prompt resolves null, so a destructive action fails closed
 *      rather than proceeding unconfirmed.
 *
 * Neither kit.js nor any index.html references this file, so both it and
 * dialog.css are watched by name in scripts/ops/check-portal-budget.js.
 */
(function (global) {
  "use strict";

  const UI = global.UI;
  if (!UI) return;                       // kit.js defines it and loads first

  // The moved code was written against kit.js's closure. These are the same
  // functions, reached through the public object rather than re-implemented.
  const el = UI.el;
  const attrs = UI.attrs;
  const KEEP_OPEN = UI.KEEP_OPEN;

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

  // Replace the stubs kit.js installed. From here on every call goes straight
  // to the real implementation — which is also why the stubs can delegate by
  // re-reading UI[name] without recursing.
  UI.toast = toast;
  UI.modal = modal;
  UI.alert = alert_;
  UI.confirm = confirm_;
  UI.prompt = prompt_;
})(window);
