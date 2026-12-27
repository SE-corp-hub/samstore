// Photo of paper (2026-12-26): what the server sends, the calls, and the words. The app that reads and saves is the
// server (apps/api/src/papers); the checks here only show the person what is still open. The server checks again.

import { API_URL } from "../config";
import { adminHeaders, handleUnauthorized } from "./admin";
import { peso } from "./number-format";

export type PaperKind = "DELIVERY" | "COUNT" | "MOVE" | "RESACK" | "DAMAGE" | "SLIP" | "NOTEBOOK" | "SUPPLIER_PAYMENT" | "EXPENSE" | "CREDIT_PAYMENT" | "ORDER";
export type PhotoMode = "off" | "practice" | "on";
export type Why = "NO_NUMBER" | "READERS" | "ONE_READER" | "LINE_SUM" | "TOTAL_SUM" | "COUNT" | "NAME" | "NAME_OTHER" | "SIZE" | "PRICE_FAR" | "NO_COST" | "CONVERT" | "ADDED" | "CUSTOMER";
export type SalePay = "cash" | "gcash" | "maya" | "bank" | "utang";
export type CashPlace = "drawer" | "counted" | "owner";

export interface PaperStore { id: string; name: string; code: string | null; warehouse: boolean; mode: PhotoMode; mine: boolean }
export interface PaperProduct { id: string; name: string; kg: number | null; loose: boolean; priceMinor: number; costMinor?: number }
export interface PaperOrder { id: string; docNumber: string; supplierId: string | null; supplierName: string; createdAt: string; lines: { productId: string; left: number }[] }
export interface PaperSetup {
  stores: PaperStore[]; locationId: string | null; kinds: { id: PaperKind; label: string }[]; owner: boolean; ownerOrManager: boolean; money: boolean; cost: boolean;
  readers: boolean; limit: { used: number; of: number }; maxPages: number; products: PaperProduct[]; suppliers: { id: string; name: string }[]; customers: { id: string; name: string; credit?: boolean }[];
  orders: PaperOrder[]; porters: { id: string; name: string }[];
}

