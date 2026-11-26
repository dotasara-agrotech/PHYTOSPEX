// B07 — the accounts screen: create staff and set what they can reach.
//
// This is the ONE place accounts are created for the whole platform. A
// superadmin adds a person once, ticks the portals they need and picks their
// level in each, and hands them the password. That person then holds a single
// login and a single authenticator entry across everything they were granted.
//
// WHO SEES THIS AT ALL:
//
//   superadmin  every account, every portal, any level — including another
//               superadmin, because otherwise the first person to leave the
//               company strands the platform.
//   admin       only accounts that hold an HR grant, and may only hand out
//               Manager or Staff. An admin cannot mint an admin: self-promotion
//               by proxy is the escalation this exists to stop.
//   manager     nothing. Every route below 403s, and the UI hides the section.
//   staff       nothing.
//
// The UI hiding is a convenience, NOT the control. Every route re-checks, so
// curling the endpoint directly gets the same refusal as clicking would.

const levels = require("../../shared/identity/levels");
const { hashPassword } = require("../lib/auth");
const accountLink = require("../lib/accountLink");

/**
 * Which employee an HR login is (or will be) linked to, in words for the
 * Accounts screen. A login links itself at its next sign-in when exactly one
 * employee has its email as their work email — see lib/accountLink.js.
 */
function linkStatus(db, a) {
  if (!a.grants.hr) return null;
  const acc = db.findAccountById(a.id);
  const m = accountLink.match(acc);
  const emp = (id) => db.findEmployee(id);
  if (m.status === "linked") { const e = emp(m.employeeId); return { ok: true, text: e ? `${e.name} (${e.empCode || "—"})` : "linked" }; }
  if (m.status === "match") return { ok: true, text: `${m.employee.name} — links at next sign-in` };
  if (m.status === "taken") return { ok: false, text: `${(emp(m.employeeId) || {}).name || "That employee"} is already linked to another login` };
  if (m.status === "ambiguous") return { ok: false, text: `${m.count} employees share this work email` };
  return { ok: false, text: "No employee has this work email" };
}

const SERVICES = ["portal", "hr", "sales"];
const SERVICE_LABEL = {
  portal: "Grower portal",
  hr: "HR portal",
  sales: "Sales portal",
};

const clean = (s) => String(s ?? "").trim();

