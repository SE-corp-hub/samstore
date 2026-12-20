// Voice ordering, Phase 0: the store's list that Claude may pick from, in the shape the rules were tested with
// (project files voice-pos/test/catalog.json), and the way back from Claude's short ids to the app's own.
//
// Claude sees short ids (P1, C1, S1) instead of the long database ids: fewer words to read and nothing to mistype.
// Our code turns them back, and any id that is not on the list is flagged, never used.

import type { VoiceAction, VoiceAnswer } from "./voice-answer.js";

export interface CatalogLocation { id: string; name: string; code: string | null; type: string; sellPerKilo: boolean }
export interface CatalogProductRow { id: string; name: string; variety: string | null; priceMinor: number; loose: boolean; group: string | null; /** Other names sellers say (Products → Also called). */ alsoCalled?: string[] }
export interface CatalogCustomerRow { id: string; name: string | null; address: string | null; addedAtName: string | null; /** What sellers call this customer. */ nicknames?: string[] }

export interface CatalogInput {
  locations: CatalogLocation[];
  /** The store the seller is selling at (Warehouse.id). */
  sellingAtId: string;
  /** Products this store shows (active, not deleted, not hidden here). */
  products: CatalogProductRow[];
  /** This store's own prices (productId → centavos); missing = the main price. */
  storePrices: Map<string, number>;
  customers: CatalogCustomerRow[];
}

export interface VoiceCatalog {
  stores: { id: string; name: string; town: "Lipa" | "Bauan"; sells?: false }[];
  products: { id: string; name: string; rice: string; size: string | null; unit: string; price: number; group: string; also_called: string[]; sold_at?: string[] }[];
  customers: { id: string; name: string; town: "Lipa" | "Bauan" | null; also_called?: string[] }[];
  price_reasons: string[];
}

export interface CatalogIds {
  /** short id → app id, one map per kind */
  store: Map<string, string>;
  product: Map<string, string>;
  customer: Map<string, string>;
  /** short id → what the screen shows */
  name: Map<string, string>;
  /** The short id of the store being sold at. */
  here: string;
}

const TOWN = /lipa|bauan/gi;
const lastTown = (s: string | null | undefined): "Lipa" | "Bauan" | null => {
  const m = (s ?? "").match(TOWN);
  const last = m?.[m.length - 1]?.toLowerCase();
  return last === "lipa" ? "Lipa" : last === "bauan" ? "Bauan" : null;
};

/** The owner's rule (2026-11-22): the Lipa store is Lipa; Bogs and Lucy, Bahay Tindahan and the Bodega are Bauan. */
export const storeTown = (name: string): "Lipa" | "Bauan" => lastTown(name) ?? "Bauan";

/** A customer's town: the last town word in the name ("Acel-bauan"), else the address, else the store they were added at. */
export function customerTown(c: CatalogCustomerRow): "Lipa" | "Bauan" | null {
  return lastTown(c.name) ?? lastTown(c.address) ?? (c.addedAtName ? storeTown(c.addedAtName) : null);
}

/** "Acel-bauan" → "Acel" (the town is sent on its own); "Lipa/Samrice-bauan" → "Lipa/Samrice". */
export const spokenName = (name: string): string => name.replace(/[\s_-]+(bauan|lipa)\s*$/i, "").trim() || name.trim();

/** The pack size in a name ("Alsa 25 kg" → "25kg"), or null. */
export function sizeOf(name: string): string | null {
  const m = /\b(\d+(?:\.\d+)?)\s*(?:kg|kilos?)\b/i.exec(name);
  return m ? `${Number(m[1])}kg` : null;
}

