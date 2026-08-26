#!/usr/bin/env node
/**
 * F27 gate — the Android database can only move forward by a written migration.
 *
 * There is no `fallbackToDestructiveMigration` in this app, and that is the whole
 * point: a schema bump without a matching `Migration` used to mean Room silently
 * dropped and re-created the table, erasing every scan a farmer had ever taken.
 * Removing the fallback turned that into a crash instead — kinder, but only if
 * the crash happens in our testing rather than on their phone.
 *
 * So this checks the ways that goes wrong which are visible in the SOURCE, from a
 * plain node run with no emulator and no Gradle:
 *
 *   1. The declared migrations do not form an unbroken chain 1 → N. A gap is an
 *      upgrade path that reaches a live install and throws.
 *   2. A `MIGRATION_x_y` is written but never passed to `addMigrations()`, so it
 *      silently never runs — the most plausible mistake, because the code looks
 *      complete and the compiler is happy.
 *   3. Any version between 1 and N has no migration leaving it.
 *
 * WHAT IT CANNOT CHECK YET, and why that is not a choice. The strong version of
 * this gate diffs Room's own exported schema for v(N-1) against v(N) and proves
 * the migration's `ADD COLUMN`s cover every column that appeared. That needs
 * `exportSchema = true`, and on this toolchain that does not build at all: Room
 * 2.8.4's schema writer is compiled against kotlinx-serialization 1.8, KSP runs
 * inside the Kotlin 2.1.0 compiler, which carries an older core, and the
 * processor dies with AbstractMethodError before writing a file. Aligning the
 * app's own serialization version does not help — the losing copy is the
 * compiler's. It is unblocked by the Kotlin/KSP bump in `F33`, which is held
 * behind the `F28`–`F30` suites on purpose.
 *
 * Neither does it prove the SQL yields a byte-identical schema; that needs Room's
 * MigrationTestHelper on a device, which belongs with `F30`'s instrumented
 * harness. Section 3 below wakes up on its own the day schemas are committed.
 *
 *   node check-room-migrations.js            # report
 *   node check-room-migrations.js --ci       # non-zero exit on any gap
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..", "..");
const CI = process.argv.includes("--ci");
const APP = path.join(ROOT, "android-app", "app");

let problems = 0;
const fail = (m) => { console.log(`  FAIL  ${m}`); problems++; };
const ok = (m) => console.log(`  ok    ${m}`);

const dbSrc = fs.readFileSync(
  path.join(APP, "src/main/java/com/dotasara/phytospex/data/local/PhytospexDatabase.kt"), "utf8");
const diSrc = fs.readFileSync(
  path.join(APP, "src/main/java/com/dotasara/phytospex/di/DatabaseModule.kt"), "utf8");

// ── 1. the declared version ───────────────────────────────────────────────
console.log("\nDeclared version");
const vMatch = dbSrc.match(/version\s*=\s*(\d+)/);
if (!vMatch) fail("could not read @Database(version = …)");
const version = vMatch ? Number(vMatch[1]) : 0;
if (version) ok(`@Database declares version ${version}`);

const schemaDir = path.join(APP, "schemas", "com.dotasara.phytospex.data.local.PhytospexDatabase");
let versions = [];
if (fs.existsSync(schemaDir)) {
  versions = fs.readdirSync(schemaDir).filter((f) => /^\d+\.json$/.test(f))
    .map((f) => Number(f.replace(".json", ""))).sort((a, b) => a - b);
  if (!versions.includes(version)) {
    fail(`@Database says version ${version}, but app/schemas has only ${versions.join(", ") || "nothing"} — `
      + "run a build and commit what Room exported");
  } else {
    ok(`version ${version} is exported and committed`);
  }
} else if (/exportSchema\s*=\s*true/.test(dbSrc)) {
  fail("exportSchema is true but app/schemas is missing — the export is not being committed");
} else {
  console.log("  note  exportSchema is off, so section 3 cannot run. This is blocked, not chosen:");
  console.log("        Room 2.8.4's schema writer needs kotlinx-serialization 1.8 and KSP runs inside");
  console.log("        the Kotlin 2.1.0 compiler, which carries an older core. Unblocked by F33's");
  console.log("        Kotlin bump. See PhytospexDatabase.kt for the failure it produces.");
}

// ── 2. the migration chain ─────────────────────────────────────────────────
console.log("\nMigration chain");
const migrations = [...diSrc.matchAll(/Migration\((\d+),\s*(\d+)\)/g)]
  .map((m) => ({ from: Number(m[1]), to: Number(m[2]) }));
const registered = new Set(
  (diSrc.match(/addMigrations\(([^)]*)\)/)?.[1] || "").split(",").map((s) => s.trim()).filter(Boolean));

if (!migrations.length) {
  fail("no Migration(x, y) objects found in DatabaseModule.kt");
} else {
  const edges = new Map(migrations.map((m) => [m.from, m.to]));
  let at = 1, hops = 0;
  while (edges.has(at) && hops < 100) { at = edges.get(at); hops++; }
  if (at !== version) fail(`migrations reach version ${at}, but @Database declares ${version} — an install on v${at} cannot upgrade`);
  else ok(`an unbroken path 1 → ${version} (${migrations.map((m) => `${m.from}→${m.to}`).join(", ")})`);

  for (const m of migrations) {
    const name = `MIGRATION_${m.from}_${m.to}`;
    if (!registered.has(name)) fail(`${name} is declared but never passed to addMigrations() — it will never run`);
  }
  if (![...registered].some((r) => r.startsWith("MIGRATION_"))) fail("addMigrations() is empty or unparseable");
  else if (!problems) ok(`all ${migrations.length} migrations are registered`);
}

// ── 3. the newest migration covers the columns the newest schema gained ────
console.log("\nColumns added by the newest migration");
if (versions.length >= 2 && migrations.length) {
  const [prev, curr] = versions.slice(-2);
  const cols = (v) => {
    const d = JSON.parse(fs.readFileSync(path.join(schemaDir, `${v}.json`), "utf8"));
    const out = new Map();
    for (const e of d.database.entities) out.set(e.tableName, e.fields.map((f) => f.columnName));
    return out;
  };
  const before = cols(prev), after = cols(curr);
  const last = migrations.find((m) => m.to === curr);
  if (!last) {
    fail(`schemas jump ${prev} → ${curr} with no Migration(${prev}, ${curr})`);
  } else {
    const body = diSrc.slice(diSrc.indexOf(`Migration(${last.from}, ${last.to})`));
    const added = new Set([...body.slice(0, body.indexOf("\n    }")).matchAll(/ADD COLUMN `?(\w+)`?/g)].map((m) => m[1]));
    let gaps = 0;
    for (const [table, list] of after) {
      const was = before.get(table);
      if (!was) continue; // a whole new table is a CREATE, checked by Room itself
      for (const c of list) {
        if (!was.includes(c) && !added.has(c)) {
          fail(`${table}.${c} is new in v${curr} but MIGRATION_${last.from}_${last.to} never adds it`);
          gaps++;
        }
      }
    }
    if (!gaps) ok(`MIGRATION_${last.from}_${last.to} accounts for every column v${prev} → v${curr} gained`);
  }
} else if (versions.length === 1) {
  console.log(`  note  one schema version committed, so there is no v-to-v diff yet.`);
  console.log("        The next bump gives this section something to compare.");
} else {
  console.log("  note  skipped — no exported schemas. See the note above.");
}

console.log("\n" + "─".repeat(62));
if (problems) {
  console.log(`${problems} migration gap(s). A farmer's scan history is on the other side of this.`);
  if (CI) process.exit(1);
} else {
  console.log("Every version has a written, registered migration out of it.");
}
