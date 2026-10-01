// File-backed JSON store for the HR portal. Same shape as the grower portal's
// db.js (no native deps, single writer) so the Postgres migration in D01 can
// follow one pattern across services.
//
// SEPARATE FILE, SEPARATE SERVICE — deliberately. HR data must not sit in the
// same store as grower/scan data: different sensitivity tier (T4 vs T2),
// different access rules, different retention. Standing principle 2 keeps the
// origins apart; this keeps the data apart.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const DATA_DIR = process.env.HR_DATA_DIR || path.join(__dirname, "..", "data");
const FILE = process.env.HR_STORE_FILE || path.join(DATA_DIR, "hr-store.json");

// `accounts` is deliberately absent: portal LOGINS moved to the shared identity
// store (B04). `sessions` stays — sessions are this service's own, so an HR
// sign-in mints nothing elsewhere. Employee data below is untouched.
const EMPTY = {
  sessions: {},
  employees: [],
  leaveTypes: [],
  leaveRequests: [],
  attendance: [],
  // HR-marked attendance, one entry per employee per day — present, half day,
  // absent, leave or off. Kept apart from the self check-ins above because the
  // two are different evidence. A correction replaces the entry; the audit
  // trail keeps what it said before.
  attendanceMarks: [],
  assets: [],
  lifecycle: [],
  // J23 — letter copy, one entry per VERSION. Never updated in place and never
  // deleted, because an issued letter names the version it was rendered from
  // and that version has to stay readable to explain the document years later.
  // Reverting writes a NEW version carrying the old text rather than removing
  // anything. Version 0 is the built-in wording in lib/letterCopy.js and has no
  // record here, which is why an untouched deployment stores nothing at all.
  letterCopy: [],
  // J20 — the holiday calendar the leave engine did without. Public holidays
  // close the office and belong to nobody's entitlement; restricted ones are a
  // menu each employee chooses from and cost that employee a day. Both live
  // here so the calendar can show them; only the public ones are excluded from
  // a leave span. Nothing personal is stored — a holiday is a company fact.
  holidays: [],
  // J17 — the ISSUANCE REGISTER for letters and certificates. It records that a
  // document was issued, to whom, by whom, under what number, and the SHA-256 of
  // the bytes that were issued. It does NOT record what the letter said. An
  // offer letter states a salary, and salary is a restricted field this service
  // will not store (see lib/pii.js). The hash is what makes a produced letter
  // verifiable later without keeping the figure — see routes/letters.js.
  //
  // NB. scripts/ops/check-classification.js scrapes this block with a plain
  // /(\w+)\s*:/ regex, so a colon inside these comments reads as a collection
  // name and fails the D08 gate. Keep prose here colon-free.
  documents: [],
  // J25 — the company notices register. Unlike the letter register above this
  // one keeps the FILE, because a notice is signed outside the portal, is
  // addressed to nobody in particular, and the signed PDF is the company copy
  // of record. The bytes live under data/notices and the entry keeps a
  // reference, the SHA-256 and what the signature check found. Withdrawn, never
  // deleted.
  notices: [],
  // J08 — the encrypted document vault. vaultFiles holds one entry per stored
  // file (whose, what kind, its hash and its WRAPPED data key); the bytes are
  // under data/vault, encrypted. vaultIdentifiers holds sealed PAN, bank and
  // the last four Aadhaar digits, one entry per employee and field. Neither
  // holds a readable value — see lib/vault.js.
  vaultFiles: [],
  vaultIdentifiers: [],
  // J09 — the careers form, one entry per VERSION, on the same rule as
  // letterCopy above. An application records the version it answered, so a
  // question deleted next month does not silently rewrite what somebody was
  // asked last month. Version 0 is the built-in form in lib/careers.js and has
  // no record here.
  careerForm: [],
  // J09 — applications from the public careers page (K11). This is the only
  // collection in the portal written by somebody who is not signed in, and the
  // only one with a file behind it. The résumé bytes are NOT here — they live
  // under data/resumes and the record keeps a reference and a hash, because
  // this whole file is rewritten on every single write.
  applications: [],
  audit: [],
  settings: {},
};

// The audit trail is the compliance artefact — it is NOT ring-buffered like the
// grower portal's event log. If it ever needs trimming, that is an archival job
// with its own retention policy (D09), not a silent overwrite.