export interface CheckLine {
  i: number; page: number; text: string; state: "green" | "yellow" | "crossed" | "blank" | "other"; what: "rice" | string; side: "in" | "out" | "none"; productId: string | null; options: string[];
  paper: number | null; askNumber: boolean; shown: string | null; factor: number; priceMinor?: number | null; amountMinor?: number | null; priceRead?: boolean; why: Why[]; customer: string; pay: string; top: number; bottom: number;
}
export interface PaperCheck { kind: PaperKind; lines: CheckLine[]; totalMinor?: number | null; linesSumMinor?: number | null; othersMinor?: number; sumsMatch: boolean | null; countNeeded: boolean; amountMinor?: number | null; twoReaders: boolean }
export interface KeptLine { i: number | null; productId: string | null; paper: number | null; got: number | null; skip: boolean; ok: boolean; priceMinor: number | null; side: "in" | "out" | null; sale: number }
export interface SaleForm { n: number; written: string; customerId: string | null; newName: string; method: SalePay | null; reference: string; skip: boolean }
export interface PaperForm {
  supplierId: string | null; supplierName: string; paperNo: string; date: string; time: string; purchaseOrderId: string | null; makeOrder: boolean; toLocationId: string | null; kargadorId: string | null;
  reason: string; note: string; amountMinor: number | null; method: SalePay | null; reference: string; category: string; customerId: string | null; customerName: string; cash: CashPlace | null;
  typedPacks: number | null; typedLines: number | null; lines: KeptLine[]; sales: SaleForm[];
}
export interface DocRef { n: number; type: string; id: string; no: string }
/** A question for the owner. PRICE: `appMinor` is the selling price now, `offerMinor` the one offered, `chosenMinor` the one the owner said Yes to. SUPPLIER: `like` are names on the list almost like the new one, `chosenName` the one it was. */
export interface PaperAsk { id: string; type: "COST" | "OWE" | "SUPPLIER" | "PRICE"; text: string; state: "open" | "yes" | "no"; appMinor?: number; costMinor?: number; offerMinor?: number; chosenMinor?: number; like?: { id: string; name: string }[]; chosenName?: string }
export interface PaperDetail {
  id: string; kind: PaperKind | "UNKNOWN"; kindLabel: string; status: "READING" | "WAITING" | "SAVING" | "SAVED" | "KEPT_ONLY" | "CANCELLED"; locationId: string; locationName: string; locationCode: string | null;
  practice: boolean; pages: number[]; photo: boolean; check: PaperCheck | null; form: PaperForm; /** Which form the server has (lib/paper-draft.ts). */ stamp: string; notes: string[]; written: { store: string | null; date: string; party: string; note: string; /** A move whose paper says the rice came to this very store. */ toHere: boolean; /** Suppliers or customers with a name almost like the written one. */ like: string[] } | null; zoom: number[];
  /** The reader sees another kind than the one chosen, or none is chosen yet. `who`: only these may save that kind. */
  looksLike: { kind: PaperKind; label: string; who: string | null } | null;
  docs: DocRef[]; asks: PaperAsk[]; different: boolean; documentNo: string | null; takenBy: string; createdAt: string; savedBy: string | null; savedAt: string | null; undoneBy: string | null; undoneAt: string | null;
  checkingBy: string | null; canUndo: boolean;
}
export interface PaperRow {
  id: string; kind: string; label: string; status: PaperDetail["status"]; tiny: string | null; locationId: string; store: string; code: string | null; party: string | null; paperNo: string | null; paperDate: string | null;
  documentNo: string | null; docs: number; asks: number; undone: boolean; lines: number; short: number | null; takenBy: string; savedBy: string | null; checkingBy: string | null; createdAt: string; savedAt: string | null;
}
export interface PaperWarning { code: string; text: string; doc?: DocRef }
/** Papers with one of these may be in the app already: the photo can be filed without saving anything. */
const MAYBE_THERE = ["SAME_NO", "SAME_LINES", "SAME_PAPER", "SAME_SLIP", "RECENT", "MOVED", "COUNTED", "SAME_SALE", "SAME_AMOUNT", "WALKINS"];
export const maybeThere = (w: readonly PaperWarning[]): boolean => w.some((x) => MAYBE_THERE.includes(x.code));
/** "Save anyway" does not help here: a sales slip number is saved once. */
export const neverSaved = (w: readonly PaperWarning[]): boolean => w.some((x) => x.code === "SAME_SLIP");
const FIX_AT: Record<string, "what" | "lines"> = { SAME_SLIP: "what", SAME_NO: "what", DATE: "what", DIRECTION: "what", WAREHOUSE: "what", NEW_SUPPLIER: "what", OPEN_ORDER: "what", OTHER_ORDER: "what", EXTRA: "lines", MORE: "lines", SHORT: "lines", COUNT_AGAIN: "lines", NEW_CUSTOMER: "lines" };
/** Where "Go back" leads: the step with the thing the first warning is about. Null: stay here. A pre-order has its customer on the first step. */
export const fixAt = (w: readonly PaperWarning[], kind: string): "what" | "lines" | null => { const c = w.find((x) => FIX_AT[x.code])?.code; return !c ? null : c === "NEW_CUSTOMER" && kind === "ORDER" ? "what" : FIX_AT[c]!; };
export type SaveAnswer = { saved: true; docs: DocRef[]; no: string; next: string | null; asked: number } | { saved: false; warnings: PaperWarning[] };

// ───────────────────────── calls ─────────────────────────

/** The tablet could not reach the server (nothing is known about what it did). */
export class NoAnswer extends Error { constructor() { super("No internet right now. Try again when it is back."); } }
export class PaperError extends Error { constructor(message: string, public list: string[], public status: number) { super(message); } }

