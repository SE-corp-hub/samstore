// SE Corp Hub's promo codes at the counter (Sam Store gap plan, step 4, link version 8, 2026-12-22).
//
// The codes, their dates and their limits live in the hub, which also counts the ones used on Page orders. So the hub
// alone says if a code is good, and a once-only code can't be used here and on the Page too.
//   checkCode     staff type a code: is it good for the sale on the screen, and what does it take off?
//   takeCode      the sale is made: ask the hub to count the code for this sale's key.
//   giveCodeBack  the sale was refused after that: the code can be used again.
// Later the hub asks what became of those sales (hubRewards in hub-suki.ts, for the "code" part).
// The hub being down never stops a sale: it is only made without the code.

import type { PrismaClient } from "@prisma/client";
import { type DiscountPart, readDiscountParts } from "../domain/order-discounts.js";
import { toE164 } from "../domain/phone.js";

export interface HubCodeAsk {
  store: string;
  /** The code of the location ("S1"): it sells for one business in the hub. */
  location: string;
  code?: string;
  /** The items' prices together, before the code. */
  sumMinor?: number;
  /** The 25 kg sacks in the sale, for a code that takes pesos off every sack. */
  sacks?: number;
  /** This store's id for the customer, when staff picked one. */
  id?: string;
  /** Their mobile number: a code that works once per customer goes by it. */
  phone?: string;
  /** Count the code for the sale with this key. */
  use?: string;
  /** That sale was not made: the code can be used again. */
  back?: string;
}
/** A promo code as the hub answers it. The tablet works its money out again when the sale changes. */
export interface HubCode {
  code: string;
  /** How it shows on the order, the receipt and in Reports: "Payday (PAYDAY)". */
  name: string;
  /** "₱50 off every sack". */
  gives: string;
  /** Pesos off, or a percent: one of the two, the other is 0. */
  offMinor: number;
  percent: number;
  /** offMinor comes off every sack. */
  perSack: boolean;
  /** The smallest sale it works on. */
  minMinor: number;
  /** What it takes off the sale that was asked about. */
  amountMinor: number;
}
/** `need`: the hub can't tell yet, because the code works once per customer and no mobile number was given. */
export type HubCodeAnswer = { code: HubCode } | { error: string; need?: "phone" };
/** Asks the hub; null when the link is off, the hub does not answer, or it is an older hub. */
export type AskHubCode = (ask: HubCodeAsk) => Promise<HubCodeAnswer | null>;

const whole = (v: unknown, max = 1_000_000_000): v is number => Number.isSafeInteger(v) && (v as number) >= 0 && (v as number) <= max;
const text = (v: unknown, max: number): string => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** The hub's answer to a code, or null when it is not one. */
export function readHubCode(v: unknown): HubCodeAnswer | null {
  const a = v as { code?: unknown; error?: unknown; need?: unknown } | null;
  if (!a || typeof a !== "object") return null;
  if (text(a.error, 200)) return { error: text(a.error, 200), ...(a.need === "phone" ? { need: "phone" as const } : {}) };
  const c = a.code as Record<string, unknown> | undefined;
  if (!c || typeof c !== "object" || !text(c.code, 20) || !text(c.name, 80)) return null;
  if (!whole(c.offMinor) || !whole(c.percent, 100) || !whole(c.minMinor) || !whole(c.amountMinor) || c.amountMinor < 1) return null;
  return {
    code: {
      code: text(c.code, 20), name: text(c.name, 80), gives: text(c.gives, 120), offMinor: c.offMinor, percent: c.percent,
      perSack: c.perSack === true, minMinor: c.minMinor, amountMinor: c.amountMinor,
    },
  };
}

/** How the code shows on the order, the receipt and in Reports, as on a Page order. */
export const codePart = (c: HubCode): DiscountPart => ({ kind: "code", name: c.name, amountMinor: c.amountMinor });

/** A sale on the screen, or one being made. */
export interface CodeSale {
  locationId: string;
  storeCustomerId?: string | null;
  /** The number staff typed, used when the customer picked has none (or nobody was picked). */
  phone?: string;
  code: string;
  sumMinor: number;
  sacks: number;
}

