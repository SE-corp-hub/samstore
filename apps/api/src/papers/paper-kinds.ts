// Photo of paper (2026-12-26): which papers the app takes, what each becomes, and who may save it.
// A photo never gives a login more rights than tapping does: these lists mirror the screens' own rules, and the save
// goes through the same services, which check again.

import { isInventoryRole } from "../domain/people.js";

export const PAPER_KINDS = [
  "DELIVERY", "COUNT", "MOVE", "RESACK", "DAMAGE", "SLIP", "NOTEBOOK", "SUPPLIER_PAYMENT", "EXPENSE", "CREDIT_PAYMENT", "ORDER",
] as const;
export type PaperKind = (typeof PAPER_KINDS)[number];

export const KIND_LABEL: Record<PaperKind, string> = {
  DELIVERY: "Delivery receipt",
  COUNT: "Count sheet",
  MOVE: "Rice sent to another store",
  RESACK: "Resack note",
  DAMAGE: "Damaged rice note",
  SLIP: "Sales slip",
  NOTEBOOK: "Notebook page of sales",
  SUPPLIER_PAYMENT: "Payment to a supplier",
  EXPENSE: "Expense receipt",
  CREDIT_PAYMENT: "Customer's credit payment",
  ORDER: "Order sheet",
};

/** Papers about stock only. The Inventory manager login takes these and no others. */
export const STOCK_KINDS: readonly PaperKind[] = ["DELIVERY", "COUNT", "MOVE", "RESACK", "DAMAGE"];
/** Papers that name customers: the reader sees their names, from step 3 on. */
export const CUSTOMER_KINDS: readonly PaperKind[] = ["SLIP", "NOTEBOOK", "CREDIT_PAYMENT", "ORDER"];
/** Papers whose rice lines are counted in the app's own packs. */
export const RICE_KINDS: readonly PaperKind[] = ["DELIVERY", "COUNT", "MOVE", "RESACK", "DAMAGE", "SLIP", "NOTEBOOK", "ORDER"];
/** Papers with one amount instead of rice lines. */
export const AMOUNT_KINDS: readonly PaperKind[] = ["SUPPLIER_PAYMENT", "EXPENSE", "CREDIT_PAYMENT"];
/** Papers that carry prices when they are complete (the sums can be checked). */
export const PRICED_KINDS: readonly PaperKind[] = ["DELIVERY", "SLIP", "NOTEBOOK", "ORDER"];

export const isPaperKind = (v: unknown): v is PaperKind => typeof v === "string" && (PAPER_KINDS as readonly string[]).includes(v);

const OWNERS = ["OWNER", "STORE_OWNER", "PLATFORM_ADMIN"];
export const isOwnerLogin = (role: string): boolean => OWNERS.includes(role);
export const isOwnerOrManager = (role: string): boolean => isOwnerLogin(role) || role === "MANAGER";

/** Which papers a login may save. */
export function kindsFor(role: string): PaperKind[] {
  if (isInventoryRole(role)) return [...STOCK_KINDS];
  return PAPER_KINDS.filter((k) => k !== "SUPPLIER_PAYMENT" || isOwnerLogin(role)); // paying a supplier is the owner's, as today
}

/** Why this login may not save this paper, or null. */
export function kindRefusal(role: string, kind: PaperKind): string | null {
  if (kindsFor(role).includes(kind)) return null;
  return kind === "SUPPLIER_PAYMENT" ? "Only the owner records payments to a supplier." : "Your login works on stock papers only. Ask the owner or a manager to save this one.";
}

export const PHOTO_MODES = ["off", "practice", "on"] as const;
export type PhotoMode = (typeof PHOTO_MODES)[number];
export const photoMode = (v: string | null | undefined): PhotoMode => (v === "on" || v === "practice" ? v : "off");

/** What the reader says when the picture is not a paper the app takes (paper-answer.ts `page`). Said to the person as is. */
export const REFUSED_PAGE: Record<string, string> = {
  price_list: "This looks like a price list. Change prices on Products, not from a photo.",
  chat: "This looks like a chat or a phone screen. Take the photo of the paper itself.",
  rice_photo: "This is a photo of the rice, not a paper. Count sacks on the Count screen.",
  app_receipt: "This receipt was printed by this app, so it is already in it.",
  two_papers: "There are two papers in this photo. Take one paper at a time.",
  not_paper: "This does not look like a store paper. Take the photo of the paper again.",
};

export const DAILY_PHOTO_LIMIT = 30;
export function photoDailyLimit(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.PHOTO_DAILY_LIMIT);
  return Number.isInteger(n) && n > 0 ? n : DAILY_PHOTO_LIMIT;
}
export const MAX_PAGES = 4;
/** Photos are removed after 6 months; the lines and numbers stay. */
export const PHOTO_KEEP_DAYS = 183;
/** The size of a photo sent by the tablet: about 2,000 px, and the grey copy that is kept. */
export const MAX_BIG_BYTES = 3_200_000;
export const MAX_SMALL_BYTES = 400_000;
export const MAX_TINY_BYTES = 12_000;
