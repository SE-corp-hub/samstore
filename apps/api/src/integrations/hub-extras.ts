// The parts of the SE Corp Hub link that read or write this store's own books (integrations/hub-orders.service.ts
// calls them on its usual beat):
//
//   kiloIds     per-kilo rice is weighed at the counter, so the Page is never offered it.
//   costs       what one of each item costs the store, for the hub owner's "You earn per sack" (owners only there).
//   about       what else the hub should know of each item: hidden at the Page's store or waiting for review (no Page
//               offers it then), the owner's lowest price, the sack size, and who changed its price last and why.
//   afterPlace  a hub order goes under its customer (found by the hub's reference, else by mobile number, else
//               made), so a Facebook customer earns points and has one history here; and a line the hub sold at
//               another price than ours is marked as a changed price, with why and who.
//   change      the owner or a manager changed a price on a hub order, in the hub: it is done here with the same
//               rule as Orders → Change items (a reason is kept on the line; the owner and a manager may go under the lowest price, as
//               they may on that screen).
//   days        the store's selling days (sales, cost, expenses, profit) from the SALES BOOK, the same numbers as
//               Reports, for the hub's owner.

import type { PrismaClient } from "@prisma/client";
import { isKiloItem } from "../domain/kilo.js";
import { costModeOf, effectiveCost } from "../domain/shelf-cost.js";
import { consignmentMain } from "../payable/charges.js";
import { customerAdded } from "../domain/added-where.js";
import { MAX_REASON_LENGTH } from "../domain/price-override.js";
import { dayRange, manilaDate } from "../domain/reports.js";
import { type BookEntry, type BookLine, bookLines, salesBook } from "../reports/sales-book.js";
import { sumParts } from "../domain/order-discounts.js";
import type { OrderEditLine } from "../admin/order-admin.service.js";
import { mainLocationId } from "../domain/main-store.js";
import { pagePriceReason } from "../domain/page-price.js";
import type { HubDay, HubDayPart, HubExtras, HubItemAbout, HubPriceChange, PlacedInfo } from "./hub-orders.service.js";

/** How far back a price change is still news to the hub, which may have been out of reach for a while. */
const PRICE_NEWS_DAYS = 7;

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

/** A mobile number as its last 10 digits, so 0917…, +63 917… and 917… are the same person. "" when too short. */
export function phoneKey(phone: string | null | undefined): string {
  const d = (phone ?? "").replace(/\D/g, "");
  return d.length >= 10 ? d.slice(-10) : "";
}

/**
 * What an order's items cost this store: each line's cost frozen with the sale, else the item's cost today. A kilo
 * line's cost is per kilo. Null when any line has no cost on record, so the hub says "not known" instead of a
 * profit that reads too high.
 */
export function hubOrderCost(items: { quantity: number; grams: number | null; soldBy: string | null; unitCostMinor: number | null; product: { costMinor: number } | null }[]): number | null {
  let total = 0;
  for (const i of items) {
    const unit = i.unitCostMinor ?? i.product?.costMinor ?? 0;
    if (unit <= 0) return null;
    total += i.soldBy === "KILO" || i.soldBy === "PESO" ? Math.round((unit * (i.grams ?? i.quantity)) / 1000) : unit * i.quantity;
  }
  return total;
}

/** Rice a hub order holds on another place's shelf, as the hub shows it to the delivery team. */
export interface HubShelf {
  location: string;
  name: string;
  items: { name: string; quantity: number }[];
}

/** Steps after which the rice has left the shelves, so there is nothing to pick up: the hub clears the note. */
const SHELF_DONE = new Set(["OUT_FOR_DELIVERY", "DELIVERED", "COMPLETED", "CANCELLED", "FAILED_DELIVERY"]);

/**
 * Where an order's rice is still held away from its own store: its RESERVE legs less what was released, per place
 * and item, leaving out its own place (the store takes its own shelf first, then the places on its list, so a big
 * order can be held partly elsewhere). Places in the order they were first held.
 */
export function shelvesAway(
  own: string,
  legs: { warehouseId: string | null; code: string | null; place: string | null; product: string; type: string; delta: number }[],
): HubShelf[] {
  const held = new Map<string, { location: string; name: string; items: Map<string, number> }>();
  for (const l of legs) {
    if (!l.warehouseId || l.warehouseId === own) continue;
    const sign = l.type === "RESERVE" ? 1 : l.type === "RELEASE_RESERVATION" ? -1 : 0;
    if (!sign) continue;
    const at = held.get(l.warehouseId) ?? { location: l.code ?? "", name: l.place ?? "", items: new Map<string, number>() };
    at.items.set(l.product, (at.items.get(l.product) ?? 0) + sign * l.delta);
    held.set(l.warehouseId, at);
  }
  return [...held.values()]
    .map((h) => ({ location: h.location, name: h.name, items: [...h.items].filter(([, q]) => q > 0).map(([name, quantity]) => ({ name, quantity })) }))
    .filter((h) => h.items.length);
}

