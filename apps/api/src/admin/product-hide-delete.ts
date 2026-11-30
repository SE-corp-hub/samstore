// 2026-11-30 (owner: "can hide products per location", "can hide multiple items", "can delete item, have a
// proper flow"): Products → "Shows at" store buttons, Select → Hide / Show at stores, and Delete with a check
// first and "Bring back" after.
//
// Hidden at a store = gone from that store's POS, Pre-order and price list (benta catalog). Its stock at that
// store still counts: Inventory, Count, Move stock and reports never lose it.
// Deleted = gone from every store and list. Only a rice with no stock anywhere and no open order may go, so
// no stock or order is ever lost. Past sales and reports keep its name. "Bring back" puts it back as it was.
//
// Who may: the owner hides at any store; a manager only at their OWN store (owner's choice 2026-11-30);
// heads and counters may not. Delete and Bring back are the owner's (or a manager with full Products access).

import { prisma } from "../persistence/prisma-repositories.js";
import { NO_STORE_WALL } from "../auth/wall.js";
import { ownsProducts } from "../domain/product-edit-rights.js";
import { OPEN_ITEM_STATUSES } from "../domain/order-items-summary.js";

export const HIDE_NOT_ALLOWED = "Only the owner, or this store's manager, can hide or show rice at a store.";
export const HIDE_OWN_STORE_ONLY = "A manager can hide or show rice only at their own store.";

/**
 * Why this login may not hide/show at these stores, or null when it may.
 * `wallLocationId`: the store a non-owner login is walled to (null = no wall).
 */
export function hideRefusal(role: string | undefined, wallLocationId: string | null, warehouseIds: string[]): string | null {
  if (ownsProducts(role)) return null;
  if (role !== "MANAGER") return HIDE_NOT_ALLOWED;
  if (!wallLocationId || wallLocationId === NO_STORE_WALL) return HIDE_OWN_STORE_ONLY;
  return warehouseIds.every((id) => id === wallLocationId) ? null : HIDE_OWN_STORE_ONLY;
}

const ids = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string" && x.length > 0))] : []);
export const cleanIds = ids;

type Result<T> = { ok: true; value: T } | { ok: false; message: string };

/** Hide (or show again) these rice at these stores. Returns how many rice changed. */
export async function setHiddenAt(storeId: string, userId: string, productIdsIn: unknown, warehouseIdsIn: unknown, hide: boolean): Promise<Result<{ products: number; stores: string[] }>> {
  const productIds = ids(productIdsIn);
  const warehouseIds = ids(warehouseIdsIn);
  if (productIds.length === 0) return { ok: false, message: "Choose at least one rice." };
  if (warehouseIds.length === 0) return { ok: false, message: "Choose at least one store." };
  if (productIds.length > 500) return { ok: false, message: "Choose 500 rice or fewer at a time." };
  const [stores, products] = await Promise.all([
    prisma.warehouse.findMany({ where: { storeId, id: { in: warehouseIds }, isActive: true }, select: { id: true, name: true } }),
    prisma.product.findMany({ where: { storeId, id: { in: productIds }, deletedAt: null }, select: { id: true } }),
  ]);
  if (stores.length !== warehouseIds.length) return { ok: false, message: "One of those stores is not in this business." };
  if (products.length !== productIds.length) return { ok: false, message: "One of those rice is not in this business (or was deleted)." };
  if (hide) {
    await prisma.productHiddenAt.createMany({
      data: products.flatMap((p) => stores.map((w) => ({ storeId, productId: p.id, warehouseId: w.id, hiddenById: userId }))),
      skipDuplicates: true,
    });
  } else {
    await prisma.productHiddenAt.deleteMany({ where: { storeId, productId: { in: productIds }, warehouseId: { in: warehouseIds } } });
  }
  return { ok: true, value: { products: products.length, stores: stores.map((s) => s.name) } };
}

export interface DeleteCheck {
  id: string;
  name: string;
  /** True = it may be deleted now. */
  ok: boolean;
  /** Plain words: why not (stock left, open orders). */
  blocks: string[];
  /** Its per-kilo item, deleted with it. */
  kiloItem: string | null;
}

