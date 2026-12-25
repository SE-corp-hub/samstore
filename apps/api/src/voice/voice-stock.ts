// Stock voice (2026-12-25): the way between a stock form and Claude.
//
//   the form's lines (app ids)  →  Claude's lines (short ids)                 stockInput()
//   Claude's answer             →  the same PosAnswer the cards already read   mapStockAnswer()
//   what the person kept        →  right or wrong, for learning                compareStock()
//
// As on the selling screens, Claude never sees a database id and an id that is not on the list is dropped and counted.

import type { CatalogIds, VoiceCatalog } from "./voice-catalog.js";
import type { KeptStep, MatchResult, PosAction, PosAnswer, ScreenCart } from "./voice-pos.js";
import type { CountStart, StockAnswer, StockCommand, StockForm, StockInput, StockLine, StockTarget } from "./voice-stock-answer.js";

/** What a stock sentence may say besides its rice lines, in app ids. */
export interface StockExtra {
  supplier: string | null;
  orderId: string | null;
  porterId: string | null;
  porterOptions: string[];
  note: string | null;
  start: { how: CountStart; kind: string | null; days: number | null } | null;
  sizeFirst: "sack" | "pack" | null;
  /** Not a rice line: open a screen, read what is waiting, print again … */
  command: { name: StockCommand; target: StockTarget | null; nth: number | null } | null;
}

export interface StockPeople {
  porters: { id: string; name: string }[];
  suppliers: string[];
  orders: { id: string; docNumber: string; supplierName: string; lines: { productId: string; left: number; loose: boolean }[] }[];
}

export interface StockIds { porter: Map<string, string>; order: Map<string, string> }

export interface StockCatalog {
  stores: { id: string; name: string }[];
  products: { id: string; name: string; rice: string; size: string | null; also_called: string[] }[];
  porters: { id: string; name: string }[];
  suppliers: string[];
  open_orders: { id: string; number: string; supplier: string; lines: { product_id: string; left: number }[] }[];
}

/** The list Claude reads on a stock screen: no prices and no customers (the stock screens show neither). */
export function buildStockCatalog(catalog: VoiceCatalog, ids: CatalogIds, people: StockPeople): { catalog: StockCatalog; stockIds: StockIds } {
  const short = new Map([...ids.product].map(([s, app]) => [app, s]));
  const stockIds: StockIds = { porter: new Map(), order: new Map() };
  const porters = people.porters.map((p, i) => { stockIds.porter.set(`K${i + 1}`, p.id); return { id: `K${i + 1}`, name: p.name }; });
  const open_orders = people.orders.map((o, i) => {
    stockIds.order.set(`O${i + 1}`, o.id);
    return {
      id: `O${i + 1}`, number: o.docNumber, supplier: o.supplierName,
      lines: o.lines.flatMap((l) => { const p = short.get(l.productId); return p ? [{ product_id: p, left: l.loose ? l.left / 1000 : l.left }] : []; }),
    };
  });
  return {
    catalog: {
      stores: catalog.stores.map(({ id, name }) => ({ id, name })),
      products: catalog.products.map(({ id, name, rice, size, also_called }) => ({ id, name, rice, size, also_called })),
      porters, suppliers: people.suppliers, open_orders,
    },
    stockIds,
  };
}

/** The words people use for the work itself, so the listening service spells them right. */
export const STOCK_WORDS = [
  "dumating", "stock in", "bilang", "bilangin", "dagdag", "bawas", "ilipat", "papuntang", "galing", "resack", "lumabas", "natapon", "nabasa", "bukbok",
  "sako", "sako muna", "five kilo", "kargador", "kinse", "singkuwenta", "buksan", "mali", "tapos na", "resibo",
];

/** Rice first, then the people, the places and the work words, and full product names last: the service takes 100 at most. */
export function stockWords(c: StockCatalog): string[] {
  return [
    ...c.products.map((p) => p.rice), ...STOCK_WORDS, ...c.stores.map((s) => s.name), ...c.porters.map((p) => p.name).slice(0, 15),
    ...c.suppliers.slice(0, 15), ...c.products.flatMap((p) => p.also_called), ...c.products.map((p) => p.name),
  ];
}

/** The form as Claude reads it. A line's key starts with "in" or "out" on Resack. */
export function stockInput(form: StockForm, cart: ScreenCart | null | undefined, ids: CatalogIds, previous: string, transcript: string): StockInput {
  const short = new Map([...ids.product].map(([s, app]) => [app, s]));
  const lines: StockLine[] = [];
  let focus: string | null = null;
  for (const l of cart?.lines ?? []) {
    const pid = short.get(l.productId);
    if (!pid) continue;
    if (cart?.focusKey && cart.focusKey === l.key) focus = pid;
    const part = form !== "resack" ? null : l.key.startsWith("out") ? "out" as const : "in" as const;
    lines.push({ product_id: pid, qty: Number.isFinite(l.qty) ? l.qty : null, ...(part ? { part } : {}) });
  }
  return { form, store: ids.here, lines, focus_product_id: focus, previous: previous.slice(0, 400), transcript };
}

