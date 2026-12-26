// Rice Ops M5 — Benta: the counter sale at one location, plus the manual entries that
// keep the ledger whole when reality gets ahead of the system.
//
//   sell        sack by piece, loose rice by kilo or by peso; cash, GCash or utang;
//               the location's own price; lines may come from another location
//               (held there, released on its Ilabas list — M3); a paper slip keeps
//               its real time and number. ONE sale per idempotency key, even when
//               two taps race (the unique key decides; the loser replays the winner).
//   manualItem  Bagong item: a product created at the counter with what is on hand
//               now (signed Manual na pasok), sellable at once, Susuriin until the
//               owner confirms (Para sa iyo) or merges it into an existing product.
//   stockIn     Manual na pasok: supplier stock without a purchase order, signed.
//   merge       the owner folds a manual item into a real product, stock converted
//               by weight through the ledger.
//
// Totals are server-computed. Stock leaves the selling location in the same
// transaction as the order, its payment and its signatures.

import { ALL_LOCATION_ROLES } from "../domain/people.js";
import { mainLocationId } from "../domain/main-store.js";
import { orderPrefixAt } from "../domain/store-identity.js";
import { switchesAt } from "../day/store-switches.js";
import { costModeOf, effectiveCost, recordCostIn, shelfCostFor } from "../domain/shelf-cost.js";
import type { ApiError } from "@sam-store/contracts";
import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "../persistence/prisma-repositories.js";
import { cacheBust, cacheGet, cacheKey, cacheSet } from "../persistence/ttl-cache.js";
import { PrismaOrderSequenceRepository } from "../persistence/prisma-repositories.js";
import { randomId } from "../persistence/repositories.js";
import { addForTrip, deductStock, InsufficientStockError, recordMovement, releaseForTrip, reserveForTrip, unreserveForTrip, type TripLeg } from "../domain/movements.js";
import { bookProfitShare, chargeSale } from "../payable/charges.js";
import { shortsBecomeSale, walkInLines, WalkInTaken } from "../counts/count-walk-in.js";
import { seesCost } from "../domain/cost-redact.js";
import { applyReceipt, loadOpenOrder, undoReceipt } from "../purchase-orders/receive.js";
import { coverShortage, deductWithBuffer } from "../domain/buffer.js";
import { formatOrderNumber } from "../domain/order-number.js";
import { resolveLinePrice, PriceOverrideError } from "../domain/price-override.js";
import { askHubCard, askHubCode, hubTakesCodes } from "../integrations/hub-orders.service.js";
import { hubListAt } from "../integrations/hub-prices.js";
import { type AskHubCode, checkCode, codePart, type CodeSale, giveCodeBack, type HubCode, takeCode } from "../integrations/hub-code.js";
import { type AskHubCard, giveBack, sukiCard, sukiPart, takeReward, type SukiCard } from "../integrations/hub-suki.js";
import { type DiscountPart, discountPartsOf } from "../domain/order-discounts.js";
import { isPhMobile } from "../domain/phone.js";
import { saleSacks } from "../domain/price-levels.js";
import { checkListPrices, PRICES_CHANGED } from "./hub-list-price.js";
import { lowestPriceRefusal } from "./lowest-price.js";
import { normalizeStatutoryId, STATUTORY_WEEK_MINOR, statutoryName, statutoryOff, type StatutoryType, validateStatutoryClaim } from "../domain/statutory-discount.js";
import { statutoryUsed } from "../domain/statutory-week.js";
import { taxColumnsFor } from "../domain/tax-store.js";
import { cashTimeFor, dayGate } from "../day/day-gate.js";
import { checkPaperSlip, isLoose, mergeQuantity, offlineSoldAt, planManualItem, priceAt, priceLine, saleKey, SellingError, shortMessage, type ManualItemAsk, type PricedLine } from "../domain/selling.js";
import { formatKilos } from "../domain/weight.js";
import { limitCheck, pesoText, saleText } from "../domain/utang.js";
import { CreditService } from "../credit/credit.service.js";
import { queueSms } from "../sms/sms.service.js";
import { wakeOutbox } from "../notifications/outbox.service.js";
import { prepareTenders, writeTenders } from "../payments/tenders.js";
import {
  captureSignatures, locationRefusal, nextDocNumber, registerApprovalHandler, requestApproval, requireSignatures, signatureErrorResult,
  type Actor, type SignatureInput,
} from "../people/people.service.js";
import { txOptions } from "../persistence/tx-options.js";
import { shelvesFor } from "../domain/sources.js";
import { findOrMakeQuickCustomer } from "../pos/quick-customer.js";
import { counterItemVia, productAdded } from "../domain/added-where.js";
import { ownerOrManager, ownsProducts } from "../domain/product-edit-rights.js";
import { manilaDate } from "../domain/reports.js";

export type BentaResult<T> = { ok: true; value: T } | { ok: false; error: ApiError };
type Tx = Prisma.TransactionClient;

class StepError extends Error {
  constructor(readonly result: { ok: false; error: ApiError }) {
    super("benta step refused");
  }
}
const invalid = (m: string) => ({ ok: false as const, error: { type: "validation" as const, errors: [m] } });
const conflict = (m: string) => ({ ok: false as const, error: { type: "conflict" as const, message: m } });
const forbidden = (m: string) => ({ ok: false as const, error: { type: "forbidden" as const, message: m } });
const notFound = (m: string) => ({ ok: false as const, error: { type: "not_found" as const, message: m } });

export interface BentaLineInput {
  productId?: string;
  quantity?: unknown;
  kilos?: unknown;
  grams?: unknown;
  amountMinor?: unknown;
  /** Kunin sa ibang tindahan: serve this line from another location. */
  sourceLocationId?: string;
  /** Manual na presyo: a bounded, reasoned override of the unit price (per piece / per kilo). */
  unitPriceMinorOverride?: unknown;
  priceOverrideReason?: string;
  /** The item's usual price on the tablet when nobody changed it on this sale: what the customer was told. */
  shownPriceMinor?: unknown;
}

/** Why a line has another price than today's: a sale with no internet, made before the price changed. */
const SOLD_BEFORE_CHANGE = "Price when it was sold";

export type PayMethod = "cash" | "gcash" | "maya" | "bank" | "split" | "utang";

export interface BentaInput {
  idempotencyKey?: unknown;
  /** The owner rang the sale and keeps its cash (not this store's drawer). Owner login only; ignored for others (managers too). */
  cashToOwner?: unknown;
  locationId?: string;
  lines?: BentaLineInput[];
  payment?: { method?: string; tenderedMinor?: unknown; reference?: string; tenders?: { method?: string; amountMinor?: unknown; tenderedMinor?: unknown; reference?: string }[] };
  /** Utang: the store customer (StoreCustomer id). */
  customerId?: string;
  /** Optional name on a cash sale. */
  customerName?: string;
  /** A customer added at the counter with no internet (not on the list yet): found or made by name when the sale arrives. */
  newCustomerName?: string;
  newCustomerPhone?: string;
  /** The new customer's town ("Lipa", "Bauan"), chosen at the counter. */
  newCustomerAddress?: string;
  signatures?: SignatureInput[];
  /** Galing sa papel: encode a paper slip (number + the real time it happened). */
  paperSlip?: { slipNo?: unknown; occurredAt?: unknown };
  /** When the tablet made the sale; a sale that waited offline keeps its real time (at most 3 days). */
  soldAt?: unknown;
  /** The customer's full suki card is used on this sale: the money off the customer was told. */
  sukiOffMinor?: unknown;
  /** A promo code of SE Corp Hub is used on this sale: { code, offMinor: what the customer was told, phone? }. */
  promoCode?: { code?: unknown; offMinor?: unknown; phone?: unknown } | null;
  /** The senior citizen or PWD discount on this sale: whose it is, what the booklet says they used this week, and the money off they were told. */
  statutory?: { type?: unknown; id?: unknown; name?: unknown; usedMinor?: unknown; offMinor?: unknown } | null;
}

/** A Stock in typed from a photo of paper: the paper's own number and date, and a key that makes it save once only. */
export interface PaperIn { no: string | null; date: string | null; key: string }

/** A sale typed from a photo of paper (papers/): the photo is already kept, and the person said where its cash is. */
export interface PaperSale {
  paperId: string;
  /** In the drawer now, already counted on the day of the sale, or with the owner. */
  cash: "drawer" | "counted" | "owner";
}

export interface BentaSaleView {
  /** COMPLETED, or WAITING_OWNER: utang over the limit — the stock is held until the owner decides. */
  status: "COMPLETED" | "WAITING_OWNER" | "DECLINED";
  approvalId: string | null;
  /** The utang text: QUEUED (sending), SKIPPED (no mobile number), or null (no text for this sale). */
  smsStatus: string | null;
  orderId: string;
  orderNumber: string;
  totalMinor: number;
  changeMinor: number;
  paymentMethod: PayMethod;
  locationId: string;
  occurredAt: string;
  encodedLater: boolean;
  /** True when this key was already used: the earlier sale is returned, nothing new happened. */
  replayed: boolean;
  lines: { productId: string; name: string; soldBy: string | null; quantity: number; grams: number | null; unitPriceMinor: number; lineTotalMinor: number; enteredAmountMinor: number | null; sourceLocationId: string | null }[];
  releases: { id: string; docNumber: string }[];
  /** Rice Ops M8 — the zero check: items this sale emptied here ("May natira pa ba?"). */
  zeroCheck: { productId: string; name: string }[];
  /** Consignment store: items sold for less than the main store's cost (a warning, not a block). */
  belowCost: string[];
  /** What came off the items' prices, by name (a promo code, a suki reward). Empty for most sales. */
  discounts: DiscountPart[];
}

const PAY_CODE: Record<PayMethod, string> = { cash: "cash", gcash: "gcash", maya: "maya", bank: "bank_transfer", split: "split", utang: "credit" };
/** The suki reward asked for, in centavos; 0 = none. */
function sukiOffOf(v: unknown): number {
  if (v === undefined || v === null || v === 0) return 0;
  if (!Number.isSafeInteger(v) || (v as number) < 0) throw new SellingError("Wrong suki reward");
  return v as number;
}
/** A promo code as someone types it; "" when it can't be one. */
const codeOf = (v: unknown): string => (typeof v === "string" ? v.trim().toUpperCase().slice(0, 20) : "");
/** The promo code asked for, and the money off the customer was told; null = none. */
function promoCodeOf(v: BentaInput["promoCode"]): { code: string; offMinor: number; phone?: string } | null {
  if (!v) return null;
  const code = codeOf(v.code);
  if (!code || !Number.isSafeInteger(v.offMinor) || (v.offMinor as number) <= 0) throw new SellingError("Wrong promo code");
  return { code, offMinor: v.offMinor as number, ...(typeof v.phone === "string" && v.phone.trim() ? { phone: v.phone.trim().slice(0, 30) } : {}) };
}
/** The senior citizen or PWD discount asked for; null = none. */
function statutoryOf(v: BentaInput["statutory"]): { type: StatutoryType; id: string; name: string; usedMinor: number; offMinor: number } | null {
  if (!v) return null;
  const text = (x: unknown) => (typeof x === "string" ? x : "");
  const wrong = validateStatutoryClaim({ statutoryType: text(v.type), statutoryId: text(v.id), statutoryName: text(v.name) });
  if (wrong.length) throw new SellingError(wrong.join(". "));
  if (!Number.isSafeInteger(v.offMinor) || (v.offMinor as number) <= 0) throw new SellingError("Wrong senior or PWD discount");
  if (v.usedMinor !== undefined && (!Number.isSafeInteger(v.usedMinor) || (v.usedMinor as number) < 0)) throw new SellingError("Type what the booklet says they used this week");
  return { type: v.type as StatutoryType, id: normalizeStatutoryId(text(v.id)), name: text(v.name).trim(), usedMinor: (v.usedMinor as number | undefined) ?? 0, offMinor: v.offMinor as number };
}
const SPLIT_PARTS: Record<string, string> = { cash: "cash", gcash: "gcash", maya: "maya", bank: "bank_transfer" };