/** What deleting these rice would do: which may go, and why the others may not. */
export async function deleteCheck(storeId: string, productIdsIn: unknown): Promise<Result<DeleteCheck[]>> {
  const productIds = ids(productIdsIn);
  if (productIds.length === 0) return { ok: false, message: "Choose at least one rice." };
  if (productIds.length > 500) return { ok: false, message: "Choose 500 rice or fewer at a time." };
  const products = await prisma.product.findMany({ where: { storeId, id: { in: productIds }, deletedAt: null }, select: { id: true, name: true, trackStock: true } });
  if (products.length !== productIds.length) return { ok: false, message: "One of those rice is not in this business (or was already deleted)." };
  const kilos = await prisma.product.findMany({ where: { storeId, kiloOfId: { in: productIds }, deletedAt: null }, select: { id: true, name: true, kiloOfId: true, trackStock: true } });
  const all = [...products.map((p) => p.id), ...kilos.map((k) => k.id)];
  const [levels, variants, open] = await Promise.all([
    prisma.stockLevel.findMany({
      where: { storeId, productId: { in: all }, OR: [{ quantityOnHand: { not: 0 } }, { quantityReserved: { not: 0 } }] },
      select: { productId: true, quantityOnHand: true, quantityReserved: true, warehouse: { select: { name: true } } },
    }),
    prisma.productVariant.findMany({ where: { storeId, productId: { in: all }, isActive: true, quantityOnHand: { not: 0 } }, select: { productId: true, name: true, quantityOnHand: true } }),
    prisma.orderItem.findMany({ where: { productId: { in: all }, order: { storeId, status: { in: OPEN_ITEM_STATUSES as never[] } } }, select: { productId: true, orderId: true } }),
  ]);
  const tracked = new Map([...products, ...kilos].map((p) => [p.id, p.trackStock !== false]));
  const nameOf = new Map([...products, ...kilos].map((p) => [p.id, p.name]));
  return {
    ok: true,
    value: products.map((p) => {
      const kilo = kilos.find((k) => k.kiloOfId === p.id) ?? null;
      const mine = [p.id, ...(kilo ? [kilo.id] : [])];
      const blocks: string[] = [];
      for (const l of levels.filter((x) => mine.includes(x.productId) && tracked.get(x.productId))) {
        const who = l.productId === p.id ? "" : ` (${nameOf.get(l.productId)})`;
        const where = l.warehouse?.name ?? "a store";
        if (l.quantityOnHand > 0) blocks.push(`${l.quantityOnHand} still in stock at ${where}${who}. Sell, move or count them to 0 first.`);
        else if (l.quantityOnHand < 0) blocks.push(`${where} is ${-l.quantityOnHand} short${who}. Count it to 0 first.`);
        if (l.quantityReserved > 0) blocks.push(`${l.quantityReserved} held for orders at ${where}${who}.`);
      }
      for (const v of variants.filter((x) => mine.includes(x.productId))) blocks.push(`${v.quantityOnHand} of size "${v.name}" still in stock.`);
      const orders = new Set(open.filter((o) => o.productId && mine.includes(o.productId)).map((o) => o.orderId)).size;
      if (orders > 0) blocks.push(`In ${orders} open ${orders === 1 ? "order or pre-order" : "orders or pre-orders"}. Finish or cancel ${orders === 1 ? "it" : "them"} first.`);
      return { id: p.id, name: p.name, ok: blocks.length === 0, blocks, kiloItem: kilo?.name ?? null };
    }),
  };
}

/** Delete the rice that pass the check (with their kilo items). Returns which were deleted and which were not. */
export async function deleteProducts(storeId: string, userId: string, productIdsIn: unknown): Promise<Result<{ deleted: string[]; kept: DeleteCheck[] }>> {
  const check = await deleteCheck(storeId, productIdsIn);
  if (!check.ok) return check;
  const going = check.value.filter((c) => c.ok);
  const ids_ = going.map((c) => c.id);
  if (ids_.length > 0) {
    const kiloIds = (await prisma.product.findMany({ where: { storeId, kiloOfId: { in: ids_ }, deletedAt: null }, select: { id: true } })).map((k) => k.id);
    const every = [...ids_, ...kiloIds];
    const at = new Date();
    await prisma.$transaction([
      prisma.product.updateMany({ where: { storeId, id: { in: every } }, data: { deletedAt: at, deletedById: userId, isActive: false } }),
      // A deleted sack no longer fills a display rack (and a deleted rack has no sacks).
      prisma.rackSack.deleteMany({ where: { storeId, OR: [{ sackProductId: { in: every } }, { kiloProductId: { in: every } }] } }),
    ]);
  }
  return { ok: true, value: { deleted: going.map((c) => c.name), kept: check.value.filter((c) => !c.ok) } };
}

/** Bring deleted rice back on sale (with the kilo items deleted with them). */
export async function restoreProducts(storeId: string, productIdsIn: unknown): Promise<Result<{ restored: string[] }>> {
  const productIds = ids(productIdsIn);
  if (productIds.length === 0) return { ok: false, message: "Choose at least one rice." };
  const products = await prisma.product.findMany({ where: { storeId, id: { in: productIds }, deletedAt: { not: null } }, select: { id: true, name: true, deletedAt: true } });
  if (products.length === 0) return { ok: false, message: "Those rice are not deleted." };
  await prisma.$transaction(products.flatMap((p) => [
    prisma.product.update({ where: { id: p.id }, data: { deletedAt: null, deletedById: null, isActive: true } }),
    // Its kilo item comes back if it was deleted at the same time.
    prisma.product.updateMany({ where: { storeId, kiloOfId: p.id, deletedAt: p.deletedAt }, data: { deletedAt: null, deletedById: null, isActive: true } }),
  ]));
  return { ok: true, value: { restored: products.map((p) => p.name) } };
}
