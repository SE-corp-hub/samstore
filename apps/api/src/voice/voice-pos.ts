// Voice ordering on POS, Pre-order, Products and Inventory (2026-12-19): the way between the screen and Claude.
//
//   screen cart (app ids)  →  Claude's cart (short ids L1, P3, C2, S1)          claudeCart()
//   Claude's answer        →  the screen's answer (app ids, unknown ids dropped)  mapAnswer()
//   the screen's answer    →  a short summary that can be compared              summaryOf() / compareToFinal()
//
// Claude never sees a database id and the screen never sees a short id. Any id Claude gives that is not on the
// list is dropped and counted (`unknownIds`): that is one of the app checks that send a sentence to the backup reader.

import type { VoiceAction, VoiceAnswer, VoiceInput } from "./voice-answer.js";
import type { CatalogIds } from "./voice-catalog.js";
import type { StockExtra } from "./voice-stock.js";
import type { StockOp, StockWhy } from "./voice-stock-answer.js";

export type VoiceScreen = "pos" | "preorder" | "products" | "inventory";

/** One cart line as the screen sends it. `key` is the screen's own handle for the line. */
export interface ScreenLine { key: string; productId: string; qty: number; sourceLocationId: string | null }

export interface ScreenCart {
  customerId: string | null;
  newCustomerName?: string | null;
  /** The line last added or changed (by voice or tap). */
  focusKey?: string | null;
  lines: ScreenLine[];
}

export interface PosCustomer {
  heard: string;
  match: "found" | "choose" | "new" | "walk_in";
  customerId: string | null;
  options: string[];
  newName: string | null;
  town: "Lipa" | "Bauan" | null;
  phone: string | null;
}

export interface PosAction {
  op: VoiceAction["op"] | StockOp;
  heard: string;
  productId: string | null;
  options: string[];
  /** The screen's own line key, "ALL" (every line, set_source only) or null. */
  lineKey: string | null;
  qty: number | null;
  /** Pesos per unit (per sack, pack or kilo). */
  price: number | null;
  reason: VoiceAction["reason"];
  pesoAmount: number | null;
  /** Warehouse.id, "ALL" or null (= the screen's store). */
  storeId: string | null;
  toStoreId: string | null;
  /** Warehouse.id, "ANY" (any store that has it) or null. */
  sourceStoreId: string | null;
  /** Stock screens: why rice is written off, or why a count differs. */
  why?: StockWhy;
}

export interface PosAnswer {
  intent: VoiceAnswer["intent"] | "resack" | "write_off" | "command";
  customer: PosCustomer | null;
  actions: PosAction[];
  ignored: string[];
  notAllowed: string | null;
  /** Ids Claude gave that are not on the list: dropped, never used. */
  unknownIds: string[];
  /** Stock screens only: supplier, porter, order, note, starting a count. */
  stock?: StockExtra;
}

const reverse = (m: Map<string, string>) => new Map([...m].map(([short, app]) => [app, short]));

/** The screen's cart in Claude's words: lines L1, L2 … with short product, customer and store ids. */
export function claudeCart(cart: ScreenCart | null | undefined, ids: CatalogIds): { cart: VoiceInput["cart"]; lineKeys: Map<string, string> } {
  const product = reverse(ids.product);
  const customer = reverse(ids.customer);
  const store = reverse(ids.store);
  const lineKeys = new Map<string, string>();
  const lines: VoiceInput["cart"]["lines"] = [];
  let focus: string | null = null;
  for (const l of cart?.lines ?? []) {
    const pid = product.get(l.productId);
    if (!pid || !l.key) continue; // a rice this store does not list (hidden here): Claude cannot act on it
    const lid = `L${lines.length + 1}`;
    lineKeys.set(lid, l.key);
    if (cart?.focusKey && cart.focusKey === l.key) focus = lid;
    const qty = Number.isFinite(l.qty) ? l.qty : 0;
    const src = l.sourceLocationId ? store.get(l.sourceLocationId) : undefined;
    lines.push({ line_id: lid, product_id: pid, qty, ...(src ? { source_store_id: src } : {}) });
  }
  const cid = cart?.customerId ? customer.get(cart.customerId) ?? null : null;
  const newName = !cid && cart?.newCustomerName?.trim() ? cart.newCustomerName.trim().slice(0, 80) : null;
  return {
    cart: { customer_id: cid, ...(newName ? { new_customer_name: newName } : {}), ...(focus ? { focus_line_id: focus } : {}), lines },
    lineKeys,
  };
}

