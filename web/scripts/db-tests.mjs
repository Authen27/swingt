// Database access tests without Docker or a server: every migration in order on an in-memory Postgres set up like
// Supabase, then supabase/tests/rls.test.sql. Run: npm run test:db. `supabase test db` runs the same file with the real pgTAP.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.join(here, "../..");
const sql = (p) => fs.readFileSync(path.join(repo, p), "utf8");
const migrations = fs.readdirSync(path.join(repo, "supabase/migrations")).filter((f) => f.endsWith(".sql")).sort();

const db = new PGlite();
await db.exec(sql("web/scripts/db/platform.sql"));
for (const f of migrations) {
  try { await db.exec(sql(`supabase/migrations/${f}`)); }
  catch (e) { console.error(`${f} failed: ${e.message}`); process.exit(1); }
}
await db.exec(sql("web/scripts/db/pgtap.sql"));

// Keep the results: the file ends in a rollback, so run it without its last two lines.
const test = sql("supabase/tests/rls.test.sql").replaceAll("\r\n", "\n");
const body = test.replace(/^begin;/m, "begin; set local search_path = public, tap;").replace(/\nselect \* from finish\(\);\s*rollback;\s*$/, "\n");
const planned = Number(test.match(/plan\((\d+)\)/)?.[1]);
if (body.includes("finish()")) { console.error("rls.test.sql must end with finish() and rollback"); process.exit(1); }
await db.exec(body);
const { rows } = await db.query("select pass, name from tap.r order by n");
const failed = rows.filter((r) => !r.pass);
for (const r of failed) console.error(`not ok: ${r.name}`);
if (planned !== rows.length) console.error(`plan(${planned}) should be plan(${rows.length})`);
console.log(`${migrations.length} migrations, ${rows.length - failed.length} of ${rows.length} access checks passed`);
process.exit(failed.length || planned !== rows.length ? 1 : 0);
