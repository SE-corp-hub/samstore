// Stock voice: is Claude's answer to a stock test sentence right? Everything the answer key names must be there, and
// nothing more: an extra line, an extra supplier or a made-up number is wrong.

import type { StockAnswer, StockInput } from "./voice-stock-answer.js";

export interface ExpectedStockAction {
  op: string;
  /** The rice, or `options` when it must be asked (all of these at least, and no rice picked). */
  product_id?: string | null;
  options?: string[];
  qty?: number | null;
  price?: number;
  why?: string;
  store_id?: string;
  to_store_id?: string | null;
}

export interface ExpectedStock {
  intent: string;
  actions: ExpectedStockAction[];
  supplier?: string;
  order_id?: string;
  porter_id?: string;
  /** true = there must be a note (the words are the person's own). */
  note?: boolean;
  count_start?: string;
  count_kind?: string;
  count_days?: number;
  size_first?: string;
  command?: string;
  target?: string;
  nth?: number;
  not_allowed?: boolean;
}

export interface StockScenario { id: string; group: string; input: StockInput; expected: ExpectedStock }

const lower = (v: string | null | undefined) => (v ?? "").trim().toLowerCase();

function fits(e: ExpectedStockAction, a: StockAnswer["actions"][number]): boolean {
  if (a.op !== e.op) return false;
  if (e.options) {
    if (a.product_id !== null || !e.options.every((o) => a.options.includes(o))) return false;
  } else if (e.product_id !== undefined && a.product_id !== e.product_id) return false;
  if (e.qty !== undefined && (e.qty === null ? a.qty !== null : a.qty === null || Math.abs(a.qty - e.qty) > 1e-6)) return false;
  if (e.price !== undefined && a.price !== e.price) return false;
  if (e.why !== undefined && a.why !== e.why) return false;
  if (e.store_id !== undefined && a.store_id !== e.store_id) return false;
  if (e.to_store_id !== undefined && a.to_store_id !== e.to_store_id) return false;
  return true;
}

/** Why the answer is wrong (empty = right). */
export function gradeStock(e: ExpectedStock, a: StockAnswer | null): string[] {
  if (!a) return ["no answer"];
  const why: string[] = [];
  if (a.intent !== e.intent) why.push(`intent ${a.intent} should be ${e.intent}`);
  const used = new Set<number>();
  for (const x of e.actions) {
    const i = a.actions.findIndex((y, j) => !used.has(j) && fits(x, y));
    if (i < 0) why.push(`missing ${x.op} ${x.product_id ?? (x.options ?? []).join("/")} ${x.qty ?? ""}`.trim());
    else used.add(i);
  }
  const extra = a.actions.filter((_, j) => !used.has(j));
  if (extra.length) why.push(`extra ${extra.map((y) => `${y.op} ${y.product_id ?? y.options.join("/")} ${y.qty ?? ""}`.trim()).join(", ")}`);
  if (lower(a.supplier) !== lower(e.supplier)) {
    // With an order chosen, its supplier may be named too: that is the same thing said twice.
    if (!(e.order_id && !e.supplier)) why.push(`supplier ${a.supplier ?? "none"} should be ${e.supplier ?? "none"}`);
  }
  if ((a.order_id ?? undefined) !== e.order_id) why.push(`order ${a.order_id ?? "none"} should be ${e.order_id ?? "none"}`);
  if ((a.porter_id ?? undefined) !== e.porter_id) why.push(`porter ${a.porter_id ?? "none"} should be ${e.porter_id ?? "none"}`);
  if (!!a.note !== !!e.note) why.push(`note ${a.note ?? "none"}`);
  if (a.count_start !== (e.count_start ?? "none")) why.push(`count start ${a.count_start} should be ${e.count_start ?? "none"}`);
  if (e.count_kind && !lower(a.count_kind).includes(lower(e.count_kind))) why.push(`count kind ${a.count_kind ?? "none"} should be ${e.count_kind}`);
  if (e.count_days && a.count_days !== e.count_days) why.push(`days ${a.count_days ?? "none"} should be ${e.count_days}`);
  if (a.size_first !== (e.size_first ?? "none")) why.push(`size first ${a.size_first} should be ${e.size_first ?? "none"}`);
  if ((a.command ?? "none") !== (e.command ?? "none")) why.push(`command ${a.command} should be ${e.command ?? "none"}`);
  if (e.command && (a.target ?? "none") !== (e.target ?? "none")) why.push(`target ${a.target} should be ${e.target ?? "none"}`);
  if (e.nth && a.nth !== e.nth) why.push(`nth ${a.nth ?? "none"} should be ${e.nth}`);
  if (!!a.not_allowed.trim() !== !!e.not_allowed) why.push(`not allowed ${a.not_allowed || "none"}`);
  return why;
}