/** Every call of this screen. Throws the server's own words. `waitMs`: reading takes long, the rest does not. */
export async function paperCall<T>(path: string, init: { method?: string; body?: unknown; waitMs?: number } = {}): Promise<T> {
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), init.waitMs ?? 45_000);
  let res: Response;
  try {
    res = await fetch(`${API_URL}/admin/papers${path}`, {
      method: init.method ?? "GET", headers: { ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}), ...adminHeaders() },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}), signal: stop.signal,
    });
  } catch { throw new NoAnswer(); } finally { clearTimeout(timer); }
  if (handleUnauthorized(res)) throw new PaperError("Log in again.", [], 401);
  const body = (await res.json().catch(() => null)) as ({ message?: string; errors?: string[] } & Record<string, unknown>) | null;
  if (!res.ok) {
    if (!body && res.status >= 500) throw new NoAnswer(); // the sleeping server, or a proxy page
    const list = body?.errors ?? [];
    throw new PaperError(list.length ? list.join(" ") : body?.message ?? "That did not work. Try again.", list, res.status);
  }
  return body as T;
}
export const wordsOf = (e: unknown): string => (e instanceof Error && e.message ? e.message : "That did not work. Try again.");

// ───────────────────────── words ─────────────────────────

/** Why a line waits for the person, in plain words. */
export const WHY_WORDS: Record<Why, string> = {
  NO_NUMBER: "The number could not be read. Type the number you see.",
  READERS: "The two readers read different numbers. Type the number you see.",
  ONE_READER: "Only one reader saw this number. Type the number you see.",
  LINE_SUM: "Number times price is not the amount on this line. Type the number you see.",
  TOTAL_SUM: "The lines do not add up to the paper's total. Check this line.",
  COUNT: "No total on the paper proves this number. Look at the photo.",
  NAME: "This name is not in the app. Choose the rice, or add it.",
  NAME_OTHER: "The two readers read two different names. Choose the rice.",
  SIZE: "25kg or 5kg is not written. Choose which one.",
  PRICE_FAR: "The price is far from the usual one. Check it on the paper.",
  NO_COST: "The app has no usual price for this rice. Check the price on the paper.",
  CONVERT: "Changed to the app's sacks. Check it.",
  ADDED: "Only the second reader saw this line. Check that it is on the paper.",
  CUSTOMER: "It is not clear whose sale this is. Check the name.",
};
/** What the number means on each paper. */
export const GOT_WORD: Record<PaperKind, string> = {
  DELIVERY: "You got", COUNT: "Counted", MOVE: "Sent", RESACK: "How many", DAMAGE: "Damaged", SLIP: "Sold", NOTEBOOK: "Sold", ORDER: "Ordered", SUPPLIER_PAYMENT: "", EXPENSE: "", CREDIT_PAYMENT: "",
};
/** What this paper means for this store, said before anything is checked, so a wrong kind or store is seen at once. */
export function kindDoes(kind: PaperKind, store: string): string {
  switch (kind) {
    case "DELIVERY": return `Rice came in to ${store}. The stock goes up.`;
    case "COUNT": return `The rice counted at ${store}. It goes to the Count screen.`;
    case "MOVE": return `Rice goes out of ${store} and into another store.`;
    case "RESACK": return `Rice at ${store} was changed into other sacks or packs.`;
    case "DAMAGE": return `Damaged rice at ${store}. The stock goes down.`;
    case "SLIP": return `One sale at ${store}. The stock goes down.`;
    case "NOTEBOOK": return `Sales at ${store}. The stock goes down.`;
    case "SUPPLIER_PAYMENT": return "Money paid to a supplier. What you owe goes down.";
    case "EXPENSE": return `Money spent at ${store}. The stock stays the same.`;
    case "CREDIT_PAYMENT": return `A customer paid at ${store}. Their credit goes down.`;
    case "ORDER": return `Rice a customer ordered at ${store}. It becomes a pre-order.`;
  }
}
/** What was found on the paper, in one line: "5 lines · ₱137,850.00". */
export function foundWords(kind: string, check: PaperCheck | null, form: PaperForm): string {
  const lines = (check?.lines ?? []).filter((l) => l.state === "green" || l.state === "yellow").length, total = AMOUNT_KINDS.includes(kind) ? form.amountMinor : check?.totalMinor;
  return dotted([form.sales.length ? (form.sales.length === 1 ? "1 sale" : `${form.sales.length} sales`) : "", lines ? (lines === 1 ? "1 line" : `${lines} lines`) : "", total ? peso(total) : ""]);
}
export const KIND_ICON: Record<string, string> = {
  DELIVERY: "bi-box-arrow-in-down", COUNT: "bi-clipboard-check", MOVE: "bi-arrow-left-right", RESACK: "bi-arrow-repeat", DAMAGE: "bi-droplet", SLIP: "bi-receipt", NOTEBOOK: "bi-journal-text",
  SUPPLIER_PAYMENT: "bi-truck", EXPENSE: "bi-receipt-cutoff", CREDIT_PAYMENT: "bi-cash-coin", ORDER: "bi-bag-check",
};
export const PAY_WORD: Record<SalePay, string> = { cash: "Cash", gcash: "GCash", maya: "Maya", bank: "Bank", utang: "Credit" };
export const DAMAGE_WORD: Record<string, string> = { TAPON: "Spilled", BASA: "Got wet", BUKBOK: "Weevils", SAMPLE: "Sample", BIGAY: "Given away", IBA: "Other" };
export const AMOUNT_KINDS: readonly string[] = ["SUPPLIER_PAYMENT", "EXPENSE", "CREDIT_PAYMENT"];
export const isSale = (k: string) => k === "SLIP" || k === "NOTEBOOK";
/** The screen where a saved record can be seen or corrected. */
export const DOC_TAB: Record<string, string> = {
  STOCK_IN: "pasok", TRUCK: "truck", TRANSFER: "moves", COUNT: "bilangin", WRITE_OFF: "bilangin", RESACK: "resack", SALE: "orders", PRE_ORDER: "orders", PURCHASE_ORDER: "purchaseorders",
  SUPPLIER_PAYMENT: "purchaseorders", EXPENSE: "expenses", PAYMENT: "utang",
};

