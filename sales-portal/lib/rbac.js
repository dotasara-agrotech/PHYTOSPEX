// I02 — RBAC for the sales portal.
//
// Same shape as the HR portal's matrix so the eventual central model (B07) has
// one pattern to absorb, but the roles are commerce roles.
//
// The rule that matters here: **issuing and voiding invoices is separated from
// recording payments**, and nobody below `manager` can do either. That is the
// beginning of segregation of duties — a `sales` user can quote and dispatch,
// but cannot both raise an invoice and mark it paid.
const ROLES = ["owner", "manager", "sales", "store", "viewer"];

const MATRIX = {
  // Catalogue (I03)
  "product:read": ["owner", "manager", "sales", "store", "viewer"],
  "product:write": ["owner", "manager"],

  // Customers (I04)
  "customer:read": ["owner", "manager", "sales", "viewer"],
  "customer:write": ["owner", "manager", "sales"],

  // Serial inventory (I05)
  "serial:read": ["owner", "manager", "sales", "store", "viewer"],
  "serial:write": ["owner", "manager", "store"],
  "serial:import": ["owner", "manager", "store"],

  // Invoicing (I08) — the money gate
  "invoice:read": ["owner", "manager", "sales", "viewer"],
  "invoice:issue": ["owner", "manager"],
  "invoice:void": ["owner"], // strictest: a void destroys a legal document's effect

  // Payments (I11) — deliberately NOT the same people who issue
  "payment:read": ["owner", "manager", "viewer"],
  "payment:record": ["owner", "manager"],

  // Dispatch (I12)
  "dispatch:write": ["owner", "manager", "store"],

  // Oversight
  "audit:read": ["owner", "manager"],
  "staff:manage": ["owner"],
  "report:read": ["owner", "manager", "viewer"],
};

function can(actor, permission) {
  if (!actor || !actor.role) return false;
  const allowed = MATRIX[permission];
  if (!allowed) return false; // unknown permission → deny, never default-allow
  return allowed.includes(actor.role);
}

/** Router guard: require(permission) */
function require_(permission) {
  return function (req, res, next) {
    if (!can(req.actor, permission)) {
      const { fail } = require("./http");
      return fail(res, 403, "forbidden", "Your role does not permit this action.", {
        need: permission,
        role: req.actor ? req.actor.role : null,
      });
    }
    next();
  };
}

const permissionsFor = (actor) => Object.keys(MATRIX).filter((p) => can(actor, p));

module.exports = { ROLES, MATRIX, can, require: require_, permissionsFor };