function register(app, audit, requireAuth, db) {
  const store = db.identityStore;

  /**
   * Gate every route here on account-management authority.
   * Chained AFTER requireAuth, so the session is already valid and MFA-cleared.
   */
  function requireAccountAdmin(req, res, next) {
    const level = req.actor.level;
    if (!levels.canManageUsers(level)) {
      audit.record(req, {
        action: "account.manage_denied", outcome: "denied",
        detail: `level ${level} attempted account administration`,
      });
      return res.status(403).json({
        error: "forbidden",
        message: "Only a superadmin or an admin can manage accounts.",
      });
    }
    req.canReachAllPortals = level === "superadmin";
    next();
  }

  /** Which portals may this actor grant, and which levels within them? */
  const scopeFor = (actor) => ({
    services: actor.level === "superadmin" ? SERVICES : ["hr"],
    levels: levels.assignableLevels(actor.level),
  });

  /**
   * What the UI needs to draw itself: the levels and portals THIS actor may
   * hand out. Returning `canManage: false` rather than 403 lets the panel
   * simply not render the section for a manager or staff member.
   */
  app.get("/api/v1/accounts/meta", requireAuth, (req, res) => {
    const canManage = levels.canManageUsers(req.actor.level);
    const scope = canManage ? scopeFor(req.actor) : { services: [], levels: [] };
    res.json({
      canManage,
      yourLevel: req.actor.level,
      services: scope.services.map((s) => ({ key: s, label: SERVICE_LABEL[s] })),
      levels: scope.levels.map((l) => ({
        key: l, label: levels.LABEL[l], description: levels.DESCRIPTION[l],
      })),
    });
  });

  app.get("/api/v1/accounts", requireAuth, requireAccountAdmin, (req, res) => {
    const all = store.allPortfolios();
    // An admin has no business enumerating people who only exist in sales.
    const scoped = req.canReachAllPortals ? all : all.filter((a) => a.grants.hr);
    audit.record(req, { action: "account.list", detail: `${scoped.length} account(s)` });
    res.json({ accounts: scoped.map((a) => ({ ...a, employeeLink: linkStatus(db, a) })) });
  });

  app.post("/api/v1/accounts", requireAuth, requireAccountAdmin, (req, res) => {
    const b = req.body || {};
    const email = clean(b.email).toLowerCase();
    const name = clean(b.name);
    const password = clean(b.password);
    const grants = b.grants && typeof b.grants === "object" ? b.grants : {};

    if (!email || !email.includes("@"))
      return res.status(400).json({ error: "invalid", message: "A valid email is required." });
    if (password.length < 12)
      return res.status(400).json({ error: "weak", message: "Password must be at least 12 characters." });

    const requested = Object.entries(grants).filter(([, lvl]) => lvl);
    if (!requested.length)
      return res.status(400).json({ error: "invalid", message: "Grant access to at least one portal." });

    const allowed = scopeFor(req.actor);
    for (const [svc, lvl] of requested) {
      if (!SERVICES.includes(svc))
        return res.status(400).json({ error: "invalid", message: `Unknown portal "${svc}".` });
      if (!allowed.services.includes(svc))
        return res.status(403).json({ error: "forbidden", message: `You cannot grant access to the ${SERVICE_LABEL[svc]}.` });
      if (!allowed.levels.includes(lvl))
        return res.status(403).json({ error: "forbidden", message: `You cannot assign the ${levels.LABEL[lvl] || lvl} level.` });
    }

    const existing = store.findAnyByEmail(email);

    // Adding a portal to an existing person is fine; CHANGING a level they
    // already hold is not this route's job. Without this check an admin could
    // "create" an account with a superadmin's email and quietly demote them to
    // staff, skipping every rank and last-superadmin rule the PATCH route has.
    if (existing) {
      const held = (store.portfolioOf(existing.id) || { grants: {} }).grants;
      const clash = requested.find(([svc]) => held[svc]);
      if (clash)
        return res.status(409).json({
          error: "already_granted",
          message: `${email} already has ${SERVICE_LABEL[clash[0]]} access as ${levels.LABEL[held[clash[0]]] || held[clash[0]]}. Change their level from their row instead.`,
        });
    }

    // Creating through the HR store gives them an `hr` grant by default, so
    // start from whichever portal was actually requested and fix up after.
    const [firstSvc, firstLvl] = requested[0];
    let accountId;
    if (existing) {
      accountId = existing.id;
    } else {
      const { account } = store.create({
        email, name: name || email.split("@")[0],
        passwordHash: hashPassword(password),
        // YOU chose this password, so you know it. It is a shared credential
        // until they replace it at first sign-in (B01).
        mustChangePassword: true,
        level: firstLvl,
      });
      accountId = account.id;
      // store.create() files the grant under THIS service (hr). If HR was not
      // among the requested portals, that grant must not silently persist.
      if (firstSvc !== "hr") store.revokeGrant(accountId, "hr");
    }

    for (const [svc, lvl] of requested) store.setGrant(accountId, svc, { level: lvl });

    const final = store.portfolioOf(accountId);
    audit.record(req, {
      action: existing ? "account.access_granted" : "account.created",
      subjectType: "account", subjectId: accountId,
      detail: `${email} → ${requested.map(([s, l]) => `${s}:${l}`).join(", ")}`,
    });

    res.status(201).json({
      account: final,
      ...(existing ? {
        message: `${email} already had an account — the requested access was added to it. Their existing password and authenticator still apply, so the password you just typed was NOT used.`,
      } : {
        message: `Created. Give ${email} the password you set; they must change it and enrol an authenticator at first sign-in.`,
      }),
    });
  });

  /** Change someone's level in a portal, or grant them a new one. */
  app.patch("/api/v1/accounts/:id/grants/:service", requireAuth, requireAccountAdmin, (req, res) => {
    const { id, service } = req.params;
    const level = clean((req.body || {}).level);
    const allowed = scopeFor(req.actor);

    if (!allowed.services.includes(service))
      return res.status(403).json({ error: "forbidden", message: `You cannot manage the ${SERVICE_LABEL[service] || service}.` });
    if (!allowed.levels.includes(level))
      return res.status(403).json({ error: "forbidden", message: `You cannot assign the ${levels.LABEL[level] || level} level.` });

    const target = store.portfolioOf(id);
    if (!target) return res.status(404).json({ error: "not_found", message: "No such account." });

    // An admin may not modify someone who out-ranks them in that portal.
    const currentLevel = target.grants[service];
    if (currentLevel && !levels.canManageLevel(req.actor.level, currentLevel))
      return res.status(403).json({ error: "forbidden", message: `That account is a ${levels.LABEL[currentLevel]} — you cannot change it.` });

    // Never let the last superadmin be demoted out of existence.
    if (currentLevel === "superadmin" && level !== "superadmin" && store.countAtLevel(service, "superadmin") <= 1)
      return res.status(400).json({ error: "last_superadmin", message: "This is the only superadmin left — promote someone else first." });

    store.setGrant(id, service, { level });
    audit.record(req, {
      action: "account.level_changed", subjectType: "account", subjectId: id,
      detail: `${target.email} ${service}: ${currentLevel || "none"} → ${level}`,
    });
    res.json({ account: store.portfolioOf(id) });
  });

  /** Remove someone's access to a portal (deletes the account if it was the last). */
  app.delete("/api/v1/accounts/:id/grants/:service", requireAuth, requireAccountAdmin, (req, res) => {
    const { id, service } = req.params;
    const allowed = scopeFor(req.actor);
    if (!allowed.services.includes(service))
      return res.status(403).json({ error: "forbidden", message: `You cannot manage the ${SERVICE_LABEL[service] || service}.` });

    const target = store.portfolioOf(id);
    if (!target) return res.status(404).json({ error: "not_found", message: "No such account." });
    if (id === req.actor.id)
      return res.status(400).json({ error: "self", message: "You cannot remove your own access." });

    const currentLevel = target.grants[service];
    if (!currentLevel)
      return res.status(404).json({ error: "not_found", message: "That account has no access to this portal." });
    if (!levels.canManageLevel(req.actor.level, currentLevel))
      return res.status(403).json({ error: "forbidden", message: `That account is a ${levels.LABEL[currentLevel]} — you cannot remove it.` });
    if (currentLevel === "superadmin" && store.countAtLevel(service, "superadmin") <= 1)
      return res.status(400).json({ error: "last_superadmin", message: "This is the only superadmin left." });

    const result = store.revokeGrant(id, service);
    // Sessions are per-service and this service only owns its own, so revoking
    // sales access cannot kill a sales session from here. The account being
    // gone is enough: the session layer refuses an actor it can no longer find.
    if (service === "hr") db.clearSessionsFor(id);
    audit.record(req, {
      action: "account.access_revoked", subjectType: "account", subjectId: id,
      detail: `${target.email} lost ${service}${result.accountDeleted ? " (account deleted — no portals left)" : ""}`,
    });
    res.json({ ok: true, ...result });
  });

  /** Suspend or restore, without destroying the record or its audit trail. */
  app.post("/api/v1/accounts/:id/disabled", requireAuth, requireAccountAdmin, (req, res) => {
    const disabled = !!(req.body || {}).disabled;
    const target = store.portfolioOf(req.params.id);
    if (!target) return res.status(404).json({ error: "not_found", message: "No such account." });
    if (req.params.id === req.actor.id)
      return res.status(400).json({ error: "self", message: "You cannot disable your own account." });

    const hrLevel = target.grants.hr;
    if (!req.canReachAllPortals && !hrLevel)
      return res.status(403).json({ error: "forbidden", message: "That account is not in the HR portal." });
    const topLevel = Object.values(target.grants).sort((a, b) => levels.RANK[a] - levels.RANK[b])[0];
    if (!levels.canManageLevel(req.actor.level, topLevel))
      return res.status(403).json({ error: "forbidden", message: "You cannot change that account." });

    store.updateAny(req.params.id, { disabledAt: disabled ? new Date().toISOString() : null });
    if (disabled) db.clearSessionsFor(req.params.id);
    audit.record(req, {
      action: disabled ? "account.disabled" : "account.enabled",
      subjectType: "account", subjectId: req.params.id, detail: target.email,
    });
    res.json({ account: store.portfolioOf(req.params.id) });
  });
}

// Security phase 4 (#24): these tables are indexed by values that arrive in a
// request. With Object.prototype behind them, "constructor", "toString" and
// "__proto__" would all look like valid keys. No prototype, no inherited keys.
Object.setPrototypeOf(SERVICE_LABEL, null);

module.exports = { register, SERVICES, SERVICE_LABEL };
