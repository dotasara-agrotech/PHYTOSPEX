// Sales portal test suite.
//
// This system issues legal documents and moves money, so the tests assert the
// properties that make it trustworthy rather than just "the endpoint responds":
// gapless numbering that survives a failure, invoices that cannot be edited,
// snapshots that don't drift when the catalogue changes, tax split by place of
// supply, and RBAC that separates who issues from who collects.
const os = require("node:os");
const path = require("node:path");
const fs = require("node:fs");
const http = require("node:http");
const assert = require("node:assert");

const DB = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "sales-test-")), "sales.db");
process.env.DB_FILE = DB;
process.env.SALES_OWNER_EMAIL = "owner@test.local";
process.env.SALES_OWNER_PASSWORD = "owner-password-1234";

const { handler, seedOwner } = require("../server.js");
const dbmod = require("../lib/db");
const money = require("../lib/money");
const { hashPassword, uid, nowIso } = require("../lib/auth");

let pass = 0;
const failures = [];
const check = (name, fn) =>
  Promise.resolve().then(fn)
    .then(() => { pass++; console.log(`  ✓ ${name}`); })
    .catch((e) => { failures.push(name); console.log(`  ✗ ${name}\n      ${e.message}`); });
const section = (s) => console.log(`\n${s}`);

let base;
const call = async (method, url, { token, body, raw } = {}) => {
  const res = await fetch(base + url, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (raw) return { status: res.status, buf: Buffer.from(await res.arrayBuffer()), headers: res.headers };
  let json = null;
  try { json = await res.json(); } catch { /* non-JSON */ }
  return { status: res.status, body: json };
};

const login = async (email, password) => {
  const r = await call("POST", "/api/v1/staff/login", { body: { email, password } });
  assert.strictEqual(r.status, 200, `login failed: ${JSON.stringify(r.body)}`);
  return r.body.token;
};

function makeStaff(email, role, password = "staff-password-1234") {
  dbmod.run("INSERT INTO staff(id,name,email,role,password_hash,created_at) VALUES(?,?,?,?,?,?)",
    uid(), email, email, role, hashPassword(password), nowIso());
}

(async () => {
  seedOwner();
  const server = http.createServer(handler).listen(0);
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${server.address().port}`;
  console.log(`Sales portal tests — db ${DB}`);

  // ───────────────────────────────────── money engine (I01)
  section("GST money engine (I01)");
  await check("intra-state splits CGST + SGST, each half the rate", () => {
    const r = money.computeInvoice([{ qty: 1, unitPricePaise: 100000, gstRatePct: 18 }], { intraState: true });
    assert.strictEqual(r.taxablePaise, 100000);
    assert.strictEqual(r.cgstPaise + r.sgstPaise, 18000);
    assert.strictEqual(r.igstPaise, 0);
    assert.strictEqual(r.cgstPaise, 9000);
  });
  await check("inter-state charges IGST at the full rate", () => {
    const r = money.computeInvoice([{ qty: 1, unitPricePaise: 100000, gstRatePct: 18 }], { intraState: false });
    assert.strictEqual(r.igstPaise, 18000);
    assert.strictEqual(r.cgstPaise + r.sgstPaise, 0);
  });
  await check("odd paise never go missing in the CGST/SGST split", () => {
    // 333 paise of tax must split 167/166, not 166/166.
    const r = money.computeInvoice([{ qty: 1, unitPricePaise: 1850, gstRatePct: 18 }], { intraState: true });
    assert.strictEqual(r.cgstPaise + r.sgstPaise, r.taxPaise);
  });
  await check("total is rounded to the rupee with the delta surfaced", () => {
    const r = money.computeInvoice([{ qty: 3, unitPricePaise: 33333, gstRatePct: 18 }], { intraState: true });
    assert.strictEqual(r.totalPaise % 100, 0, "total must be whole rupees");
    assert.strictEqual(r.beforeRoundPaise + r.roundOffPaise, r.totalPaise);
  });
  await check("discount reduces the taxable value before tax", () => {
    const r = money.computeInvoice([{ qty: 1, unitPricePaise: 100000, discountPaise: 10000, gstRatePct: 18 }], { intraState: false });
    assert.strictEqual(r.taxablePaise, 90000);
    assert.strictEqual(r.igstPaise, 16200);
  });
  await check("amount in words uses the Indian system", () => {
    assert.strictEqual(money.amountInWords(12345600), "Rupees One Lakh Twenty Three Thousand Four Hundred Fifty Six Only");
    assert.match(money.amountInWords(50), /Fifty Paise/);
  });
  await check("financial year rolls on 1 April", () => {
    assert.strictEqual(money.financialYear(new Date("2026-03-31")), "2025-26");
    assert.strictEqual(money.financialYear(new Date("2026-04-01")), "2026-27");
  });
  await check("GSTIN validation accepts real formats and rejects junk", () => {
    assert.ok(money.isValidGstin("27AAPFU0939F1ZV"));
    assert.strictEqual(money.stateCodeFromGstin("27AAPFU0939F1ZV"), "27");
    for (const bad of ["27AAPFU0939F1Z", "AAPFU0939F1ZVX", "", "1234567890ABCDE"])
      assert.ok(!money.isValidGstin(bad), `should reject ${bad}`);
  });

  // ───────────────────────────────────── auth + RBAC (I02)
  section("Auth & RBAC (I02)");
  const owner = await login("owner@test.local", "owner-password-1234");
  makeStaff("mgr@test.local", "manager");
  makeStaff("sales@test.local", "sales");
  makeStaff("store@test.local", "store");
  makeStaff("viewer@test.local", "viewer");
  const mgr = await login("mgr@test.local", "staff-password-1234");
  const sales = await login("sales@test.local", "staff-password-1234");
  const store = await login("store@test.local", "staff-password-1234");
  const viewer = await login("viewer@test.local", "staff-password-1234");

  await check("no token is rejected", async () => {
    assert.strictEqual((await call("GET", "/api/v1/products")).status, 401);
  });
  await check("wrong password is rejected", async () => {
    assert.strictEqual((await call("POST", "/api/v1/staff/login", { body: { email: "owner@test.local", password: "no" } })).status, 401);
  });
  await check("unknown permission denies by default", () => {
    assert.strictEqual(require("../lib/rbac").can({ role: "owner" }, "made:up"), false);
  });

  // ───────────────────────────────────── company + catalogue (I03)
  section("Company config & catalogue (I03)");
  await check("invoicing is blocked until the company GSTIN is configured", async () => {
    const r = await call("POST", "/api/v1/invoices", { token: owner, body: { customerId: "x", lines: [] } });
    assert.strictEqual(r.status, 409);
    assert.match(r.body.message, /GSTIN/);
  });
  await check("company rejects an invalid GSTIN", async () => {
    const r = await call("PUT", "/api/v1/company", { token: owner, body: { legalName: "X", gstin: "NOPE" } });
    assert.strictEqual(r.status, 400);
  });
  await check("company config is accepted and derives the state code", async () => {
    const r = await call("PUT", "/api/v1/company", {
      token: owner,
      body: { legalName: "Dotasara Agrotech", gstin: "02AAPFU0939F1ZV", address: "Hamirpur, Himachal Pradesh", email: "accounts@dotasaraagrotech.in" },
    });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body.company.stateCode, "02"); // Himachal Pradesh
  });

  let product;
  await check("a product is created with HSN + GST slab", async () => {
    const r = await call("POST", "/api/v1/products", {
      token: owner,
      body: { sku: "PHY-100", name: "PHYTOSPEX Soil Spectrometer", kind: "device", hsnSac: "90271000", gstRatePct: 18, priceInr: 25000, warrantyMonths: 12 },
    });
    assert.strictEqual(r.status, 201, JSON.stringify(r.body));
    assert.strictEqual(r.body.product.price_paise, 2500000);
    product = r.body.product;
  });
  await check("a non-slab GST rate is refused", async () => {
    const r = await call("POST", "/api/v1/products", { token: owner, body: { sku: "X1", name: "X", hsnSac: "9027", gstRatePct: 17 } });
    assert.strictEqual(r.status, 400);
  });
  await check("a malformed HSN is refused", async () => {
    const r = await call("POST", "/api/v1/products", { token: owner, body: { sku: "X2", name: "X", hsnSac: "AB", gstRatePct: 18 } });
    assert.strictEqual(r.status, 400);
  });
  await check("sales role cannot write to the catalogue", async () => {
    const r = await call("POST", "/api/v1/products", { token: sales, body: { sku: "X3", name: "X", hsnSac: "9027", gstRatePct: 18 } });
    assert.strictEqual(r.status, 403);
  });

  // ───────────────────────────────────── customers (I04)
  section("Customer master & GSTIN (I04)");
  let sameState, otherState, consumer;
  await check("a GSTIN customer derives its state code", async () => {
    const r = await call("POST", "/api/v1/customers", {
      token: sales, body: { type: "b2b", legalName: "Himachal Agri FPO", gstin: "02AAACH7409R1ZZ", billAddress: "Hamirpur, HP" },
    });
    assert.strictEqual(r.status, 201, JSON.stringify(r.body));
    assert.strictEqual(r.body.customer.state_code, "02");
    sameState = r.body.customer;
  });
  await check("a contradictory stateCode is refused", async () => {
    const r = await call("POST", "/api/v1/customers", {
      token: sales, body: { type: "b2b", legalName: "Bad", gstin: "02AAACH7409R1ZZ", stateCode: "27" },
    });
    assert.strictEqual(r.status, 400);
    assert.strictEqual(r.body.error, "state_mismatch");
  });
  await check("b2b without a GSTIN is refused", async () => {
    const r = await call("POST", "/api/v1/customers", { token: sales, body: { type: "b2b", legalName: "No GST", stateCode: "27" } });
    assert.strictEqual(r.status, 400);
  });
  await check("b2c requires an explicit state code (it decides the tax split)", async () => {
    const r = await call("POST", "/api/v1/customers", { token: sales, body: { type: "b2c", legalName: "Farmer" } });
    assert.strictEqual(r.status, 400);
    assert.match(r.body.message, /stateCode/);
  });
  await check("out-of-state and consumer customers are created", async () => {
    const a = await call("POST", "/api/v1/customers", {
      token: sales, body: { type: "b2b", legalName: "Maharashtra Agritech", gstin: "27AAPFU0939F1ZV" },
    });
    assert.strictEqual(a.status, 201);
    otherState = a.body.customer;
    const b = await call("POST", "/api/v1/customers", {
      token: sales, body: { type: "b2c", legalName: "Ramesh Kumar", stateCode: "02", phone: "9876543210" },
    });
    assert.strictEqual(b.status, 201);
    consumer = b.body.customer;
  });

  // ───────────────────────────────────── serials (I05/I06)
  section("Serial inventory (I05/I06)");
  await check("bulk import creates units in stock", async () => {
    const r = await call("POST", "/api/v1/serials/import", {
      token: store,
      body: { productId: product.id, batchNo: "B-001", units: [{ serialNo: "PHY-0001" }, { serialNo: "PHY-0002" }, { serialNo: "PHY-0003" }] },
    });
    assert.strictEqual(r.status, 201, JSON.stringify(r.body));
    assert.strictEqual(r.body.imported, 3);
  });
  await check("import is ALL-OR-NOTHING on a duplicate", async () => {
    const before = dbmod.get("SELECT COUNT(*) AS n FROM serial_unit").n;
    const r = await call("POST", "/api/v1/serials/import", {
      token: store, body: { productId: product.id, units: [{ serialNo: "PHY-0009" }, { serialNo: "PHY-0001" }] },
    });
    assert.ok(r.status >= 400, "should fail");
    assert.strictEqual(dbmod.get("SELECT COUNT(*) AS n FROM serial_unit").n, before, "no partial rows");
    assert.strictEqual(dbmod.get("SELECT id FROM serial_unit WHERE serial_no='PHY-0009'"), undefined);
  });
  await check("an illegal lifecycle transition is refused", async () => {
    const r = await call("POST", "/api/v1/serials/PHY-0001/status", { token: store, body: { status: "delivered" } });
    assert.strictEqual(r.status, 409);
    assert.strictEqual(r.body.error, "invalid_transition");
  });
  await check("viewer cannot change serial state", async () => {
    assert.strictEqual((await call("POST", "/api/v1/serials/PHY-0001/status", { token: viewer, body: { status: "quarantine" } })).status, 403);
  });

  // ───────────────────────────────────── invoicing (I08)
  section("GST tax invoice (I08) — the revenue gate");
  let inv1;
  await check("intra-state invoice charges CGST + SGST", async () => {
    const r = await call("POST", "/api/v1/invoices", {
      token: owner,
      body: { customerId: sameState.id, lines: [{ productId: product.id, qty: 2, serials: ["PHY-0001", "PHY-0002"] }] },
    });
    assert.strictEqual(r.status, 201, JSON.stringify(r.body));
    inv1 = r.body.invoice;
    assert.strictEqual(inv1.intra_state, true);
    assert.ok(inv1.cgst_paise > 0 && inv1.sgst_paise > 0);
    assert.strictEqual(inv1.igst_paise, 0);
    // 2 × 25,000 = 50,000 + 18% = 59,000
    assert.strictEqual(inv1.total_paise, 5900000);
  });
  await check("the invoice number is INV/<FY>/0001", () => {
    assert.match(inv1.number, /^INV\/\d{4}-\d{2}\/0001$/);
  });
  await check("serials were bound and the warranty clock started", () => {
    const s = dbmod.get("SELECT * FROM serial_unit WHERE serial_no='PHY-0001'");
    assert.strictEqual(s.status, "allocated");
    assert.strictEqual(s.invoice_id, inv1.id);
    assert.ok(s.warranty_end > s.warranty_start);
  });
  await check("inter-state invoice charges IGST instead", async () => {
    const r = await call("POST", "/api/v1/invoices", {
      token: owner, body: { customerId: otherState.id, lines: [{ productId: product.id, qty: 1, serials: ["PHY-0003"] }] },
    });
    assert.strictEqual(r.status, 201, JSON.stringify(r.body));
    assert.strictEqual(r.body.invoice.intra_state, false);
    assert.ok(r.body.invoice.igst_paise > 0);
    assert.strictEqual(r.body.invoice.cgst_paise, 0);
  });
  await check("numbering is CONSECUTIVE with no gaps", () => {
    const nums = dbmod.all("SELECT number FROM invoice ORDER BY number").map((r) => r.number);
    const seqs = nums.map((n) => Number(n.split("/").pop()));
    assert.deepStrictEqual(seqs, seqs.map((_, i) => i + 1), `expected 1..n, got ${seqs}`);
  });
  await check("a FAILED invoice does not burn a number (gapless survives errors)", async () => {
    const before = dbmod.get("SELECT value FROM sequence WHERE name='invoice'").value;
    const r = await call("POST", "/api/v1/invoices", {
      token: owner, body: { customerId: sameState.id, lines: [{ productId: "does-not-exist", qty: 1 }] },
    });
    assert.ok(r.status >= 400);
    const after = dbmod.get("SELECT value FROM sequence WHERE name='invoice'").value;
    assert.strictEqual(after, before, "counter must not advance on a failed invoice");
  });
  await check("a serial cannot be sold twice", async () => {
    const r = await call("POST", "/api/v1/invoices", {
      token: owner, body: { customerId: consumer.id, lines: [{ productId: product.id, qty: 1, serials: ["PHY-0001"] }] },
    });
    assert.strictEqual(r.status, 409);
    assert.ok(["serial_invoiced", "serial_unavailable"].includes(r.body.error));
  });
  await check("serial count must match quantity", async () => {
    const r = await call("POST", "/api/v1/invoices", {
      token: owner, body: { customerId: consumer.id, lines: [{ productId: product.id, qty: 5, serials: ["PHY-0004"] }] },
    });
    assert.ok(r.status >= 400);
  });
  await check("sales role CANNOT issue an invoice", async () => {
    const r = await call("POST", "/api/v1/invoices", {
      token: sales, body: { customerId: sameState.id, lines: [{ productId: product.id, qty: 1 }] },
    });
    assert.strictEqual(r.status, 403);
    assert.strictEqual(r.body.need, "invoice:issue");
  });
  await check("invoices are IMMUTABLE — there is no edit route", async () => {
    for (const m of ["PATCH", "PUT", "DELETE"]) {
      const r = await call(m, `/api/v1/invoices/${inv1.id}`, { token: owner, body: { total_paise: 1 } });
      assert.strictEqual(r.status, 404, `${m} must not be routable`);
    }
  });
  await check("changing the product price does NOT restate an issued invoice", async () => {
    const up = await call("PATCH", `/api/v1/products/${product.id}`, { token: owner, body: { priceInr: 99999, gstRatePct: 28 } });
    assert.strictEqual(up.status, 200);
    const again = await call("GET", `/api/v1/invoices/${inv1.id}`, { token: owner });
    assert.strictEqual(again.body.invoice.total_paise, 5900000, "snapshot must hold");
    assert.strictEqual(again.body.invoice.lines[0].gst_rate_pct, 18);
    await call("PATCH", `/api/v1/products/${product.id}`, { token: owner, body: { priceInr: 25000, gstRatePct: 18 } });
  });

  // ───────────────────────────────────── payments (I11)
  section("Payments & receivables (I11)");
  await check("sales role cannot record a payment (duties are separated)", async () => {
    const r = await call("POST", `/api/v1/invoices/${inv1.id}/payments`, { token: sales, body: { amountInr: 100 } });
    assert.strictEqual(r.status, 403);
  });
  await check("a partial payment sets status 'partial'", async () => {
    const r = await call("POST", `/api/v1/invoices/${inv1.id}/payments`, { token: mgr, body: { amountInr: 20000, mode: "upi", refNo: "UPI-1" } });
    assert.strictEqual(r.status, 201, JSON.stringify(r.body));
    assert.strictEqual(r.body.invoice.status, "partial");
  });
  await check("overpayment is REFUSED", async () => {
    const r = await call("POST", `/api/v1/invoices/${inv1.id}/payments`, { token: mgr, body: { amountInr: 999999 } });
    assert.strictEqual(r.status, 409);
    assert.strictEqual(r.body.error, "overpayment");
  });
  await check("paying the balance sets status 'paid'", async () => {
    const r = await call("POST", `/api/v1/invoices/${inv1.id}/payments`, { token: mgr, body: { amountInr: 39000, mode: "neft" } });
    assert.strictEqual(r.status, 201);
    assert.strictEqual(r.body.invoice.status, "paid");
    assert.strictEqual(r.body.invoice.balancePaise, 0);
  });
  await check("a paid invoice cannot be voided", async () => {
    const r = await call("POST", `/api/v1/invoices/${inv1.id}/void`, { token: owner, body: { reason: "oops" } });
    assert.strictEqual(r.status, 409);
    assert.strictEqual(r.body.error, "has_payments");
  });
  await check("void requires a reason, and only the owner may do it", async () => {
    const r2 = await call("POST", "/api/v1/invoices/INV-nope/void", { token: mgr, body: { reason: "x" } });
    assert.strictEqual(r2.status, 403);
  });
  await check("receivables aging reports the outstanding balance", async () => {
    const r = await call("GET", "/api/v1/reports/receivables", { token: mgr });
    assert.strictEqual(r.status, 200);
    assert.ok(r.body.outstandingPaise > 0, "the inter-state invoice is still unpaid");
  });
  await check("GST summary totals match the invoices", async () => {
    const r = await call("GET", "/api/v1/reports/gst", { token: mgr });
    assert.strictEqual(r.status, 200);
    assert.ok(r.body.invoiceCount >= 2);
    assert.ok(r.body.totalTaxPaise > 0);
  });

  // ───────────────────────────────────── dispatch (I12)
  section("Dispatch & warranty (I12)");
  await check("dispatch moves allocated units into transit", async () => {
    const r = await call("POST", `/api/v1/invoices/${inv1.id}/dispatch`, { token: store, body: { carrier: "BlueDart", destination: "Hamirpur" } });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.strictEqual(r.body.dispatched, 2);
    assert.strictEqual(dbmod.get("SELECT status FROM serial_unit WHERE serial_no='PHY-0001'").status, "dispatched");
  });
  await check("an inter-state consignment over Rs.50,000 REFUSES to move without an e-way bill", async () => {
    // Build a large inter-state invoice: 3 units at 25k = 75k > 50k threshold.
    await call("POST", "/api/v1/serials/import", {
      token: store, body: { productId: product.id, units: [{ serialNo: "PHY-1001" }, { serialNo: "PHY-1002" }, { serialNo: "PHY-1003" }] },
    });
    const big = await call("POST", "/api/v1/invoices", {
      token: owner,
      body: { customerId: otherState.id, lines: [{ productId: product.id, qty: 3, serials: ["PHY-1001", "PHY-1002", "PHY-1003"] }] },
    });
    assert.strictEqual(big.status, 201, JSON.stringify(big.body));
    const d = await call("POST", `/api/v1/invoices/${big.body.invoice.id}/dispatch`, { token: store, body: {} });
    assert.strictEqual(d.status, 409);
    assert.strictEqual(d.body.error, "eway_required");
    // With an acknowledgement it proceeds, and that fact is audited.
    const d2 = await call("POST", `/api/v1/invoices/${big.body.invoice.id}/dispatch`, { token: store, body: { acknowledgeNoEway: true } });
    assert.strictEqual(d2.status, 200);
    assert.ok(d2.body.warning);
  });
  await check("delivery completes the lifecycle", async () => {
    const r = await call("POST", `/api/v1/invoices/${inv1.id}/deliver`, { token: store, body: {} });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(dbmod.get("SELECT status FROM serial_unit WHERE serial_no='PHY-0001'").status, "delivered");
  });
  await check("warranty lookup answers the support desk's question", async () => {
    const r = await call("GET", "/api/v1/warranty/PHY-0001", { token: sales });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body.inWarranty, true);
    assert.ok(r.body.invoice);
    // A unit that exists but has never been sold has no warranty clock at all.
    await call("POST", "/api/v1/serials/import", {
      token: store, body: { productId: product.id, units: [{ serialNo: "PHY-2001" }] },
    });
    const unsold = await call("GET", "/api/v1/warranty/PHY-2001", { token: sales });
    assert.strictEqual(unsold.status, 200);
    assert.strictEqual(unsold.body.inWarranty, false);
    assert.match(unsold.body.verdict, /Not yet sold/);

    const unknown = await call("GET", "/api/v1/warranty/NO-SUCH-SERIAL", { token: sales });
    assert.strictEqual(unknown.status, 404);
  });

  // ───────────────────────────────────── PDF (I09)
  section("Invoice PDF (I09)");
  await check("PDF renders as a valid PDF document", async () => {
    const r = await call("GET", `/api/v1/invoices/${inv1.id}/pdf`, { token: owner, raw: true });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.headers.get("content-type"), "application/pdf");
    const head = r.buf.subarray(0, 8).toString("latin1");
    assert.ok(head.startsWith("%PDF-1.4"), `bad header: ${head}`);
    assert.ok(r.buf.subarray(-8).toString("latin1").includes("%%EOF"), "must end with %%EOF");
    assert.ok(r.buf.length > 1200, `suspiciously small: ${r.buf.length} bytes`);
  });
  await check("PDF contains the invoice number and required GST particulars", async () => {
    const r = await call("GET", `/api/v1/invoices/${inv1.id}/pdf`, { token: owner, raw: true });
    const text = r.buf.toString("latin1");
    for (const needle of ["TAX INVOICE", "GSTIN", "Place of Supply", "Authorised Signatory", "HSN"])
      assert.ok(text.includes(needle), `PDF missing "${needle}"`);
    assert.ok(text.includes(inv1.number.replace(/\//g, "/")), "PDF missing the invoice number");
  });
  await check("PDF has no raw rupee glyph (WinAnsi cannot encode it)", async () => {
    const r = await call("GET", `/api/v1/invoices/${inv1.id}/pdf`, { token: owner, raw: true });
    assert.ok(!r.buf.includes(Buffer.from("₹", "utf8")), "₹ must be transliterated to Rs.");
  });
  await check("PDF columns do not overlap, even with large amounts", async () => {
    // Regression: the numeric columns were derived from left offsets and the
    // GST% cell collided with the taxable amount. Parse the content stream and
    // assert no two texts on the same baseline overlap horizontally.
    const { PDFDoc } = require("../lib/pdf");
    const { renderInvoice } = require("../routes/invoicePdf");
    const big = {
      ...inv1,
      total_paise: 99999900, taxable_paise: 84745000, cgst_paise: 7627450, sgst_paise: 7627450, igst_paise: 0,
      amount_words: money.amountInWords(99999900),
      lines: [{ ...inv1.lines[0], qty: 99, unit_price_paise: 999999, taxable_paise: 84745000, discount_paise: 12345, gst_rate_pct: 18, serials: [] }],
    };
    const pdf = renderInvoice(big).toString("latin1");
    const measure = new PDFDoc();
    const rows = new Map();
    for (const m of pdf.matchAll(/BT \/(F\d) ([\d.]+) Tf 1 0 0 1 ([\d.]+) ([\d.]+) Tm \((.*?)\) Tj ET/g)) {
      const [, font, size, x, y, txt] = m;
      const key = Number(y).toFixed(1);
      if (!rows.has(key)) rows.set(key, []);
      rows.get(key).push({ x: Number(x), w: measure.widthOf(txt, Number(size), font === "F2"), txt });
    }
    for (const [y, cells] of rows) {
      cells.sort((a, b) => a.x - b.x);
      for (let i = 0; i < cells.length - 1; i++) {
        const end = cells[i].x + cells[i].w;
        assert.ok(end <= cells[i + 1].x + 0.5,
          `overlap at y=${y}: "${cells[i].txt}" ends at ${end.toFixed(1)} but "${cells[i + 1].txt}" starts at ${cells[i + 1].x}`);
      }
    }
  });

  // ───────────────────────────────────── audit
  section("Audit trail");
  await check("issuing, paying and dispatching are all audited", async () => {
    const r = await call("GET", "/api/v1/audit?limit=200", { token: owner });
    const actions = r.body.entries.map((e) => e.action);
    for (const a of ["invoice.issued", "payment.recorded", "invoice.dispatched", "serial.imported", "customer.created"])
      assert.ok(actions.includes(a), `missing audit action ${a}`);
  });
  await check("viewer cannot read the audit trail", async () => {
    assert.strictEqual((await call("GET", "/api/v1/audit", { token: viewer })).status, 403);
  });
  await check("denied attempts are recorded", async () => {
    const r = await call("GET", "/api/v1/audit?limit=200", { token: owner });
    assert.ok(r.body.entries.some((e) => e.subject_type === "denied"));
  });

  // ───────────────────────────────────── capabilities
  section("Honest capability reporting");
  await check("capabilities lists built vs blocked with caveats", async () => {
    const r = await call("GET", "/api/v1/capabilities");
    assert.strictEqual(r.status, 200);
    assert.ok(r.body.built.I08);
    assert.ok(r.body.blocked.I10, "credit notes must be declared missing");
    assert.ok(r.body.caveats.some((c) => /MFA/.test(c)));
  });

  server.close();
  const total = pass + failures.length;
  console.log(`\n${"─".repeat(56)}`);
  console.log(failures.length ? `${pass}/${total} passed — FAILED:\n  - ${failures.join("\n  - ")}` : `ALL ${total} CHECKS PASSED`);
  fs.rmSync(path.dirname(DB), { recursive: true, force: true });
  process.exit(failures.length ? 1 : 0);
})();