/**
 * How many times each product sold in the last 30 days (orders the Benta buttons, most-sold first).
 * It only sorts buttons, so it is kept 10 minutes instead of counting every sale line on each visit.
 */
async function soldLast30Days(storeId: string): Promise<Record<string, number>> {
  const key = cacheKey("benta-sold", storeId);
  const hit = await cacheGet<Record<string, number>>(key);
  if (hit) return hit;
  const sold = await prisma.orderItem.groupBy({ by: ["productId"], where: { storeId, order: { createdAt: { gte: new Date(Date.now() - 30 * 86_400_000) }, status: { not: "CANCELLED" } } }, _count: { _all: true } });
  const counts = Object.fromEntries(sold.map((x) => [x.productId ?? "", x._count._all]));
  await cacheSet(key, counts, 10 * 60_000);
  return counts;
}

export const productSelect = {
  id: true, name: true, sku: true, priceMinor: true, costMinor: true, floorPriceMinor: true, isActive: true, reviewStatus: true,
  stockBaseUnit: true, stockBaseQuantity: true, stockConversionFamily: true, soldByWeight: true, trackStock: true, photoKey: true, categoryId: true, kiloOfId: true,
} as const;
export type P = Prisma.ProductGetPayload<{ select: typeof productSelect }>;

// Owner/manager confirms a Bagong item from Para sa iyo: it becomes a normal product.
registerApprovalHandler("MANUAL_ITEM", async (tx, a) => {
  if (a.documentType !== "PRODUCT" || a.status !== "APPROVED") return;
  await tx.product.updateMany({ where: { id: a.documentId, storeId: a.storeId, reviewStatus: "FOR_REVIEW" }, data: { reviewStatus: "ACTIVE" } });
});