// ───────────────────────── what is still open on the lines ─────────────────────────

export interface LineView {
  line: CheckLine | null; at: number; kept: KeptLine;
  /** done = green or settled; open = the person still has to do something; out = left out. */
  state: "done" | "open" | "out";
  need: string | null;
}
export interface Progress { views: LineView[]; open: number; provenMinor: number; totalMinor: number | null; packs: number; lines: number; totals: "none" | "type" | "wrong" | "right" }

const whole = (n: number | null, loose: boolean): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0 && (loose || Number.isInteger(n));
/** Reasons that go away by themselves once the typed totals match. */
const onlyCount = (l: CheckLine) => l.why.length === 1 && l.why[0] === "COUNT";

/** The same rules the server saves by (paper-check.ts, settle): green as read, or settled by the person. */
export function progressOf(check: PaperCheck | null, form: PaperForm, o: { practice: boolean; loose: (id: string) => boolean }): Progress {
  const byI = new Map((check?.lines ?? []).map((l) => [l.i, l]));
  const live = form.lines.filter((k) => !k.skip && whole(k.paper, k.productId ? o.loose(k.productId) : true));
  const packs = Math.round(live.reduce((s, k) => s + (k.paper ?? 0), 0) * 1000) / 1000;
  const totals: Progress["totals"] = !check?.countNeeded ? "none" : form.typedPacks === null || form.typedLines === null ? "type" : form.typedPacks === packs && form.typedLines === live.length ? "right" : "wrong";
  let provenMinor = 0;
  const views = form.lines.map((k, at): LineView => {
    const l = k.i === null ? null : byI.get(k.i) ?? null;
    if (k.skip) { provenMinor += l?.amountMinor ?? 0; return { line: l, at, kept: k, state: "out", need: null }; }
    const loose = !!k.productId && o.loose(k.productId);
    const need = !k.productId ? "Choose the rice." : !whole(k.paper, loose) ? "Type the number on the paper." : !whole(k.got, loose) ? "Type how many you got."
      : !l || k.ok ? null
        : l.state === "green" ? (o.practice ? "Tap “This is right”." : null)
          : onlyCount(l) && !o.practice ? (totals === "right" ? null : "Type the paper's totals at the top, or tap “This is right”.") : "Check it, then tap “This is right”.";
    if (!need) provenMinor += l?.amountMinor ?? 0;
    return { line: l, at, kept: k, state: need ? "open" : "done", need };
  });
  const others = check?.othersMinor ?? 0;
  return { views, open: views.filter((v) => v.state === "open").length, provenMinor: provenMinor + others, totalMinor: check?.totalMinor ?? null, packs, lines: live.length, totals };
}