/** The rice a product is: its variety, else its name without the size and the per-kilo words. */
export function riceOf(p: { name: string; variety: string | null }): string {
  const v = p.variety?.trim();
  if (v) return v.replace(/\b\w/g, (c) => c.toUpperCase());
  return p.name.replace(/\(.*?\)/g, " ").replace(/\b\d+(?:\.\d+)?\s*(?:kg|kilos?|g)\b/gi, " ").replace(/\b(?:per\s+kilo|tingi|loose)\b/gi, " ").replace(/[·|]/g, " ").replace(/\s+/g, " ").trim() || p.name;
}

const az = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base", numeric: true });

/** Builds the list Claude reads and the way back to the app's ids. */
/** Nicknames as saved: trimmed, no empties, no repeats (case ignored). */
export function cleanWords(words: string[] | null | undefined): string[] {
  const seen = new Set<string>();
  return (words ?? []).map((w) => w.replace(/\s+/g, " ").trim()).filter((w) => w && !seen.has(w.toLowerCase()) && seen.add(w.toLowerCase()));
}

export function buildCatalog(input: CatalogInput): { catalog: VoiceCatalog; ids: CatalogIds } {
  const ids: CatalogIds = { store: new Map(), product: new Map(), customer: new Map(), name: new Map(), here: "" };
  const here = input.locations.find((l) => l.id === input.sellingAtId);

  // Stores: their own short code (S1, S2, S3, WH) when it is set and unique, else L1, L2 ….
  const codes = new Set<string>();
  const stores: VoiceCatalog["stores"] = [];
  input.locations.forEach((l, i) => {
    let sid = (l.code ?? "").trim().toUpperCase();
    if (!sid || codes.has(sid) || !/^[A-Z0-9-]{1,8}$/.test(sid)) sid = `L${i + 1}`;
    codes.add(sid);
    ids.store.set(sid, l.id);
    ids.name.set(sid, l.name);
    if (l.id === input.sellingAtId) ids.here = sid;
    stores.push({ id: sid, name: l.name, town: storeTown(l.name), ...(l.type === "WAREHOUSE" ? { sells: false as const } : {}) });
  });

  // Products: A to Z. Loose rice is listed only when this store sells per kilo (rule 23: "sold_at").
  const sellsKilo = !!here?.sellPerKilo;
  const products: VoiceCatalog["products"] = [];
  for (const p of [...input.products].sort((a, b) => az(a.name, b.name))) {
    if (p.loose && !sellsKilo) continue;
    const pid = `P${products.length + 1}`;
    ids.product.set(pid, p.id);
    ids.name.set(pid, p.name);
    const size = p.loose ? "kilo" : sizeOf(p.name);
    const kg = size && size !== "kilo" ? parseFloat(size) : 0;
    products.push({
      id: pid,
      name: p.name,
      rice: riceOf(p),
      size,
      unit: p.loose ? "kg" : kg >= 25 ? "sack" : kg > 0 ? "pack" : "piece",
      price: Math.round(input.storePrices.get(p.id) ?? p.priceMinor) / 100,
      group: p.group?.trim() || "",
      also_called: cleanWords(p.alsoCalled),
      ...(p.loose ? { sold_at: [ids.here] } : {}),
    });
  }

  // Customers: A to Z by the name as said, with their town.
  const customers: VoiceCatalog["customers"] = [];
  for (const c of [...input.customers].filter((c) => c.name?.trim()).sort((a, b) => az(spokenName(a.name!), spokenName(b.name!)))) {
    const cid = `C${customers.length + 1}`;
    ids.customer.set(cid, c.id);
    ids.name.set(cid, spokenName(c.name!));
    const nick = cleanWords(c.nicknames);
    customers.push({ id: cid, name: spokenName(c.name!), town: customerTown(c), ...(nick.length ? { also_called: nick } : {}) });
  }

  return { catalog: { stores, products, customers, price_reasons: ["Discount", "Regular customer", "Quota promo", "Other"] }, ids };
}