const credit = new CreditService();
const PAY_WORD: Record<string, string> = { cash: "cash", gcash: "GCash", utang: "credit", maya: "Maya", bank: "bank", split: "split" };
/** "Dec 1, 2:05 PM" in Manila, for a sentence the owner reads. */
const manilaClock = (d: Date) => d.toLocaleString("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

// Utang over the limit: the owner decides in Para sa iyo. Approve → the held rice leaves the
// shelf, the utang is posted past the limit, the text goes out. Decline → the hold is dropped.
registerApprovalHandler("UTANG_OVER_LIMIT", async (tx, a) => {
  if (a.documentType !== "SALE") return;
  const order = await tx.order.findFirst({ where: { id: a.documentId, storeId: a.storeId, status: "ON_HOLD", source: "UTANG_PENDING" }, include: { items: true, sellingLocation: { select: { name: true } } } });
  if (!order || !order.sellingLocationId || !order.storeCustomerId) return;
  const leg = (productId: string, warehouseId: string): TripLeg => ({ storeId: a.storeId, productId, warehouseId, actorId: a.decidedById, documentType: "SALE", documentId: order.id, note: order.orderNumber });
  if (a.status === "DECLINED") {
    for (const i of order.items) if (i.productId) await unreserveForTrip(tx, leg(i.productId, i.sourceLocationId ?? order.sellingLocationId), i.quantity);
    await tx.order.update({ where: { id: order.id }, data: { status: "CANCELLED", paymentStatus: "CANCELLED_REFUND" } });
    await tx.orderStatusHistory.create({ data: { orderId: order.id, storeId: a.storeId, fromStatus: "ON_HOLD", toStatus: "CANCELLED", reason: "Credit over the limit — declined", actorType: "owner", actorId: a.decidedById } });
    return;
  }
  for (const i of order.items) {
    if (!i.productId) continue;
    if (!i.sourceLocationId) {
      await releaseForTrip(tx, leg(i.productId, order.sellingLocationId), i.quantity, i.quantity, "CONSUME");
    } else {
      // From another location: the hold is released and the stock leaves that place now.
      await releaseForTrip(tx, leg(i.productId, i.sourceLocationId), i.quantity, i.quantity, "CONSUME");
      // Taken from Store 2's shelf: Store 2 earns its profit share, as on any sale (see sell()).
      if (order.sellingLocationId) await bookProfitShare(tx, { storeId: a.storeId, fromId: i.sourceLocationId, toId: order.sellingLocationId, productId: i.productId, quantity: i.quantity, actorId: a.decidedById, ref: `sale ${order.orderNumber}`, orderId: order.id });
    }
  }
  await tx.payment.create({ data: { orderId: order.id, storeId: a.storeId, method: "credit", amountMinor: order.totalMinor, type: "payment", note: "Credit (approved by the owner)", createdBy: a.decidedById } });
  const posted = await credit.sellOnCredit(tx, a.storeId, order.storeCustomerId, order.id, order.totalMinor, a.decidedById, { overLimitApprovedBy: a.decidedById });
  if (!posted.ok) throw new Error("message" in posted.error ? posted.error.message : "Could not post the credit");
  await tx.order.update({ where: { id: order.id }, data: { status: "COMPLETED", source: "pos" } });
  await tx.orderStatusHistory.create({ data: { orderId: order.id, storeId: a.storeId, fromStatus: "ON_HOLD", toStatus: "COMPLETED", reason: "Credit over the limit — approved by the owner", actorType: "owner", actorId: a.decidedById } });
  await queueSms(tx, {
    storeId: a.storeId, storeCustomerId: order.storeCustomerId, template: "utang_sale", documentType: "SALE", documentId: order.id, createdById: a.decidedById,
    text: saleText({ customerName: order.customerName, amountMinor: order.totalMinor, items: order.items.map((i) => i.productName), locationName: order.sellingLocation?.name ?? "", at: order.occurredAt ?? order.createdAt, balanceMinor: posted.value.balanceMinor }),
  });
});

export class BentaService {
  private readonly sequences = new PrismaOrderSequenceRepository();

  /** `askCard`, `askCode`: ask SE Corp Hub about a customer's suki card and a promo code (a test gives its own). */
  constructor(private readonly askCard: AskHubCard = askHubCard, private readonly askCode: AskHubCode = askHubCode) {}

  private async run<T>(fn: () => Promise<T>): Promise<BentaResult<T>> {
    try {
      return { ok: true, value: await fn() };
    } catch (e) {
      if (e instanceof StepError) return e.result;
      if (e instanceof SellingError || e instanceof PriceOverrideError) return invalid(e.message);
      const sig = signatureErrorResult(e);
      if (sig) return sig;
      throw e;
    }
  }

  /** The selling location: the one asked for, else the person's home, else the store default. */
  private async location(storeId: string, actor: Actor, locationId: string | undefined) {
    const id = locationId || actor.homeLocationId || (await mainLocationId(prisma, storeId));
    const loc = id ? await prisma.warehouse.findFirst({ where: { id, storeId, isActive: true }, select: { id: true, name: true, type: true } }) : null;
    if (!loc) throw new StepError(invalid("Choose a location"));
    const refusal = locationRefusal(actor, loc.id);
    if (refusal) throw new StepError(forbidden(refusal));
    return loc;
  }

  // ─────────────────────────── catalog ───────────────────────────

  /**
   * Products for the Benta screen: price at this location, stock at every location, most-sold first.
   * Everything is asked in one go (one database round trip, not eight one after another): the
   * location, the main store (consignment) and the shelf costs are picked from rows read together.
   */
  async catalog(storeId: string, actor: Actor, locationId: string | undefined) {
    return this.run(async () => {
      const wanted = locationId || actor.homeLocationId || null;
      const [warehouses, products, prices, levels, sold, costMode, promo, categories, racks, hidden] = await Promise.all([
        prisma.warehouse.findMany({ where: { storeId }, select: { id: true, name: true, code: true, type: true, isActive: true, isDefault: true, consignment: true, sellPerKilo: true }, orderBy: [{ isDefault: "desc" }, { name: "asc" }] }),
        prisma.product.findMany({ where: { storeId, isActive: true, reviewStatus: { not: "MERGED" } }, select: productSelect, orderBy: { name: "asc" } }),
        // The asked-for location's prices; with none asked, every location's (the default is picked below).
        prisma.locationPrice.findMany({ where: { storeId, ...(wanted ? { warehouseId: wanted } : {}) }, select: { productId: true, warehouseId: true, priceMinor: true } }),
        prisma.stockLevel.findMany({ where: { storeId, warehouseId: { not: null } }, select: { productId: true, warehouseId: true, quantityOnHand: true, quantityReserved: true, costMinor: true } }),
        soldLast30Days(storeId),
        costModeOf(prisma, storeId),
        prisma.storeSettings.findUnique({ where: { storeId }, select: { quotaPromoEnabled: true, quotaPromoMinSacks: true, quotaPromoOffMinor: true, quotaPromoCategoryIds: true, seniorPwdDiscountEnabled: true } }),
        // Products → Group names (the owner's price-list sections): the group buttons on the product list.
        prisma.category.findMany({ where: { storeId }, select: { id: true, name: true } }),
        // Display racks: the sacks that can fill each kilo rice (besides its own sack).
        prisma.rackSack.findMany({ where: { storeId }, orderBy: { createdAt: "asc" }, select: { kiloProductId: true, sackProductId: true } }),
        // 2026-11-30 Products → "Shows at": the rice hidden at each store.
        prisma.productHiddenAt.findMany({ where: { storeId }, select: { productId: true, warehouseId: true } }),
      ]);
      const rackOf = new Map<string, string[]>();
      for (const r of racks) rackOf.set(r.kiloProductId, [...(rackOf.get(r.kiloProductId) ?? []), r.sackProductId]);
      /** Every sack that can fill a kilo rice: its own sack first, then the rack's. */
      const sacksFor = (p: { id: string; kiloOfId: string | null }) => [...new Set([...(p.kiloOfId ? [p.kiloOfId] : []), ...(rackOf.get(p.id) ?? [])])];
      const groupName = new Map(categories.map((c) => [c.id, c.name]));
      // Same choice as location(): the one asked for, else the person's home, else the store default.
      const main = warehouses.find((w) => w.isDefault);
      const id = wanted ?? main?.id;
      const found = warehouses.find((w) => w.id === id && w.isActive);
      if (!found) throw new StepError(invalid("Choose a location"));
      const refusal = locationRefusal(actor, found.id);
      if (refusal) throw new StepError(forbidden(refusal));
      const loc = { id: found.id, name: found.name, type: found.type };
      // SE Corp Hub's price list for this location, so the tablet picks the price by itself, with no internet too.
      const hubList = await hubListAt(prisma, storeId, loc.id);
      const priceBy = new Map(prices.filter((p) => p.warehouseId === loc.id).map((p) => [p.productId, p.priceMinor]));
      // The cost a sale here is measured against (a consignment store: the main store's cost), so the
      // tablet can warn about a price below cost with no internet. Staff get the number only to compare
      // with; their screen never shows it (seesCost tells the screen which way to word the warning).
      // (consignmentMain() in payable/charges.ts, from the rows above.)
      const costLoc = found.consignment && main && main.id !== found.id ? main.id : loc.id;
      const shelfCost = new Map(costMode === "PER_LOCATION"
        ? levels.filter((l) => l.warehouseId === costLoc && l.costMinor !== null).map((l) => [l.productId, l.costMinor!])
        : []);
      const stockBy = new Map<string, Record<string, number>>();
      for (const l of levels) {
        const m = stockBy.get(l.productId) ?? {};
        m[l.warehouseId!] = (m[l.warehouseId!] ?? 0) + Math.max(0, l.quantityOnHand - l.quantityReserved);
        stockBy.set(l.productId, m);
      }
      // "Sell per kilo here" off (the default): this store sells by the sack only, so no kilo rice on its list.
      // Hidden at this store (Products → "Shows at"): not on its price list. Its stock there still counts.
      const hiddenHere = new Set(hidden.filter((h) => h.warehouseId === loc.id).map((h) => h.productId));
      const items = products
        .filter((p) => (found.sellPerKilo || !isLoose(p)) && !hiddenHere.has(p.id))
        .map((p) => ({
          id: p.id, name: p.name, sku: p.sku, photoKey: p.photoKey, categoryId: p.categoryId, group: p.categoryId ? groupName.get(p.categoryId) ?? null : null, loose: isLoose(p), gramsPerUnit: p.stockBaseUnit === "g" ? p.stockBaseQuantity : null,
          priceMinor: priceAt(p.priceMinor, priceBy.get(p.id)), mainPriceMinor: p.priceMinor, forReview: p.reviewStatus === "FOR_REVIEW", kiloOfId: p.kiloOfId,
          sackIds: isLoose(p) ? sacksFor(p) : [],
          stock: stockBy.get(p.id) ?? {}, tracked: p.trackStock !== false && (stockBy.has(p.id) || !!p.kiloOfId || rackOf.has(p.id)), sold30d: sold[p.id] ?? 0,
          floorMinor: effectiveCost(costMode, shelfCost.get(p.id), p.costMinor ?? 0),
          /** The lowest price staff may change a line to: the owner's lowest price, else the cost above. */
          lowestMinor: typeof p.floorPriceMinor === "number" ? p.floorPriceMinor : effectiveCost(costMode, shelfCost.get(p.id), p.costMinor ?? 0),
          /** This shelf counts its own cost: changing the product cost would not move it. */
          ownShelfCost: shelfCost.has(p.id),
          ...(hubList?.items[p.sku] ? { levels: hubList.items[p.sku] } : {}),
        }))
        .sort((a, b) => b.sold30d - a.sold30d || a.name.localeCompare(b.name));
      // A kilo item stands right after its sack on the list ("Sinandomeng 25kg", then "Sinandomeng · per kilo").
      const listed = new Set(items.map((i) => i.id));
      const kiloOf = new Map<string, typeof items>();
      for (const i of items) if (i.kiloOfId && listed.has(i.kiloOfId)) kiloOf.set(i.kiloOfId, [...(kiloOf.get(i.kiloOfId) ?? []), i]);
      const ordered = items.flatMap((i) => (i.kiloOfId && listed.has(i.kiloOfId) ? [] : [i, ...(kiloOf.get(i.id) ?? [])]));
      const locations = warehouses.filter((w) => w.isActive).map((w) => ({ id: w.id, name: w.name, code: w.code, type: w.type, isMain: w.isDefault, consignment: w.consignment }));
      // The quota promo travels with the price list, so the tablet applies it with no internet too. Where the hub's
      // list is used it is not: one price list, not two that both go by the number of sacks.
      const quotaPromo = promo && !hubList ? { quotaPromoEnabled: promo.quotaPromoEnabled, quotaPromoMinSacks: promo.quotaPromoMinSacks, quotaPromoOffMinor: promo.quotaPromoOffMinor, quotaPromoCategoryIds: promo.quotaPromoCategoryIds } : null;
      // Where this store may take rice from, itself first (null = no rule yet, any place).
      const takeFrom = await shelvesFor(prisma, storeId, loc.id);
      const store = await prisma.store.findUnique({ where: { id: storeId }, select: { slug: true } });
      return { location: { ...loc, sellPerKilo: found.sellPerKilo }, locations, takeFrom, products: ordered, seesCost: seesCost(actor.role), quotaPromo,
        hubPrices: hubList ? { page: hubList.page, wholesaleFrom: hubList.wholesaleFrom, discountFrom: hubList.discountFrom } : null,
        /** A promo code of SE Corp Hub runs here today: the order check offers a place to type it. */
        takesCodes: hubTakesCodes(store?.slug ?? "", found.code),
        /** Senior citizens and PWDs get their 5% here (Settings): the order check offers it. */
        statutory: promo?.seniorPwdDiscountEnabled === true };
    });
  }

  // ─────────────────────────── sell ───────────────────────────

  private async replay(storeId: string, key: string): Promise<BentaSaleView | null> {
    const o = await prisma.order.findFirst({ where: { storeId, idempotencyKey: key }, include: { items: true, payments: true, stockTransfers: { select: { id: true, docNumber: true } } } });
    if (!o) return null;
    const [approval, sms] = await Promise.all([
      prisma.approvalRequest.findFirst({ where: { storeId, kind: "UTANG_OVER_LIMIT", documentType: "SALE", documentId: o.id }, select: { id: true } }),
      prisma.smsMessage.findFirst({ where: { storeId, documentType: "SALE", documentId: o.id }, select: { status: true } }),
    ]);
    return {
      status: o.status === "ON_HOLD" ? "WAITING_OWNER" : o.status === "CANCELLED" ? "DECLINED" : "COMPLETED", approvalId: approval?.id ?? null, smsStatus: sms?.status ?? null,
      orderId: o.id, orderNumber: o.orderNumber, totalMinor: o.totalMinor,
      changeMinor: o.payments.reduce((s, p) => s + (p.changeMinor ?? 0), 0),
      paymentMethod: (Object.entries(PAY_CODE).find(([, c]) => c === o.paymentMethod)?.[0] ?? "cash") as PayMethod,
      locationId: o.sellingLocationId ?? "", occurredAt: (o.occurredAt ?? o.createdAt).toISOString(), encodedLater: o.encodedLater, replayed: true,
      lines: o.items.map((i) => ({ productId: i.productId ?? "", name: i.productName, soldBy: i.soldBy, quantity: i.quantity, grams: i.grams, unitPriceMinor: i.unitPriceMinor, lineTotalMinor: i.lineTotalMinor, enteredAmountMinor: i.enteredAmountMinor, sourceLocationId: i.sourceLocationId })),
      releases: o.stockTransfers.map((t) => ({ id: t.id, docNumber: t.docNumber ?? "" })),
      zeroCheck: [], belowCost: [], discounts: discountPartsOf(o),
    };
  }

  /** This store's own open drawer (2026-12-01: never another store's, never the old drawer with no store); required only when the store says so. */
  private async drawerFor(storeId: string, locationId: string, optional = false): Promise<string | null> {
    const sessions = await prisma.registerSession.findMany({
      where: { storeId, status: "OPEN", register: { locationId } },
      select: { id: true, register: { select: { locationId: true } } },
      orderBy: { openedAt: "desc" },
    });
    const exact = sessions.find((s) => s.register.locationId === locationId) ?? sessions[0];
    if (exact) return exact.id;
    if (!optional && (await switchesAt(prisma, storeId, locationId)).requireOpenShift) throw new StepError(conflict("No cash drawer is open here — open the drawer before taking cash"));
    return null;
  }

  /** The suki card of a customer picked at this counter; null = none to show. */
  async sukiCard(storeId: string, actor: Actor, locationId: string | undefined, storeCustomerId: string | undefined): Promise<BentaResult<{ card: SukiCard | null }>> {
    return this.run(async () => {
      const loc = await this.location(storeId, actor, locationId);
      return { card: storeCustomerId ? await sukiCard(prisma, this.askCard, storeId, loc.id, storeCustomerId) : null };
    });
  }

  /** What the holder of a senior citizen or PWD ID already got off this week, at every store of this business. */
  async statutoryUsed(storeId: string, id: string | undefined): Promise<BentaResult<{ usedMinor: number }>> {
    return this.run(async () => {
      if (!id?.trim()) throw new SellingError("Type the ID number");
      return { usedMinor: await statutoryUsed(prisma, storeId, id) };
    });
  }

  /** Is this promo code good for the sale on the screen? Nothing is counted until the sale is made. */
  async promoCode(storeId: string, actor: Actor, q: { code?: string; locationId?: string; customerId?: string; phone?: string; sumMinor: number; sacks: number }): Promise<BentaResult<{ code: HubCode } | { why: string; needPhone?: true }>> {
    return this.run(async () => {
      const loc = await this.location(storeId, actor, q.locationId);
      const code = codeOf(q.code);
      if (!code) throw new SellingError("Type the promo code");
      if (!Number.isSafeInteger(q.sumMinor) || q.sumMinor <= 0 || !Number.isFinite(q.sacks) || q.sacks < 0) throw new SellingError("The sale is empty");
      if (q.phone && !isPhMobile(q.phone)) return { why: "Type an 11-digit mobile number, like 0917 123 4567.", needPhone: true as const };
      const got = await checkCode(prisma, this.askCode, storeId, { locationId: loc.id, storeCustomerId: q.customerId, phone: q.phone, code, sumMinor: q.sumMinor, sacks: q.sacks });
      return got.ok ? { code: got.code } : { why: got.why, ...(got.needPhone ? { needPhone: true as const } : {}) };
    });
  }

  /** `fromCount`: the sale records a count's shortages (see sellCountShorts); only the server sets it. */
  async sell(storeId: string, actor: Actor, input: BentaInput, internal: { fromCount?: { countId: string; countDoc: string; lineIds: string[] }; photo?: PaperSale } = {}): Promise<BentaResult<BentaSaleView>> {
    const fromCount = internal.fromCount;
    const photo = internal.photo;
    // The customer of a credit sale on paper is not there to sign: an owner or a manager answers for it.
    if (photo && input.payment?.method === "utang" && !ownerOrManager(actor.role)) return forbidden("A credit sale from paper is signed by the owner or a manager.");
    let key: string;
    try {
      key = saleKey(storeId, input.idempotencyKey);
    } catch (e) {
      return invalid((e as Error).message);
    }
    const earlier = await this.replay(storeId, key);
    if (earlier) return { ok: true, value: earlier };

    const out = await this.run(async () => {
      const loc = await this.location(storeId, actor, input.locationId);
      if (loc.type === "BUFFER") throw new SellingError("The Buffer store cannot sell — pick a store");
      // 2026-12-01 selling rules per store. A sale that ALREADY happened (it waited on the tablet with no
      // signal, a paper slip, or a count's shortages) is never refused by them: the rice is gone and the
      // money taken, so it is recorded and, where a rule was passed, written to the history for the owner.
      const happened = !!input.paperSlip || !!offlineSoldAt(input.soldAt, new Date()) || !!fromCount;
      const passed: string[] = [];
      // The warehouse keeps rice, it does not sell (the same rule Truck arrived has).
      if (loc.type === "WAREHOUSE") {
        if (!happened) throw new SellingError(`${loc.name} is the warehouse: it does not sell. Choose a store.`);
        passed.push("sold at the warehouse");
      }
      const lines = Array.isArray(input.lines) ? input.lines : [];
      if (lines.length === 0) throw new SellingError("The sale is empty");
      if (lines.length > 50) throw new SellingError("Up to 50 lines per sale");
      const method = input.payment?.method as PayMethod | undefined;
      if (!method || !(method in PAY_CODE)) throw new SellingError("Payment: Cash, GCash, Maya, Bank, Split or Credit?");

      // Products, this location's prices, and any other locations the lines come from.
      const ids = [...new Set(lines.map((l) => l.productId ?? ""))];
      const products = new Map((await prisma.product.findMany({ where: { storeId, id: { in: ids } }, select: productSelect })).map((p) => [p.id, p]));
      const prices = new Map((await prisma.locationPrice.findMany({ where: { storeId, warehouseId: loc.id, productId: { in: ids } }, select: { productId: true, priceMinor: true } })).map((p) => [p.productId, p.priceMinor]));
      const remoteIds = [...new Set(lines.map((l) => l.sourceLocationId).filter((x): x is string => !!x && x !== loc.id))];
      const remotes = new Map((await prisma.warehouse.findMany({ where: { storeId, id: { in: remoteIds }, isActive: true }, select: { id: true, name: true } })).map((w) => [w.id, w]));
      if (remotes.size !== remoteIds.length) throw new SellingError("Unknown location to take from");
      // Rice the owner hid at this store (Products, "Shows at") is not sold here.
      const hiddenHere = ids.length ? await prisma.productHiddenAt.findMany({ where: { storeId, warehouseId: loc.id, productId: { in: ids } }, select: { productId: true } }) : [];
      if (hiddenHere.length) {
        const names = hiddenHere.map((h) => products.get(h.productId)?.name ?? "a rice").join(", ");
        if (!happened) throw new SellingError(`${names} is not sold at ${loc.name}. The owner chooses this in Products, "Shows at".`);
        passed.push(`sold rice hidden here: ${names}`);
      }
      // The store's take-rice-from rule: only the places on its list (Menu, Locations).
      const allowed = remoteIds.length ? await shelvesFor(prisma, storeId, loc.id) : null;
      const barred = allowed ? remoteIds.find((id) => !allowed.includes(id)) : undefined;
      if (barred) throw new SellingError(`${loc.name} may not take rice from ${remotes.get(barred)!.name}. The owner sets this in Menu, Locations.`);
      // 2026-12-01: with NO list yet, any place used to be open to every login. Now the owner or a manager
      // decides that; a counter login takes another store's rice only from the places the owner listed.
      if (remoteIds.length && !allowed && actor.role !== "MANAGER" && !(ALL_LOCATION_ROLES as readonly string[]).includes(actor.role)) {
        if (!happened) throw new SellingError(`Only the owner or a manager can take rice from another store here. To let the counter do it, the owner lists the stores ${loc.name} takes rice from in Menu, Locations.`);
        passed.push(`took rice from ${remoteIds.map((id) => remotes.get(id)!.name).join(", ")}`);
      }

      // A customer picked at the counter may have special prices; they beat the store's price (not a manual change, so no reason is needed).
      // A new customer typed at the counter while offline: put on the list now (same name = same customer, so a retry makes no second one).
      if (!input.customerId && input.newCustomerName?.trim()) input = { ...input, customerId: (await findOrMakeQuickCustomer(storeId, input.newCustomerName, input.newCustomerPhone, { locationId: loc.id, userId: actor.userId, via: "POS" }, input.newCustomerAddress)) ?? undefined };
      const pcust = input.customerId ? await prisma.storeCustomer.findFirst({ where: { storeId, id: input.customerId }, include: { customer: { select: { name: true } } } }) : null;
      const special = pcust ? new Map((await prisma.customerPrice.findMany({ where: { storeId, storeCustomerId: pcust.id, productId: { in: ids } }, select: { productId: true, priceMinor: true } })).map((x) => [x.productId, x.priceMinor])) : new Map<string, number>();
      // SE Corp Hub's price list for this store (none = this store's own prices only). With it, the lower price wins.
      const hubList = await hubListAt(prisma, storeId, loc.id);
      const olderPrice = new Set<string>(); // sold with no internet, before the price changed
      const priced: (PricedLine & { product: P; catalogUnitPriceMinor: number; overridden: boolean; overrideReason: string | null; sourceLocationId: string | null })[] = [];
      for (const l of lines) {
        const p = products.get(l.productId ?? "");
        if (!p || !p.isActive || p.reviewStatus === "MERGED") throw new SellingError("Product not found — refresh the page");
        const storePrice = priceAt(p.priceMinor, prices.get(p.id));
        const catalog = hubList ? Math.min(special.get(p.id) ?? storePrice, storePrice) : special.get(p.id) ?? storePrice;
        let override: number | null = null;
        let reason = l.priceOverrideReason;
        if (l.unitPriceMinorOverride !== undefined && l.unitPriceMinorOverride !== null) {
          if (typeof l.unitPriceMinorOverride !== "number") throw new SellingError("Wrong price");
          override = l.unitPriceMinorOverride;
        } else if (l.shownPriceMinor !== undefined && l.shownPriceMinor !== catalog) {
          // The price changed since the tablet read it, and the customer was told the old one. A sale at the counter now
          // is checked again; one that already happened with no internet keeps the price that was really paid.
          if (typeof l.shownPriceMinor !== "number") throw new SellingError("Wrong price");
          if (!happened) throw new SellingError(PRICES_CHANGED);
          override = l.shownPriceMinor;
          reason = SOLD_BEFORE_CHANGE;
          olderPrice.add(p.id);
        }
        const price = resolveLinePrice({ catalogUnitPriceMinor: catalog, override, reason });
        const line = priceLine(p, price.unitPriceMinor, l);
        let from = l.sourceLocationId && l.sourceLocationId !== loc.id ? l.sourceLocationId : null;
        // Kilo rice stays at its store (sell per kilo plan): it is scooped from this store's rack, never
        // released from another store's. A sale that already happened (offline, paper slip) is kept, from here.
        if (from && isLoose(p)) {
          if (!input.paperSlip && !offlineSoldAt(input.soldAt, new Date())) throw new SellingError(`${p.name} is kilo rice: sell it from this store's rack. Open a sack here if it ran out.`);
          from = null;
        }
        priced.push({ ...line, product: p, catalogUnitPriceMinor: catalog, overridden: price.overridden, overrideReason: price.reason, sourceLocationId: from });
      }
      const sized = priced.map((l) => ({ name: l.product.name, loose: isLoose(l.product), gramsPerUnit: l.product.stockBaseUnit === "g" ? l.product.stockBaseQuantity : null, quantity: l.stockQty }));
      const listed = checkListPrices(hubList, priced.map((l, i) => ({
        ...sized[i]!, prices: hubList?.items[l.product.sku],
        usualMinor: l.catalogUnitPriceMinor, unitPriceMinor: l.unitPriceMinor, overridden: l.overridden, reason: l.overrideReason,
      })), !!pcust?.hubTag, happened);
      if (listed.refusal) throw new SellingError(listed.refusal);
      if (olderPrice.size) passed.push(`sold at the price before it changed: ${[...olderPrice].map((id) => products.get(id)!.name).join(", ")}`);
      if (listed.older.length) passed.push(`sold at an older SE Corp Hub price: ${listed.older.join(", ")}`);
      for (const [i, l] of priced.entries()) l.overrideReason = listed.reasons[i]!;
      // Staff may change a price only down to the lowest price (the owner's, else the cost). The owner and a manager: any price.
      // A price from the hub's list is the owner's own, and so is the price from before a change.
      const tooLow = await lowestPriceRefusal(prisma, { storeId, role: actor.role, locationId: loc.id, lines: priced.map((l, i) => ({ productId: l.product.id, name: l.product.name, unitPriceMinor: l.unitPriceMinor, overridden: l.overridden && !listed.ours[i] && !olderPrice.has(l.product.id) })) });
      if (tooLow) throw new SellingError(tooLow);
      const subtotal = priced.reduce((s, l) => s + l.lineTotalMinor, 0);
      if (subtotal <= 0) throw new SellingError("The sale has no amount");
      // A full suki card used on this sale. The hub is asked for it last, once nothing else can refuse the sale.
      const sukiOff = sukiOffOf(input.sukiOffMinor);
      if (sukiOff) {
        if (!pcust) throw new SellingError("Choose the customer first: the suki reward is on their card");
        if (input.paperSlip || fromCount) throw new SellingError("The suki reward is only for a sale at the counter");
      }
      // A promo code of the hub, taken last in the same way.
      const promo = promoCodeOf(input.promoCode);
      if (promo && (input.paperSlip || fromCount)) throw new SellingError("A promo code is only for a sale at the counter");
      // Senior citizen or PWD: 5% of the regular prices, up to ₱125 a week, and never on top of a promo. A sale that already
      // happened keeps what the customer was given; when that is not what the rule says, the history tells the owner.
      const senior = statutoryOf(input.statutory);
      if (senior) {
        if (sukiOff || promo) throw new SellingError("The senior or PWD discount does not go with a promo code or the suki reward");
        const soldAt = input.paperSlip ? checkPaperSlip(input.paperSlip, new Date()).occurredAt : offlineSoldAt(input.soldAt, new Date()) ?? new Date();
        const [settings, usedHere] = await Promise.all([
          prisma.storeSettings.findUnique({ where: { storeId }, select: { seniorPwdDiscountEnabled: true } }),
          statutoryUsed(prisma, storeId, senior.id, soldAt),
        ]);
        const due = !settings?.seniorPwdDiscountEnabled ? 0 : statutoryOff(priced.map((l) => ({
          totalMinor: l.lineTotalMinor, unitMinor: l.unitPriceMinor, regularUnitMinor: priceAt(l.product.priceMinor, prices.get(l.product.id)), units: l.stockQty, loose: isLoose(l.product),
        })), Math.max(usedHere, senior.usedMinor));
        if (senior.offMinor !== due) {
          if (!happened || senior.offMinor > STATUTORY_WEEK_MINOR) throw new SellingError("The senior or PWD discount changed. Check it again.");
          passed.push(`senior or PWD discount ${pesoText(senior.offMinor)}, the rule says ${pesoText(due)}`);
        }
      }
      const off = sukiOff + (promo?.offMinor ?? 0) + (senior?.offMinor ?? 0);
      if (off >= subtotal) throw new SellingError(`${pesoText(off)} comes off: the sale must be more than that`);
      const total = subtotal - off;

      // Utang needs a customer on the list and their signature; cash/GCash take the drawer of this location.
      let storeCustomerId: string | null = null;
      let customerName = input.customerName?.trim().slice(0, 80) || "Walk-in";
      // Over the limit is now refused (pay first). The hold-for-the-owner path below stays only for old held sales.
      let waitOwner = null as { balanceMinor: number; limitMinor: number } | null;
      if (method === "utang") {
        const sc = input.customerId ? await prisma.storeCustomer.findFirst({ where: { storeId, id: input.customerId }, include: { customer: { select: { name: true } } } }) : null;
        if (!sc) throw new SellingError("Choose a customer for credit");
        storeCustomerId = sc.id;
        customerName = sc.customer.name ?? "Customer";
        if (!sc.creditApproved) throw new SellingError(`${customerName} has no credit limit yet — ask the owner to set one`);
        // A customer with no limit may always buy on credit; with a limit, at the limit they must pay first.
        const limitMinor = await credit.effectiveLimit(storeId, sc);
        if (limitMinor !== null && !limitCheck(sc.creditBalanceMinor, total, limitMinor).ok) {
          throw new SellingError(`${customerName} owes ${pesoText(sc.creditBalanceMinor)} of a ${pesoText(limitMinor)} credit limit. This sale would pass the limit — take a payment first, then sell on credit again.`);
        }
      }
      // A named customer on a cash/GCash/Maya/bank/split sale is linked to the sale (for their history and the top customers).
      if (pcust && method !== "utang") {
        storeCustomerId = pcust.id;
        customerName = pcust.customer.name ?? "Customer";
      }
      const paper = input.paperSlip ? checkPaperSlip(input.paperSlip, new Date()) : null;
      // Open day (switch on): this store sells only while its day is open. A sale that waited offline,
      // a paper slip and the walk-ins of a count are never refused (the money was really taken).
      const madeEarlier = paper?.occurredAt ?? offlineSoldAt(input.soldAt, new Date());
      const gate = await dayGate(prisma, storeId, loc.id, { offline: !!madeEarlier || !!fromCount, storeName: loc.name });
      if (gate.refusal) throw new StepError(conflict(gate.refusal));
      // "Sell per kilo here" off: this store sells by the sack only (a sale that waited offline still goes through).
      if (!madeEarlier && !fromCount && priced.some((l) => isLoose(l.product))) {
        const here = await prisma.warehouse.findFirst({ where: { id: loc.id, storeId }, select: { sellPerKilo: true } });
        if (!here?.sellPerKilo) throw new SellingError(`${loc.name} sells by the sack only. To sell per kilo here, turn on "Sell per kilo here" in Settings → This store.`);
      }
      // The drawer rule ("open the drawer before taking cash") is about CASH: a GCash, Maya or bank sale
      // is tied to an open drawer when there is one, but never refused for want of one.
      const takesCash = method === "cash" || (method === "split" && (input.payment?.tenders ?? []).some((t) => (t.method ?? "").toLowerCase() === "cash"));
      // 2026-12-01: cash the owner keeps (a whole cash sale) never goes into the drawer, so it does not wait for one.
      const ownerKeepsAll = method === "cash" && input.cashToOwner === true && actor.role === "OWNER";
      // Cash that was already counted on its own day belongs to no drawer that is open now.
      const cashCounted = photo?.cash === "counted" && takesCash;
      const registerSessionId = method === "utang" || cashCounted ? null : gate.on ? gate.sessionId : await this.drawerFor(storeId, loc.id, !!fromCount || !!photo || !takesCash || ownerKeepsAll);

      const store = await prisma.store.findUnique({ where: { id: storeId }, include: { settings: true } });
      if (!store) throw new StepError(notFound("Store not found"));
      const orderId = randomId();
      // One payment, or a split: several methods that together pay the whole sale (credit is never part of a split).
      let tendersIn: { methodCode: string; amountMinor: number; tenderedMinor?: number; reference?: string }[];
      if (method === "split") {
        const parts = Array.isArray(input.payment?.tenders) ? input.payment!.tenders! : [];
        if (parts.length < 2 || parts.length > 4) throw new SellingError("Split: choose 2 to 4 ways to pay");
        tendersIn = parts.map((t) => {
          const code = SPLIT_PARTS[(t.method ?? "").toLowerCase()];
          if (!code) throw new SellingError("Split: Cash, GCash, Maya or Bank only (credit cannot be split)");
          if (typeof t.amountMinor !== "number" || !Number.isInteger(t.amountMinor) || t.amountMinor <= 0) throw new SellingError("Split: enter how much each part pays");
          if (t.tenderedMinor !== undefined && (typeof t.tenderedMinor !== "number" || !Number.isInteger(t.tenderedMinor))) throw new SellingError("Enter the cash received");
          return { methodCode: code, amountMinor: t.amountMinor, ...(code === "cash" && t.tenderedMinor !== undefined ? { tenderedMinor: t.tenderedMinor } : {}), ...(t.reference ? { reference: t.reference } : {}) };
        });
        if (tendersIn.reduce((s, t) => s + t.amountMinor, 0) !== total) throw new SellingError(`The parts must add up to ${pesoText(total)}`);
      } else {
        const tender = { methodCode: PAY_CODE[method], amountMinor: total, ...(method === "cash" && input.payment?.tenderedMinor !== undefined ? { tenderedMinor: input.payment.tenderedMinor as number } : {}), ...(input.payment?.reference ? { reference: input.payment.reference } : {}) };
        if (method === "cash" && tender.tenderedMinor !== undefined && !Number.isInteger(tender.tenderedMinor)) throw new SellingError("Enter the cash received");
        tendersIn = [tender];
      }
      // A sale waiting for the owner takes no money yet (the utang is posted on approval).
      const prepared = waitOwner ? null : await prepareTenders({ storeId, orderId, targetMinor: total, storeCustomerId, tenders: tendersIn, requireFullCoverage: true });
      if (prepared && !prepared.ok) throw new StepError(prepared);
      const plan = prepared?.ok ? prepared.value : null;
      const outcome = { approvalId: null as string | null, smsStatus: null as string | null, belowCost: [] as string[] };

      const shelfCosts = await Promise.all(priced.map((l) => shelfCostFor(prisma, storeId, l.product.id, l.sourceLocationId ?? loc.id)));
      const items = priced.map((l, idx) => ({
        productId: l.product.id, productName: l.product.name, sku: l.product.sku, unitPriceMinor: l.unitPriceMinor,
        quantity: l.stockQty, lineTotalMinor: l.lineTotalMinor, soldBy: l.soldBy, grams: l.grams, enteredAmountMinor: l.enteredAmountMinor,
        sourceLocationId: l.sourceLocationId, priceOverridden: l.overridden, priceOverrideReason: l.overrideReason, catalogUnitPriceMinor: l.catalogUnitPriceMinor,
        unitCostMinor: shelfCosts[idx],
      }));
      const taxCols = await taxColumnsFor(storeId, items.map((i) => ({ productId: i.productId, lineTotalMinor: i.lineTotalMinor })), { discountMinor: off, deliveryFeeMinor: 0 });
      // The receipt number is taken inside the sale's transaction (below): a sale that is refused there,
      // or sent twice, gives its number back, so receipt numbers have no gaps.
      const numberPrefix = await orderPrefixAt(prisma, storeId, loc.id, store.settings?.orderNumberPrefix);
      let orderNumber = "";
      const now = new Date();
      const at = paper?.occurredAt ?? offlineSoldAt(input.soldAt, now) ?? now;
      // A sale that waited offline: its cash counts on the day it was taken, unless that day is already
      // closed here (then: now). A paper slip's cash counts the day it is typed in, as before.
      const cashAt = cashCounted ? at : paper ? now : await cashTimeFor(prisma, storeId, loc.id, at, now);
      // 2026-12-01: a sale dated earlier that arrives after its day was already closed here (its cash was
      // moved to now, above). It is kept, because a sale that really waited offline must not be lost, but
      // nothing proves it waited, so the owner sees it in For your approval, tagged "after close".
      // Not for the owner's own sale.
      const afterClose = !paper && !fromCount && at.getTime() < now.getTime() && cashAt === now && !ALL_LOCATION_ROLES.includes(actor.role as never);
      const releases: { id: string; docNumber: string }[] = [];
      const discounts: DiscountPart[] = senior ? [{ kind: senior.type, name: statutoryName(senior.type), amountMinor: senior.offMinor }] : [];
      const coded: (CodeSale & { key: string; offMinor: number }) | null = promo ? { locationId: loc.id, storeCustomerId: pcust?.id, ...promo, sumMinor: subtotal, sacks: saleSacks(sized), key } : null;
      if (coded) {
        const taken = await takeCode(prisma, this.askCode, storeId, coded);
        if (!taken.ok) throw new StepError(conflict(taken.why));
        discounts.push(codePart(taken.code));
      }
      const reward = sukiOff ? { locationId: loc.id, storeCustomerId: pcust!.id, key, offMinor: sukiOff } : null;
      if (reward) {
        const taken = await takeReward(prisma, this.askCard, storeId, reward);
        if (!taken.ok) {
          if (coded) await giveCodeBack(prisma, this.askCode, storeId, coded);
          throw new StepError(conflict(taken.why));
        }
        discounts.push(sukiPart(sukiOff));
      }

      try {
        await prisma.$transaction(async (tx) => {
          orderNumber = formatOrderNumber(store.slug, await this.sequences.nextOrderSequence(storeId, tx), { prefix: numberPrefix });
          await tx.order.create({
            data: {
              id: orderId, orderNumber, storeId, status: waitOwner ? "ON_HOLD" : "COMPLETED", source: waitOwner ? "UTANG_PENDING" : "pos", currencyCode: store.currencyCode,
              subtotalMinor: subtotal, deliveryFeeMinor: 0, discountMinor: off, ...(discounts.length ? { discountParts: discounts as object[] } : {}), totalMinor: total, ...taxCols,
              ...(senior ? { statutoryType: senior.type, statutoryId: senior.id, statutoryName: senior.name } : {}),
              snapshot: { lines: items, source: "benta", paymentMethod: PAY_CODE[method], locationId: loc.id, ...(fromCount ? { fromCount: { countId: fromCount.countId, docNumber: fromCount.countDoc } } : {}), ...(paper ? { paperSlip: { slipNo: paper.slipNo, occurredAt: paper.occurredAt.toISOString() } } : {}), ...(photo ? { paperId: photo.paperId } : {}) } as Prisma.InputJsonValue,
              paymentMethod: PAY_CODE[method], paymentStatus: method === "utang" ? "PENDING" : "COLLECTED",
              idempotencyKey: key, cartToken: "", customerName, customerPhone: "", deliveryAddressLine1: "",
              storeCustomerId, fulfillmentType: "PICKUP", registerSessionId,
              sellingLocationId: loc.id, occurredAt: at, paperSlipNo: paper?.slipNo ?? null, encodedLater: !!paper,
            },
          });
          await tx.orderItem.createMany({
            data: items.map((i) => ({
              orderId, storeId, productId: i.productId, productName: i.productName, sku: i.sku, unitPriceMinor: i.unitPriceMinor,
              quantity: i.quantity, lineTotalMinor: i.lineTotalMinor, soldBy: i.soldBy, grams: i.grams, enteredAmountMinor: i.enteredAmountMinor,
              sourceLocationId: i.sourceLocationId, priceOverridden: i.priceOverridden, priceOverrideReason: i.priceOverrideReason,
              priceOverriddenById: i.priceOverridden ? actor.userId : null, priceOverriddenAt: i.priceOverridden ? now : null,
              catalogUnitPriceMinor: i.priceOverridden ? i.catalogUnitPriceMinor : null, unitCostMinor: i.unitCostMinor,
            })),
          });
          await tx.orderStatusHistory.create({ data: { orderId, storeId, toStatus: waitOwner ? "ON_HOLD" : "COMPLETED", actorType: "pos", actorId: actor.userId, reason: waitOwner ? "Credit over the limit — waiting for the owner" : fromCount ? `Missing in count ${fromCount.countDoc} = sold to walk-ins` : paper ? `From a paper slip #${paper.slipNo}` : null } });

          // Signatures: utang → the customer signs; a paper slip → staff + the slip photo.
          if (method === "utang" && photo) {
            await captureSignatures(tx, storeId, actor, { documentType: "SALE", documentId: orderId, step: "UTANG_PAPER", locationId: loc.id }, (input.signatures ?? []).filter((s) => s.signerKind === "STAFF"));
            await requireSignatures(tx, storeId, { documentType: "SALE", documentId: orderId, step: "UTANG_PAPER" });
          } else if (method === "utang") {
            await captureSignatures(tx, storeId, actor, { documentType: "SALE", documentId: orderId, step: "UTANG", locationId: loc.id }, (input.signatures ?? []).filter((s) => s.signerKind === "CUSTOMER"));
            await requireSignatures(tx, storeId, { documentType: "SALE", documentId: orderId, step: "UTANG" });
            const sig = (input.signatures ?? []).find((s) => s.signerKind === "CUSTOMER");
            await tx.order.update({ where: { id: orderId }, data: { signatureData: sig?.imagePng ?? null, signatureAt: now } });
          }
          if (paper && photo) {
            await captureSignatures(tx, storeId, actor, { documentType: "PAPER_SLIP", documentId: orderId, step: "SCAN", locationId: loc.id }, (input.signatures ?? []).filter((s) => s.signerKind === "STAFF"));
            await requireSignatures(tx, storeId, { documentType: "PAPER_SLIP", documentId: orderId, step: "SCAN" });
          } else if (paper) {
            await captureSignatures(tx, storeId, actor, { documentType: "PAPER_SLIP", documentId: orderId, step: "ENCODE", locationId: loc.id }, (input.signatures ?? []).filter((s) => s.signerKind === "STAFF" || s.signerKind === "SLIP_PHOTO"));
            await requireSignatures(tx, storeId, { documentType: "PAPER_SLIP", documentId: orderId, step: "ENCODE" });
          }

          if (waitOwner) {
            // Hold every line where it will come from, so it cannot be sold twice while the owner decides.
            for (const l of priced) {
              await reserveForTrip(tx, { storeId, productId: l.product.id, warehouseId: l.sourceLocationId ?? loc.id, actorId: actor.userId, documentType: "SALE", documentId: orderId, note: orderNumber }, l.stockQty);
            }
            const after = waitOwner.balanceMinor + total;
            outcome.approvalId = (await requestApproval(tx, {
              storeId, kind: "UTANG_OVER_LIMIT", documentType: "SALE", documentId: orderId, locationId: loc.id,
              summary: `Credit over the limit: ${customerName} — ${pesoText(total)} (${priced.map((l) => (l.soldBy === "PIECE" ? `${l.stockQty} × ${l.product.name}` : `${formatKilos(l.grams ?? l.stockQty)} ${l.product.name}`)).join(", ")}) at ${loc.name}. Owes ${pesoText(waitOwner.balanceMinor)} now, limit ${pesoText(waitOwner.limitMinor)} → will owe ${pesoText(after)} (over by ${pesoText(after - waitOwner.limitMinor)}).`,
              detail: { orderNumber, totalMinor: total, balanceMinor: waitOwner.balanceMinor, limitMinor: waitOwner.limitMinor, storeCustomerId },
              requestedById: actor.userId,
            })).id;
          } else {
            // The count's shortages go back on the shelf first, so this sale takes them once.
            if (fromCount) await shortsBecomeSale(tx, { storeId, countId: fromCount.countId, lineIds: fromCount.lineIds, orderId, orderNumber, actorId: actor.userId });
            await writeTenders(tx, { storeId, orderId, actorId: actor.userId, plan: plan!, note: paper ? `Benta (papel #${paper.slipNo})` : fromCount ? `Walk-ins (count ${fromCount.countDoc})` : "Benta", registerSessionId, receivedAt: cashAt });
            // The owner keeps the cash of their own sale: written as handed to the owner on the same day,
            // so this store's drawer (and its Close day) does not expect it.
            const ownerCash = input.cashToOwner === true && actor.role === "OWNER" && !fromCount
              ? tendersIn.filter((t) => t.methodCode === "cash").reduce((sum, t) => sum + t.amountMinor, 0) : 0;
            if (ownerCash > 0) {
              await tx.cashHandover.create({ data: { storeId, locationId: loc.id, businessDate: manilaDate(cashAt), amountMinor: ownerCash, note: `Owner's sale ${orderNumber}`, handedById: actor.userId, receivedById: actor.userId, orderId } });
            }
            // Paper: "the cash is with the owner". The owner's own login says so for good; anyone else's waits for the
            // owner's "received", like any cash handed over.
            const cashPart = tendersIn.filter((t) => t.methodCode === "cash").reduce((sum, t) => sum + t.amountMinor, 0);
            if (photo?.cash === "owner" && cashPart > 0 && !ownerCash) {
              await tx.cashHandover.create({ data: { storeId, locationId: loc.id, businessDate: manilaDate(cashAt), amountMinor: cashPart, note: `Paper sale ${orderNumber}: cash with the owner`, handedById: actor.userId, receivedById: actor.role === "OWNER" ? actor.userId : null, orderId } });
            }
            const local = priced.filter((l) => !l.sourceLocationId);
            for (const l of local) {
              await deductWithBuffer(tx, storeId, { productId: l.product.id, quantity: l.stockQty }, { orderId, createdBy: actor.userId, warehouseId: loc.id, documentType: "SALE", documentId: orderId });
            }
            // Rice taken from another store/warehouse leaves that place at once — no porter, no release step.
            for (const l of priced.filter((x) => x.sourceLocationId)) {
              await coverShortage(tx, storeId, { productId: l.product.id, warehouseId: l.sourceLocationId!, needed: l.stockQty, actorId: actor.userId, documentType: "SALE", documentId: orderId, reason: `sale ${orderNumber}` });
              await deductStock(tx, storeId, [{ productId: l.product.id, quantity: l.stockQty }], { type: "CONSUME", orderId, createdBy: actor.userId, warehouseId: l.sourceLocationId!, documentType: "SALE", documentId: orderId });
              // Store 1 sells rice straight off Store 2's shelf: Store 1 owes Store 2 its profit, as if the rice had been moved.
              await bookProfitShare(tx, { storeId, fromId: l.sourceLocationId!, toId: loc.id, productId: l.product.id, quantity: l.stockQty, actorId: actor.userId, ref: `sale ${orderNumber}`, orderId });
            }
            // A consignment store owes the main store's cost for what it sells.
            const charged = await chargeSale(tx, {
              storeId, orderId, orderNumber, locationId: loc.id, actorId: actor.userId,
              lines: priced.map((l) => ({ productId: l.product.id, productName: l.product.name, quantity: l.stockQty, loose: isLoose(l.product), lineTotalMinor: l.lineTotalMinor })),
            });
            outcome.belowCost = charged.belowCost;
            // An old paper sends no text: the customer bought that rice days ago.
            if (method === "utang" && storeCustomerId && !(photo && manilaDate(at) !== manilaDate(now))) {
              // The text carries the balance this transaction just wrote.
              const bal = await tx.storeCustomer.findUniqueOrThrow({ where: { id: storeCustomerId }, select: { creditBalanceMinor: true } });
              outcome.smsStatus = (await queueSms(tx, {
                storeId, storeCustomerId, template: "utang_sale", documentType: "SALE", documentId: orderId, createdById: actor.userId,
                text: saleText({ customerName, amountMinor: total, items: priced.map((l) => l.product.name), locationName: loc.name, at, balanceMinor: bal.creditBalanceMinor }),
              })).status;
            }
          }
          await tx.auditLog.create({
            data: { storeId, actorType: "USER", actorId: actor.userId, action: paper ? "benta.paper_slip" : fromCount ? "benta.count_walk_in" : "benta.sell", entityType: "Order", entityId: orderId, after: { orderNumber, totalMinor: total, ...(sukiOff ? { sukiOffMinor: sukiOff } : {}), ...(promo ? { promoCode: promo.code, promoOffMinor: promo.offMinor } : {}), ...(senior ? { statutory: senior.type, statutoryOffMinor: senior.offMinor } : {}), method, locationId: loc.id, ...(paper ? { slipNo: paper.slipNo, occurredAt: paper.occurredAt.toISOString() } : at !== now ? { soldOfflineAt: at.toISOString() } : {}) } },
          });
          if (afterClose && !waitOwner) {
            await requestApproval(tx, {
              storeId, kind: "AFTER_CLOSE", documentType: "SALE", documentId: orderId, locationId: loc.id,
              summary: `After close: sale ${orderNumber}, ${pesoText(total)} ${PAY_WORD[method] ?? method}, at ${loc.name}. Dated ${manilaClock(at)}, sent after the day was closed. Approve if it really waited offline. If not, decline and refund it in Orders.`,
              detail: { orderNumber, totalMinor: total, soldAt: at.toISOString(), sentAt: now.toISOString(), method, afterClose: true },
              requestedById: actor.userId,
            });
          }
          // A sale that had already happened and passed a store rule: kept, and written down for the owner.
          if (passed.length) await tx.auditLog.create({ data: { storeId, actorType: "USER", actorId: actor.userId, action: "benta.rule_passed", entityType: "Order", entityId: orderId, after: { orderNumber, locationId: loc.id, rules: passed } } });
        }, txOptions());
      } catch (e) {
        if (reward) await giveBack(prisma, this.askCard, storeId, reward);
        if (coded) await giveCodeBack(prisma, this.askCode, storeId, coded);
        if (e instanceof WalkInTaken) throw new StepError(conflict(e.message));
        if (e instanceof InsufficientStockError) throw new StepError(conflict(await this.shortText(storeId, e.productId, loc, priced.find((l) => l.product.id === e.productId)?.sourceLocationId ?? null)));
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
          const target = JSON.stringify(e.meta?.target ?? "");
          if (target.includes("paperSlipNo")) throw new StepError(conflict(`Paper slip #${paper?.slipNo} is already entered`));
          if (target.includes("idempotencyKey")) throw new Replayed();
        }
        if (e instanceof Error && /Credit|limit|approved/i.test(e.message) && method === "utang") throw new StepError(conflict(e.message));
        throw e;
      }

      await cacheBust(cacheKey("products", storeId));
      await cacheBust(cacheKey("orders", storeId));
      if (outcome.smsStatus === "QUEUED") wakeOutbox();
      // The zero check: anything this sale took to 0 here gets "May natira pa ba?" on the phone.
      const localIds = waitOwner ? [] : priced.filter((l) => !l.sourceLocationId).map((l) => l.product.id);
      const emptied = localIds.length ? await prisma.stockLevel.findMany({ where: { storeId, warehouseId: loc.id, productId: { in: localIds }, quantityOnHand: { lte: 0 } }, select: { productId: true } }) : [];
      const view: BentaSaleView = {
        status: waitOwner ? "WAITING_OWNER" : "COMPLETED", approvalId: outcome.approvalId, smsStatus: outcome.smsStatus,
        orderId, orderNumber, totalMinor: total, changeMinor: plan?.changeMinor ?? 0, paymentMethod: method, locationId: loc.id,
        occurredAt: (at).toISOString(), encodedLater: !!paper, replayed: false,
        lines: items.map((i) => ({ productId: i.productId, name: i.productName, soldBy: i.soldBy, quantity: i.quantity, grams: i.grams, unitPriceMinor: i.unitPriceMinor, lineTotalMinor: i.lineTotalMinor, enteredAmountMinor: i.enteredAmountMinor, sourceLocationId: i.sourceLocationId })),
        releases,
        belowCost: outcome.belowCost, discounts,
        zeroCheck: emptied.filter((e) => products.get(e.productId)?.trackStock !== false).map((e) => ({ productId: e.productId, name: products.get(e.productId)?.name ?? "" })),
      };
      return view;
    }).catch(async (e) => {
      if (e instanceof Replayed) {
        const won = await this.replay(storeId, key);
        if (won) return { ok: true as const, value: won };
      }
      throw e;
    });
    return out;
  }

  /**
   * "Missing = sold to walk-ins": record an approved count's shortages as one walk-in cash sale at the
   * counted store's price, in the drawer that is open there (none open: the sale is kept without a drawer).
   * Asking again for the same count gives back the same sale.
   */
  async sellCountShorts(storeId: string, actor: Actor, countId: string, lineIds?: string[]): Promise<BentaResult<BentaSaleView>> {
    const count = await prisma.stockCount.findFirst({ where: { id: countId, storeId }, select: { id: true, docNumber: true, status: true, locationId: true } });
    if (!count) return notFound("Count not found");
    const refusal = locationRefusal(actor, count.locationId);
    if (refusal) return forbidden(refusal);
    if (count.status !== "APPROVED") return conflict("Post the count first");
    const open = await walkInLines(prisma, storeId, count.id);
    const pick = lineIds?.length ? open.filter((l) => lineIds.includes(l.lineId)) : open;
    if (pick.length === 0) {
      // Asked again (a double tap, or a retry after a lost answer): give back the sale they became.
      const done = await prisma.stockCountLine.findFirst({ where: { countId: count.id, walkInOrderId: { not: null }, ...(lineIds?.length ? { id: { in: lineIds } } : {}) }, orderBy: { countedAt: "desc" }, select: { walkInOrderId: true } });
      const order = done?.walkInOrderId ? await prisma.order.findFirst({ where: { id: done.walkInOrderId, storeId }, select: { idempotencyKey: true } }) : null;
      const earlier = order?.idempotencyKey ? await this.replay(storeId, order.idempotencyKey) : null;
      return earlier ? { ok: true, value: earlier } : conflict("Nothing missing to record in this count");
    }
    const idempotencyKey = `count-walk-in:${count.id}:${createHash("sha256").update(pick.map((l) => l.lineId).sort().join(",")).digest("hex").slice(0, 32)}`;
    return this.sell(storeId, actor, {
      idempotencyKey, locationId: count.locationId, customerName: "Walk-in",
      lines: pick.map((l) => (l.loose ? { productId: l.productId, grams: l.quantity } : { productId: l.productId, quantity: l.quantity })),
      payment: { method: "cash" },
    }, { fromCount: { countId: count.id, countDoc: count.docNumber, lineIds: pick.map((l) => l.lineId) } });
  }

  /** "Isang sako na lang sa Store 2. Bawasan, o kunin sa WH." */
  async shortText(storeId: string, productId: string, loc: { id: string; name: string }, sourceId: string | null): Promise<string> {
    const [p, levels, locs] = await Promise.all([
      prisma.product.findFirst({ where: { id: productId, storeId }, select: { name: true, stockBaseUnit: true, stockBaseQuantity: true } }),
      prisma.stockLevel.findMany({ where: { storeId, productId, warehouseId: { not: null } }, select: { warehouseId: true, quantityOnHand: true, quantityReserved: true } }),
      prisma.warehouse.findMany({ where: { storeId, isActive: true }, select: { id: true, name: true } }),
    ]);
    const here = sourceId ?? loc.id;
    const avail = (id: string) => levels.filter((l) => l.warehouseId === id).reduce((s, l) => s + Math.max(0, l.quantityOnHand - l.quantityReserved), 0);
    return shortMessage({
      productName: p?.name ?? "item", loose: p ? isLoose(p) : false, available: avail(here),
      here: locs.find((l) => l.id === here)?.name ?? loc.name,
      elsewhere: locs.filter((l) => l.id !== here).map((l) => ({ name: l.name, available: avail(l.id) })),
    });
  }

  // ─────────────────────────── Manual na pasok ───────────────────────────

  /** Inside a transaction: an IN- document with its lines, signed by the receiver, stock added. (Also used by a truck delivery.) */
  async writeStockIn(
    tx: Tx, storeId: string, actor: Actor, locationId: string,
    data: { supplierName: string | null; note: string | null; purchaseOrderId?: string | null; truckId?: string | null; paper?: PaperIn | null; lines: { product: P; quantity: number; unitCostMinor: number | null; poLineId?: string | null }[] },
    signatures: SignatureInput[] | undefined,
  ) {
    const docNumber = await nextDocNumber(tx, storeId, "IN");
    const doc = await tx.stockIn.create({ data: { storeId, docNumber, locationId, supplierName: data.supplierName, note: data.note, purchaseOrderId: data.purchaseOrderId ?? null, truckId: data.truckId ?? null, ...(data.paper ? { paperNo: data.paper.no, paperDate: data.paper.date, paperKey: data.paper.key } : {}), createdById: actor.userId }, select: { id: true, docNumber: true } });
    await captureSignatures(tx, storeId, actor, { documentType: "STOCK_IN", documentId: doc.id, step: "RECEIVE", locationId }, signatures);
    await requireSignatures(tx, storeId, { documentType: "STOCK_IN", documentId: doc.id, step: "RECEIVE" });
    const costMode = await costModeOf(tx, storeId);
    for (const l of data.lines) {
      await tx.stockInLine.create({ data: { storeId, stockInId: doc.id, productId: l.product.id, quantity: l.quantity, unitCostMinor: l.unitCostMinor, poLineId: l.poLineId ?? null } });
      await recordCostIn(tx, { storeId, productId: l.product.id, warehouseId: locationId }, l.quantity, l.unitCostMinor);
      await addForTrip(tx, { storeId, productId: l.product.id, warehouseId: locationId, actorId: actor.userId, documentType: "STOCK_IN", documentId: doc.id, note: docNumber }, l.quantity, "STOCK_IN");
      // Latest purchase cost. One cost per product, unless the store counts cost per location:
      // then only the main location (the default one) moves the product cost; the others keep their own shelf cost.
      const mainLoc = costMode === "PER_LOCATION" ? await tx.warehouse.findUnique({ where: { id: locationId }, select: { isDefault: true } }) : null;
      if (l.unitCostMinor !== null && l.unitCostMinor > 0 && (costMode !== "PER_LOCATION" || mainLoc?.isDefault)) {
        const before = await tx.product.findUnique({ where: { id: l.product.id }, select: { costMinor: true } });
        if (before && before.costMinor !== l.unitCostMinor) {
          await tx.priceHistory.create({ data: { storeId, productId: l.product.id, warehouseId: locationId, field: "COST", oldMinor: before.costMinor, newMinor: l.unitCostMinor, source: "PURCHASE", reason: docNumber, changedById: actor.userId } });
        }
        await tx.product.update({ where: { id: l.product.id }, data: { costMinor: l.unitCostMinor } });
      }
    }
    if (data.purchaseOrderId) await applyReceipt(tx, storeId, data.purchaseOrderId, data.lines.flatMap((l) => (l.poLineId ? [{ poLineId: l.poLineId, quantity: l.quantity }] : [])));
    return doc;
  }

  async stockIn(
    storeId: string, actor: Actor,
    input: { locationId?: string; supplierName?: string; note?: string; purchaseOrderId?: string; lines?: { productId?: string; quantity?: unknown; unitCostMinor?: unknown }[]; signatures?: SignatureInput[] },
    paper?: PaperIn,
  ): Promise<BentaResult<{ id: string; docNumber: string }>> {
    return this.run(async () => {
      // A photo of paper sent twice (lost signal, two tablets): the first Stock in is the answer.
      const saved = paper ? await prisma.stockIn.findFirst({ where: { storeId, paperKey: paper.key }, select: { id: true, docNumber: true } }) : null;
      if (saved) return saved;
      const loc = await this.location(storeId, actor, input.locationId);
      // Received against a purchase order: the order decides the supplier and the cost, so counter staff never type a cost.
      const po = input.purchaseOrderId ? await loadOpenOrder(storeId, input.purchaseOrderId, loc.id) : null;
      const lines = Array.isArray(input.lines) ? input.lines : [];
      if (lines.length === 0 || lines.length > 50) throw new SellingError("Enter what arrived (1–50)");
      const ids = lines.map((l) => l.productId ?? "");
      if (new Set(ids).size !== ids.length) throw new SellingError("Each product only once");
      const products = new Map((await prisma.product.findMany({ where: { storeId, id: { in: ids }, isActive: true }, select: productSelect })).map((p) => [p.id, p]));
      const checked = lines.map((l) => {
        const p = products.get(l.productId ?? "");
        if (!p) throw new SellingError("Product not found");
        if (typeof l.quantity !== "number" || !Number.isInteger(l.quantity) || l.quantity <= 0 || l.quantity > 100_000_000) throw new SellingError(`How many ${p.name} arrived?`);
        if (po) {
          const pl = po.lines.find((x) => x.productId === p.id);
          if (!pl) throw new SellingError(`${p.name} is not on ${po.docNumber}`);
          const left = pl.quantity - pl.receivedQty;
          if (l.quantity > left) throw new SellingError(left > 0 ? `${p.name}: only ${isLoose(p) ? formatKilos(left) : `${left} sack${left === 1 ? "" : "s"}`} left on ${po.docNumber}. Enter any extra as a separate Stock in.` : `${p.name} is already complete on ${po.docNumber}`);
          return { product: p, quantity: l.quantity, unitCostMinor: pl.unitCostMinor as number | null, poLineId: pl.id as string | null };
        }
        // Only the owner sets what a product costs (Products, or a cost typed here). Anyone else's Stock in
        // is recorded at the product's cost as it stands, so it never changes the cost (2026-11-22).
        if (!ownsProducts(actor.role)) return { product: p, quantity: l.quantity, unitCostMinor: (p.costMinor > 0 ? p.costMinor : null) as number | null, poLineId: null as string | null };
        const cost = l.unitCostMinor === undefined || l.unitCostMinor === null ? null : l.unitCostMinor;
        if (cost !== null && (typeof cost !== "number" || !Number.isInteger(cost) || cost < 0 || cost > 100_000_000)) throw new SellingError("Wrong cost");
        return { product: p, quantity: l.quantity, unitCostMinor: cost as number | null, poLineId: null as string | null };
      });
      const doc = await prisma.$transaction((tx) => this.writeStockIn(tx, storeId, actor, loc.id, {
        supplierName: po ? po.supplierName : input.supplierName?.trim().slice(0, 80) || null, note: input.note?.trim().slice(0, 200) || null, purchaseOrderId: po?.id ?? null, paper: paper ?? null, lines: checked,
      }, input.signatures), txOptions()).catch(async (e) => {
        if (paper && e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002" && JSON.stringify(e.meta?.target ?? "").includes("paperKey")) {
          const won = await prisma.stockIn.findFirst({ where: { storeId, paperKey: paper.key }, select: { id: true, docNumber: true } });
          if (won) return won;
        }
        throw e;
      });
      await cacheBust(cacheKey("products", storeId));
      return doc;
    });
  }

  /**
   * Undo a Stock in, the same day, by the owner or the store's manager (2026-12-26; Stock in had no undo before).
   * All of its rice must still be on that shelf and free: rice that was sold, moved or held is corrected by a count.
   * It takes the rice off again, opens the supplier order for it again, and puts back the cost this Stock in had set.
   */
  async undoStockIn(storeId: string, actor: Actor, id: string): Promise<BentaResult<{ id: string; docNumber: string }>> {
    if (!ownerOrManager(actor.role)) return forbidden("Only the owner or the store's manager can undo a Stock in.");
    return this.run(async () => {
      const doc = await prisma.stockIn.findFirst({ where: { id, storeId }, select: { id: true, docNumber: true, locationId: true, purchaseOrderId: true, truckId: true, createdAt: true, undoneAt: true, lines: { select: { productId: true, quantity: true, unitCostMinor: true, poLineId: true } } } });
      if (!doc) throw new StepError(notFound("Stock in not found"));
      const refusal = locationRefusal(actor, doc.locationId);
      if (refusal) throw new StepError(forbidden(refusal));
      if (doc.undoneAt) throw new StepError(conflict(`${doc.docNumber} was already undone`));
      if (doc.truckId) throw new StepError(conflict(`${doc.docNumber} came from Truck arrived. Correct it with a count.`));
      if (manilaDate(doc.createdAt) !== manilaDate(new Date())) throw new StepError(conflict(`${doc.docNumber} was saved on another day. Correct it with a count.`));
      const names = new Map((await prisma.product.findMany({ where: { storeId, id: { in: doc.lines.map((l) => l.productId) } }, select: productSelect })).map((p) => [p.id, p]));
      // A count after it already set the shelf right: taking the rice off again would count the mistake twice.
      const counted = await prisma.stockCountLine.findFirst({ where: { storeId, productId: { in: doc.lines.map((l) => l.productId) }, countedAt: { gt: doc.createdAt }, count: { locationId: doc.locationId, status: "APPROVED" } }, select: { productId: true, count: { select: { docNumber: true } } } });
      if (counted) throw new StepError(conflict(`${names.get(counted.productId)?.name ?? "This rice"} was counted after ${doc.docNumber} (${counted.count.docNumber}). The count already set the stock, so it cannot be undone.`));
      await prisma.$transaction(async (tx) => {
        const claimed = await tx.stockIn.updateMany({ where: { id, storeId, undoneAt: null }, data: { undoneAt: new Date(), undoneById: actor.userId } });
        if (claimed.count === 0) throw new StepError(conflict(`${doc.docNumber} was already undone`));
        for (const l of doc.lines) {
          const p = names.get(l.productId);
          try {
            await releaseForTrip(tx, { storeId, productId: l.productId, warehouseId: doc.locationId, actorId: actor.userId, documentType: "STOCK_IN", documentId: id, note: `${doc.docNumber} undone` }, 0, l.quantity, "STOCK_IN_UNDO");
          } catch (e) {
            if (!(e instanceof InsufficientStockError)) throw e;
            const left = Math.max(0, l.quantity - e.shortfall);
            const say = (n: number) => (p && isLoose(p) ? formatKilos(n) : `${n}`);
            throw new StepError(conflict(`Only ${say(left)} of the ${say(l.quantity)} ${p?.name ?? "item"} are still here, so ${doc.docNumber} cannot be undone. Correct it with a count.`));
          }
          // The cost this Stock in set goes back, unless someone changed it again or the rice came in again at that cost since.
          const set = await tx.priceHistory.findFirst({ where: { storeId, productId: l.productId, field: "COST", source: "PURCHASE", reason: doc.docNumber }, orderBy: { createdAt: "desc" }, select: { oldMinor: true, newMinor: true } });
          const again = set && await tx.stockInLine.findFirst({ where: { storeId, productId: l.productId, unitCostMinor: set.newMinor, stockIn: { undoneAt: null, createdAt: { gt: doc.createdAt } } }, select: { id: true } });
          if (set && !again) {
            const back = await tx.product.updateMany({ where: { id: l.productId, storeId, costMinor: set.newMinor }, data: { costMinor: set.oldMinor } });
            if (back.count) await tx.priceHistory.create({ data: { storeId, productId: l.productId, warehouseId: doc.locationId, field: "COST", oldMinor: set.newMinor, newMinor: set.oldMinor, source: "PURCHASE", reason: `${doc.docNumber} undone`, changedById: actor.userId } });
          }
        }
        if (doc.purchaseOrderId) await undoReceipt(tx, storeId, doc.purchaseOrderId, doc.lines.flatMap((l) => (l.poLineId ? [{ poLineId: l.poLineId, quantity: l.quantity }] : [])));
        await tx.auditLog.create({ data: { storeId, actorType: "USER", actorId: actor.userId, action: "stock.in_undo", entityType: "StockIn", entityId: id, after: { docNumber: doc.docNumber, lines: doc.lines.length } } });
      }, txOptions());
      await cacheBust(cacheKey("products", storeId));
      return { id: doc.id, docNumber: doc.docNumber };
    });
  }

  // ─────────────────────────── Bagong item ───────────────────────────

  async manualItem(
    storeId: string, actor: Actor,
    input: ManualItemAsk & { locationId?: string; signatures?: SignatureInput[]; trackStock?: boolean; /** Pre-order: the item is added with a cost and a selling price but nothing on hand yet. */ noOpeningStock?: boolean; /** The screen it is made on (POS, Pre-order, Stock in). */ via?: unknown },
  ): Promise<BentaResult<{ productId: string; name: string; stockInDocNumber: string; approvalId: string | null }>> {
    return this.run(async () => {
      const loc = await this.location(storeId, actor, input.locationId);
      // "Do not count stock": only for pieces (rice with a sack weight must stay tracked). It sells at any time.
      const untracked = input.trackStock === false;
      if (untracked && (input as { soldAs?: unknown }).soldAs !== "PIECE") throw new SellingError("Only a piece item can skip stock counting — rice must be counted");
      const noStock = input.noOpeningStock === true && !untracked;
      const plan = planManualItem(untracked || noStock ? { ...input, openingQty: 1 } : input);
      const dupe = await prisma.product.findFirst({ where: { storeId, name: { equals: plan.name, mode: "insensitive" }, isActive: true }, select: { name: true } });
      if (dupe) throw new SellingError(`"${dupe.name}" already exists — pick it from the list`);
      const result = await prisma.$transaction(async (tx) => {
        const product = await tx.product.create({
          data: {
            storeId, sku: `BAGO-${randomId().slice(-8).toUpperCase()}`, name: plan.name, priceMinor: plan.priceMinor, costMinor: plan.costMinor,
            stockBaseUnit: plan.stockBaseUnit, stockBaseQuantity: plan.stockBaseQuantity, soldByWeight: plan.soldByWeight,
            stockConversionFamily: plan.stockConversionFamily, unit: plan.soldAs === "KILO" ? "kilo" : plan.soldAs === "SACK" ? "sako" : "pc",
            // 2026-11-21 (owner's choice): it sells at once, but one made by counter staff shows "Check" in
            // Products until the owner confirms its cost and price. The owner's or a manager's own is ready.
            reviewStatus: ownerOrManager(actor.role) ? "ACTIVE" : "FOR_REVIEW", trackStock: !untracked,
            ...productAdded({ locationId: loc.id, userId: actor.userId, via: counterItemVia(input.via) }),
          },
          select: productSelect,
        });
        const doc = untracked || noStock
          ? { id: "", docNumber: "" }
          : await this.writeStockIn(tx, storeId, actor, loc.id, { supplierName: null, note: `New item: ${plan.name}`, lines: [{ product, quantity: plan.openingQty, unitCostMinor: null }] }, input.signatures);
        const hawak = untracked ? "not counted" : noStock ? "none yet (pre-order)" : plan.soldAs === "KILO" ? formatKilos(plan.openingQty) : `${plan.openingQty} ${plan.soldAs === "SACK" ? "sack(s)" : "piece(s)"}`;
        await tx.auditLog.create({ data: { storeId, actorType: "USER", actorId: actor.userId, action: "product.manual_create", entityType: "Product", entityId: product.id, after: { name: plan.name, soldAs: plan.soldAs, priceMinor: plan.priceMinor, costMinor: plan.costMinor, onHand: noStock ? "none yet" : hawak } } });
        return { productId: product.id, name: product.name, stockInDocNumber: doc.docNumber, approvalId: null };
      }, txOptions());
      await cacheBust(cacheKey("products", storeId));
      return result;
    });
  }

  /** Recent manual stock-ins (newest first) with their lines, so each one can be printed as a receipt. */
  async stockInList(storeId: string, actor: Actor, locationId: string | undefined) {
    return this.run(async () => {
      const loc = await this.location(storeId, actor, locationId);
      const docs = await prisma.stockIn.findMany({
        where: { storeId, locationId: loc.id }, orderBy: { createdAt: "desc" }, take: 30,
        select: { id: true, docNumber: true, supplierName: true, note: true, paperNo: true, truckId: true, undoneAt: true, createdAt: true, lines: { select: { productId: true, quantity: true, unitCostMinor: true, poLineId: true } } },
      });
      const ids = [...new Set(docs.flatMap((d) => d.lines.map((l) => l.productId)))];
      const prods = new Map((await prisma.product.findMany({ where: { storeId, id: { in: ids } }, select: { id: true, name: true, stockBaseUnit: true, stockBaseQuantity: true } })).map((p) => [p.id, p]));
      return {
        location: { id: loc.id, name: loc.name },
        stockIns: docs.map((d) => ({
          id: d.id, docNumber: d.docNumber, supplierName: d.supplierName, note: d.note, paperNo: d.paperNo, createdAt: d.createdAt, undoneAt: d.undoneAt,
          canUndo: !d.undoneAt && !d.truckId && ownerOrManager(actor.role) && manilaDate(d.createdAt) === manilaDate(new Date()),
          lines: d.lines.map((l) => { const p = prods.get(l.productId); return { name: p?.name ?? "", loose: p?.stockBaseUnit === "g" && p?.stockBaseQuantity === 1, quantity: l.quantity, unitCostMinor: l.poLineId && !seesCost(actor.role) ? null : l.unitCostMinor }; }), // a cost agreed on a purchase order is not for counter staff
        })),
      };
    });
  }

  /** Susuriin: manual items waiting for the owner. */
  async reviewList(storeId: string) {
    const rows = await prisma.product.findMany({
      where: { storeId, reviewStatus: "FOR_REVIEW" },
      select: { ...productSelect, createdAt: true, createdById: true, stockLevels: { select: { warehouseId: true, quantityOnHand: true } }, _count: { select: { orderItems: true } } },
      orderBy: { createdAt: "asc" },
    });
    return rows.map((p) => ({
      id: p.id, name: p.name, priceMinor: p.priceMinor, costMinor: p.costMinor, loose: isLoose(p), gramsPerUnit: p.stockBaseUnit === "g" ? p.stockBaseQuantity : null,
      createdAt: p.createdAt, timesSold: p._count.orderItems, stock: p.stockLevels.map((l) => ({ locationId: l.warehouseId, quantity: l.quantityOnHand })),
    }));
  }

  /** Pagsamahin: fold a manual item into an existing product. Stock is converted by weight through the ledger. */
  async merge(storeId: string, actor: Actor, productId: string, intoProductId: string | undefined): Promise<BentaResult<{ id: string; mergedIntoId: string; moved: { locationId: string; from: number; to: number }[] }>> {
    if (!["OWNER", "STORE_OWNER", "PLATFORM_ADMIN"].includes(actor.role)) return forbidden("Only the owner can merge products. It changes every store.");
    if (!intoProductId || intoProductId === productId) return invalid("Choose the product to merge into");
    return this.run(async () => {
      const [from, into] = await Promise.all([
        prisma.product.findFirst({ where: { id: productId, storeId }, select: productSelect }),
        prisma.product.findFirst({ where: { id: intoProductId, storeId, isActive: true, reviewStatus: "ACTIVE" }, select: productSelect }),
      ]);
      if (!from || from.reviewStatus !== "FOR_REVIEW") throw new StepError(notFound("This is no longer in To review"));
      if (!into) throw new StepError(invalid("Choose an active product"));
      const moved: { locationId: string; from: number; to: number }[] = [];
      await prisma.$transaction(async (tx) => {
        const claimed = await tx.product.updateMany({ where: { id: from.id, storeId, reviewStatus: "FOR_REVIEW" }, data: { reviewStatus: "MERGED", isActive: false, mergedIntoId: into.id } });
        if (claimed.count === 0) throw new StepError(conflict("This was already decided"));
        const levels = await tx.stockLevel.findMany({ where: { storeId, productId: from.id }, select: { id: true, warehouseId: true, quantityOnHand: true, quantityReserved: true } });
        for (const l of levels) {
          if (l.quantityReserved > 0) throw new StepError(conflict(`Some ${from.name} is on hold — finish the transfer or sale first`));
          if (l.quantityOnHand === 0 || !l.warehouseId) continue;
          if (l.quantityOnHand < 0) throw new StepError(conflict(`${from.name} stock is below zero — count it first`));
          const toQty = mergeQuantity(from, into, l.quantityOnHand);
          const taken = await tx.stockLevel.updateMany({ where: { id: l.id, quantityOnHand: l.quantityOnHand, quantityReserved: 0 }, data: { quantityOnHand: 0 } });
          if (taken.count === 0) throw new StepError(conflict("Stock changed while merging — try again"));
          await recordMovement(tx, { storeId, productId: from.id, warehouseId: l.warehouseId, delta: -l.quantityOnHand, type: "MERGE_OUT", createdBy: actor.userId, balanceAfter: 0, documentType: "PRODUCT_MERGE", documentId: from.id, note: `→ ${into.name}` });
          await addForTrip(tx, { storeId, productId: into.id, warehouseId: l.warehouseId, actorId: actor.userId, documentType: "PRODUCT_MERGE", documentId: from.id, note: `← ${from.name}` }, toQty, "MERGE_IN");
          moved.push({ locationId: l.warehouseId, from: l.quantityOnHand, to: toQty });
        }
        await tx.approvalRequest.updateMany({
          where: { storeId, kind: "MANUAL_ITEM", documentType: "PRODUCT", documentId: from.id, status: "PENDING" },
          data: { status: "APPROVED", decidedById: actor.userId, decidedAt: new Date(), decisionNote: `Merged into ${into.name}` },
        });
        await tx.auditLog.create({ data: { storeId, actorType: "USER", actorId: actor.userId, action: "product.merge", entityType: "Product", entityId: from.id, after: { into: into.id, moved } } });
      }, txOptions());
      await cacheBust(cacheKey("products", storeId));
      return { id: from.id, mergedIntoId: into.id, moved };
    });
  }
}

class Replayed extends Error {
  constructor() {
    super("idempotency key already used");
  }
}