function ensure() {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  if (!fs.existsSync(FILE)) fs.writeFileSync(FILE, JSON.stringify(EMPTY, null, 2));
}

function read() {
  ensure();
  return { ...EMPTY, ...JSON.parse(fs.readFileSync(FILE, "utf8")) };
}

function write(data) {
  ensure();
  fs.writeFileSync(FILE, JSON.stringify(data, null, 2));
}

const nowIso = () => new Date().toISOString();
const uid = () => crypto.randomUUID();

// B08 — session tokens are stored hashed. Shared with the other staff portals
// so all three answer "is this session still valid" the same way.
const { hashToken, shouldTouch } = require("../../shared/identity/session");

// B04 — portal LOGINS are no longer kept in this file. Identity (email,
// password, second factor, recovery codes) lives in the shared identity store,
// so one person has one account and ONE authenticator entry across the HR,
// sales and grower portals.
//
// This does NOT weaken the separation the header above describes: EMPLOYEE data
// — Aadhaar, PAN, bank, salary — stays in this file, in this service, under
// this service's access rules. What moved is only the credential used to sign
// in. Sessions also stay here, so an HR sign-in mints no session elsewhere.
//
// `role` and `employeeId` are HR's grant rather than shared identity: the store
// hoists them onto the record it returns, so `account.role` reads as before.
const { createIdentityStore } = require("../../shared/identity/store");

const IDENTITY_FILE = process.env.IDENTITY_STORE_FILE
  || path.join(process.env.IDENTITY_DATA_DIR || path.dirname(FILE), "identity.json");

const identity = createIdentityStore({ file: IDENTITY_FILE, service: "hr" });

