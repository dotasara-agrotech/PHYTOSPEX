// I04 — customer master + GSTIN validation.
//
// The state code is the single most consequential field in this table: it
// decides CGST+SGST vs IGST on every invoice raised for this customer. It is
// derived from the GSTIN's first two digits for a registered business, and must
// be given explicitly for an unregistered buyer (most farmers).
//
// A wrong state code means wrongly-collected tax, which is a filing problem, not
// a cosmetic one — so it is validated here rather than trusted from the UI.
const { all, get, run } = require("../lib/db");
const { uid, nowIso, requireAuth } = require("../lib/auth");
const rbac = require("../lib/rbac");
const audit = require("../lib/audit");
const { json, fail } = require("../lib/http");
const { isValidGstin, stateCodeFromGstin } = require("../lib/money");

const TYPES = ["b2b", "b2c", "government", "dealer", "export"];

// GST state codes (first two digits of a GSTIN).
const STATE_CODES = {
  "01": "Jammu & Kashmir", "02": "Himachal Pradesh", "03": "Punjab", "04": "Chandigarh",
  "05": "Uttarakhand", "06": "Haryana", "07": "Delhi", "08": "Rajasthan", "09": "Uttar Pradesh",
  10: "Bihar", 11: "Sikkim", 12: "Arunachal Pradesh", 13: "Nagaland", 14: "Manipur",
  15: "Mizoram", 16: "Tripura", 17: "Meghalaya", 18: "Assam", 19: "West Bengal",
  20: "Jharkhand", 21: "Odisha", 22: "Chhattisgarh", 23: "Madhya Pradesh", 24: "Gujarat",
  26: "Dadra & Nagar Haveli and Daman & Diu", 27: "Maharashtra", 29: "Karnataka",
  30: "Goa", 31: "Lakshadweep", 32: "Kerala", 33: "Tamil Nadu", 34: "Puducherry",
  35: "Andaman & Nicobar Islands", 36: "Telangana", 37: "Andhra Pradesh", 38: "Ladakh",
  97: "Other Territory",
};

const clean = (s) => String(s ?? "").trim();
const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;

const publicCustomer = (c) => ({ ...c, stateName: STATE_CODES[c.state_code] || null });

