/* I30 — document theming: logo, signature, signatory, per-document footer notes.
 *
 * WHY ITS OWN FILE. `staff:manage` only, opened when somebody sets the company
 * up and then approximately never, so it passes the budget script's split test
 * rather than gaming the first-load number. Watched by name in LAZY_BUDGETS: a
 * file in no index.html is invisible to that walk.
 *
 * WHAT "PREVIEWED LIVE" MEANS HERE. Every response carries `X-Frame-Options:
 * DENY` and `frame-ancestors 'none'`, so this page cannot frame a rendered PDF,
 * and neither is worth weakening for a settings screen. Two honest halves
 * instead: the picked image drawn at the size it will really print (doc.fit()'s
 * rule on the dimensions the server measured), and the real press output one
 * click away as a STAMPED specimen — nothing here re-implements the typesetter
 * and then disagrees with it.
 */
/* global api, el, can */
(function (global) {
  "use strict";

  // Must match doc.fit() in shared/pdf/doc.js: fit inside the box, never scale
  // up. The boxes are the caps the two letterheads apply.
  const BOXES = { logo: { w: 120, h: 40, where: "letterhead" }, signature: { w: 202, h: 30, where: "signature panel" } };
  const fit = (w, h, box) => {
    const k = Math.min(1, Math.min(box.w / w, box.h / h));
    return { w: w * k, h: h * k };
  };
  const mm = (pt) => (pt * 25.4 / 72).toFixed(0);

  let state = { theme: null, limits: null };

  // Three shapes repeat throughout this screen; naming them costs less than
  // spelling them out, and this file is measured against a budget.
  const p = (text, cls) => el("p", { className: cls || "muted", textContent: text });
  const refresh = async () => { state.theme = (await api("GET", "/api/v1/doc-theme")).theme; };

  const readFile = (file) => new Promise((ok, no) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result));
    r.onerror = () => no(new Error("That file could not be read."));
    r.readAsDataURL(file);
  });

  /** The image at its true printed size, plus what that means in millimetres. */
  function previewBox(slot, dataUrl, w, h) {
    const box = BOXES[slot];
    const f = fit(w, h, box);
    const wrap = el("div");
    // Set here, not in style.css, which every role pays for on first load. No
    // token is redeclared — the chequer indicates transparency, not a surface.
    const sq = "linear-gradient(45deg,#0000001a 25%,#0000 25%,#0000 75%,#0000001a 75%)";
    wrap.style.cssText = "padding:8px;display:inline-block;border:1px solid var(--k-rule);border-radius:4px;"
      + `background-image:${sq},${sq};background-size:16px 16px;background-position:0 0,8px 8px`;
    // 1pt = 1/72in, CSS px = 1/96in: at 96/72 the on-screen size is honest at
    // 100% zoom rather than merely proportional.
    const img = el("img", { src: dataUrl, alt: `${slot} preview` });
    img.style.cssText = `display:block;width:${(f.w * 96 / 72).toFixed(1)}px;height:${(f.h * 96 / 72).toFixed(1)}px`;
    wrap.append(img);
    wrap.append(p(`${w}×${h}px source · prints ${f.w.toFixed(0)}×${f.h.toFixed(0)}pt `
      + `(about ${mm(f.w)}×${mm(f.h)}mm) in the ${box.where}`
      + (w < box.w && h < box.h ? " — not scaled up" : ""), "muted small"));
    return wrap;
  }

  async function slotCard(slot, title, blurb) {
    const card = el("div", { className: "card" });
    card.append(el("h2", { textContent: title }));
    card.append(p(blurb));

    const body = el("div");
    card.append(body);

    const draw = async () => {
      body.innerHTML = "";
      const rec = state.theme[slot];
      if (rec) {
        // Fetch the bytes only to show them; the list endpoint deliberately
        // returns metadata alone.
        try {
          const full = await api("GET", `/api/v1/doc-theme/images/${slot}`);
          body.append(previewBox(slot, full.dataUrl, rec.width, rec.height));
        } catch {
          body.append(p("Stored, but it could not be loaded back.", "notice bad"));
        }
        body.append(p(`${rec.mime} · ${(rec.bytes / 1024).toFixed(0)} kB · ${rec.hasAlpha ? "has" : "no"} transparency`, "muted small"));
      } else {
        body.append(p("Nothing set — documents print without it."));
      }

      const file = el("input", { type: "file", accept: "image/png,image/jpeg" });
      const staged = el("div");
      let pending = null;

      file.onchange = async () => {
        staged.innerHTML = "";
        pending = null;
        const f = file.files && file.files[0];
        if (!f) return;
        const kb = (n) => (n / 1024).toFixed(0);
        if (f.size > state.limits.maxBytes) {
          staged.append(p(`That file is ${kb(f.size)} kB. The limit is ${kb(state.limits.maxBytes)} kB.`, "notice bad"));
          return;
        }
        const dataUrl = await readFile(f);
        // Measure in the browser so the preview is live BEFORE the upload; the
        // server measures again and is the authority on what gets stored.
        const probe = new Image();
        probe.onload = () => {
          pending = dataUrl;
          staged.innerHTML = "";
          staged.append(p("Not saved yet — how it will print:", "muted small"));
          staged.append(previewBox(slot, dataUrl, probe.naturalWidth, probe.naturalHeight));
          staged.append(save);
        };
        probe.onerror = () => staged.append(p("That file is not an image this browser can read.", "notice bad"));
        probe.src = dataUrl;
      };

      const save = el("button", { className: "primary", type: "button", textContent: "Save" });
      save.onclick = async () => {
        if (!pending) return;
        save.disabled = true;
        try {
          await api("PUT", `/api/v1/doc-theme/images/${slot}`, { image: pending });
          global.UI.toast(`${title} saved.`, "good");
          await refresh();
          await draw();
        } catch (e) {
          global.UI.toast(e.message, "bad");
          save.disabled = false;
        }
      };

      body.append(file, staged);
      if (state.theme[slot]) {
        const rm = el("button", { type: "button", textContent: "Remove" });
        rm.onclick = async () => {
          if (!(await global.UI.confirm(`Remove the ${slot}? Documents will print without it from now on.`))) return;
          await api("DELETE", `/api/v1/doc-theme/images/${slot}`);
          global.UI.toast(`${title} removed.`, "good");
          await refresh();
          await draw();
        };
        body.append(rm);
      }
    };

    await draw();
    return card;
  }

  const LABELS = {
    default: "Every document (unless overridden)", invoice: "Tax invoice",
    challan: "Delivery challan", packing: "Packing list", warranty: "Warranty certificate",
    receipt: "Receipt", statement: "Statement of account",
  };

  function notesCard() {
    const card = el("div", { className: "card" });
    card.append(el("h2", { textContent: "Footer notes" }));
    card.append(p(`A standing line above the footer rule — jurisdiction, "E&OE". Up to `
      + `${state.limits.maxNote} characters. Leave one blank to use the first line.`));

    const inputs = {};
    for (const kind of state.limits.kinds) {
      const row = el("label", { className: "field" });
      row.append(el("span", { textContent: LABELS[kind] || kind }));
      const i = el("input", { type: "text", maxLength: String(state.limits.maxNote), value: (state.theme.footerNotes || {})[kind] || "" });
      inputs[kind] = i;
      row.append(i);
      card.append(row);
    }

    const sig = state.theme.signatory || {};
    const nameI = el("input", { type: "text", value: sig.name || "", placeholder: "R. Dotasara" });
    const roleI = el("input", { type: "text", value: sig.role || "", placeholder: "Director" });
    card.append(el("h2", { textContent: "Printed under the signature" }));
    card.append(p("Beneath the signature rule, only on documents carrying the signature image."));
    for (const [label, input] of [["Name", nameI], ["Role", roleI]]) {
      const row = el("label", { className: "field" });
      row.append(el("span", { textContent: label }), input);
      card.append(row);
    }

    const save = el("button", { className: "primary", type: "button", textContent: "Save notes" });
    save.onclick = async () => {
      save.disabled = true;
      const footerNotes = {};
      for (const [k, i] of Object.entries(inputs)) footerNotes[k] = i.value;
      try {
        const r = await api("PUT", "/api/v1/doc-theme", {
          footerNotes, signatory: (nameI.value || roleI.value) ? { name: nameI.value, role: roleI.value } : null,
        });
        state.theme = r.theme;
        global.UI.toast("Footer notes saved.", "good");
      } catch (e) { global.UI.toast(e.message, "bad"); }
      save.disabled = false;
    };
    card.append(save);
    return card;
  }

  async function render(panel) {
    panel.innerHTML = "";
    panel.append(el("h1", { textContent: "Documents" }));
    if (!can("staff:manage")) {
      panel.append(p("You do not have permission to change document theming.", "notice bad"));
      return;
    }

    const r = await api("GET", "/api/v1/doc-theme");
    state = { theme: r.theme, limits: r.limits };

    panel.append(p("The marks on every document this portal issues. Bank details live on the company "
      + "record, not here, and print on the invoice and statement."));

    panel.append(await slotCard("logo", "Logo", "Top left of every letterhead, beside the company name. PNG or baseline JPEG."));
    panel.append(await slotCard("signature", "Signature",
      "Stamped above the signature rule. A real signature, stored so documents carry it automatically: anyone "
      + "who reaches this screen can put it on a document."));
    panel.append(notesCard());

    const spec = el("div", { className: "card" });
    spec.append(el("h2", { textContent: "Preview" }));
    spec.append(p("A specimen invoice from the same code that issues real ones, so this is what prints. "
      + "Opens in a new tab, stamped SPECIMEN."));
    // NOT a plain <a href>: this portal authenticates with a header, not a
    // cookie, so a link opens a tab carrying no token and gets a 401 — which is
    // what a browser check of this screen did. Same fetch-and-blob shape as
    // app.js's invoice download. The tab is opened before the await, or the
    // click's gesture is spent by the time the bytes land and it is blocked.
    const open = el("button", { className: "primary", type: "button", textContent: "Open specimen invoice" });
    open.onclick = async () => {
      const tab = global.open("", "_blank");
      try {
        const res = await fetch("/api/v1/doc-theme/specimen.pdf",
          { headers: { authorization: `Bearer ${sessionStorage.getItem("sales_token")}` } });
        if (!res.ok) throw new Error(`The specimen could not be rendered (HTTP ${res.status}).`);
        const url = URL.createObjectURL(await res.blob());
        if (tab) tab.location = url;
        setTimeout(() => URL.revokeObjectURL(url), 30000);
      } catch (e) {
        if (tab) tab.close();
        global.UI.toast(e.message, "bad");
      }
    };
    spec.append(open);
    panel.append(spec);
  }

  global.SalesTheme = { render };
}(window));