/** Words to help the listening service spell names right: rice first, then customers, then stores. */
export function catalogWords(catalog: VoiceCatalog): string[] {
  return [
    ...catalog.products.map((p) => p.rice), ...catalog.products.map((p) => p.name), ...catalog.products.flatMap((p) => p.also_called),
    ...catalog.customers.map((c) => c.name), ...catalog.customers.flatMap((c) => c.also_called ?? []), ...catalog.stores.map((s) => s.name),
  ];
}

const OP_WORDS: Record<VoiceAction["op"], string> = {
  add: "Add", set_qty: "Make it", change_qty: "Change by", remove: "Remove", change_size: "Change size to", set_price: "Price", set_cost: "Cost",
  stock_in: "Stock in", count: "Count", move: "Move", ask_stock: "How many left", ask_price: "How much", ask_low: "What is running low",
  set_source: "Take from", set_selling_store: "Sell at", clear_cart: "Clear the cart", undo: "Undo", go_check: "Go to Check", ask_total: "Total?",
};

const peso = (n: number) => `₱${n.toLocaleString("en-PH", { maximumFractionDigits: 2 })}`;

export interface ReadableAnswer {
  intent: string;
  customer: string | null;
  lines: string[];
  notAllowed: string | null;
  /** Ids Claude gave that are not on the list (our check: never used, shown so the test can count them). */
  unknownIds: string[];
}

/** Claude's answer in plain words for the test screen: "Add 2 × Alsa 25kg", "Choose: Riz Dinorado 25kg / …". */
export function readableAnswer(a: VoiceAnswer, ids: CatalogIds): ReadableAnswer {
  const unknown: string[] = [];
  const nm = (id: string | null | undefined, kind: "product" | "customer" | "store"): string | null => {
    if (!id) return null;
    if (kind === "store" && (id === "ALL" || id === "ANY")) return id === "ALL" ? "all stores" : "any store that has it";
    if (!ids[kind].has(id)) { unknown.push(id); return null; }
    return ids.name.get(id) ?? id;
  };
  let customer: string | null = null;
  if (a.customer) {
    const c = a.customer;
    if (c.match === "found") customer = nm(c.customer_id, "customer") ?? `? (${c.heard})`;
    else if (c.match === "walk_in") customer = "Walk-in";
    else if (c.match === "new") customer = `New customer: ${c.new_name ?? c.heard}${c.town ? ` (${c.town})` : ""}${c.phone ? ` · ${c.phone}` : ""}`;
    else customer = `Choose: ${c.options.map((o) => nm(o, "customer") ?? o).join(" / ")}${c.new_name ? ` / New: ${c.new_name}` : ""}`;
  }
  const lines = a.actions.map((x) => {
    const product = nm(x.product_id, "product");
    const what = product ?? (x.options.length ? `choose: ${x.options.map((o) => nm(o, "product") ?? o).join(" / ")}` : x.line_id ? `line ${x.line_id}` : "");
    const qty = x.qty !== null ? (x.op === "change_qty" && x.qty > 0 ? `+${x.qty}` : `${x.qty}`) : "";
    const bits = [OP_WORDS[x.op] ?? x.op];
    if (qty && x.op !== "set_price" && x.op !== "set_cost") bits.push(`${qty} ×`);
    if (what) bits.push(what);
    if (x.peso_amount !== null) bits.push(`${peso(x.peso_amount)} worth`);
    if (x.price !== null) bits.push(`at ${peso(x.price)}`);
    if (x.reason) bits.push(`(${x.reason})`);
    const store = nm(x.store_id, "store");
    if (store) bits.push(`· ${x.op === "move" ? "from" : x.op === "set_selling_store" ? "" : "at"} ${store}`.replace(/ {2}/g, " "));
    const to = nm(x.to_store_id, "store");
    if (to) bits.push(`to ${to}`);
    const source = nm(x.source_store_id, "store");
    if (source) bits.push(`· from ${source}`);
    return bits.join(" ");
  });
  return { intent: a.intent, customer, lines, notAllowed: a.not_allowed, unknownIds: [...new Set(unknown)] };
}
