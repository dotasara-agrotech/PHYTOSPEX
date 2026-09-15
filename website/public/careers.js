/* K11 — the careers form, built from whatever the HR portal says to ask.
 *
 * THE ONLY SCRIPT ON THIS SITE. Everything else is HTML on disk, so this file
 * earns its place by doing one thing the build cannot: the questions live in the
 * HR portal and change without a deploy, so they have to be fetched. Keep it
 * small, keep it dependency-free, and keep the page useful if it never runs —
 * the <noscript> block and the email address behind it are not decoration.
 *
 * WHAT THIS FILE IS NOT. It is not a validator. Every rule it applies is applied
 * again on the server, which is the only place that decides: the option lists
 * are allowlists there, the file type is checked by its bytes there, and the
 * required flags are enforced there. What happens here is the difference between
 * "tell me what is wrong before I wait for a round trip" and a security control,
 * and only the first one is true.
 *
 * NO INNERHTML ANYWHERE. Field labels, options and hints are typed by HR into a
 * portal and arrive over the network. They are inserted as text nodes, so a
 * label containing markup renders as the characters somebody typed rather than
 * as markup — the portal is the trusted end of this connection and this page is
 * not obliged to act like it.
 */
(function () {
  "use strict";

  var host = document.getElementById("careers-form");
  if (!host) return;

  var API = host.getAttribute("data-api") || "";
  var PRIVACY = host.getAttribute("data-privacy") || "/legal/privacy";

  var T = {};
  try {
    var block = document.getElementById("careers-i18n");
    if (block) T = JSON.parse(block.textContent || "{}");
  } catch (e) { T = {}; }
  var say = function (key, fallback) { return T[key] || fallback; };

  function el(tag, props, kids) {
    var n = document.createElement(tag);
    for (var k in props || {}) if (Object.prototype.hasOwnProperty.call(props, k)) n[k] = props[k];
    (kids || []).forEach(function (kid) { if (kid) n.appendChild(kid); });
    return n;
  }
  var txt = function (s) { return document.createTextNode(s == null ? "" : String(s)); };

  /** Which input a field type wants. Nothing exotic — every one of these is a
   *  native control, which is what makes the form work on an old Android
   *  browser and with a screen reader without any work from us. */
  var INPUT_TYPE = {
    text: "text", email: "email", phone: "tel", url: "url",
    number: "number", date: "date",
  };

  /** "today" is resolved here as well as on the server, so the attribute is a
   *  real date the picker understands rather than a literal it ignores. */
  function resolveBound(v) {
    return v === "today" ? new Date().toISOString().slice(0, 10) : v;
  }

  var fieldSeq = 0;

  /**
   * One question. Returns { wrap, read, key, required, setError }.
   *
   * `read` returns the value to send. `setError` is how the server's own
   * complaints get attached to the right control — the server validates
   * everything again and its message is the accurate one.
   */
  function buildField(spec) {
    var id = "cf-" + (++fieldSeq);
    var wrap = el("div", { className: "cf-field" });
    var control;

    if (spec.type === "textarea") {
      control = el("textarea", { id: id, rows: 5 });
    } else if (spec.type === "select") {
      control = el("select", { id: id });
      control.appendChild(el("option", { value: "" }, [txt(say("choose", "Choose one…"))]));
      (spec.options || []).forEach(function (o) {
        control.appendChild(el("option", { value: o }, [txt(o)]));
      });
    } else if (spec.type === "multiselect") {
      control = el("select", { id: id, multiple: true, size: Math.min(6, (spec.options || []).length || 1) });
      (spec.options || []).forEach(function (o) {
        control.appendChild(el("option", { value: o }, [txt(o)]));
      });
    } else if (spec.type === "checkbox") {
      wrap.className = "cf-field cf-field--check";
      control = el("input", { id: id, type: "checkbox" });
    } else {
      control = el("input", { id: id, type: INPUT_TYPE[spec.type] || "text" });
      if (spec.placeholder) control.placeholder = spec.placeholder;
      // Bounds, so the spinner and the date picker refuse what the server
      // refuses. The server is still the authority — this is the difference
      // between being told now and being told after a round trip, and it stops
      // the number spinner offering -1 at all.
      if (spec.min !== null && spec.min !== undefined) control.min = resolveBound(spec.min);
      // An unbounded NUMBER field still gets a floor of zero, because that is
      // what the server now enforces for one. Without this the spinner would
      // cheerfully offer -1 and the refusal would arrive after the round trip,
      // which is the thing this block exists to avoid.
      else if (spec.type === "number") control.min = "0";
      if (spec.max !== null && spec.max !== undefined) control.max = resolveBound(spec.max);
    }

    var label = el("label", { htmlFor: id }, [txt(spec.label)]);
    if (spec.required) {
      control.required = true;
      // The asterisk is not the message: screen readers get the word.
      label.appendChild(txt(" "));
      label.appendChild(el("span", { className: "cf-hint" }, [txt("(" + say("required", "Required") + ")")]));
    }

    var err = el("p", { className: "cf-error", hidden: true });
    err.id = id + "-err";
    control.setAttribute("aria-describedby", err.id);

    if (spec.type === "checkbox") wrap.appendChild(control), wrap.appendChild(label);
    else wrap.appendChild(label), wrap.appendChild(control);
    if (spec.help) wrap.appendChild(el("p", { className: "cf-hint" }, [txt(spec.help)]));
    wrap.appendChild(err);

    return {
      key: spec.key,
      required: !!spec.required,
      wrap: wrap,
      control: control,
      read: function () {
        if (spec.type === "checkbox") return control.checked ? "true" : "";
        if (spec.type === "multiselect") {
          return Array.prototype.filter.call(control.options, function (o) { return o.selected; })
            .map(function (o) { return o.value; }).join(",");
        }
        return control.value.trim();
      },
      setError: function (message) {
        err.hidden = !message;
        err.textContent = message || "";
        control.setAttribute("aria-invalid", message ? "true" : "false");
        wrap.className = wrap.className.replace(" cf-field--invalid", "") + (message ? " cf-field--invalid" : "");
      },
    };
  }

  function render(data) {
    var form = data.form;
    host.textContent = "";

    if (form.status === "closed") {
      host.appendChild(el("div", { className: "cf-done" }, [
        el("h2", {}, [txt(say("closed", "Applications are closed at the moment."))]),
        el("p", {}, [txt(form.closedMessage || "")]),
      ]));
      return;
    }

    if (form.intro) host.appendChild(el("p", {}, [txt(form.intro)]));

    var el_form = el("form", { noValidate: true });
    el_form.setAttribute("novalidate", "novalidate");
    var top = el("div");
    el_form.appendChild(top);

    // --- the fixed questions, in the order a person expects to be asked them
    var fields = [
      buildField({ key: "name", label: say("name", "Full name"), type: "text", required: true }),
      buildField({ key: "email", label: say("email", "Email"), type: "email", required: true }),
      buildField({ key: "phone", label: say("phone", "Phone number"), type: "phone", required: true }),
    ];
    // --- then whatever HR configured
    (form.fields || []).forEach(function (spec) { fields.push(buildField(spec)); });
    fields.forEach(function (f) { el_form.appendChild(f.wrap); });

    // --- résumé
    var resumeId = "cf-resume";
    var fileWrap = el("div", { className: "cf-field" });
    var fileLabel = el("label", { htmlFor: resumeId }, [txt(form.resume.label || say("resume", "Résumé / CV"))]);
    var file = el("input", { id: resumeId, type: "file" });
    file.accept = data.resume.accept;
    if (form.resume.required) {
      file.required = true;
      fileLabel.appendChild(txt(" "));
      fileLabel.appendChild(el("span", { className: "cf-hint" }, [txt("(" + say("required", "Required") + ")")]));
    }
    var fileErr = el("p", { className: "cf-error", hidden: true });
    fileErr.id = resumeId + "-err";
    file.setAttribute("aria-describedby", resumeId + "-err");
    fileWrap.appendChild(fileLabel);
    fileWrap.appendChild(file);
    fileWrap.appendChild(el("p", { className: "cf-hint" }, [txt(form.resume.help || say("resumeHelp", ""))]));
    fileWrap.appendChild(fileErr);
    el_form.appendChild(fileWrap);

    // Catch an oversized file HERE as well as on the server. Not for security —
    // the server enforces it — but because uploading 40 MB over a rural
    // connection only to be told no is a genuinely bad minute.
    file.addEventListener("change", function () {
      var f = file.files && file.files[0];
      fileErr.hidden = true;
      if (f && f.size > data.resume.maxBytes) {
        fileErr.hidden = false;
        fileErr.textContent = "That file is " + Math.round(f.size / 1024 / 1024) + " MB. The limit is "
          + Math.floor(data.resume.maxBytes / 1024 / 1024) + " MB.";
      }
    });

    // --- consent (DPDP): asked for, never assumed
    var consentId = "cf-consent";
    var consentWrap = el("div", { className: "cf-field cf-field--check" });
    var consent = el("input", { id: consentId, type: "checkbox", required: true });
    var consentLabel = el("label", { htmlFor: consentId }, [txt(say("consent", "I agree to this application being stored."))]);
    consentLabel.appendChild(txt(" "));
    consentLabel.appendChild(el("a", { href: PRIVACY }, [txt("Privacy")]));
    var consentErr = el("p", { className: "cf-error", hidden: true });
    consentWrap.appendChild(consent);
    consentWrap.appendChild(consentLabel);
    consentWrap.appendChild(consentErr);
    el_form.appendChild(consentWrap);

    // --- honeypot: off-screen, not display:none, and never autofilled
    var pot = el("div", { className: "cf-honeypot" });
    pot.setAttribute("aria-hidden", "true");
    var potInput = el("input", { type: "text", name: "website", tabIndex: -1, autocomplete: "off" });
    pot.appendChild(el("label", { htmlFor: "cf-website" }, [txt("Leave this field empty")]));
    potInput.id = "cf-website";
    pot.appendChild(potInput);
    el_form.appendChild(pot);

    // --- Turnstile (B15). Rendered only when the portal reports a site key, so
    // turning it on is a server-side configuration change and this page follows.
    if (data.turnstileSiteKey) {
      var widget = el("div", { className: "cf-turnstile" });
      widget.setAttribute("data-sitekey", data.turnstileSiteKey);
      el_form.appendChild(widget);
      var s = el("script", { src: "https://challenges.cloudflare.com/turnstile/v0/api.js", async: true, defer: true });
      document.head.appendChild(s);
    }

    var submit = el("button", { type: "submit", className: "btn btn--primary" }, [txt(say("submit", "Send application"))]);
    el_form.appendChild(el("div", {}, [submit]));
    host.appendChild(el_form);

    el_form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      top.textContent = "";
      fields.forEach(function (f) { f.setError(""); });
      consentErr.hidden = true;

      // A first pass locally so the common mistakes do not cost a round trip.
      var missing = fields.filter(function (f) { return f.required && !f.read(); });
      missing.forEach(function (f) { f.setError("This is required."); });
      if (form.resume.required && !(file.files && file.files[0])) {
        fileErr.hidden = false;
        fileErr.textContent = "Attach your résumé.";
      }
      if (!consent.checked) {
        consentErr.hidden = false;
        consentErr.textContent = "Please agree before sending.";
      }
      if (missing.length || !consent.checked || (form.resume.required && !(file.files && file.files[0]))) {
        top.appendChild(el("div", { className: "cf-notice" }, [txt(say("fixErrors", "Please check the highlighted fields."))]));
        (missing[0] || { control: consent }).control.focus();
        return;
      }

      var body = new FormData();
      fields.forEach(function (f) { body.set(f.key, f.read()); });
      body.set("consent", "true");
      body.set("website", potInput.value);
      if (file.files && file.files[0]) body.set("resume", file.files[0], file.files[0].name);
      if (data.turnstileSiteKey && window.turnstile) {
        body.set("cf-turnstile-response", (el_form.querySelector('[name="cf-turnstile-response"]') || {}).value || "");
      }

      submit.disabled = true;
      submit.textContent = say("sending", "Sending…");

      // No credentials: this must never carry a cookie to the HR origin.
      fetch(API + "/api/v1/careers/public/apply", { method: "POST", body: body, credentials: "omit" })
        .then(function (res) {
          return res.json().catch(function () { return null; }).then(function (json) {
            return { status: res.status, body: json };
          });
        })
        .then(function (r) {
          if (r.status === 201 || (r.status === 200 && r.body && r.body.ok)) {
            host.textContent = "";
            var done = el("div", { className: "cf-done" }, [
              el("h2", {}, [txt(say("successTitle", "Application received."))]),
              el("p", {}, [txt(say("successBody", ""))]),
            ]);
            host.appendChild(done);
            done.setAttribute("tabindex", "-1");
            done.focus();
            return;
          }
          // Attach the server's complaint to the field it is about where we can
          // recognise it, and show it at the top regardless.
          var message = (r.body && r.body.message) || "That did not go through.";
          if (/résumé|resume|cv|file|pdf|doc/i.test(message)) {
            fileErr.hidden = false;
            fileErr.textContent = message;
          }
          (r.body && r.body.errors ? r.body.errors : [message]).forEach(function (m) {
            var hit = fields.find(function (f) { return f.control.labels && f.control.labels[0] && m.indexOf(f.control.labels[0].textContent.replace(/\s*\(.*\)$/, "")) === 0; });
            if (hit) hit.setError(m);
          });
          top.appendChild(el("div", { className: "cf-notice" }, [txt(message)]));
          top.setAttribute("tabindex", "-1");
          top.focus();
        })
        .catch(function () {
          top.appendChild(el("div", { className: "cf-notice" }, [txt(say("network", "We could not reach our server."))]));
        })
        .then(function () {
          submit.disabled = false;
          submit.textContent = say("submit", "Send application");
        });
    });
  }

  fetch(API + "/api/v1/careers/public/form", { credentials: "omit" })
    .then(function (res) { if (!res.ok) throw new Error("form"); return res.json(); })
    .then(render)
    .catch(function () {
      // The page keeps working: this replaces the loading line with the email
      // route rather than leaving a stranger looking at "Loading…" forever.
      var boot = document.getElementById("careers-boot");
      if (boot) boot.textContent = say("unavailable", "The form could not be loaded. Please email us instead.");
    });
}());
