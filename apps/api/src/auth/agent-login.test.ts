// The Sales agent sign-in, open and closed (2026-12-23). Real Prisma, run-scoped fixtures.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { HttpException } from "@nestjs/common";
import { prisma } from "../persistence/prisma-repositories.js";
import { AGENT_LOGIN_CLOSED, agentLoginOpen, setAgentLogin } from "./agent-login.js";
import { hashPassword } from "./auth.domain.js";
import { PrismaAuthRepository } from "./auth.repository.js";
import { AuthService } from "./auth.service.js";
import { resolveTenant, TENANT_ROLES } from "./tenant-context.js";

const run = `agl${Date.now()}${Math.floor(Math.random() * 1000)}`;
const PASSWORD = "agent-login-test-1";
const auth = new AuthService(new PrismaAuthRepository(), { jwtSecret: "test-secret-that-is-long-enough-0123456789", jwtExpiresIn: "7d" });
const stores: string[] = [];
const users: string[] = [];

async function store(tag: string) {
  const s = await prisma.store.create({ data: { slug: `${run}-${tag}`, name: `Agent login ${tag}` } });
  stores.push(s.id);
  return s.id;
}
async function person(tag: string, places: { storeId: string; role: "SALES_AGENT" | "STAFF" }[]) {
  const u = await prisma.user.create({
    data: { email: `${tag}@${run}.test`, passwordHash: await hashPassword(PASSWORD), role: places[0]!.role, memberships: { create: places } },
  });
  users.push(u.id);
  return { sub: u.id, role: u.role, email: u.email! };
}
const refused = (message: string) => (e: unknown) => e instanceof HttpException && e.getStatus() === 403 && (e.getResponse() as { message: string }).message === message;
const signIn = (email: string) => auth.login({ identifier: email, password: PASSWORD });

after(async () => {
  await prisma.auditLog.deleteMany({ where: { storeId: { in: stores } } });
  await prisma.rolePermission.deleteMany({ where: { storeId: { in: stores } } });
  await prisma.userStore.deleteMany({ where: { storeId: { in: stores } } });
  await prisma.user.deleteMany({ where: { id: { in: users } } });
  await prisma.store.deleteMany({ where: { id: { in: stores } } });
  await prisma.$disconnect();
});

test("closed: an agent cannot sign in or open anything; staff and another business are not touched; it opens again", async () => {
  const [a, b] = [await store("a"), await store("b")];
  const agent = await person("agent", [{ storeId: a, role: "SALES_AGENT" }]);
  const staff = await person("staff", [{ storeId: a, role: "STAFF" }]);
  const other = await person("other", [{ storeId: b, role: "SALES_AGENT" }]);

  assert.equal((await signIn(agent.email)).ok, true, "open until the owner closes it");
  assert.equal((await resolveTenant(agent, a, TENANT_ROLES.VIEW)).role, "SALES_AGENT");

  assert.deepEqual(await setAgentLogin(a, staff.sub, "USER", false), { ok: true, value: { on: false } });
  assert.equal(await agentLoginOpen(a), false);
  const no = await signIn(agent.email);
  assert.deepEqual(no.ok ? null : no.error, { type: "forbidden", message: AGENT_LOGIN_CLOSED });
  // A tablet that was still signed in.
  for (const set of [TENANT_ROLES.VIEW, TENANT_ROLES.VIEW_OR_STOCK]) await assert.rejects(resolveTenant(agent, a, set), refused(AGENT_LOGIN_CLOSED));
  // A wrong password says nothing about the account.
  const wrong = await auth.login({ identifier: agent.email, password: "not-the-password" });
  assert.equal(wrong.ok ? "" : wrong.error.type, "unauthorized");

  assert.equal((await signIn(staff.email)).ok, true);
  assert.equal((await resolveTenant(staff, a, TENANT_ROLES.VIEW)).role, "STAFF");
  assert.equal((await signIn(other.email)).ok, true, "another business decides for itself");
  assert.equal((await resolveTenant(other, b, TENANT_ROLES.VIEW)).role, "SALES_AGENT");
  assert.equal(await prisma.auditLog.count({ where: { storeId: a, action: "role_permission.set" } }), 2);

  await setAgentLogin(a, staff.sub, "USER", true);
  assert.equal((await signIn(agent.email)).ok, true);
  assert.equal((await resolveTenant(agent, a, TENANT_ROLES.VIEW)).role, "SALES_AGENT");
});

test("an agent of a closed business who also works somewhere else still signs in", async () => {
  const [a, b] = [await store("c"), await store("d")];
  await setAgentLogin(a, "owner", "USER", false);
  const both = await person("both", [{ storeId: a, role: "SALES_AGENT" }, { storeId: b, role: "STAFF" }]);
  assert.equal((await signIn(both.email)).ok, true);
  assert.equal((await resolveTenant(both, b, TENANT_ROLES.ADMIN)).role, "STAFF");
  await assert.rejects(resolveTenant(both, a, TENANT_ROLES.VIEW), refused(AGENT_LOGIN_CLOSED));
});
