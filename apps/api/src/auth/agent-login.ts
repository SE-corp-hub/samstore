// The Sales agent sign-in, open or closed (2026-12-23).
//
// Agents take their orders in SE Corp Hub, which knows the wholesale and special prices and the promos; this app's
// own agent screen sells at Retail. So the sign-in is closed, and the owner can open it again in Settings.
// Closed = the role is refused in every set of rights it has (the deny matrix, role-permissions.ts), so the server
// refuses every screen of an agent. The logins themselves stay: the owner can give the person another role.

import { prisma } from "../persistence/prisma-repositories.js";
import { PERMISSION_KEYS, TENANT_ROLES } from "./capability-sets.js";
import { effectiveRoleSets, setRolePermission, type PermissionResult } from "./role-permissions.js";

const AGENT = "SALES_AGENT";
const AGENT_KEYS = PERMISSION_KEYS.filter((k) => (TENANT_ROLES[k] as readonly string[]).includes(AGENT));

export const AGENT_LOGIN_CLOSED = "This sign-in is closed. Sales agents take orders in the SE Corp Hub now.";

export async function agentLoginOpen(storeId: string): Promise<boolean> {
  const sets = await effectiveRoleSets(storeId);
  return AGENT_KEYS.some((k) => sets[k]?.includes(AGENT));
}

/** Open or close it for one business. Each change is in the audit log (role_permission.set). */
export async function setAgentLogin(storeId: string, actorId: string, actorType: string, on: boolean): Promise<PermissionResult<{ on: boolean }>> {
  for (const key of AGENT_KEYS) {
    const r = await setRolePermission(storeId, actorId, actorType, AGENT, key, on);
    if (!r.ok) return r;
  }
  return { ok: true, value: { on } };
}

/** Is this person only a Sales agent, in businesses where that sign-in is closed? Then there is nothing to sign in to. */
export async function onlyAClosedAgent(userId: string): Promise<boolean> {
  const memberships = await prisma.userStore.findMany({ where: { userId, status: "ACTIVE" }, select: { storeId: true, role: true } });
  if (memberships.length === 0 || memberships.some((m) => m.role !== AGENT)) return false;
  return !(await Promise.all(memberships.map((m) => agentLoginOpen(m.storeId)))).includes(true);
}
