// B07 — the four staff levels, defined once for every portal.
//
// Before this, each portal invented its own vocabulary:
//
//   grower  superadmin | admin | staff
//   HR      hr_admin   | hr_manager | employee
//   sales   owner | manager | sales | store | viewer
//
// Three answers to "what can this person do", none of which lined up, so
// "make them a manager" meant something different in each place and nobody
// could state a person's authority without opening three panels.
//
// There is now ONE ladder — superadmin > admin > manager > staff — held per
// portal in the identity grant. The same person can be `admin` in HR and
// `staff` in sales; that is the point of per-portal levels.
//
// WHY THE OLD ROLES STILL EXIST. Each portal's permission MATRIX is written
// against its own role names and encodes real domain rules — most importantly
// the sales portal's segregation of duties, where `invoice:void` is owner-only
// because voiding cancels a legal document. Rewriting those matrices against
// four generic levels would quietly delete controls that exist for a reason.
// So a level MAPS to the functional role, and the matrices are untouched.
//
// Read ROLE_FOR as the authority table it is: it is the single place where
// "what does Admin mean in sales" is answered.

const LEVELS = ["superadmin", "admin", "manager", "staff"];

/** Lower rank = more authority. Used for "may A manage B". */
const RANK = { superadmin: 0, admin: 1, manager: 2, staff: 3 };

const LABEL = {
  superadmin: "Superadmin",
  admin: "Admin",
  manager: "Manager",
  staff: "Staff",
};

const DESCRIPTION = {
  superadmin: "Everything, in every portal. Can add and remove any account.",
  admin: "Full access in this portal, and can add Manager or Staff accounts to it.",
  manager: "Team-level access and approvals. Cannot manage accounts.",
  staff: "Own records and day-to-day work only.",
};

/**
 * Level → each service's existing functional role.
 *
 * sales deliberately does NOT map admin to `owner`: `invoice:void` and
 * `staff:manage` are owner-only, and a portal Admin should not be able to void
 * a tax invoice. Only a superadmin reaches `owner`.
 */
const ROLE_FOR = {
  portal: { superadmin: "superadmin", admin: "admin", manager: "staff", staff: "staff" },
  hr: { superadmin: "hr_admin", admin: "hr_admin", manager: "hr_manager", staff: "employee" },
  sales: { superadmin: "owner", admin: "manager", manager: "manager", staff: "sales" },
};

/** Best-effort reverse map, for reading accounts created before levels existed. */
const LEVEL_FOR_ROLE = {
  portal: { superadmin: "superadmin", admin: "admin", staff: "staff" },
  hr: { hr_admin: "admin", hr_manager: "manager", employee: "staff" },
  sales: { owner: "superadmin", manager: "manager", sales: "staff", store: "staff", viewer: "staff" },
};

const isLevel = (l) => LEVELS.includes(l);

/** The functional role a service should enforce for this level. */
function roleFor(service, level) {
  const table = ROLE_FOR[service];
  if (!table) throw new Error(`roleFor: unknown service "${service}"`);
  return table[level] || table.staff;
}

/**
 * Infer a level for a grant written before this module existed, so an account
 * created by the old code still reports something sensible instead of blank.
 */
function levelFor(service, grant = {}) {
  if (isLevel(grant.level)) return grant.level;
  const guess = (LEVEL_FOR_ROLE[service] || {})[grant.role];
  return guess || "staff";
}

/** Only these two levels ever see account management. */
const canManageUsers = (level) => level === "superadmin" || level === "admin";

/**
 * Which levels may this actor hand out?
 *
 * An Admin cannot create another Admin, and certainly not a Superadmin:
 * privilege escalation by self-promotion is the whole reason to check. A
 * Superadmin may create anything, including a peer — someone has to be able to,
 * or the first person to leave the company strands the account.
 */
function assignableLevels(actorLevel) {
  if (actorLevel === "superadmin") return [...LEVELS];
  if (actorLevel === "admin") return ["manager", "staff"];
  return [];
}

/**
 * May `actor` (at actorLevel, in this service) act on an account at
 * targetLevel? Equal rank is refused for admins so two Admins cannot
 * demote each other, but allowed for superadmins for the reason above.
 */
function canManageLevel(actorLevel, targetLevel) {
  if (!canManageUsers(actorLevel)) return false;
  if (actorLevel === "superadmin") return true;
  return RANK[targetLevel] > RANK[actorLevel];
}

/** Superadmins reach every portal; everyone else only where they hold a grant. */
const canReachOtherPortals = (level) => level === "superadmin";

module.exports = {
  LEVELS, RANK, LABEL, DESCRIPTION, ROLE_FOR, LEVEL_FOR_ROLE,
  isLevel, roleFor, levelFor,
  canManageUsers, assignableLevels, canManageLevel, canReachOtherPortals,
};