/**
 * The shelves the hub shows for each of these hub orders, by order id: what is held away from the order's own
 * store while it is still being made ready, [] once it has left (or holds nothing away). An order with no selling
 * location is left out: the hub keeps what it had.
 */
export async function hubShelves(
  prisma: PrismaClient,
  storeId: string,
  orders: { id: string; status: string; sellingLocationId: string | null }[],
): Promise<Map<string, HubShelf[]>> {
  const out = new Map<string, HubShelf[]>();
  const open = orders.filter((o) => o.sellingLocationId && !SHELF_DONE.has(o.status));
  for (const o of orders) if (o.sellingLocationId && SHELF_DONE.has(o.status)) out.set(o.id, []);
  if (!open.length) return out;
  const legs = await prisma.stockMovement.findMany({
    where: { storeId, orderId: { in: open.map((o) => o.id) }, type: { in: ["RESERVE", "RELEASE_RESERVATION"] } },
    select: { orderId: true, warehouseId: true, type: true, delta: true, product: { select: { name: true } }, warehouse: { select: { code: true, name: true } } },
    orderBy: { createdAt: "asc" },
  });
  for (const o of open)
    out.set(
      o.id,
      shelvesAway(
        o.sellingLocationId as string,
        legs
          .filter((l) => l.orderId === o.id)
          .map((l) => ({ warehouseId: l.warehouseId, code: l.warehouse?.code ?? null, place: l.warehouse?.name ?? null, product: l.product.name, type: l.type, delta: l.delta })),
      ),
    );
  return out;
}

/** The words kept on a line whose price the hub changed: the reason, then who. */
export function hubPriceReason(reason: string | undefined, by: string | undefined): string {
  const who = by ? ` (${by}, SE Corp Hub)` : " (SE Corp Hub)";
  const why = (reason ?? "").trim() || "Price given on the Page";
  return `${why.slice(0, MAX_REASON_LENGTH - who.length)}${who}`;
}

/**
 * The lines to save for a price change: every line of the order as it is, with the asked lines at their new price.
 * Every other line keeps the price it was sold at, and its reason when it has one: the edit would otherwise put
 * today's list price on it, and an order already placed keeps its price. (A kept price that is the list price is
 * not a changed price, and is saved as plain.)
 * Returns why not when an asked item is not on the order, or null lines when nothing would change.
 */
export function priceChangeLines(
  lines: { productId: string | null; productName: string; sku: string; quantity: number; unitPriceMinor: number; priceOverridden: boolean; priceOverrideReason: string | null }[],
  change: Pick<HubPriceChange, "items" | "reason" | "by">,
): { error: string } | { lines: OrderEditLine[] | null } {
  const asked = new Map<number, number>();
  for (const item of change.items) {
    // The item's code first: a name can be changed here, a code is not.
    const bySku = item.sku ? lines.findIndex((l) => norm(l.sku) === norm(item.sku!)) : -1;
    const at = bySku >= 0 ? bySku : item.name ? lines.findIndex((l) => norm(l.productName) === norm(item.name!)) : -1;
    if (at < 0) return { error: `"${item.name ?? item.sku}" is not on this order in Sam Store now` };
    asked.set(at, item.unitPriceMinor);
  }
  if ([...asked].every(([at, price]) => lines[at]!.unitPriceMinor === price)) return { lines: null };
  const out: OrderEditLine[] = [];
  for (const [at, l] of lines.entries()) {
    if (!l.productId) return { error: `"${l.productName}" is no longer an item in Sam Store. Change this order in Sam Store` };
    const price = asked.get(at);
    out.push(
      price !== undefined && price !== l.unitPriceMinor
        ? { productId: l.productId, quantity: l.quantity, unitPriceMinorOverride: price, priceOverrideReason: hubPriceReason(change.reason, change.by) }
        : { productId: l.productId, quantity: l.quantity, unitPriceMinorOverride: l.unitPriceMinor, priceOverrideReason: (l.priceOverridden && l.priceOverrideReason) || hubPriceReason(undefined, undefined) },
    );
  }
  return { lines: out };
}

/** Changes an order's lines (OrderAdminService.replaceOrderItems): the hub's price change goes through the same door as the screen's. */
type ReplaceItems = (storeId: string, orderId: string, items: OrderEditLine[], actorId: string | null, role?: string) => Promise<{ ok: true } | { ok: false; error: { message?: string; errors?: string[] } }>;

