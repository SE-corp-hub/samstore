// SE Corp Hub's price list, kept here for the counter (2026-12-22, link version 6).
//
// The hub sends each linked Page's Wholesale, Wholesale discount and Special prices when they change, and every few
// minutes who is a Reseller or a Suki there. They are kept in the database, so a restart or a hub that is down
// changes nothing at the counter, and they travel to the tablet with its price list and its customers, so the
// counter uses them with no internet too. What a sale pays is worked out in domain/price-levels.ts.
//
// Only this file writes HubPriceList and StoreCustomer.hubTag, and only from the hub.

import type { Prisma, PrismaClient } from "@prisma/client";
import type { LevelPrices, LevelRules } from "../domain/price-levels.js";
import { mainLocationId } from "../domain/main-store.js";
import { cacheBust, cacheKey } from "../persistence/ttl-cache.js";
import { phoneKey } from "./hub-extras.js";

type Db = PrismaClient | Prisma.TransactionClient;

export type HubList = LevelRules & { items: Record<string, LevelPrices> };
/** One Page's list as the hub sends it. `location`: the code of the location it sells from, "" = the main store. */
export type HubListIn = HubList & { store: string; location: string };
/** One store's Resellers and Sukis as the hub knows them. */
export type HubSpecialsIn = { store: string; list: { id: string; phone: string; tag: string }[] };

const TAGS = ["Reseller", "Suki"];
const MAX_PRICE_MINOR = 100_000_000;

const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const whole = (v: unknown, max: number) => (Number.isSafeInteger(v) && (v as number) > 0 && (v as number) <= max ? (v as number) : null);
const rows = (v: unknown, max: number) => (Array.isArray(v) ? v : []).slice(0, max).filter((x): x is Record<string, unknown> => !!x && typeof x === "object");

/** The lists the hub sent, read with care: a price that is not a price is left out. Null when it is not a list at all. */
export function readHubLists(v: unknown): HubListIn[] | null {
  if (!Array.isArray(v)) return null;
  return rows(v, 40).map((l) => {
    const items: Record<string, LevelPrices> = {};
    for (const i of rows(l.items, 3000)) {
      const sku = text(i.sku, 120);
      const [w, d, s] = [i.wholesaleMinor, i.discountMinor, i.specialMinor].map((p) => whole(p, MAX_PRICE_MINOR));
      if (sku && (w || d || s)) items[sku] = { ...(w ? { wholesaleMinor: w } : {}), ...(d ? { discountMinor: d } : {}), ...(s ? { specialMinor: s } : {}) };
    }
    return { store: text(l.store, 120), location: text(l.location, 20), page: text(l.page, 120), wholesaleFrom: whole(l.wholesaleFrom, 10_000), discountFrom: whole(l.discountFrom, 10_000), items };
  }).filter((l) => l.store && Object.keys(l.items).length > 0);
}

/** Who is a Reseller or a Suki, as the hub sent it. Null when it is not a list at all. */
export function readHubSpecials(v: unknown): HubSpecialsIn[] | null {
  if (!Array.isArray(v)) return null;
  return rows(v, 40).map((s) => ({
    store: text(s.store, 120),
    list: rows(s.list, 20_000).map((c) => ({ id: text(c.id, 60), phone: phoneKey(text(c.phone, 40)), tag: text(c.tag, 20) })).filter((c) => TAGS.includes(c.tag) && (c.id || c.phone)),
  })).filter((s) => s.store);
}

export function hubPrices(prisma: PrismaClient) {
  return {
    /** Keeps these lists and no others: a Page that is off, or no longer sells from here, takes its prices with it. */
    async lists(lists: HubListIn[]): Promise<void> {
      const stores = new Map((await prisma.store.findMany({ where: { slug: { in: [...new Set(lists.map((l) => l.store))] } }, select: { id: true, slug: true } })).map((s) => [s.slug, s.id]));
      const kept: string[] = [];
      for (const l of lists) {
        const storeId = stores.get(l.store);
        if (!storeId) continue;
        const warehouseId = l.location
          ? (await prisma.warehouse.findFirst({ where: { storeId, code: { equals: l.location, mode: "insensitive" }, isActive: true }, select: { id: true } }))?.id
          : await mainLocationId(prisma, storeId);
        if (!warehouseId) continue;
        const data = { page: l.page, wholesaleFrom: l.wholesaleFrom, discountFrom: l.discountFrom, items: l.items as Prisma.InputJsonValue };
        const row = await prisma.hubPriceList.upsert({ where: { storeId_warehouseId: { storeId, warehouseId } }, create: { storeId, warehouseId, ...data }, update: data, select: { id: true } });
        kept.push(row.id);
      }
      await prisma.hubPriceList.deleteMany({ where: { id: { notIn: kept } } });
    },

    /** Puts the hub's tag on this store's customers: by their id here when the hub knows it, else by mobile number. */
    async specials(stores: HubSpecialsIn[]): Promise<void> {
      for (const { store, list } of stores) {
        const storeId = (await prisma.store.findUnique({ where: { slug: store }, select: { id: true } }))?.id;
        if (!storeId) continue;
        const byId = new Map(list.filter((c) => c.id).map((c) => [c.id, c.tag]));
        const byPhone = new Map(list.filter((c) => c.phone).map((c) => [c.phone, c.tag]));
        const people = await prisma.storeCustomer.findMany({
          where: { storeId, ...(list.length ? {} : { hubTag: { not: null } }) },
          select: { id: true, hubTag: true, customer: { select: { phone: true } } },
        });
        const changed = new Map<string | null, string[]>();
        for (const p of people) {
          const tag = byId.get(p.id) ?? byPhone.get(phoneKey(p.customer.phone)) ?? null;
          if (tag !== p.hubTag) changed.set(tag, [...(changed.get(tag) ?? []), p.id]);
        }
        for (const [hubTag, ids] of changed) await prisma.storeCustomer.updateMany({ where: { storeId, id: { in: ids } }, data: { hubTag } });
        if (changed.size) await cacheBust(cacheKey("customers", storeId));
      }
    },
  };
}

/** The hub's list for one location of this store, or null: the counter there sells at the store's own prices. */
export async function hubListAt(db: Db, storeId: string, warehouseId: string | null | undefined): Promise<HubList | null> {
  if (!warehouseId) return null;
  const l = await db.hubPriceList.findUnique({ where: { storeId_warehouseId: { storeId, warehouseId } } });
  return l ? { page: l.page, wholesaleFrom: l.wholesaleFrom, discountFrom: l.discountFrom, items: l.items as Record<string, LevelPrices> } : null;
}
