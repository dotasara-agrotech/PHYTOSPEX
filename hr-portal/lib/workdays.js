// J20 — what a day of leave actually costs.
//
// J04 counted leave as `(to - from) + 1`. Applying for Friday to Monday cost
// four days of entitlement; a week spanning Diwali cost the holiday too. The
// counting function said so itself — "half-days and holiday-calendar exclusion
// are a later refinement, flagged rather than silently approximated" — and this
// is that refinement. Nothing here guesses: a day is working or it is not, and
// the reason is always one of three named things.
//
// RESTRICTED HOLIDAYS ARE NOT DAYS OFF. India's calendars carry two kinds. A
// gazetted/public holiday closes the office and belongs to nobody's leave. A
// restricted holiday is a menu — an employee may take Holi or Christmas or
// neither, and the ones they take come out of their own entitlement. Treating
// the two alike would hand everybody every festival in the country for free,
// so only `public` days are excluded from a leave span. A restricted day is
// carried in the calendar because people need to SEE it when planning, and is
// counted as an ordinary working day.
//
// WHAT IS NOT MODELLED, deliberately and visibly: alternate-Saturday weeks.
// Plenty of Indian employers work the 1st and 3rd Saturday and not the 2nd and
// 4th. `weeklyOff` is a flat set of weekdays, so such a week cannot be
// expressed — the honest options were a flat set or a scheduling language, and
// a half-built version of the latter would quietly miscount every other week.
// Naming the gap is better than approximating it.

/** Sunday = 0, matching Date.getUTCDay(). */
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** The default working week: Sunday off, six days worked. */
const DEFAULT_WEEKLY_OFF = [0];

const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ""));
const parse = (s) => Date.parse(`${s}T00:00:00Z`);
const toIso = (ms) => new Date(ms).toISOString().slice(0, 10);
const DAY_MS = 86_400_000;

/** Every date from `from` to `to` inclusive, as YYYY-MM-DD. Empty if reversed. */
function eachDate(from, to) {
  if (!isDate(from) || !isDate(to)) return [];
  const a = parse(from);
  const b = parse(to);
  if (Number.isNaN(a) || Number.isNaN(b) || b < a) return [];
  const out = [];
  for (let t = a; t <= b; t += DAY_MS) out.push(toIso(t));
  return out;
}

/**
 * Classify one date.
 * @returns {{date, working: boolean, reason: "working"|"weekly-off"|"holiday", holiday: object|null}}
 */
function classifyDay(date, { weeklyOff = DEFAULT_WEEKLY_OFF, holidays = [] } = {}) {
  const dow = new Date(parse(date)).getUTCDay();
  // A public holiday that lands on a weekly off is reported as the weekly off:
  // it costs nothing either way, and saying "Sunday" is the truthful reason.
  if (weeklyOff.includes(dow)) return { date, working: false, reason: "weekly-off", holiday: null };
  const hol = holidays.find((h) => h.date === date && h.kind !== "restricted");
  if (hol) return { date, working: false, reason: "holiday", holiday: hol };
  return { date, working: true, reason: "working", holiday: null };
}

/**
 * Break a span into days, with the working ones marked.
 * The caller gets the whole breakdown rather than a bare number, because the
 * screen that shows "3 days (2 weekends and Diwali excluded)" needs the reasons
 * and a second pass to recompute them would be a second place to be wrong.
 */
function breakdown(from, to, config = {}) {
  // `dates`, not `days`: leaveCost() returns a NUMBER of days on top of this
  // object, and calling the per-date array `days` too meant the number silently
  // replaced the array on the way out — the reasons this function exists to
  // produce were being discarded by the function that spreads it.
  const dates = eachDate(from, to).map((d) => classifyDay(d, config));
  return {
    dates,
    working: dates.filter((d) => d.working).length,
    weeklyOff: dates.filter((d) => d.reason === "weekly-off").length,
    holidays: dates.filter((d) => d.reason === "holiday").map((d) => d.holiday),
  };
}

/**
 * What this leave request costs, in days.
 *
 * `startHalf` / `endHalf` take half a day off the first / last date of the
 * span. Each only applies if that date is actually a working day: a half-day
 * on a Sunday is not a saving of half a day, it is a misunderstanding, and
 * subtracting for it would let somebody book 0.5 days of leave for a weekend.
 *
 * @returns {{days:number, working:number, weeklyOff:number, holidays:Array, halves:number, error:string|null}}
 */
function leaveCost(from, to, { startHalf = false, endHalf = false, ...config } = {}) {
  const b = breakdown(from, to, config);
  if (!b.dates.length) return { ...b, days: 0, halves: 0, error: "to must not be before from." };

  const first = b.dates[0];
  const last = b.dates[b.dates.length - 1];
  const single = b.dates.length === 1;

  // Both halves of a single day is a whole day with extra words, and almost
  // certainly a mis-click. Refusing beats silently booking zero.
  if (single && startHalf && endHalf)
    return { ...b, days: 0, halves: 0, error: "A single day cannot be both a first-half and a second-half leave." };

  let halves = 0;
  if (startHalf && first.working) halves += 1;
  if (endHalf && last.working && !single) halves += 1;

  const total = b.working - halves * 0.5;
  if (total <= 0) {
    return {
      ...b,
      days: 0,
      halves,
      // The span exists but costs nothing — every date in it is already a day
      // off. Applying for leave over a long weekend should be refused with the
      // reason, not recorded as a zero-day request that shows up in a calendar.
      error: b.working === 0
        ? "Every day in that range is already a holiday or a weekly off, so there is no leave to apply for."
        : "That range works out at zero days.",
    };
  }
  return { ...b, days: total, halves, error: null };
}

/** The stored config, with anything missing or malformed replaced by the default. */
function normaliseConfig({ weeklyOff, holidays } = {}) {
  const wo = Array.isArray(weeklyOff)
    ? [...new Set(weeklyOff.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6))]
    : DEFAULT_WEEKLY_OFF;
  return {
    // Every day off is not a working week; it is a mistake that would make
    // every leave request cost nothing.
    weeklyOff: wo.length >= 7 ? DEFAULT_WEEKLY_OFF : wo,
    holidays: Array.isArray(holidays) ? holidays.filter((h) => h && isDate(h.date)) : [],
  };
}

module.exports = {
  eachDate, classifyDay, breakdown, leaveCost, normaliseConfig,
  DAY_NAMES, DEFAULT_WEEKLY_OFF, isDate,
};