/** How a sale was made, in the words the hub reads: the counter (the register, a pre-order, a manual sale), the online
 * shop, an agent, or the hub itself (the hub knows how each of its own orders was sold). */
export function hubChannel(source: string | null): string {
  const s = (source ?? "").toLowerCase();
  return s === "hub" ? "hub" : s === "online" ? "shop" : s === "agent" ? "agent" : "counter";
}

export function hubExtras(
  prisma: PrismaClient,
  replaceItems: ReplaceItems,
  /** Works out a changed order's prices and discounts again (hub-promo-check.ts). */
  recheck: (storeId: string, orderId: string) => Promise<unknown> = async () => {},
): Omit<HubExtras, "buys" | "lists" | "specials" | "rewards" | "codes" | "short" | "pay" | "drops"> {
  /** This store's customer for a hub order: the one the hub named, else the one with this mobile number, else a new one. */
  async function customerFor(storeId: string, info: PlacedInfo, locationId: string | null): Promise<string | null> {
    if (info.customerRef) {
      const named = await prisma.storeCustomer.findFirst({ where: { id: info.customerRef, storeId }, select: { id: true } });
      if (named) return named.id;
    }
    const key = phoneKey(info.customerPhone);
    if (!key) return null;
    // This store's own customer first; else the same person known at another store joins this one.
    const known = await prisma.$queryRaw<{ id: string; mine: string | null }[]>`
      SELECT c."id", sc."id" AS "mine"
        FROM "Customer" c LEFT JOIN "StoreCustomer" sc ON sc."customerId" = c."id" AND sc."storeId" = ${storeId}
       WHERE RIGHT(REGEXP_REPLACE(COALESCE(c."phone", ''), '[^0-9]', '', 'g'), 10) = ${key}
       ORDER BY (sc."id" IS NULL), c."createdAt"
       LIMIT 1`;
    if (known[0]?.mine) return known[0].mine;
    const name = info.customerName.trim().replace(/\s+/g, " ").slice(0, 80);
    const customerId =
      known[0]?.id ??
      (await prisma.customer.create({ data: { name, phone: info.customerPhone.trim(), email: null, passwordHash: null, address: info.address?.trim().slice(0, 120) || null } })).id;
    const sc = await prisma.storeCustomer.upsert({
      where: { storeId_customerId: { storeId, customerId } },
      update: {},
      create: { storeId, customerId, ...customerAdded({ locationId, userId: null, via: "ONLINE" }) },
      select: { id: true },
    });
    return sc.id;
  }

  return {
    async kiloIds(storeId) {
      const rows = await prisma.product.findMany({ where: { storeId, stockBaseUnit: { equals: "g", mode: "insensitive" }, stockBaseQuantity: 1 }, select: { id: true, stockBaseUnit: true, stockBaseQuantity: true } });
      return new Set(rows.filter(isKiloItem).map((p) => p.id));
    },

    async costs(storeId, locationId) {
      const [products, mode] = await Promise.all([
        prisma.product.findMany({ where: { storeId, isActive: true }, select: { id: true, costMinor: true } }),
        costModeOf(prisma, storeId),
      ]);
      // A store that counts cost per location: the shelf's own cost, and for a consignment store the main store's
      // (the cost its sales are measured against, as on POS). A shelf with no cost of its own uses the product's.
      const shelf = new Map<string, number>();
      if (mode === "PER_LOCATION" && locationId) {
        const costLoc = (await consignmentMain(prisma, storeId, locationId)) ?? locationId;
        const levels = await prisma.stockLevel.findMany({ where: { storeId, warehouseId: costLoc, costMinor: { not: null } }, select: { productId: true, costMinor: true } });
        for (const l of levels) shelf.set(l.productId, l.costMinor!);
      }
      const out = new Map<string, number>();
      for (const p of products) {
        const cost = effectiveCost(mode, shelf.get(p.id), p.costMinor);
        if (cost > 0) out.set(p.id, cost);
      }
      return out;
    },

    async about(storeId, locationId) {
      const at = locationId ?? (await mainLocationId(prisma, storeId));
      const lately = new Date(Date.now() - PRICE_NEWS_DAYS * 86_400_000);
      const [products, hidden, own, history] = await Promise.all([
        prisma.product.findMany({ where: { storeId, isActive: true }, select: { id: true, reviewStatus: true, floorPriceMinor: true, stockBaseUnit: true, stockBaseQuantity: true } }),
        at ? prisma.productHiddenAt.findMany({ where: { storeId, warehouseId: at }, select: { productId: true } }) : [],
        // Every own price here, not only the new ones: it is this price that is sent, whoever changed the main one.
        locationId ? prisma.locationPrice.findMany({ where: { storeId, warehouseId: locationId }, select: { productId: true, priceMinor: true, updatedBy: true, updatedAt: true } }) : [],
        prisma.priceHistory.findMany({ where: { storeId, field: "PRICE", warehouseId: null, createdAt: { gte: lately } }, orderBy: { createdAt: "asc" }, select: { productId: true, newMinor: true, reason: true, changedById: true } }),
      ]);
      const hid = new Set(hidden.map((h) => h.productId));
      const last = new Map(history.map((h) => [h.productId, { minor: h.newMinor, why: h.reason ?? "", who: h.changedById }]));
      for (const p of own) {
        if (p.updatedAt >= lately) last.set(p.productId, { minor: p.priceMinor, why: "", who: p.updatedBy });
        else last.delete(p.productId);
      }
      const ids = [...new Set([...last.values()].map((l) => l.who).filter((x): x is string => !!x))];
      const names = new Map((ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : []).map((u) => [u.id, u.name?.trim() ?? ""]));
      const out = new Map<string, HubItemAbout>();
      for (const p of products) {
        // Merged items are switched off, so only these two are left to hold back.
        const held = p.reviewStatus === "FOR_REVIEW" ? "review" : hid.has(p.id) ? "hidden" : undefined;
        const grams = (p.stockBaseUnit ?? "").toLowerCase() === "g" && (p.stockBaseQuantity ?? 0) > 1 ? p.stockBaseQuantity! : undefined;
        const l = last.get(p.id);
        const priced = l ? { minor: l.minor, why: l.why.trim().slice(0, 120), by: (l.who ? names.get(l.who) ?? "" : "").slice(0, 60) } : undefined;
        if (held || p.floorPriceMinor || grams || priced)
          out.set(p.id, { ...(held ? { held } : {}), ...(p.floorPriceMinor ? { floorMinor: p.floorPriceMinor } : {}), ...(grams ? { grams } : {}), ...(priced ? { priced } : {}) });
      }
      return out;
    },

    async afterPlace(storeId, orderNumber, info) {
      const order = await prisma.order.findFirst({
        where: { storeId, orderNumber, source: "hub" },
        select: { id: true, storeCustomerId: true, sellingLocationId: true, items: { where: { giftNote: null }, select: { id: true, productId: true, priceOverridden: true } } },
      });
      if (!order) return;
      if (!order.storeCustomerId) {
        const storeCustomerId = await customerFor(storeId, info, order.sellingLocationId);
        // Only while it still has no customer: staff may have put it under one meanwhile.
        if (storeCustomerId) await prisma.order.updateMany({ where: { id: order.id, storeCustomerId: null }, data: { storeCustomerId } });
      }
      for (const r of info.repriced) {
        const line = order.items.find((i) => i.productId === r.productId);
        if (!line || line.priceOverridden) continue;
        await prisma.orderItem.update({
          where: { id: line.id },
          data: { priceOverridden: true, priceOverrideReason: r.level ? pagePriceReason(r.level) : hubPriceReason(info.priceReason, info.priceBy), priceOverriddenAt: new Date(), catalogUnitPriceMinor: r.catalogUnitPriceMinor },
        });
      }
    },

    async change(storeId, change) {
      const order = await prisma.order.findFirst({
        where: { storeId, orderNumber: change.orderNumber, source: "hub" },
        select: { id: true, promoCheck: true, items: { where: { giftNote: null }, orderBy: { id: "asc" }, select: { productId: true, productName: true, sku: true, quantity: true, unitPriceMinor: true, priceOverridden: true, priceOverrideReason: true } } },
      });
      if (!order) return "Sam Store has no such order from the hub";
      const plan = priceChangeLines(order.items, change);
      if ("error" in plan) return plan.error;
      if (!plan.lines) return null; // already at these prices (the hub asked again after a lost answer)
      const done = await replaceItems(storeId, order.id, plan.lines, null, change.role === "owner" ? "STORE_OWNER" : "MANAGER");
      // The change clears a warning that was waiting on this order: work it out again with the new price.
      if (done.ok && order.promoCheck) await recheck(storeId, order.id);
      return done.ok ? null : done.error.errors?.join("; ") || done.error.message || "Sam Store could not change the price";
    },

    async days(storeId, count, now): Promise<HubDay[]> {
      const today = manilaDate(now);
      const first = manilaDate(new Date(dayRange(today).from.getTime() - (count - 1) * 86_400_000));
      const range = { gte: dayRange(first).from, lt: dayRange(today).to };
      const book = await salesBook(prisma, storeId, range);
      const ids = [...new Set(book.entries.flatMap((e) => e.items.map((i) => i.productId).filter((x): x is string => !!x)))];
      const products = new Map(
        (ids.length ? await prisma.product.findMany({ where: { storeId, id: { in: ids } }, select: { id: true, costMinor: true, stockBaseUnit: true, stockBaseQuantity: true } }) : []).map((p) => [p.id, p]),
      );
      const codes = new Map((await prisma.warehouse.findMany({ where: { storeId }, select: { id: true, code: true } })).map((w) => [w.id, w.code ?? ""]));
      const rows = new Map<string, HubDay>();
      // Each row's split by way of selling and by item, added up as the book is read.
      const split = new Map<HubDay, Map<string, HubDayPart>>();
      const part = (r: HubDay, kind: HubDayPart["kind"], name: string, salesMinor: number, costMinor: number) => {
        let m = split.get(r);
        if (!m) split.set(r, (m = new Map()));
        const k = `${kind} ${name}`;
        const p = m.get(k) ?? { kind, name, salesMinor: 0, costMinor: 0 };
        p.salesMinor += salesMinor;
        p.costMinor += costMinor;
        m.set(k, p);
      };
      // Every day of the range has a row for the whole store, so a day with no sale reads 0 in the hub, not "unknown".
      const row = (day: string, location: string) => {
        const k = `${day} ${location}`;
        let r = rows.get(k);
        if (!r) rows.set(k, (r = { day, location, salesMinor: 0, costMinor: 0, expensesMinor: 0, profitMinor: 0, orders: 0, noCostUnits: 0, hubSalesMinor: 0, hubOrders: 0 }));
        return r;
      };
      for (let t = range.gte.getTime(); t < range.lt.getTime(); t += 86_400_000) row(manilaDate(new Date(t)), "");
      const both = (day: string, locationId: string | null, add: (r: HubDay) => void) => {
        add(row(day, ""));
        const code = locationId ? codes.get(locationId) : "";
        if (code) add(row(day, code));
      };
      // A sale taken back whole on the day it was made is no order of that day, the same as in the daily report.
      const undone = new Set(book.entries.filter((e) => e.sign === -1 && !e.returned).map((e) => `${e.orderId} ${manilaDate(e.at)}`));
      for (const e of book.entries) {
        const counts = e.sign === 1 && !undone.has(`${e.orderId} ${manilaDate(e.at)}`);
        both(manilaDate(e.at), e.locationId, (r) => {
          r.salesMinor += e.sign * e.totalMinor;
          part(r, "channel", hubChannel(e.source), e.sign * e.totalMinor, 0);
          if (counts) r.orders += 1;
          if (e.source === "hub") {
            r.hubSalesMinor += e.sign * e.totalMinor;
            if (counts) r.hubOrders += 1;
          }
        });
      }
      // Each kind of rice carries its share of the sale's discount, so the kinds add up to the day's sales.
      const offOf = ({ entry, line }: { entry: BookEntry; line: BookLine }) => {
        const goods = entry.items.reduce((s, i) => s + i.lineTotalMinor, 0);
        return goods > 0 ? entry.sign * Math.round((sumParts(entry.discounts) * line.lineTotalMinor) / goods) : 0;
      };
      for (const l of bookLines(book.entries, (id) => products.get(id))) {
        const none = l.entry.sign === 1 && (l.line.unitCostMinor ?? l.product?.costMinor ?? 0) <= 0;
        both(manilaDate(l.entry.at), l.entry.locationId, (r) => {
          r.costMinor += l.costMinor;
          if (none) r.noCostUnits += l.line.quantity;
          part(r, "rice", l.line.productName.trim().slice(0, 120) || "Other", l.salesMinor - offOf(l), l.costMinor);
        });
      }
      const spent = await prisma.expense.findMany({ where: { storeId, voidedAt: null, spentAt: range }, select: { amountMinor: true, spentAt: true, locationId: true } });
      for (const x of spent) both(manilaDate(x.spentAt), x.locationId, (r) => (r.expensesMinor += x.amountMinor));
      for (const r of rows.values()) {
        r.profitMinor = r.salesMinor - r.costMinor - r.expensesMinor;
        r.parts = [...(split.get(r)?.values() ?? [])].filter((p) => p.salesMinor !== 0 || p.costMinor !== 0);
      }
      return [...rows.values()].sort((a, b) => (a.day === b.day ? a.location.localeCompare(b.location) : a.day < b.day ? 1 : -1));
    },
  };
}