/** The question about a sale at one of this store's locations; null when the location or the customer is not this store's. */
async function askFor(prisma: PrismaClient, storeId: string, sale: Omit<CodeSale, "sumMinor" | "sacks" | "code">): Promise<HubCodeAsk | null> {
  const [store, loc, sc] = await Promise.all([
    prisma.store.findUnique({ where: { id: storeId }, select: { slug: true } }),
    prisma.warehouse.findFirst({ where: { storeId, id: sale.locationId }, select: { code: true } }),
    sale.storeCustomerId ? prisma.storeCustomer.findFirst({ where: { storeId, id: sale.storeCustomerId }, select: { id: true, customer: { select: { phone: true } } } }) : null,
  ]);
  if (!store || !loc || (sale.storeCustomerId && !sc)) return null;
  const phone = toE164(sc?.customer.phone) || toE164(sale.phone);
  return { store: store.slug, location: loc.code ?? "", ...(sc ? { id: sc.id } : {}), ...(phone ? { phone } : {}) };
}

const quiet = async (ask: AskHubCode, q: HubCodeAsk): Promise<HubCodeAnswer | null> => {
  try {
    return await ask(q);
  } catch (e) {
    console.warn(`[sam-store] promo code: ${e instanceof Error ? e.message : String(e)}`);
    return null;
  }
};

const NO_ANSWER = "SE Corp Hub did not answer, so the promo code can't be used now. Try again, or take it off this sale.";
export type CodeResult = { ok: true; code: HubCode } | { ok: false; why: string; needPhone?: true };

async function askCode(prisma: PrismaClient, ask: AskHubCode, storeId: string, sale: CodeSale, use?: string): Promise<CodeResult> {
  const q = await askFor(prisma, storeId, sale);
  const got = q && (await quiet(ask, { ...q, code: sale.code, sumMinor: sale.sumMinor, sacks: sale.sacks, ...(use ? { use } : {}) }));
  if (!got) return { ok: false, why: NO_ANSWER };
  if ("error" in got) return { ok: false, why: got.error, ...(got.need === "phone" ? { needPhone: true as const } : {}) };
  return { ok: true, code: got.code };
}

/** Is this code good for the sale on the screen? Nothing is counted. */
export const checkCode = (prisma: PrismaClient, ask: AskHubCode, storeId: string, sale: CodeSale): Promise<CodeResult> => askCode(prisma, ask, storeId, sale);

/** Counts the code for the sale with this key. `offMinor` is what the customer was told: another amount is not taken. */
export async function takeCode(prisma: PrismaClient, ask: AskHubCode, storeId: string, sale: CodeSale & { key: string; offMinor: number }): Promise<CodeResult> {
  const got = await askCode(prisma, ask, storeId, sale, sale.key);
  if (!got.ok || got.code.amountMinor === sale.offMinor) return got;
  // The owner changed the code since the tablet asked.
  await giveCodeBack(prisma, ask, storeId, sale);
  return { ok: false, why: `The promo code ${got.code.code} changed.` };
}

/** Did this sale use a code? One rung up again without it has the same key, and its customer can still use the code. */
const usedCode = (o: { discountParts: unknown }): boolean => readDiscountParts(o.discountParts).some((p) => p.kind === "code");

/** Lets the code be used again when its sale was not made. A lost message is fine: the hub asks what became of the sale. */
export async function giveCodeBack(prisma: PrismaClient, ask: AskHubCode, storeId: string, sale: { locationId: string; key: string }): Promise<void> {
  // The same sale sent twice: the other one may have been made, and that one keeps the code.
  const made = await prisma.order.findFirst({ where: { storeId, idempotencyKey: sale.key }, select: { discountParts: true } });
  if (made && usedCode(made)) return;
  const q = await askFor(prisma, storeId, { locationId: sale.locationId });
  if (q) await quiet(ask, { store: q.store, location: q.location, back: sale.key });
}