async function register(router) {
  router.get("/api/v1/customers", requireAuth, rbac.require("customer:read"), async (req, res) => {
    const q = clean(req.query.q).toLowerCase();
    let rows = await all("SELECT * FROM customer ORDER BY legal_name");
    if (q) rows = rows.filter((c) =>
      (c.legal_name || "").toLowerCase().includes(q) ||
      (c.gstin || "").toLowerCase().includes(q) ||
      (c.phone || "").includes(q));
    json(res, 200, { customers: rows.map(publicCustomer), count: rows.length });
  });

  /**
   * I25 — everything about one customer, in one call.
   *
   * Answering "how are we doing with this customer" used to mean five separate
   * lookups: the customer, their invoices, their payments, the units they own
   * and whether those are still in warranty. This assembles them once.
   *
   * WHAT IS GATED, AND WHY. `customer:read` is held by the `sales` role, which
   * this portal deliberately excludes from `payment:read` — a rep may quote and
   * create customers but not see or record collections (lib/rbac.js). So the
   * money view is attached only for a caller who actually holds payment:read,
   * and the response SAYS what was withheld rather than quietly returning a
   * customer with no balance. The same rule applies to serials.
   *
   * Adding the sections here rather than letting the client stitch them
   * together is what makes that gate enforceable: a client-side join would have
   * needed the raw payment list, which is exactly what the sales role must not
   * have.
   */
  router.get("/api/v1/customers/:id", requireAuth, rbac.require("customer:read"), async (req, res) => {
    const c = await get("SELECT * FROM customer WHERE id = ?", req.params.id);
    if (!c) return fail(res, 404, "not_found", "No such customer.");

    const invoices = await all(
      "SELECT id, number, date, total_paise, status FROM invoice WHERE customer_id = ? ORDER BY date DESC",
      c.id,
    );

    const withheld = [];
    const body = { customer: publicCustomer(c), invoices };

    // --- money (payment:read) ---
    if (rbac.can(req.actor, "payment:read")) {
      const payments = await all(
        `SELECT p.* FROM payment p JOIN invoice i ON i.id = p.invoice_id
          WHERE i.customer_id = ? ORDER BY p.date DESC, p.created_at DESC`, c.id);

      const paidBy = {};
      for (const p of payments) paidBy[p.invoice_id] = (paidBy[p.invoice_id] || 0) + p.amount_paise;

      const today = new Date();
      const terms = c.credit_terms_days || 0;
      let invoiced = 0, collected = 0, outstanding = 0, overdue = 0;

      body.invoices = invoices.map((i) => {
        const paid = paidBy[i.id] || 0;
        const balance = i.status === "void" ? 0 : i.total_paise - paid;
        // Void invoices are excluded from every total: the document survives as
        // a record, but it is not money anybody owes.
        if (i.status !== "void") { invoiced += i.total_paise; collected += paid; outstanding += balance; }
        const dueDays = Math.floor((today - new Date(i.date)) / 86_400_000) - terms;
        if (i.status !== "void" && balance > 0 && dueDays > 0) overdue += balance;
        return {
          ...i,
          paidPaise: paid,
          balancePaise: balance,
          daysOverdue: balance > 0 ? Math.max(0, dueDays) : 0,
        };
      });

      body.payments = payments;
      body.money = {
        invoicedPaise: invoiced,
        collectedPaise: collected,
        outstandingPaise: outstanding,
        overduePaise: overdue,
        creditTermsDays: terms,
        openInvoices: body.invoices.filter((i) => i.balancePaise > 0).length,
      };
    } else {
      withheld.push({
        section: "money",
        need: "payment:read",
        why: "Your role can see this customer and their invoices but not what has been collected — "
          + "issuing and collecting are separate duties in this portal.",
      });
    }

    // --- units owned (serial:read) ---
    if (rbac.can(req.actor, "serial:read")) {
      const units = await all(
        `SELECT s.serial_no, s.status, s.warranty_start, s.warranty_end, s.invoice_id,
                p.name AS product_name, i.number AS invoice_number
           FROM serial_unit s
           LEFT JOIN product p ON p.id = s.product_id
           LEFT JOIN invoice i ON i.id = s.invoice_id
          WHERE s.customer_id = ? ORDER BY s.serial_no`, c.id);
      const today = new Date().toISOString().slice(0, 10);
      body.units = units.map((u) => ({
        ...u,
        inWarranty: !!(u.warranty_start && u.warranty_end && today >= u.warranty_start && today <= u.warranty_end),
      }));
      body.warranty = {
        total: body.units.length,
        inWarranty: body.units.filter((u) => u.inWarranty).length,
        expired: body.units.filter((u) => u.warranty_end && !u.inWarranty).length,
      };
    } else {
      withheld.push({ section: "units", need: "serial:read", why: "Your role cannot read serial inventory." });
    }

    if (withheld.length) body.withheld = withheld;
    json(res, 200, body);
  });

  router.post("/api/v1/customers", requireAuth, rbac.require("customer:write"), async (req, res) => {
    const b = req.body || {};
    const legalName = clean(b.legalName);
    if (!legalName) return fail(res, 400, "invalid", "legalName is required.");

    const type = b.type || "b2c";
    if (!TYPES.includes(type))
      return fail(res, 400, "invalid", `type must be one of ${TYPES.join(", ")}.`);

    const gstin = clean(b.gstin).toUpperCase();
    let stateCode = clean(b.stateCode);

    if (gstin) {
      if (!isValidGstin(gstin))
        return fail(res, 400, "invalid_gstin", "That GSTIN is not a valid format (15 chars: 2-digit state + PAN + entity + Z + checksum).");
      const derived = stateCodeFromGstin(gstin);
      if (stateCode && stateCode !== derived)
        return fail(res, 400, "state_mismatch",
          `stateCode ${stateCode} contradicts the GSTIN, which is registered in ${derived} (${STATE_CODES[derived] || "unknown"}).`);
      stateCode = derived; // GSTIN is authoritative
    }

    if (!stateCode)
      return fail(res, 400, "invalid", "stateCode is required (it decides CGST+SGST vs IGST). Give a GSTIN, or the 2-digit state code.");
    if (!STATE_CODES[stateCode])
      return fail(res, 400, "invalid", `Unknown GST state code '${stateCode}'.`, { known: Object.keys(STATE_CODES) });

    if (type === "b2b" && !gstin)
      return fail(res, 400, "invalid", "A b2b customer needs a GSTIN — otherwise invoice them as b2c.");

    const pan = clean(b.pan).toUpperCase();
    if (pan && !PAN_RE.test(pan))
      return fail(res, 400, "invalid", "PAN must look like ABCDE1234F.");

    const c = {
      id: uid(), type, legal_name: legalName,
      gstin: gstin || null, state_code: stateCode, pan: pan || null,
      bill_address: clean(b.billAddress) || null,
      ship_address: clean(b.shipAddress) || null,
      email: clean(b.email) || null,
      phone: clean(b.phone) || null,
      org_ref: clean(b.orgRef) || null, // links to a grower-portal org when known
      credit_terms_days: Number(b.creditTermsDays || 0),
      created_at: nowIso(),
    };
    await run(
      `INSERT INTO customer(id, type, legal_name, gstin, state_code, pan, bill_address, ship_address, email, phone, org_ref, credit_terms_days, created_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      c.id, c.type, c.legal_name, c.gstin, c.state_code, c.pan, c.bill_address,
      c.ship_address, c.email, c.phone, c.org_ref, c.credit_terms_days, c.created_at,
    );
    await audit.record(req, { action: "customer.created", subjectType: "customer", subjectId: c.id, meta: { legalName, gstin: c.gstin, stateCode } });
    json(res, 201, { customer: publicCustomer(c) });
  });

  router.patch("/api/v1/customers/:id", requireAuth, rbac.require("customer:write"), async (req, res) => {
    const c = await get("SELECT * FROM customer WHERE id = ?", req.params.id);
    if (!c) return fail(res, 404, "not_found", "No such customer.");
    const b = req.body || {};

    // Changing the state code retrospectively would misstate tax on documents
    // already issued, so it is refused once the customer has been invoiced.
    const invoiced = (await get("SELECT COUNT(*) AS n FROM invoice WHERE customer_id = ?", c.id)).n;
    if ((b.stateCode || b.gstin) && invoiced > 0) {
      const wantState = b.gstin ? stateCodeFromGstin(clean(b.gstin).toUpperCase()) : clean(b.stateCode);
      if (wantState && wantState !== c.state_code) {
        audit.denied(req, "customer.state_change_blocked", { customerId: c.id, from: c.state_code, to: wantState });
        return fail(res, 409, "already_invoiced",
          `This customer has ${invoiced} invoice(s). Changing the state code would misstate tax already charged. Create a new customer record instead.`);
      }
    }

    const fields = {
      legal_name: b.legalName != null ? clean(b.legalName) : c.legal_name,
      bill_address: b.billAddress != null ? clean(b.billAddress) : c.bill_address,
      ship_address: b.shipAddress != null ? clean(b.shipAddress) : c.ship_address,
      email: b.email != null ? clean(b.email) : c.email,
      phone: b.phone != null ? clean(b.phone) : c.phone,
      credit_terms_days: b.creditTermsDays != null ? Number(b.creditTermsDays) : c.credit_terms_days,
    };
    await run(
      `UPDATE customer SET legal_name=?, bill_address=?, ship_address=?, email=?, phone=?, credit_terms_days=? WHERE id=?`,
      fields.legal_name, fields.bill_address, fields.ship_address, fields.email,
      fields.phone, fields.credit_terms_days, c.id,
    );
    await audit.record(req, { action: "customer.updated", subjectType: "customer", subjectId: c.id });
    json(res, 200, { customer: publicCustomer(await get("SELECT * FROM customer WHERE id = ?", c.id)) });
  });

  router.get("/api/v1/meta/states", requireAuth, (req, res) =>
    json(res, 200, { states: STATE_CODES, types: TYPES }));
}

// Security phase 4 (#24): this table is indexed by values that arrive in a
// request. With Object.prototype behind it, "constructor" or "toString" would
// pass as valid keys. No prototype, no inherited keys.
Object.setPrototypeOf(STATE_CODES, null);

module.exports = { register, STATE_CODES, TYPES };