/** After the person typed the number: does it fit the price and the amount on the same row? Never says which number would. */
export function rowFits(l: CheckLine | null, k: KeptLine): boolean | null {
  if (!l || !l.priceRead || !l.priceMinor || !l.amountMinor || k.paper === null) return null;
  return Math.abs(Math.round(l.priceMinor * k.paper) - l.amountMinor) <= 1;
}

export const dayWords = (ymd: string | null): string => (ymd ? new Date(`${ymd}T12:00:00+08:00`).toLocaleDateString("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric", year: "numeric" }) : "");
export const whenWords = (iso: string | null): string => (iso ? new Date(iso).toLocaleString("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "");

/** Facts on one line with a dot between them. No line starts with a dot, and a number or a date is not cut in two. */
export const dotted = (parts: string[]): string => parts.filter(Boolean).map((p) => (p.length < 16 ? p.replace(/ /g, "\u00a0") : p)).join("\u00a0· ");

/** The heading over a day's papers in the list. */
export function dayHead(iso: string, now = new Date()): string {
  const day = todayManila(new Date(iso));
  if (day === todayManila(now)) return "Photos from today";
  if (day === todayManila(new Date(now.getTime() - 86_400_000))) return "Photos from yesterday";
  return `Photos from ${dayWords(day)}`;
}
export const todayManila = (now = new Date()): string => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);

const n3 = (v: number) => v.toLocaleString("en-PH", { maximumFractionDigits: 3 });
/** What one of this rice is called: kilos for loose rice, packs for the small ones, else sacks. */
export const unitOf = (p: Pick<PaperProduct, "kg" | "loose"> | undefined, n = 2): string => (p?.loose ? "kg" : `${p?.kg && p.kg <= 10 ? "pack" : "sack"}${n === 1 ? "" : "s"}`);
/** "110 sacks, 15 packs and 12.5 kg": the whole paper in one line, to compare with the pile. */
export function totalWords(lines: Pick<KeptLine, "productId" | "got">[], products: PaperProduct[]): string {
  const by = new Map<string, number>(), rice = new Map(products.map((p) => [p.id, p]));
  for (const l of lines) { const u = unitOf(rice.get(l.productId ?? "")); by.set(u, (by.get(u) ?? 0) + (l.got ?? 0)); }
  const parts = ["sacks", "packs", "kg"].filter((u) => by.has(u)).map((u) => `${n3(by.get(u)!)}\u00a0${by.get(u) === 1 && u !== "kg" ? u.slice(0, -1) : u}`);
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0] ?? "";
}

// ───────────────────────── what the paper itself still needs ─────────────────────────

/** Papers saved without a signature: a count is signed when it is finished on the Count screen. */
export const needsSignature = (kind: string): boolean => kind !== "COUNT";
export const isAmount = (kind: string): boolean => AMOUNT_KINDS.includes(kind);

/** Cash of an earlier day was maybe counted that day, so the app asks where it is before it touches today's drawer. */
export const oldCash = (kind: string, f: PaperForm, today = todayManila()): boolean => kind === "CREDIT_PAYMENT" && f.method === "cash" && !!f.date && f.date < today;

