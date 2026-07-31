// J11 — asset assignment: laptops, phones, and **demo device serials**.
//
// The demo-device case is why this matters beyond IT bookkeeping: a PHYTOSPEX
// unit issued to a field employee is the same serial the sales portal tracks in
// its serial registry (I05) and the same serial the fleet sees syncing scans.
// `serial` here is deliberately the same identifier so the two can be joined
// when I05 exists — that link is the point, not an accident.
const db = require("../lib/db");
const rbac = require("../lib/rbac");

const KINDS = ["laptop", "phone", "demo_device", "sim", "accessory", "other"];
const clean = (s) => String(s ?? "").trim();

function register(app, audit, requireAuth) {
  // --- list ---
  app.get("/api/v1/assets", requireAuth, rbac.require("asset:read.self"), (req, res) => {
    const byId = Object.fromEntries(db.allEmployees().map((e) => [e.id, e]));
    const all = db.allAssets();

    // HR sees everything; everyone else sees only what is assigned to them.
    const rows = rbac.can(req.actor, "asset:read.all")
      ? all
      : all.filter((a) => a.assignedTo && a.assignedTo === req.actor.employeeId);

    res.json({
      assets: rows.map((a) => ({
        ...a,
        assignedToName: a.assignedTo && byId[a.assignedTo] ? byId[a.assignedTo].name : null,
      })),
      count: rows.length,
    });
  });

  // --- register a new asset ---
  app.post("/api/v1/assets", requireAuth, rbac.require("asset:assign"), (req, res) => {
    const b = req.body || {};
    const tag = clean(b.tag);
    if (!tag) return res.status(400).json({ error: "invalid", message: "tag is required." });
    if (b.kind && !KINDS.includes(b.kind))
      return res.status(400).json({ error: "invalid", message: `kind must be one of ${KINDS.join(", ")}.` });
    if (db.allAssets().some((a) => a.tag === tag))
      return res.status(409).json({ error: "duplicate", message: `Asset tag ${tag} already exists.` });

    const asset = {
      id: db.uid(),
      tag,
      kind: b.kind || "other",
      model: clean(b.model) || null,
      // Joins to the sales portal's serial registry (I05) once that exists.
      serial: clean(b.serial) || null,
      assignedTo: null,
      assignedAt: null,
      returnedAt: null,
      status: "in_stock",
      note: clean(b.note) || null,
      createdAt: db.nowIso(),
    };
    db.addAsset(asset);
    audit.record(req, { action: "asset.registered", subjectType: "asset", subjectId: asset.id, detail: `${asset.kind} ${asset.tag}` });
    res.status(201).json({ asset });
  });

  // --- assign ---
  app.post("/api/v1/assets/:id/assign", requireAuth, rbac.require("asset:assign"), (req, res) => {
    const asset = db.findAsset(req.params.id);
    if (!asset) return res.status(404).json({ error: "not_found" });
    if (asset.assignedTo && !asset.returnedAt)
      return res.status(409).json({ error: "already_assigned", message: "Return this asset before reassigning it." });

    const emp = db.findEmployee((req.body || {}).employeeId);
    if (!emp) return res.status(400).json({ error: "invalid", message: "employeeId does not match an employee." });
    if (emp.status === "exited")
      return res.status(409).json({ error: "exited", message: "This employee has exited — assets cannot be issued to them." });

    const updated = db.updateAsset(asset.id, {
      assignedTo: emp.id,
      assignedAt: db.nowIso(),
      returnedAt: null,
      status: "assigned",
    });
    audit.record(req, {
      action: "asset.assigned",
      subjectType: "asset",
      subjectId: asset.id,
      detail: `${asset.tag} → ${emp.empCode} (${emp.name})`,
    });
    res.json({ asset: updated });
  });

  // --- return ---
  app.post("/api/v1/assets/:id/return", requireAuth, rbac.require("asset:assign"), (req, res) => {
    const asset = db.findAsset(req.params.id);
    if (!asset) return res.status(404).json({ error: "not_found" });
    if (!asset.assignedTo || asset.returnedAt)
      return res.status(409).json({ error: "not_assigned", message: "This asset is not currently assigned." });

    const updated = db.updateAsset(asset.id, { returnedAt: db.nowIso(), status: "in_stock", assignedTo: null });
    audit.record(req, { action: "asset.returned", subjectType: "asset", subjectId: asset.id, detail: asset.tag });
    res.json({ asset: updated });
  });

  app.get("/api/v1/assets/kinds", requireAuth, (req, res) => res.json({ kinds: KINDS }));
}

module.exports = { register, KINDS };