const num = (v: number | null | undefined): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Claude's answer in app ids, in the shape the cards already read; the stock extras sit in `stock`. */
export function mapStockAnswer(a: StockAnswer, ids: CatalogIds, stockIds: StockIds): PosAnswer {
  const unknown = new Set<string>();
  const from = (m: Map<string, string>, id: string | null): string | null => {
    if (!id) return null;
    const app = m.get(id);
    if (!app) unknown.add(id);
    return app ?? null;
  };
  const many = (m: Map<string, string>, list: string[] | undefined) => [...new Set((list ?? []).map((x) => from(m, x)).filter((x): x is string => !!x))];
  const actions: PosAction[] = a.actions.map((x) => ({
    op: x.op, heard: x.heard ?? "", productId: from(ids.product, x.product_id), options: many(ids.product, x.options), lineKey: null,
    qty: num(x.qty), price: num(x.price), reason: null, pesoAmount: null,
    storeId: x.store_id === "ALL" ? "ALL" : from(ids.store, x.store_id), toStoreId: from(ids.store, x.to_store_id), sourceStoreId: null,
    ...(x.why && x.why !== "none" ? { why: x.why } : {}),
  }));
  const days = num(a.count_days);
  const nth = num(a.nth);
  const stock: StockExtra = {
    supplier: a.supplier?.trim().slice(0, 80) || null,
    orderId: from(stockIds.order, a.order_id),
    porterId: from(stockIds.porter, a.porter_id),
    porterOptions: many(stockIds.porter, a.porter_options),
    note: a.note?.trim().slice(0, 200) || null,
    start: a.count_start === "none" ? null : { how: a.count_start, kind: a.count_kind?.trim().slice(0, 60) || null, days: days !== null && days >= 1 && days <= 999 ? Math.round(days) : null },
    sizeFirst: a.size_first === "none" ? null : a.size_first,
    command: !a.command || a.command === "none" ? null : { name: a.command, target: !a.target || a.target === "none" ? null : a.target, nth: nth !== null && nth >= 1 && nth <= 99 ? Math.round(nth) : null },
  };
  return { intent: a.intent, customer: null, actions, ignored: a.ignored ?? [], notAllowed: a.not_allowed?.trim() || null, unknownIds: [...unknown], stock };
}

/** The ops that put something on a form (questions, undo and clearing are not scored). */
const LINE_OPS = new Set<string>(["stock_in", "set_cost", "count", "count_add", "move", "resack_in", "resack_out", "write_off", "set_reason"]);
const same = (a: number | null | undefined, b: number | null | undefined) => (a ?? null) === (b ?? null) || (a != null && b != null && Math.abs(a - b) < 0.001);

/** Does a reader's answer give what the person kept? `priceRight` holds the numbers here: they are what matters on stock. */
export function compareStock(p: PosAnswer | null, kept: KeptStep): MatchResult | null {
  if (kept.outcome === "cancel") return null;
  const rows = kept.rows ?? [];
  const numbered = rows.some((r) => r.qty !== null || r.price !== null);
  if (!p) return { match: false, priceRight: numbered ? false : null, customerRight: null };
  const said = p.actions.filter((x) => LINE_OPS.has(x.op));
  const used = new Set<number>();
  let match = rows.length === said.length;
  let numbers: boolean | null = null;
  for (const r of rows) {
    const i = said.findIndex((x, j) => !used.has(j) && x.op === r.op && (x.productId === r.productId || (!!r.chose && !!r.productId && x.options.includes(r.productId))));
    const has = r.qty !== null || r.price !== null;
    if (i < 0) { match = false; if (has) numbers = false; continue; }
    used.add(i);
    const x = said[i]!;
    const ok = same(x.qty, r.qty) && same(x.price, r.price);
    if (has) numbers = (numbers ?? true) && ok;
    // A place or a reason the form filled in by itself (not said) is not a mistake of the reader.
    if (!ok || (x.toStoreId && x.toStoreId !== (r.toStoreId ?? null)) || (x.why && x.why !== (r.why ?? null))) match = false;
  }
  if (kept.porterId && p.stock?.porterId !== kept.porterId && !p.stock?.porterOptions.includes(kept.porterId)) match = false;
  if (kept.orderId && p.stock?.orderId !== kept.orderId) match = false;
  return { match, priceRight: numbers, customerRight: null };
}