/** Each rice of the paper with what it costs. A free sack (price 0) is averaged with the paid ones; an empty price means not known. */
function ricePrices(f: PaperForm): Map<string, { got: number; priceMinor: number | null }> {
  const by = new Map<string, { got: number; sum: number; priced: boolean }>();
  for (const l of f.lines) {
    if (l.skip || !l.productId || !l.got) continue;
    const r = by.get(l.productId) ?? { got: 0, sum: 0, priced: true };
    r.got += l.got; if (l.priceMinor === null) r.priced = false; else r.sum += l.priceMinor * l.got;
    by.set(l.productId, r);
  }
  return new Map([...by].map(([id, r]) => [id, { got: r.got, priceMinor: r.priced ? Math.round(r.sum / r.got) || null : null }]));
}

/** The first step ("What is this paper?"), in the server's order. Empty when the lines can be checked. */
export function headNeeds(kind: string, f: PaperForm, o: { owner: boolean; today?: string }): string[] {
  const out: string[] = [], today = o.today ?? todayManila();
  if (kind === "UNKNOWN") return ["Choose what this paper is."];
  if (f.date && f.date > today) out.push("The date is in the future. Correct it.");
  if (kind === "DELIVERY" && f.makeOrder && !f.supplierId && f.supplierName.trim().length < 2) out.push("Choose or type the supplier.");
  if (kind === "COUNT" && (!f.date || !f.time)) out.push("Choose the date and the time of the count.");
  if (kind === "MOVE" && !f.toLocationId) out.push("Choose where the rice went.");
  if (kind === "RESACK" && !f.kargadorId) out.push("Choose the porter who did the resack.");
  if (kind === "DAMAGE" && !f.reason) out.push("Choose what happened to the rice.");
  if (kind === "DAMAGE" && f.reason === "IBA" && f.note.trim().length < 3) out.push("Write what happened to the rice.");
  if (isSale(kind) && !f.date) out.push("Choose the date written on the paper.");
  if (kind === "SLIP" && !/^[A-Za-z0-9][A-Za-z0-9-]{0,15}$/.test(f.paperNo.trim())) out.push("Type the number on the slip.");
  if (isAmount(kind) && !f.amountMinor) out.push("Type the amount on the paper.");
  if (kind === "SUPPLIER_PAYMENT" && !f.supplierId) out.push("Choose the supplier you paid.");
  if (kind === "EXPENSE" && !f.category) out.push("Choose what it was for.");
  if (kind === "EXPENSE" && !f.cash) out.push("Choose if it was paid from the drawer.");
  if (kind === "CREDIT_PAYMENT" && !f.customerId) out.push("Choose the customer who paid.");
  if (kind === "CREDIT_PAYMENT" && f.method !== "cash" && f.method !== "gcash") out.push("Choose Cash or GCash.");
  if (oldCash(kind, f, today) && !f.cash) out.push("Choose where this cash is now.");
  if (kind === "ORDER" && !f.customerId && f.customerName.trim().length < 2) out.push("Choose or type the customer.");
  return out;
}

/** Only a customer with a credit limit may buy on credit. The server refuses the whole page, so say it at the sale itself. */
export function noCredit(s: SaleForm, customers: PaperSetup["customers"] = []): boolean {
  if (s.method !== "utang") return false;
  const name = s.newName.trim().toLowerCase();
  const known = customers.find((c) => (s.customerId ? c.id === s.customerId : !!name && c.name.toLowerCase() === name));
  return known ? known.credit === false : !s.customerId && !!name;
}