module.exports = {
  storePath: () => FILE,
  _read: read,
  _write: write,

  // ---------- accounts (portal logins) — B04, SHARED identity store ----------
  // Names and shapes unchanged on purpose: routes/ and the test suite call
  // these exactly as before. Only the storage moved.
  identityPath: () => identity.path(),
  /** B07 — the accounts screen needs cross-portal reads; routes authorise. */
  identityStore: identity,
  /** Does this person already have an account in ANOTHER portal? */
  findAnyAccountByEmail: (email) => identity.findAnyByEmail(email),

  allAccounts: () => identity.all(),
  findAccountByEmail(email) {
    return identity.byEmail(email);
  },
  findAccountById(id) {
    return identity.byId(id);
  },
  addAccount(acc) {
    // If this person already works in the sales or grower portal, this GRANTS
    // them HR access instead of minting a second identity — and their existing
    // password and authenticator keep working. An HR admin therefore cannot use
    // "create account" to quietly reset a colleague's credentials.
    const { account } = identity.create(acc);
    return account;
  },
  updateAccount(id, patch) {
    return identity.update(id, patch);
  },
  removeAccount(id) {
    return identity.remove(id);
  },

  // ---------- sessions ----------
  // A session is only usable once `mfaOk` is true — see routes/auth.js. Storing
  // the half-authenticated session lets us audit "password ok, MFA pending".
  //
  // Sessions are keyed by the SHA-256 of the bearer token, never the token
  // itself (B08). This store is a plain JSON file on disk: anyone who can read
  // it — a backup, a stray volume mount, a container-escape — could previously
  // have lifted live tokens straight out of it and been signed in as anyone.
  // createdAt and lastSeenAt drive the absolute and idle timeouts; ip and
  // userAgent exist only so a person recognises their own devices.
  createSession(token, accountId, mfaOk = false, meta = {}) {
    const d = read();
    const at = nowIso();
    d.sessions[hashToken(token)] = {
      accountId, mfaOk, createdAt: at, lastSeenAt: at,
      mfaAt: mfaOk ? at : null,
      ip: meta.ip || null,
      userAgent: meta.userAgent || null,
    };
    write(d);
    return d.sessions[hashToken(token)];
  },
  getSession(token) {
    return read().sessions[hashToken(token)] || null;
  },
  markSessionMfa(token) {
    const d = read();
    const k = hashToken(token);
    if (!d.sessions[k]) return null;
    const at = nowIso();
    d.sessions[k].mfaOk = true;
    d.sessions[k].mfaAt = at;
    d.sessions[k].lastSeenAt = at;
    write(d);
    return d.sessions[k];
  },
  /** Keep the idle clock current, but only about once a minute. */
  touchSession(token, session) {
    if (!shouldTouch({ lastSeenAt: session.lastSeenAt })) return;
    const d = read();
    const k = hashToken(token);
    if (!d.sessions[k]) return;
    d.sessions[k].lastSeenAt = nowIso();
    write(d);
  },
  clearSession(token) {
    const d = read();
    delete d.sessions[hashToken(token)];
    write(d);
  },
  /** Revoke every session for an account — used on offboarding (B19). */
  clearSessionsFor(accountId) {
    const d = read();
    let n = 0;
    for (const t of Object.keys(d.sessions)) {
      if (d.sessions[t].accountId === accountId) {
        delete d.sessions[t];
        n++;
      }
    }
    if (n) write(d);
    return n;
  },
  /** Revoke every OTHER session, keeping the caller signed in (B08). */
  clearOtherSessions(accountId, keepToken) {
    const d = read();
    const keep = hashToken(keepToken);
    let n = 0;
    for (const t of Object.keys(d.sessions)) {
      if (d.sessions[t].accountId === accountId && t !== keep) { delete d.sessions[t]; n++; }
    }
    if (n) write(d);
    return n;
  },
  listSessions(accountId) {
    const d = read();
    return Object.entries(d.sessions)
      .filter(([, s]) => s.accountId === accountId)
      .map(([id, s]) => ({ id, ...s }))
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  },
  revokeSessionById(accountId, id) {
    const d = read();
    const s = d.sessions[id];
    if (!s || s.accountId !== accountId) return false;
    delete d.sessions[id];
    write(d);
    return true;
  },

  // ---------- employees ----------
  allEmployees: () => read().employees,
  findEmployee(id) {
    return read().employees.find((e) => e.id === id) || null;
  },
  findEmployeeByCode(code) {
    return read().employees.find((e) => e.empCode === code) || null;
  },
  addEmployee(emp) {
    const d = read();
    d.employees.push(emp);
    write(d);
    return emp;
  },
  updateEmployee(id, patch) {
    const d = read();
    const e = d.employees.find((x) => x.id === id);
    if (!e) return null;
    Object.assign(e, patch, { updatedAt: nowIso() });
    write(d);
    return e;
  },
  directReports(managerId) {
    return read().employees.filter((e) => e.managerId === managerId);
  },

  // ---------- leave ----------
  allLeaveTypes: () => read().leaveTypes,
  addLeaveType(t) {
    const d = read();
    d.leaveTypes.push(t);
    write(d);
    return t;
  },
  allLeaveRequests: () => read().leaveRequests,
  findLeaveRequest(id) {
    return read().leaveRequests.find((r) => r.id === id) || null;
  },
  addLeaveRequest(r) {
    const d = read();
    d.leaveRequests.unshift(r);
    write(d);
    return r;
  },
  updateLeaveRequest(id, patch) {
    const d = read();
    const r = d.leaveRequests.find((x) => x.id === id);
    if (!r) return null;
    Object.assign(r, patch, { updatedAt: nowIso() });
    write(d);
    return r;
  },
  leaveForEmployee(employeeId) {
    return read().leaveRequests.filter((r) => r.employeeId === employeeId);
  },

  // ---------- letter copy (J23) ----------
  allLetterCopy: () => read().letterCopy,
  /** The version in force. Null means nobody has customised anything yet. */
  activeLetterCopy() {
    const all = read().letterCopy;
    return all.length ? all[all.length - 1] : null;
  },
  findLetterCopy(version) {
    return read().letterCopy.find((v) => v.version === Number(version)) || null;
  },
  addLetterCopyVersion(v) {
    const d = read();
    d.letterCopy.push(v);
    write(d);
    return v;
  },

  // ---------- careers form (J09) ----------
  allCareerForms: () => read().careerForm,
  /** The version in force. Null means nobody has customised the form yet. */
  activeCareerForm() {
    const all = read().careerForm;
    return all.length ? all[all.length - 1] : null;
  },
  findCareerForm(version) {
    return read().careerForm.find((v) => v.version === Number(version)) || null;
  },
  addCareerFormVersion(v) {
    const d = read();
    d.careerForm.push(v);
    write(d);
    return v;
  },

  // ---------- applications (J09) ----------
  allApplications: () => read().applications,
  findApplication(id) {
    return read().applications.find((a) => a.id === id) || null;
  },
  /** Newest first — a hiring list is read from the top. */
  addApplication(a) {
    const d = read();
    d.applications.unshift(a);
    write(d);
    return a;
  },
  updateApplication(id, patch) {
    const d = read();
    const a = d.applications.find((x) => x.id === id);
    if (!a) return null;
    Object.assign(a, patch, { updatedAt: nowIso() });
    write(d);
    return a;
  },
  /** DPDP erasure. The caller must delete the résumé file too — see routes. */
  removeApplication(id) {
    const d = read();
    const i = d.applications.findIndex((a) => a.id === id);
    if (i === -1) return null;
    const [gone] = d.applications.splice(i, 1);
    write(d);
    return gone;
  },
  /** How many applications this email already has — a duplicate is a signal,
   *  not an error, so this informs rather than blocks. */
  applicationsByEmail(email) {
    const e = String(email || "").toLowerCase();
    return read().applications.filter((a) => String(a.email || "").toLowerCase() === e);
  },

  // ---------- holidays (J20) ----------
  allHolidays: () => read().holidays,
  holidaysBetween(from, to) {
    return read().holidays.filter((h) => h.date >= from && h.date <= to).sort((a, b) => a.date.localeCompare(b.date));
  },
  findHoliday(id) {
    return read().holidays.find((h) => h.id === id) || null;
  },
  /** One holiday per date. A second entry for a date somebody already declared
   *  is a duplicate, not a second holiday, and would show twice in a calendar. */
  holidayOn(date) {
    return read().holidays.find((h) => h.date === date) || null;
  },
  addHoliday(h) {
    const d = read();
    d.holidays.push(h);
    d.holidays.sort((a, b) => a.date.localeCompare(b.date));
    write(d);
    return h;
  },
  removeHoliday(id) {
    const d = read();
    const i = d.holidays.findIndex((h) => h.id === id);
    if (i === -1) return null;
    const [gone] = d.holidays.splice(i, 1);
    write(d);
    return gone;
  },

  // ---------- attendance ----------
  allAttendance: () => read().attendance,
  attendanceFor(employeeId, date = null) {
    return read().attendance.filter((a) => a.employeeId === employeeId && (!date || a.date === date));
  },
  addAttendance(a) {
    const d = read();
    d.attendance.unshift(a);
    write(d);
    return a;
  },
  updateAttendance(id, patch) {
    const d = read();
    const a = d.attendance.find((x) => x.id === id);
    if (!a) return null;
    Object.assign(a, patch);
    write(d);
    return a;
  },

  // ---------- HR-marked attendance ----------
  marksBetween: (from, to) => read().attendanceMarks.filter((m) => m.date >= from && m.date <= to),
  /** Set one person's mark for one day. Returns the entry it replaced, or null. */
  upsertMark(mark) {
    const d = read();
    const i = d.attendanceMarks.findIndex((m) => m.employeeId === mark.employeeId && m.date === mark.date);
    const previous = i === -1 ? null : d.attendanceMarks[i];
    if (i === -1) d.attendanceMarks.push(mark); else d.attendanceMarks[i] = mark;
    write(d);
    return previous;
  },

  // ---------- assets ----------
  allAssets: () => read().assets,
  findAsset(id) {
    return read().assets.find((a) => a.id === id) || null;
  },
  addAsset(a) {
    const d = read();
    d.assets.push(a);
    write(d);
    return a;
  },
  updateAsset(id, patch) {
    const d = read();
    const a = d.assets.find((x) => x.id === id);
    if (!a) return null;
    Object.assign(a, patch, { updatedAt: nowIso() });
    write(d);
    return a;
  },
  assetsFor(employeeId) {
    return read().assets.filter((a) => a.assignedTo === employeeId && !a.returnedAt);
  },

  // ---------- lifecycle (joiner / leaver checklists) ----------
  allLifecycle: () => read().lifecycle,
  findLifecycle(id) {
    return read().lifecycle.find((l) => l.id === id) || null;
  },
  lifecycleFor(employeeId) {
    return read().lifecycle.filter((l) => l.employeeId === employeeId);
  },
  addLifecycle(l) {
    const d = read();
    d.lifecycle.unshift(l);
    write(d);
    return l;
  },
  updateLifecycle(id, patch) {
    const d = read();
    const l = d.lifecycle.find((x) => x.id === id);
    if (!l) return null;
    Object.assign(l, patch, { updatedAt: nowIso() });
    write(d);
    return l;
  },

  // ---------- document register (J17) ----------
  // Append-only in practice: a letter that was issued was issued, and unissuing
  // it is a revocation entry, not a deletion.
  allDocuments: () => read().documents,
  findDocument(id) {
    return read().documents.find((d) => d.id === id || d.docNo === id) || null;
  },
  documentsFor(employeeId) {
    return read().documents.filter((d) => d.employeeId === employeeId);
  },
  addDocument(doc) {
    const d = read();
    d.documents.unshift(doc);
    write(d);
    return doc;
  },
  updateDocument(id, patch) {
    const d = read();
    const doc = d.documents.find((x) => x.id === id);
    if (!doc) return null;
    Object.assign(doc, patch, { updatedAt: nowIso() });
    write(d);
    return doc;
  },

  // ---------- document vault (J08) ----------
  vaultFilesFor: (employeeId) => read().vaultFiles.filter((f) => f.employeeId === employeeId),
  findVaultFile(id) {
    return read().vaultFiles.find((f) => f.id === id) || null;
  },
  addVaultFile(rec) {
    const d = read();
    d.vaultFiles.unshift(rec);
    write(d);
    return rec;
  },
  updateVaultFile(id, patch) {
    const d = read();
    const f = d.vaultFiles.find((x) => x.id === id);
    if (!f) return null;
    Object.assign(f, patch);
    write(d);
    return f;
  },
  identifiersFor: (employeeId) => read().vaultIdentifiers.filter((i) => i.employeeId === employeeId),
  /** Set (sealed non-null) or clear (null) one identifier. */
  setIdentifier(employeeId, field, sealed, byEmail) {
    const d = read();
    d.vaultIdentifiers = d.vaultIdentifiers.filter((i) => !(i.employeeId === employeeId && i.field === field));
    if (sealed) d.vaultIdentifiers.push({ employeeId, field, sealed, updatedAt: nowIso(), updatedByEmail: byEmail || null });
    write(d);
  },

  // ---------- notices register (J25) ----------
  // Append-only like the letter register: a withdrawal is a patch, not a removal.
  allNotices: () => read().notices,
  findNotice(id) {
    return read().notices.find((n) => n.id === id) || null;
  },
  addNotice(notice) {
    const d = read();
    d.notices.unshift(notice);
    write(d);
    return notice;
  },
  updateNotice(id, patch) {
    const d = read();
    const n = d.notices.find((x) => x.id === id);
    if (!n) return null;
    Object.assign(n, patch, { updatedAt: nowIso() });
    write(d);
    return n;
  },

  /**
   * Allocate the next number in a document series for a financial year.
   *
   * Unlike the sales portal's invoice numbering this is NOT a statutory gapless
   * series — a letter that is drafted and discarded may legitimately burn a
   * number. What it must guarantee is that no two letters ever carry the same
   * one, which a single read-increment-write under this store's single writer
   * does give.
   */
  nextDocNumber(series, fy) {
    const d = read();
    d.settings.docSeq = d.settings.docSeq || {};
    const key = `${series}:${fy}`;
    const next = (d.settings.docSeq[key] || 0) + 1;
    d.settings.docSeq[key] = next;
    write(d);
    return next;
  },

  // ---------- audit (append-only, hash-chained; see lib/audit.js) ----------
  allAudit: () => read().audit,
  lastAuditHash() {
    const a = read().audit;
    return a.length ? a[a.length - 1].hash : null;
  },
  appendAudit(entry) {
    const d = read();
    d.audit.push(entry); // append only — never unshift, never trim
    write(d);
    return entry;
  },

  // ---------- settings ----------
  getSetting(key, fallback = null) {
    const v = read().settings[key];
    return v === undefined ? fallback : v;
  },
  setSetting(key, value) {
    const d = read();
    d.settings[key] = value;
    write(d);
    return value;
  },

  uid,
  nowIso,
};
