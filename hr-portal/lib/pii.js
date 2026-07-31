// PII classification for the HR portal — a working subset of D08 (PII
// classification & tagging), enforced at the API boundary rather than left to
// documentation.
//
// WHY THIS FILE EXISTS
// Track J is the highest-sensitivity system in the company. The fields that make
// it so — Aadhaar, PAN, bank account, salary — are exactly the ones that need
// J08 (field-level encryption), which needs B10 (KMS / Secret Manager). Neither
// exists yet. So rather than storing them in a plaintext JSON file and writing a
// TODO, this module REFUSES them at the boundary: a request carrying a
// restricted field is rejected with 422 and a pointer to the blocking phase.
//
// The classification is the deliverable. Flipping restricted → encrypted once
// J08 lands is a change here, not a change across every route.

/** Never stored until J08 (field-level encryption) + B10 (KMS) exist. */
const RESTRICTED = [
  "aadhaar", "aadhaarNumber", "uid",
  "pan", "panNumber",
  "bankAccount", "accountNumber", "bankAccountNumber", "ifsc", "bankIfsc", "upi",
  "salary", "ctc", "grossPay", "netPay", "basicPay",
  "passport", "passportNumber",
  "medical", "medicalInfo", "disability", "bloodGroup",
  "religion", "caste", "category",
];

/** Stored, but masked in list views and audited whenever read in full. */
const SENSITIVE = [
  "personalEmail", "phone", "personalPhone", "dob", "dateOfBirth",
  "address", "emergencyContact", "emergencyPhone", "maritalStatus", "gender",
];

/** Ordinary operational fields — no special handling. */
const INTERNAL = [
  "id", "empCode", "name", "workEmail", "designation", "department",
  "managerId", "employmentType", "joinedOn", "exitedOn", "status", "location",
  "createdAt", "updatedAt",
];

const lower = (s) => String(s || "").toLowerCase();
const restrictedSet = new Set(RESTRICTED.map(lower));
const sensitiveSet = new Set(SENSITIVE.map(lower));

function classify(field) {
  const f = lower(field);
  if (restrictedSet.has(f)) return "restricted";
  if (sensitiveSet.has(f)) return "sensitive";
  return "internal";
}

/**
 * Find restricted keys in a request body. Matches on the exact key name and on
 * obvious embeddings ("employeeAadhaar", "bank_account_no") so a rename doesn't
 * quietly slip a regulated identifier into the store.
 */
function findRestricted(body = {}) {
  const hits = [];
  const walk = (obj, path = "") => {
    if (!obj || typeof obj !== "object") return;
    for (const key of Object.keys(obj)) {
      const full = path ? `${path}.${key}` : key;
      const norm = lower(key).replace(/[^a-z0-9]/g, "");
      const hit =
        restrictedSet.has(lower(key)) ||
        [...restrictedSet].some((r) => norm.includes(r.replace(/[^a-z0-9]/g, "")) && r.length > 3);
      if (hit) hits.push(full);
      else walk(obj[key], full);
    }
  };
  walk(body);
  return [...new Set(hits)];
}

/** Express guard: 422 any request carrying a field we are not yet safe to hold. */
function rejectRestricted(req, res, next) {
  const hits = findRestricted(req.body);
  if (!hits.length) return next();
  return res.status(422).json({
    error: "restricted_field",
    message:
      "This portal cannot yet store Aadhaar, PAN, bank, salary or health data. " +
      "Field-level encryption (J08) and managed keys (B10) must land first — " +
      "storing these in the current plaintext store would be a DPDP violation.",
    fields: hits,
    blockedBy: ["J08", "B10", "D08"],
  });
}

/** Mask a value for list views: keep the shape, drop the content. */
function mask(value) {
  const s = String(value ?? "");
  if (!s) return s;
  if (s.includes("@")) {
    const [u, d] = s.split("@");
    return `${u.slice(0, 2)}${"•".repeat(Math.max(1, u.length - 2))}@${d}`;
  }
  if (s.length <= 4) return "•".repeat(s.length);
  return `${"•".repeat(s.length - 4)}${s.slice(-4)}`;
}

/** Project an employee for a list view — sensitive fields masked. */
function maskEmployee(emp) {
  const out = { ...emp };
  for (const key of Object.keys(out)) {
    if (classify(key) === "sensitive" && out[key]) out[key] = mask(out[key]);
  }
  return out;
}

/** Which sensitive fields a record actually carries (for the audit entry). */
function sensitiveFieldsIn(obj = {}) {
  return Object.keys(obj).filter((k) => classify(k) === "sensitive" && obj[k]);
}

module.exports = {
  RESTRICTED, SENSITIVE, INTERNAL,
  classify, findRestricted, rejectRestricted,
  mask, maskEmployee, sensitiveFieldsIn,
};
