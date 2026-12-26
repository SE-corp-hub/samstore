#!/usr/bin/env node
// Photos of paper: copies only the photos taken since the last copy (backups/photos-YYYYMMDD-HHMM.copy, gitignored).
// The nightly backup leaves them out and runs this once a week, so the database plan's free traffic is not used up.
//
//   node scripts/backup-photos.mjs
//
// To put photos back after restoring a nightly backup, run this in psql for each file, oldest first:
//   \copy public."PaperPhoto" from 'photos-20261226-2130.copy' with (format binary)
// The nightly backup already has every paper's lines and numbers; these files hold the pictures only.

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, statSync, unlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { dumpableUrl, loadDotEnv, redact, tool } from "./backup-db.mjs";
import { photoPlan } from "./backup-keep.mjs";

const dir = join(resolve(dirname(fileURLToPath(import.meta.url)), ".."), "backups");
const p2 = (n) => String(n).padStart(2, "0");

function main() {
  loadDotEnv();
  const raw = process.env.DATABASE_URL, psql = tool("psql");
  if (!raw || !psql) { console.error(raw ? "PHOTOS NOT COPIED: psql is not installed (it comes with the PostgreSQL command line tools)." : "PHOTOS NOT COPIED: DATABASE_URL is not set."); return 2; }
  const { url } = dumpableUrl(raw);
  mkdirSync(dir, { recursive: true });
  const now = new Date(), plan = photoPlan(readdirSync(dir), now);
  now.setSeconds(0, 0); // the file name has minutes only, and the next copy starts from the file name
  const file = join(dir, `photos-${now.getFullYear()}${p2(now.getMonth() + 1)}${p2(now.getDate())}-${p2(now.getHours())}${p2(now.getMinutes())}.copy`);
  const run = (sql) => spawnSync(psql.path, ["--no-psqlrc", "--quiet", "--tuples-only", "--no-align", "--set", "ON_ERROR_STOP=1", "--dbname", url, "--command", sql], { encoding: "utf8", shell: false });
  // The database keeps times in UTC without a zone.
  const where = `"createdAt" < '${now.toISOString().slice(0, 19)}'${plan.since ? ` and "createdAt" >= '${plan.since.toISOString().slice(0, 19)}'` : ""}`;
  const count = run(`select count(*) from public."PaperPhoto" where ${where}`);
  if (count.status !== 0) {
    if (/does not exist/i.test(count.stderr)) { console.log("No photos of paper in this database yet."); return 0; }
    console.error(`PHOTOS NOT COPIED: ${redact(count.stderr, url).trim()}`);
    return 3;
  }
  if (Number(count.stdout.trim()) === 0) { console.log("No new photos of paper."); return 0; }
  // The big photo is only there until a paper is saved; the copy keeps the small one, as the app does.
  const copy = run(`\\copy (select "id","storeId","paperId","testId","page","hash",null::bytea,"small","tiny","readAt","createdAt" from public."PaperPhoto" where ${where} order by "createdAt") to '${file.replace(/\\/g, "/").replace(/'/g, "''")}' with (format binary)`);
  if (copy.status !== 0) {
    if (existsSync(file)) unlinkSync(file); // a half-written file must never look like a good copy
    console.error(`PHOTOS NOT COPIED: ${redact(copy.stderr, url).trim()}`);
    return 4;
  }
  for (const n of plan.old) { try { unlinkSync(join(dir, n)); } catch { /* in use: next week */ } }
  console.log(`PHOTOS OK: ${file}`);
  console.log(`  ${count.stdout.trim()} photos, ${(statSync(file).size / 1024 / 1024).toFixed(1)} MB`);
  return 0;
}

process.exit(main());
