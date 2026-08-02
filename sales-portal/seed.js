// Demo seed — a realistic starting point for evaluating the portal.
// Safe to run only on an empty database; refuses otherwise so it can never
// scribble on real books.
const { get, run, setSetting } = require("./lib/db");
const auth = require("./lib/auth");

if (get("SELECT COUNT(*) AS n FROM invoice").n > 0) {
  console.error("Refusing to seed: this database already has invoices.");
  process.exit(1);
}

setSetting("company", {
  legalName: "Dotasara Agrotech", gstin: "02AAPFU0939F1ZV", stateCode: "02",
  pan: "AAPFU0939F", address: "Hamirpur, Himachal Pradesh 177001",
  email: "accounts@dotasaraagrotech.in", phone: "", bank: null,
});

const pid = auth.uid();
run(`INSERT INTO product(id,sku,name,kind,hsn_sac,gst_rate_pct,price_paise,warranty_months,active,created_at)
     VALUES(?,?,?,?,?,?,?,?,1,?)`,
  pid, "PHY-100", "PHYTOSPEX Soil Spectrometer", "device", "90271000", 18, 2500000, 12, auth.nowIso());

const cid = auth.uid();
run(`INSERT INTO customer(id,type,legal_name,gstin,state_code,bill_address,phone,credit_terms_days,created_at)
     VALUES(?,?,?,?,?,?,?,?,?)`,
  cid, "b2b", "Himachal Agri Producer Co.", "02AAACH7409R1ZZ", "02", "Hamirpur, HP", "9876543210", 30, auth.nowIso());

["PHY-0001", "PHY-0002", "PHY-0003", "PHY-0004", "PHY-0005"].forEach((sn) =>
  run(`INSERT INTO serial_unit(id,serial_no,product_id,batch_no,status,location,created_at)
       VALUES(?,?,?,?,'in_stock','factory',?)`, auth.uid(), sn, pid, "B-001", auth.nowIso()));

console.log("Seeded: company, 1 product, 1 customer, 5 serials in stock.");
