// I03 — product catalog. THE product-agnostic surface.
//
// "PHYTOSPEX is the first product, never a hard-coded one. Products, HSN codes,
// GST rates, warranty terms... are data." Nothing in this portal names a device;
// adding ENTOVE or OJAS is a POST to this endpoint.
//
// HSN and GST rate live on the product because that is what the invoice line
// copies at issue time — see routes/invoices.js, which SNAPSHOTS these values so
// that changing a price tomorrow cannot alter an invoice raised today.
const { all, get, run } = require("../lib/db");
const { uid, nowIso, requireAuth } = require("../lib/auth");
const rbac = require("../lib/rbac");
const audit = require("../lib/audit");
const { json, fail } = require("../lib/http");
const { paise, toRupees } = require("../lib/money");

const KINDS = ["device", "accessory", "consumable", "service", "spare"];
// GST slabs in force in India. Free-typing a rate is how you end up filing a
// return with 18.5% on it.
const GST_RATES = [0, 0.25, 3, 5, 12, 18, 28];

const clean = (s) => String(s ?? "").trim();

const publicProduct = (p) => ({
  ...p,
  active: !!p.active,
  pricePaise: p.price_paise,
  priceInr: toRupees(p.price_paise),
});

async function register(router) {
  router.get("/api/v1/products", requireAuth, rbac.require("product:read"), async (req, res) => {
    const rows = req.query.all === "1"
      ? await all("SELECT * FROM product ORDER BY name")
      : await all("SELECT * FROM product WHERE active = 1 ORDER BY name");
    json(res, 200, { products: rows.map(publicProduct), count: rows.length });
  });

  router.get("/api/v1/products/:id", requireAuth, rbac.require("product:read"), async (req, res) => {
    const p = await get("SELECT * FROM product WHERE id = ? OR sku = ?", req.params.id, req.params.id);
    if (!p) return fail(res, 404, "not_found", "No such product.");
    json(res, 200, { product: publicProduct(p) });
  });

  router.post("/api/v1/products", requireAuth, rbac.require("product:write"), async (req, res) => {
    const b = req.body || {};
    const sku = clean(b.sku).toUpperCase();
    const name = clean(b.name);
    if (!sku || !name) return fail(res, 400, "invalid", "sku and name are required.");
    if (await get("SELECT id FROM product WHERE sku = ?", sku))
      return fail(res, 409, "duplicate", `SKU ${sku} already exists.`);

    const kind = b.kind || "device";
    if (!KINDS.includes(kind))
      return fail(res, 400, "invalid", `kind must be one of ${KINDS.join(", ")}.`);

    const rate = Number(b.gstRatePct);
    if (!GST_RATES.includes(rate))
      return fail(res, 400, "invalid", `gstRatePct must be a GST slab: ${GST_RATES.join(", ")}.`, { allowed: GST_RATES });

    const hsn = clean(b.hsnSac);
    if (!/^\d{4,8}$/.test(hsn))
      return fail(res, 400, "invalid", "hsnSac must be 4–8 digits (HSN for goods, SAC for services).");

    const price = b.pricePaise != null ? Math.round(Number(b.pricePaise)) : paise(b.priceInr || 0);
    if (!Number.isFinite(price) || price < 0)
      return fail(res, 400, "invalid", "price must be a non-negative amount.");

    if (b.warrantyMonths != null && !(Number.isInteger(Number(b.warrantyMonths)) && Number(b.warrantyMonths) >= 0 && Number(b.warrantyMonths) <= 120))
      return fail(res, 400, "invalid", "warrantyMonths must be a whole number from 0 to 120.");

    const p = {
      id: uid(), sku, name, kind,
      hw_rev: clean(b.hwRev) || null,
      hsn_sac: hsn,
      gst_rate_pct: rate,
      price_paise: price,
      warranty_months: b.warrantyMonths != null ? Number(b.warrantyMonths) : 12,
      active: 1,
      created_at: nowIso(),
    };
    await run(
      `INSERT INTO product(id, sku, name, kind, hw_rev, hsn_sac, gst_rate_pct, price_paise, warranty_months, active, created_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
      p.id, p.sku, p.name, p.kind, p.hw_rev, p.hsn_sac, p.gst_rate_pct,
      p.price_paise, p.warranty_months, p.active, p.created_at,
    );
    await audit.record(req, { action: "product.created", subjectType: "product", subjectId: p.id, meta: { sku, name } });
    json(res, 201, { product: publicProduct(p) });
  });

  router.patch("/api/v1/products/:id", requireAuth, rbac.require("product:write"), async (req, res) => {
    const p = await get("SELECT * FROM product WHERE id = ?", req.params.id);
    if (!p) return fail(res, 404, "not_found", "No such product.");
    const b = req.body || {};

    if (b.gstRatePct != null && !GST_RATES.includes(Number(b.gstRatePct)))
      return fail(res, 400, "invalid", `gstRatePct must be a GST slab: ${GST_RATES.join(", ")}.`);
    if (b.hsnSac != null && !/^\d{4,8}$/.test(clean(b.hsnSac)))
      return fail(res, 400, "invalid", "hsnSac must be 4–8 digits.");

    if (b.pricePaise != null || b.priceInr != null) {
      const np = b.pricePaise != null ? Math.round(Number(b.pricePaise)) : paise(b.priceInr);
      if (!Number.isFinite(np) || np < 0)
        return fail(res, 400, "invalid", "price must be a non-negative amount.");
    }
    if (b.warrantyMonths != null && !(Number.isInteger(Number(b.warrantyMonths)) && Number(b.warrantyMonths) >= 0 && Number(b.warrantyMonths) <= 120))
      return fail(res, 400, "invalid", "warrantyMonths must be a whole number from 0 to 120.");

    const next = {
      name: b.name != null ? clean(b.name) : p.name,
      kind: b.kind != null ? b.kind : p.kind,
      hw_rev: b.hwRev != null ? clean(b.hwRev) : p.hw_rev,
      hsn_sac: b.hsnSac != null ? clean(b.hsnSac) : p.hsn_sac,
      gst_rate_pct: b.gstRatePct != null ? Number(b.gstRatePct) : p.gst_rate_pct,
      price_paise: b.pricePaise != null ? Math.round(Number(b.pricePaise))
        : b.priceInr != null ? paise(b.priceInr) : p.price_paise,
      warranty_months: b.warrantyMonths != null ? Number(b.warrantyMonths) : p.warranty_months,
      active: b.active != null ? (b.active ? 1 : 0) : p.active,
    };
    await run(
      `UPDATE product SET name=?, kind=?, hw_rev=?, hsn_sac=?, gst_rate_pct=?, price_paise=?, warranty_months=?, active=? WHERE id=?`,
      next.name, next.kind, next.hw_rev, next.hsn_sac, next.gst_rate_pct,
      next.price_paise, next.warranty_months, next.active, p.id,
    );
    // Price/tax changes are audited with before→after: an auditor will ask.
    await audit.record(req, {
      action: "product.updated", subjectType: "product", subjectId: p.id,
      meta: { before: { price_paise: p.price_paise, gst_rate_pct: p.gst_rate_pct }, after: { price_paise: next.price_paise, gst_rate_pct: next.gst_rate_pct } },
    });
    json(res, 200, { product: publicProduct(await get("SELECT * FROM product WHERE id = ?", p.id)) });
  });

  router.get("/api/v1/meta/gst-rates", requireAuth, (req, res) =>
    json(res, 200, { rates: GST_RATES, kinds: KINDS }));
}

module.exports = { register, KINDS, GST_RATES };