/** The second step, beside what is open on the lines themselves. */
export function linesNeed(kind: string, f: PaperForm, p: Progress, customers: PaperSetup["customers"] = []): string[] {
  const out: string[] = [], live = p.views.filter((v) => v.state !== "out");
  if (isAmount(kind)) return out;
  if (!live.length) out.push("There are no lines yet. Add the rice on the paper.");
  if (kind === "RESACK" && live.length && (!live.some((v) => v.kept.side === "in") || !live.some((v) => v.kept.side === "out") || live.some((v) => !v.kept.side))) out.push("Mark every line as Went in or Came out.");
  if (kind === "DELIVERY" && f.makeOrder && [...ricePrices(f).values()].some((r) => r.priceMinor === null)) out.push("Type the price of every rice, so what you owe is right.");
  if (isSale(kind)) {
    const sales = f.sales.filter((s) => !s.skip && live.some((v) => v.kept.sale === s.n && v.kept.got !== 0));
    if (live.some((v) => v.kept.got !== 0) && !sales.length) out.push("Every sale on this page is set to Skip.");
    for (const s of sales) {
      const who = s.written || s.newName || "Walk-in";
      if (!s.method) out.push(`${who}: choose how it was paid.`);
      else if (s.method === "utang" && !s.customerId && !s.newName.trim()) out.push(`${who}: a credit sale needs a customer.`);
      else if (noCredit(s, customers)) out.push(`${who} has no credit limit yet.`);
    }
    if (sales.some((s) => s.method === "cash") && !f.cash) out.push("Choose where the cash of these sales is.");
  }
  return out;
}

/** An expense or a credit payment has no number of its own: the app names it by its amount ("Expense ₱3,420.50"). */
export const hasNoNumber = (no: string): boolean => /^(Expense|Payment) ₱/.test(no);
type Prices = Pick<PaperProduct, "id" | "priceMinor">[];
/** What the lines come to. A line with no price on the paper is sold at the app's price, as the server does. */
const worth = (lines: KeptLine[], products: Prices): number => lines.reduce((s, l) => s + Math.round((l.priceMinor || products.find((p) => p.id === l.productId)?.priceMinor || 0) * (l.got ?? 0)), 0);
export const saleTotal = (f: PaperForm, n: number, products: Prices = []): number => worth(f.lines.filter((l) => l.sale === n && !l.skip), products);

/** The paper's own total is not what will be saved: a discount, a delivery fee, an old balance, other prices. Null when they are the same. */
export function totalNote(kind: string, check: PaperCheck | null, f: PaperForm, products: Prices = []): string | null {
  const paper = check?.totalMinor, order = kind === "ORDER", owe = kind === "DELIVERY" && f.makeOrder;
  if (!check || typeof paper !== "number" || !(isSale(kind) || order || owe)) return null;
  const out = (l: KeptLine) => l.skip || !!f.sales.find((s) => s.n === l.sale)?.skip;
  const left = f.lines.filter(out).reduce((s, l) => s + (check.lines.find((c) => c.i === l.i)?.amountMinor ?? 0), 0);
  const kept = f.lines.filter((l) => !out(l)), saved = worth(order ? kept.map((l) => ({ ...l, priceMinor: null })) : kept, products);
  if (!kept.length || Math.abs(saved + left - paper) <= 1) return null;
  const more = check.lines.some((l) => l.state === "other");
  return `The paper's total is ${peso(paper)}. ${order ? `The pre-order uses the app's prices: ${peso(saved)}.` : owe ? `What you owe is recorded as ${peso(saved)}, for the rice you got.${more ? " Hauling, a discount and an old balance are not in it." : ""}` : `${f.sales.length === 1 ? "The sale is" : "The sales are"} saved as ${peso(saved)}.${more ? " A discount, a delivery fee and an old balance are not in it." : ""} If a customer paid another price, change the price on the line.`}`;
}

/** A supplier that is typed, not chosen from the list. */
export const newSupplier = (kind: string, f: PaperForm, suppliers: PaperSetup["suppliers"] = []): string | null => {
  const name = f.supplierName.trim();
  return kind === "DELIVERY" && !f.supplierId && !f.purchaseOrderId && name.length >= 2 && !suppliers.some((s) => s.name.trim().toLowerCase() === name.toLowerCase()) ? name : null;
};

