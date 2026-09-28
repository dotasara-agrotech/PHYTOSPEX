/* J25 — the notices register screen. Record a signed notice, list what is on
 * record, download the company copy, withdraw one, and check a copy somebody
 * has produced.
 *
 * Lazy like issue.js: a notice is recorded a few times a year, so nobody pays
 * for this screen on sign-in.
 *
 * The upload is FormData, not api(): the helper sends JSON, and the server
 * reads this route as multipart so a signed PDF never meets the 256 kB JSON
 * cap. The download is fetch-then-blob for the reason lettercopy.js gives —
 * this portal authenticates with a header, so a plain link would 401.
 */
/* global api, el, can, table, esc, UI, TOKEN */
(function (global) {
  "use strict";

  const day = (iso) => (iso ? new Date(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—");
  const when = (iso) => (iso ? new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "—");
  const field = (label, input) => el("label", { className: "field" }, [el("span", { textContent: label }), input]);

  async function sha256Hex(file) {
    const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }

  async function download(n, btn) {
    btn.disabled = true;
    try {
      const res = await fetch(`/api/v1/notices/${n.id}/file`, { headers: { authorization: `Bearer ${TOKEN}` } });
      if (!res.ok) {
        let msg = `Could not fetch the file (HTTP ${res.status}).`;
        try { msg = (await res.json()).message || msg; } catch { /* not JSON */ }
        throw new Error(msg);
      }
      const url = URL.createObjectURL(await res.blob());
      const a = el("a", { href: url, download: `${n.refNo.replace(/[^A-Za-z0-9._-]+/g, "-")}.pdf` });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) { UI.toast(e.message, "bad"); } finally { btn.disabled = false; }
  }

  function recordCard(maxBytes, done) {
    const card = el("div", { className: "card" });
    card.append(el("h2", { textContent: "Record a signed notice" }));
    card.append(el("p", { className: "muted small", textContent:
      "Upload the notice exactly as it was signed. The portal checks the digital signature and reads who signed "
      + "it from the certificate — an unsigned PDF, or one changed after signing, is refused." }));

    const file = el("input", { type: "file", accept: "application/pdf,.pdf" });
    const refNo = el("input", { type: "text", placeholder: "e.g. DAPL/HR/INT/2026/01" });
    const subject = el("input", { type: "text", placeholder: "What the notice is about" });
    const date = el("input", { type: "date" });
    const noteBox = el("input", { type: "text", placeholder: "Optional — where it was published, who it went to" });
    const msg = el("div");
    card.append(field(`Signed PDF (up to ${Math.floor(maxBytes / 1024 / 1024)} MB)`, file));
    card.append(el("div", { className: "grid two" }, [field("Reference number", refNo), field("Date on the notice", date)]));
    card.append(field("Subject", subject), field("Note", noteBox));

    const btn = el("button", { className: "btn", type: "button", textContent: "Record notice" });
    btn.onclick = async () => {
      msg.innerHTML = "";
      if (!file.files[0]) { msg.append(el("div", { className: "notice bad", textContent: "Choose the signed PDF." })); return; }
      const fd = new FormData();
      fd.set("refNo", refNo.value.trim());
      fd.set("subject", subject.value.trim());
      fd.set("noticeDate", date.value);
      fd.set("note", noteBox.value.trim());
      fd.set("file", file.files[0], file.files[0].name);
      btn.disabled = true;
      try {
        const res = await fetch("/api/v1/notices", { method: "POST", headers: { authorization: `Bearer ${TOKEN}` }, body: fd });
        const j = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(j.message || `Could not record the notice (HTTP ${res.status}).`);
        const s = j.notice.signature;
        UI.toast(`${j.notice.refNo} recorded — signed by ${s.signerName}.`, "good");
        done();
      } catch (e) {
        msg.append(el("div", { className: "notice bad", textContent: e.message }));
        btn.disabled = false;
      }
    };
    card.append(el("div", { className: "row" }, btn), msg);
    return card;
  }

  function verifyCard() {
    const card = el("div", { className: "card" });
    card.append(el("h2", { textContent: "Check a copy" }));
    card.append(el("p", { className: "muted small", textContent:
      "Pick a PDF somebody has sent you. It is fingerprinted in this browser and compared with the register — "
      + "the file itself is not uploaded." }));
    const file = el("input", { type: "file", accept: "application/pdf,.pdf" });
    const out = el("div");
    file.onchange = async () => {
      out.innerHTML = "";
      if (!file.files[0]) return;
      try {
        const r = await api("GET", `/api/v1/notices/verify/${await sha256Hex(file.files[0])}`);
        const kind = !r.recorded ? "bad" : r.notice.withdrawnAt ? "warn" : "good";
        out.append(el("div", { className: `notice ${kind}`, textContent: r.message }));
      } catch (e) { out.append(el("div", { className: "notice bad", textContent: e.message })); }
    };
    card.append(field("PDF to check", file), out);
    return card;
  }

  function signedBy(s) {
    const who = [s.signerName, s.signerUnit].filter(Boolean).join(", ");
    return el("span", { title: `Certificate ${s.certSerial} from ${s.issuer || "unknown CA"}, valid ${day(s.certValidFrom)} – ${day(s.certValidTo)}` }, [
      el("span", { textContent: who || "—" }),
      el("div", { className: "muted small", textContent: when(s.signedAt) }),
    ]);
  }

  async function render(panel) {
    const { notices, count, maxBytes } = await api("GET", "/api/v1/notices");
    panel.innerHTML = "";
    panel.append(el("h1", { textContent: "Notices" }));

    if (can("notice:record")) panel.append(recordCard(maxBytes, () => render(panel)));

    const reg = el("div", { className: "card" });
    reg.append(el("div", { className: "spread" }, [
      el("h2", { textContent: "Register" }),
      el("span", { className: "muted small", textContent: `${count} on record` }),
    ]));
    if (!notices.length) {
      reg.append(el("p", { className: "muted", textContent: "No notices recorded yet." }));
    } else {
      reg.append(table(
        ["Reference", "Subject", "Dated", "Signed by", "Recorded", ""],
        notices.map((n) => {
          const actions = el("div", { className: "row" });
          const dl = el("button", { className: "btn small ghost", type: "button", textContent: "Download" });
          dl.onclick = () => download(n, dl);
          actions.append(dl);
          if (can("notice:record") && !n.withdrawnAt) {
            const w = el("button", { className: "btn small ghost", type: "button", textContent: "Withdraw" });
            w.onclick = async () => {
              const reason = await UI.prompt("Why is this notice being withdrawn?", {
                title: `Withdraw ${n.refNo}`, multiline: true, required: true,
                placeholder: "e.g. superseded by a corrected notice", confirmLabel: "Withdraw notice",
              });
              if (reason == null) return;
              try {
                await api("POST", `/api/v1/notices/${n.id}/withdraw`, { reason });
                UI.toast(`${n.refNo} withdrawn. It stays on the register.`, "good");
                render(panel);
              } catch (e) { UI.toast(e.message, "bad"); }
            };
            actions.append(w);
          }
          return [
            el("span", { className: "mono", textContent: esc(n.refNo) }),
            el("span", {}, [
              el("span", { textContent: esc(n.subject) }),
              ...(n.withdrawnAt ? [el("span", { className: "tag bad", title: n.withdrawnReason || "", textContent: "withdrawn" })] : []),
            ]),
            el("span", { className: "small", textContent: day(n.noticeDate) }),
            signedBy(n.signature),
            el("span", { className: "small", title: n.file.sha256, textContent: `${day(n.recordedAt)} · ${esc(n.recordedByEmail || "—")}` }),
            actions,
          ];
        }),
      ));
      reg.append(el("p", { className: "muted small", textContent:
        "Each notice is kept as the signed file. \"Signed\" means the signature verifies against the signer's "
        + "certificate and covers the whole file; the certificate's chain to the CCA root is not checked here." }));
    }
    panel.append(reg);
    panel.append(verifyCard());
  }

  global.HRNotices = { render };
}(window));
