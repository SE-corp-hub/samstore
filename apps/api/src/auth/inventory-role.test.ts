// 2026-12-13 — the Inventory manager login: stock work at one store, no selling, no money.
// Pure rules, no database (scripts/inventory-role-check.ts tries the same against a running API):
//   * the role is in the stock group and nowhere else that sells, pays or sets things up;
//   * it must have a home store and works there only;
//   * every peso amount leaves its answers;
//   * every owner-only rule of the wall refuses it (it is a counter login).
import { test } from "node:test";
import assert from "node:assert/strict";
import { TENANT_ROLES, TENANT_ROLES_FOR_MATRIX } from "./capability-sets.js";
import { canActAtLocation, hasNoStoreYet, isInventoryRole, STORE_BOUND_ROLES } from "../domain/people.js";
import { redactCost, redactMoney } from "../domain/cost-redact.js";
import { checkWall, wallAt, WALL_RULES } from "./wall.js";
import { INVITABLE_STORE_ROLES } from "../admin/team.service.js";

test("the inventory login is in the stock groups only", () => {
  assert.ok((TENANT_ROLES.STOCK as readonly string[]).includes("INVENTORY"));
  assert.ok((TENANT_ROLES.VIEW_OR_STOCK as readonly string[]).includes("INVENTORY"));
  for (const key of ["ADMIN", "VIEW", "MANAGE", "OWNER_MANAGER", "DELIVERY"] as const) {
    assert.ok(!(TENANT_ROLES[key] as readonly string[]).includes("INVENTORY"), `INVENTORY must not be in ${key}`);
  }
  // The stock group keeps every login that did stock work before.
  for (const role of ["OWNER", "MANAGER", "STAFF", "PLATFORM_ADMIN"]) assert.ok((TENANT_ROLES.STOCK as readonly string[]).includes(role));
  // VIEW_OR_STOCK = VIEW + the inventory login, nothing else.
  assert.deepEqual([...TENANT_ROLES.VIEW_OR_STOCK].sort(), [...TENANT_ROLES.VIEW, "INVENTORY"].sort());
  assert.ok((TENANT_ROLES_FOR_MATRIX as readonly string[]).includes("INVENTORY"));
  assert.ok((INVITABLE_STORE_ROLES as readonly string[]).includes("INVENTORY"));
});

test("it works at its own store only, and nowhere without one", () => {
  assert.ok(isInventoryRole("INVENTORY"));
  assert.ok(!isInventoryRole("STAFF"));
  assert.ok((STORE_BOUND_ROLES as readonly string[]).includes("INVENTORY"));
  assert.equal(canActAtLocation("INVENTORY", "lipa", "lipa"), true);
  assert.equal(canActAtLocation("INVENTORY", "lipa", "bauan"), false);
  assert.equal(canActAtLocation("INVENTORY", null, "lipa"), false);
  assert.equal(hasNoStoreYet("INVENTORY", null), true);
});

test("no peso amount leaves the server for it", () => {
  const answer = {
    items: [{ name: "Mango 25 kg", quantityOnHand: 12, priceMinor: 150000, costMinor: 140000, valueMinor: 1680000, stockLevels: [{ warehouseId: "w", quantityOnHand: 12, costMinor: 1 }] }],
    total: { totalValueMinor: 5, count: 1 },
    lines: [{ varianceValueMinor: 3, kulangValueMinor: 2, sobraValueMinor: 1, countedQty: 4 }],
    at: new Date(0),
  };
  const out = redactMoney(answer);
  assert.deepEqual(out, {
    items: [{ name: "Mango 25 kg", quantityOnHand: 12, stockLevels: [{ warehouseId: "w", quantityOnHand: 12 }] }],
    total: { count: 1 },
    lines: [{ countedQty: 4 }],
    at: new Date(0),
  });
  // It returns a copy: a cached answer is shared and must not change.
  assert.equal(answer.items[0]!.priceMinor, 150000);
  // Counter staff (redactCost) still see selling prices; only the inventory login loses them.
  assert.equal((redactCost(answer).items[0] as { priceMinor?: number }).priceMinor, 150000);
});

test("every owner-only rule of the wall refuses it", async () => {
  const wall = wallAt("lipa", "main");
  for (const rule of WALL_RULES) {
    if (rule.kind !== "owner-only") continue;
    const sample = rule.path.source.replace(/^\^/, "").replace(/\\\//g, "/").replace(/\(\/\|\$\)|\$$/g, "").replace(/\(([^|)]+)\|[^)]*\)/g, "$1").replace(/\.\+/g, "x").replace(/\\\./g, ".");
    const method = rule.methods?.[0] ?? "GET";
    const verdict = await checkWall(wall, "store", method, sample, {}, true);
    assert.equal(verdict.ok, false, `${method} ${sample} (${rule.what}) must be refused`);
  }
});
