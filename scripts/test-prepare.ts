// Get a LOCAL test database ready for `npm test`, the same way the GitHub check does:
//
//   npx prisma migrate deploy      (first, on a brand-new database)
//   npm run db:test:prepare
//
//   1. the roles a hosted Postgres already has (the security test checks that service_role
//      bypasses the row walls); made only when missing;
//   2. the Philippine address list the delivery-zone tests read.
//
// Safe to run again. It refuses any database that is not on this computer, so it can never
// make roles on the shop's real database.

import { spawnSync } from "node:child_process";
import { PrismaClient } from "@prisma/client";

const url = process.env.DATABASE_URL ?? "";
let host = "";
try { host = new URL(url).hostname; } catch { /* handled below */ }
if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) {
  console.error(`db:test:prepare only works on a database on this computer (localhost). DATABASE_URL points at "${host || "nothing"}". Nothing was changed.`);
  process.exit(1);
}

const ROLES: [name: string, options: string][] = [
  ["anon", "NOLOGIN"],
  ["authenticated", "NOLOGIN"],
  ["authenticator", "NOLOGIN"],
  ["service_role", "NOLOGIN BYPASSRLS"],
];

async function main() {
  const prisma = new PrismaClient();
  try {
    for (const [name, options] of ROLES) {
      const have = await prisma.$queryRaw<{ rolbypassrls: boolean }[]>`SELECT rolbypassrls FROM pg_roles WHERE rolname = ${name}`;
      if (have.length === 0) {
        await prisma.$executeRawUnsafe(`CREATE ROLE ${name} ${options}`);
        console.log(`made role ${name}`);
      } else if (name === "service_role" && !have[0]!.rolbypassrls) {
        await prisma.$executeRawUnsafe(`ALTER ROLE service_role BYPASSRLS`);
        console.log("service_role now bypasses the row walls");
      }
    }
  } finally {
    await prisma.$disconnect();
  }
  const seeded = spawnSync(process.execPath, ["--import", "tsx", "prisma/seed-ph-addresses.ts"], { stdio: "inherit" });
  if (seeded.status !== 0) process.exit(seeded.status ?? 1);
  console.log("The test database is ready. Run: npm test");
}

main().catch((e) => { console.error(e); process.exit(1); });