const num = (v: number | null): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Claude's answer in app ids. Unknown ids are dropped and listed in `unknownIds`. */
export function mapAnswer(a: VoiceAnswer, ids: CatalogIds, lineKeys: Map<string, string>): PosAnswer {
  const unknown = new Set<string>();
  const one = (kind: "product" | "customer" | "store", id: string | null): string | null => {
    if (!id) return null;
    const app = ids[kind].get(id);
    if (!app) unknown.add(id);
    return app ?? null;
  };
  const many = (kind: "product" | "customer", list: string[]): string[] => [...new Set(list.map((x) => one(kind, x)).filter((x): x is string => !!x))];
  const storeOr = (id: string | null, special: "ALL" | "ANY"): string | null => (id === special ? special : one("store", id));

  let customer: PosCustomer | null = null;
  if (a.customer) {
    const c = a.customer;
    customer = {
      heard: c.heard ?? "",
      match: c.match,
      customerId: c.match === "found" ? one("customer", c.customer_id) : null,
      options: many("customer", c.options ?? []),
      newName: c.new_name?.trim() ? c.new_name.trim().slice(0, 80) : null,
      town: c.town ?? null,
      phone: c.phone ? c.phone.replace(/\D/g, "").slice(0, 15) || null : null,
    };
    // A "found" with an id not on the list is no match at all: the card asks instead.
    if (customer.match === "found" && !customer.customerId) customer = { ...customer, match: customer.options.length ? "choose" : "new", newName: customer.newName ?? (customer.options.length ? null : c.heard || null) };
  }

  const actions: PosAction[] = a.actions.map((x) => {
    let lineKey: string | null = null;
    if (x.line_id === "ALL") lineKey = "ALL";
    else if (x.line_id) {
      lineKey = lineKeys.get(x.line_id) ?? null;
      if (!lineKey) unknown.add(x.line_id);
    }
    return {
      op: x.op,
      heard: x.heard ?? "",
      productId: one("product", x.product_id),
      options: many("product", x.options ?? []),
      lineKey,
      qty: num(x.qty),
      price: num(x.price),
      reason: x.reason ?? null,
      pesoAmount: num(x.peso_amount),
      storeId: storeOr(x.store_id, "ALL"),
      toStoreId: one("store", x.to_store_id),
      sourceStoreId: storeOr(x.source_store_id, "ANY"),
    };
  });

  return { intent: a.intent, customer, actions, ignored: a.ignored ?? [], notAllowed: a.not_allowed?.trim() || null, unknownIds: [...unknown] };
}

/** The app checks a reader's answer must pass (else the backup reader reads it too, when there is one). */
export function failsChecks(p: PosAnswer | null): string | null {
  if (!p) return "no answer";
  if (p.unknownIds.length) return `ids not on the list: ${p.unknownIds.join(", ")}`;
  for (const x of p.actions) {
    if (x.qty !== null && (x.qty < -1000 || x.qty > 1000)) return "a count out of range";
    if (x.price !== null && (x.price < 0 || x.price > 1_000_000)) return "a price out of range";
    if (x.pesoAmount !== null && (x.pesoAmount <= 0 || x.pesoAmount > 1_000_000)) return "a peso amount out of range";
  }
  return null;
}

// ─────────────────────────── comparing answers (learning progress) ───────────────────────────

/** What the seller kept after the card, as the screen reports it. */
export interface KeptStep {
  /** "ok" = Add to cart / OK as shown; "changed" = OK after a pick or fix on the card; "cancel" = nothing kept. */
  outcome: "ok" | "changed" | "cancel";
  customer?: { customerId: string | null; newName: string | null; walkIn?: boolean } | null;
  /** One row per card row the seller kept. `chose` = the seller picked it from choices on the card. */
  rows?: { op: string; productId: string | null; lineKey: string | null; qty: number | null; price: number | null; sourceStoreId: string | null; chose?: boolean; toStoreId?: string | null; why?: string | null }[];
  /** Stock screens: the porter and the supplier order kept, when they were said. */
  porterId?: string | null;
  orderId?: string | null;
}

const same = (a: number | null | undefined, b: number | null | undefined) => (a ?? null) === (b ?? null) || (a != null && b != null && Math.abs(a - b) < 0.001);

export interface MatchResult {
  /** Same customer, rice, size, count, price and source as kept. */
  match: boolean;
  /** Price right on every kept row that has a price (null = no price in this step). */
  priceRight: boolean | null;
  /** Customer right (null = no customer in this step). */
  customerRight: boolean | null;
}

/** Does a reader's answer give what the seller kept? A pick the seller made counts as right when the reader offered it. */
export function compareToFinal(p: PosAnswer | null, kept: KeptStep): MatchResult | null {
  if (kept.outcome === "cancel") return null; // nothing kept: nothing to compare
  if (!p) return { match: false, priceRight: kept.rows?.some((r) => r.price != null) ? false : null, customerRight: kept.customer ? false : null };
  let customerRight: boolean | null = null;
  if (kept.customer) {
    const c = p.customer;
    if (kept.customer.walkIn) customerRight = c?.match === "walk_in";
    else if (kept.customer.customerId) customerRight = !!c && (c.customerId === kept.customer.customerId || (c.match === "choose" && c.options.includes(kept.customer.customerId)));
    else if (kept.customer.newName) customerRight = !!c && c.match === "new" && (c.newName ?? "").toLowerCase() === kept.customer.newName.toLowerCase();
  }
  const rows = kept.rows ?? [];
  const used = new Set<number>();
  let rowsRight = rows.length === p.actions.filter((x) => !["ask_stock", "ask_price", "ask_low", "ask_total"].includes(x.op)).length;
  let priceRight: boolean | null = null;
  for (const r of rows) {
    const i = p.actions.findIndex((x, j) => !used.has(j) && x.op === r.op && (r.lineKey ? x.lineKey === r.lineKey : true)
      && (x.productId === r.productId || (!!r.chose && !!r.productId && x.options.includes(r.productId))));
    if (i < 0) { rowsRight = false; if (r.price != null) priceRight = false; continue; }
    used.add(i);
    const x = p.actions[i]!;
    if (!same(x.qty, r.qty) && !(x.op === "add" && x.qty === null && r.qty === 1)) rowsRight = false;
    if ((x.sourceStoreId ?? null) !== (r.sourceStoreId ?? null) && x.sourceStoreId !== "ANY") rowsRight = false;
    if (r.price != null) {
      const ok = same(x.price, r.price);
      priceRight = (priceRight ?? true) && ok;
      if (!ok) rowsRight = false;
    }
  }
  return { match: rowsRight && customerRight !== false, priceRight, customerRight };
}