/** The costs this delivery changes, old and new, for the one who may see costs. Not when a supplier order already says the cost. */
export function newCosts(kind: string, f: PaperForm, products: PaperProduct[]): { id: string; name: string; was: number; now: number; priceMinor: number }[] {
  if (kind !== "DELIVERY" || f.purchaseOrderId) return [];
  return [...ricePrices(f)].flatMap(([id, { priceMinor: now }]) => {
    const p = products.find((x) => x.id === id);
    return p && typeof p.costMinor === "number" && now !== null && now !== p.costMinor ? [{ id, name: p.name, was: p.costMinor, now, priceMinor: p.priceMinor }] : [];
  });
}

/** What a rice the app does not have starts with: the name and the size as written, and the price as its cost. */
export function newRice(line: CheckLine | null, kept: KeptLine): { name: string; kilos: string; cost: string } {
  const text = (line?.text ?? "").replace(/\s+/g, " ").trim(), size = /\b(\d+(?:\.\d+)?)\s*(?:kgs?|kilos?|kls?|k)\b\.?/i.exec(text) ?? /\s(5|10|25|50)$/.exec(text);
  const kilos = size ? size[1]! : "25", bare = (size ? text.replace(size[0], " ") : text).replace(/\s+/g, " ").trim();
  return { name: bare ? `${bare} ${kilos}kg`.slice(0, 80) : "", kilos, cost: kept.priceMinor ? String(kept.priceMinor / 100) : "" };
}

/** What Save will do, said beside the signature, so nobody signs for something else. */
export function saveDoes(kind: string, f: PaperForm, o: { store: string; to: string; today?: string; owner?: boolean; suppliers?: PaperSetup["suppliers"] }): string {
  const today = o.today ?? todayManila(), old = !!f.date && f.date !== today, amount = peso(f.amountMinor ?? 0);
  switch (kind) {
    case "DELIVERY": {
      const fresh = newSupplier(kind, f, o.suppliers);
      return `The stock of ${o.store} goes up. ${f.purchaseOrderId ? "What you owe follows the supplier order." : f.makeOrder ? "A supplier order is made, so what you owe is recorded." : "What you owe stays the same."}${fresh ? o.owner ? ` ${fresh} is added to your supplier list.` : ` The owner is asked to add ${fresh} to the supplier list.` : ""}`;
    }
    case "COUNT": return "The numbers go to the Count screen. You finish the count there, and only then does the stock change.";
    case "MOVE": return `The stock of ${o.store} goes down and the stock of ${o.to} goes up.`;
    case "RESACK": return `At ${o.store}, the rice that went in leaves the stock and the rice that came out is added.`;
    case "DAMAGE": return `The stock of ${o.store} goes down. It is not a sale.`;
    case "SLIP": case "NOTEBOOK": return `The stock of ${o.store} goes down.${f.sales.some((s) => !s.skip && s.method === "cash") ? (f.cash === "drawer" ? " The cash is added to today's drawer." : " Today's drawer stays the same.") : ""}`;
    case "SUPPLIER_PAYMENT": return `What you owe ${f.supplierName || "this supplier"} goes down by ${amount}.${old ? ` It is recorded today, with ${dayWords(f.date)} in its note.` : ""}`;
    case "EXPENSE": return `An expense of ${amount} is recorded for ${o.store}${old ? ` on ${dayWords(f.date)}` : ""}. ${f.cash === "drawer" ? "It comes out of the drawer." : "The drawer stays the same."}`;
    case "CREDIT_PAYMENT": return `The credit of ${f.customerName || "this customer"} goes down by ${amount}.${f.method !== "cash" ? "" : !oldCash(kind, f, today) || f.cash === "drawer" ? " The cash goes into today's drawer." : " Today's drawer stays the same."}${old && Date.parse(`${today}T12:00:00+08:00`) - Date.parse(`${f.date}T12:00:00+08:00`) >= 3 * 86_400_000 ? " The paper is old, so it is recorded today." : ""}`;
    case "ORDER": return `A pre-order is made at ${o.store}. It waits in Orders.`;
    default: return "";
  }
}
export const newLine = (kind: string, sale = 0): KeptLine => ({ i: null, productId: null, paper: null, got: null, skip: false, ok: false, priceMinor: null, side: kind === "RESACK" ? "in" : null, sale });
