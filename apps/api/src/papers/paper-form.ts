// Photo of paper: what the person has on the form beside the photo. It is kept as is by "Finish later" and is what a
// save starts from. Everything here comes from a tablet, so it is read field by field and never trusted as a whole.

import { DAMAGE_WHY, type PaperAnswer, type PaperPay } from "./paper-answer.js";
import type { KeptLine, PaperCheck } from "./paper-check.js";
import type { PaperKind } from "./paper-kinds.js";

export const CASH_PLACES = ["drawer", "counted", "owner"] as const;
export type CashPlace = (typeof CASH_PLACES)[number];
export const SALE_PAYS = ["cash", "gcash", "maya", "bank", "utang"] as const;
export type SalePay = (typeof SALE_PAYS)[number];

export interface PaperSaleForm {
  /** KeptLine.sale points here. */
  n: number;
  /** The name on the paper, "" for a walk-in. */
  written: string;
  customerId: string | null;
  /** A customer the app does not have yet. */
  newName: string;
  method: SalePay | null;
  reference: string;
  skip: boolean;
}

export interface PaperForm {
  supplierId: string | null;
  supplierName: string;
  paperNo: string;
  /** YYYY-MM-DD and HH:MM, Manila. "" when not known. */
  date: string;
  time: string;
  /** Delivery: the open supplier order it belongs to, or make the order from the paper (owner). */
  purchaseOrderId: string | null;
  makeOrder: boolean;
  /** Rice sent to another store: where it went. */
  toLocationId: string | null;
  kargadorId: string | null;
  reason: string;
  note: string;
  /** Papers with one amount. */
  amountMinor: number | null;
  method: SalePay | null;
  reference: string;
  category: string;
  customerId: string | null;
  customerName: string;
  /** Where the cash of the sales is. Null: not answered yet. */
  cash: CashPlace | null;
  /** No prices on the paper: the totals typed by the person. */
  typedPacks: number | null;
  typedLines: number | null;
  lines: KeptLine[];
  sales: PaperSaleForm[];
}

const s = (v: unknown, max: number): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const id = (v: unknown): string | null => s(v, 60) || null;
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? Math.round(v * 1000) / 1000 : null);
const money = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 1_000_000_000 ? v : null);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const one = <T extends string>(v: unknown, of: readonly T[]): T | null => ((of as readonly unknown[]).includes(v) ? (v as T) : null);
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.slice(0, 200).map(obj) : []);

export function formFrom(v: unknown): PaperForm {
  const f = obj(v);
  return {
    supplierId: id(f.supplierId), supplierName: s(f.supplierName, 80), paperNo: s(f.paperNo, 40),
    date: /^\d{4}-\d{2}-\d{2}$/.test(s(f.date, 10)) ? s(f.date, 10) : "", time: /^([01]\d|2[0-3]):[0-5]\d$/.test(s(f.time, 5)) ? s(f.time, 5) : "",
    purchaseOrderId: id(f.purchaseOrderId), makeOrder: f.makeOrder === true, toLocationId: id(f.toLocationId), kargadorId: id(f.kargadorId),
    reason: one(f.reason, DAMAGE_WHY) ?? "", note: s(f.note, 160), amountMinor: money(f.amountMinor), method: one(f.method, SALE_PAYS), reference: s(f.reference, 60),
    category: s(f.category, 30), customerId: id(f.customerId), customerName: s(f.customerName, 80), cash: one(f.cash, CASH_PLACES),
    typedPacks: num(f.typedPacks), typedLines: num(f.typedLines),
    lines: list(f.lines).map((l) => ({
      i: typeof l.i === "number" && Number.isInteger(l.i) && l.i >= 0 ? l.i : null, productId: id(l.productId), paper: num(l.paper), got: num(l.got),
      skip: l.skip === true, ok: l.ok === true, priceMinor: money(l.priceMinor), side: one(l.side, ["in", "out"] as const), sale: typeof l.sale === "number" && Number.isInteger(l.sale) ? l.sale : 0,
    })),
    sales: list(f.sales).map((x, i) => ({
      n: typeof x.n === "number" && Number.isInteger(x.n) ? x.n : i, written: s(x.written, 80), customerId: id(x.customerId), newName: s(x.newName, 80),
      method: one(x.method, SALE_PAYS), reference: s(x.reference, 60), skip: x.skip === true,
    })),
  };
}

export const payOf = (p: PaperPay): SalePay | null => (p === "credit" ? "utang" : p === "cash" || p === "gcash" || p === "maya" || p === "bank" ? p : null);

export interface StartWith {
  supplier: { id: string | null; options: string[] };
  /** Each written customer name → the customer, when it is surely that one. */
  customerOf: (written: string) => string | null;
  toLocationId: string | null;
  /** The stores own walk-ins of that day were already recorded by Close the store. */
  walkInsCovered: boolean;
}

/** The form as the reading leaves it. A number in doubt is empty here too. */
export function startForm(kind: PaperKind, a: PaperAnswer, check: PaperCheck, w: StartWith): PaperForm {
  const selling = kind === "NOTEBOOK" || kind === "SLIP";
  const sales: PaperSaleForm[] = [];
  let key: string | null = null;
  const lines: KeptLine[] = check.lines.filter((l) => l.what === "rice" && (l.state === "green" || l.state === "yellow")).map((l) => {
    if (selling) {
      const who = kind === "SLIP" ? a.party : l.customer;
      const pay = l.pay !== "none" ? l.pay : a.pay;
      const k = kind === "SLIP" ? "one" : `${who.toLowerCase()}|${pay}`;
      // A notebook lists one customer after another: a new name (or another way to pay) starts a new sale.
      if (k !== key) {
        key = k;
        const customerId = who ? w.customerOf(who) : null;
        sales.push({ n: sales.length, written: who, customerId, newName: "", method: payOf(pay) ?? (who ? null : "cash"), reference: kind === "SLIP" ? a.reference : "", skip: !who && w.walkInsCovered });
      }
    }
    return { i: l.i, productId: l.productId, paper: l.paper, got: l.paper, skip: false, ok: false, priceMinor: l.priceMinor, side: l.side === "none" ? null : l.side, sale: Math.max(0, sales.length - 1) };
  });
  const sure = w.supplier.id;
  return {
    supplierId: sure, supplierName: a.party, paperNo: a.paper_no, date: a.date, time: a.time ? a.time.padStart(5, "0") : "", purchaseOrderId: null, makeOrder: false,
    toLocationId: w.toLocationId, kargadorId: null, reason: a.why === "none" ? "" : a.why, note: a.note, amountMinor: check.amountMinor, method: payOf(a.pay), reference: a.reference,
    category: "", customerId: a.party ? w.customerOf(a.party) : null, customerName: a.party, cash: null, typedPacks: null, typedLines: null, lines, sales,
  };
}

export const EMPTY_FORM: PaperForm = formFrom({});
