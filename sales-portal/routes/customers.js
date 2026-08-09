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

  router.get("/api/v1/customers/:id", requireAuth, rbac.require("customer:read"), async (req, res) => {
    const c = await get("SELECT * FROM customer WHERE id = ?", req.params.id);
    if (!c) return fail(res, 404, "not_found", "No such customer.");
    const invoices = await all(
      "SELECT id, number, date, total_paise, status FROM invoice WHERE customer_id = ? ORDER BY date DESC",
      c.id,
    );
    json(res, 200, { customer: publicCustomer(c), invoices });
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

module.exports = { register, STATE_CODES, TYPES };
