// Voice ordering on POS and Pre-order (2026-12-19): what the card shows for one spoken step, and what OK does.
//
// The server answers in app ids (apps/api/src/voice/voice-pos.ts, PosAnswer). This file turns that into the card's
// rows (green = sure, amber = choose, red = not by voice, blue = an answer) and, after OK, into the new cart lines,
// exactly as if they had been tapped. Pure: no React, no fetch, so every rule here is tested.
//
// Card words are English only (the owner's rule, 2026-12-19); only the voice is Taglish.

import { levelSale, type LevelLine, type LevelPrices, type LevelRules } from "./price-levels";

/** Bahay Tindahan (the big stock) first, then the rest in their order (the owner's rule, 2026-11-30). */
function bigStockFirstIds(list: { id: string; name: string; code: string | null }[]): string[] {
  const big = (l: { name: string; code: string | null }) => l.code === "S2" || /bahay\s*tindahan/i.test(l.name);
  return [...list.filter(big), ...list.filter((l) => !big(l))].map((l) => l.id);
}

// ─────────────────────────────── the server's answer ───────────────────────────────

export type VoiceOp =
  | "add" | "set_qty" | "change_qty" | "remove" | "change_size" | "set_price" | "set_cost" | "stock_in" | "count" | "move"
  | "ask_stock" | "ask_price" | "ask_low" | "set_source" | "set_selling_store" | "clear_cart" | "undo" | "go_check" | "ask_total"
  | StockVoiceOp;

/** Said on a stock form only (2026-12-25). The last five are rows the app makes from what was said beside the rice. */
export type StockVoiceOp =
  | "count_add" | "resack_in" | "resack_out" | "write_off" | "set_reason" | "reason_all_short" | "clear"
  | "supplier" | "order" | "porter" | "note" | "start"
  /** "Ano ang nangyari sa Planters?": opens that rice's stock history. */
  | "history";

export interface PosAction {
  op: VoiceOp;
  heard: string;
  productId: string | null;
  options: string[];
  lineKey: string | null;
  qty: number | null;
  price: number | null;
  reason: "Discount" | "Regular customer" | "Quota promo" | "Other" | null;
  pesoAmount: number | null;
  storeId: string | null;
  toStoreId: string | null;
  sourceStoreId: string | null;
  /** A reason code: a write-off, or why a count differs. */
  why?: string;
}

/** What was said beside the rice lines, on a stock form. */
export interface StockExtra {
  supplier: string | null;
  orderId: string | null;
  porterId: string | null;
  porterOptions: string[];
  note: string | null;
  start: { how: "all" | "kind" | "stale" | "suggested" | "best_sellers" | "pick"; kind: string | null; days: number | null } | null;
  sizeFirst: "sack" | "pack" | null;
  /** Something to do that is not a line of rice: open a screen, print, save, cancel (voice-stock-answer.ts, STOCK_COMMANDS). */
  command?: StockCommand | null;
}
export interface StockCommand { name: string; target: string | null; nth: number | null }

export interface PosCustomer {
  heard: string;
  match: "found" | "choose" | "new" | "walk_in";
  customerId: string | null;
  options: string[];
  newName: string | null;
  town: "Lipa" | "Bauan" | null;
  phone: string | null;
}

export interface PosAnswer {
  intent: "sale" | "cart_edit" | "price_change" | "cost_change" | "stock_in" | "count" | "move" | "resack" | "write_off" | "question" | "command" | "cancel" | "not_allowed" | "unclear";
  customer: PosCustomer | null;
  actions: PosAction[];
  ignored: string[];
  notAllowed: string | null;
  unknownIds: string[];
  stock?: StockExtra;
}

// ─────────────────────────────── the screen ───────────────────────────────

export type Mode = "PIECE" | "KILO" | "PESO";
export interface VItem { id: string; name: string; loose: boolean; gramsPerUnit: number | null; priceMinor: number; stock: Record<string, number>; tracked: boolean; /** SE Corp Hub's prices for it, where its list is used. */ levels?: LevelPrices | null }
export interface VLine { key: string; productId: string; mode: Mode; value: string; sourceLocationId: string | null; price?: number; reason?: string }
export interface VLoc { id: string; name: string; code: string | null; type: string }
export interface VCustomer { id: string; name: string | null; town: "Lipa" | "Bauan" | null }

export interface CardContext {
  screen: "pos" | "preorder";
  items: VItem[];
  lines: VLine[];
  customers: VCustomer[];
  locations: VLoc[];
  /** The store being sold at. */
  here: string;
  /** Stores this login may take rice from (the selling store included). */
  fromIds: string[];
  /** Who is buying now: a customer id, "walkin", or "" (not chosen yet). */
  who: string;
  /** The owner (or a manager with no store) must say who is buying: no silent Walk-in. */
  mustChooseWho: boolean;
  /** The store's town, for a new customer said without one. */
  townHere: "Lipa" | "Bauan";
  /** How often each rice was sold here (most first on a choice). */
  soldCount?: (productId: string) => number;
  /** A saved pre-order being changed: its customer stays (the name, for the card). */
  whoFixed?: string;
  /** The store hides each rice's price on Pre-order. */
  hidePrices?: boolean;
  /** SE Corp Hub's price list is used here: the card's total has its Wholesale and Special prices, as the cart will. */
  hubPrices?: LevelRules | null;
  /** Reseller or Suki: this customer gets the list's Special price. */
  getsSpecial?: (customerId: string) => boolean;
}

// ─────────────────────────────── the card ───────────────────────────────

export type Tone = "sure" | "choose" | "no" | "info";

export interface Choice { id: string; label: string; sub?: string }

export interface CardRow {
  id: string;
  tone: Tone;
  op: VoiceOp;
  title: string;
  sub?: string;
  /** Amber: tap one (rice or size). */
  choices?: Choice[];
  /** Amber: not enough here, tap where it comes from (the selling store = sell from here anyway). */
  sources?: Choice[];
  productId: string | null;
  lineKey: string | null;
  /** Count (pieces) or kilos; a change by (+/−) for change_qty. */
  qty: number | null;
  pesoAmount: number | null;
  /** New price, centavos per unit. */
  priceMinor: number | null;
  reason: string | null;
  sourceId: string | null;
  /** The source Claude heard (for the learning score). */
  saidSource: string | null;
  /** The words for this row, for learning a nickname from a pick. */
  heard: string;
  removable: boolean;
  /** What the row comes to (an added line), centavos. */
  amountMinor?: number;
  /** "Are you sure?": a big amount or a big price change. OK waits for a tap on its Yes button. */
  confirm?: Confirm;
  /** Stock forms: a reason code (write-off, or why a count differs). */
  why?: string;
  /** Stock forms: what the line becomes, when that is not `qty` itself ("dagdag tatlo" on 8 = 11). */
  total?: number;
  /** Stock forms: the kind of line "dagdag tatlo" adds to. */
  adds?: VoiceOp;
  /** Starting a count: the kind of rice, or the days. */
  value?: string;
  /** Stock forms: the only rice of several that fits this screen, so the app chose it. */
  auto?: boolean;
}

export interface Confirm { words: string; yes: string }

/** Over 25 kg of kilo rice on one line is unusual ("54" heard as kilos instead of the ₱54 rice). */
export const BIG_KILOS = 25;
/** A price more than 20% away from the usual one is unusual (a digit dropped or doubled). */
export const BIG_PRICE = 0.2;

/** "Are you sure?" for kilos over 25 on one line. */
export function sureOfKilos(name: string, kilos: number): Confirm | undefined {
  return kilos > BIG_KILOS ? { words: `${Number(kilos.toFixed(3)).toLocaleString("en-PH")} kg of ${name} is a lot for one line. Are you sure?`, yes: `Yes, ${Number(kilos.toFixed(3)).toLocaleString("en-PH")} kg` } : undefined;
}

/** "Are you sure?" for a price more than 20% above or below the usual one. */
export function sureOfPrice(usualMinor: number, minor: number, what = "price"): Confirm | undefined {
  if (usualMinor <= 0 || Math.abs(minor - usualMinor) <= usualMinor * BIG_PRICE) return undefined;
  const peso = (m: number) => `₱${(m / 100).toLocaleString("en-PH", { minimumFractionDigits: m % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
  const pct = Math.round((Math.abs(minor - usualMinor) / usualMinor) * 100);
  return { words: `${peso(minor)} is ${pct}% ${minor < usualMinor ? "below" : "above"} the usual ${what} of ${peso(usualMinor)}. Are you sure?`, yes: `Yes, ${peso(minor)}` };
}

export interface CustomerRow {
  tone: Tone;
  kind: "found" | "choose" | "new" | "walk_in" | "ask";
  title: string;
  sub?: string;
  customerId: string | null;
  choices?: Choice[];
  newName?: string;
  town?: "Lipa" | "Bauan";
  phone?: string;
  heard: string;
  /** Pre-order: no Walk-in (a pre-order is always for someone). */
  noWalkIn?: boolean;
}

export type CardKind = "order" | "changes" | "answer" | "refused" | "unclear" | "store" | "clear" | "undo" | "check";

export interface VoiceCard {
  kind: CardKind;
  title: string;
  main: string | null;
  customer: CustomerRow | null;
  rows: CardRow[];
  /** Words not used (chatter): not shown, kept for the log. */
  ignored: string[];
  /** Set the selling store (cart empty only). */
  sellAt?: { id: string; name: string } | null;
  /** The screen it is for ("order" on Pre-order where POS says "cart"; "form" = Products and the stock screens). */
  screen?: "pos" | "preorder" | "form";
  /** The store hides each rice's price on Pre-order: no prices on the card either (the total still shows). */
  hidePrices?: boolean;
}

const PRICE_REASON: Record<string, string> = { Discount: "Discount", "Regular customer": "Special price (regular customer)", "Quota promo": "Discount" };
const STOCK_SCREEN: Partial<Record<VoiceOp, string>> = {
  stock_in: "Not on POS. Do this on Stock in.",
  count: "Not on POS. Do this on Count.",
  move: "Not on POS. Do this on Move stock.",
  set_cost: "Not on POS. Change the cost on Products.",
};

const pesoText = (minor: number) => `₱${(minor / 100).toLocaleString("en-PH", { minimumFractionDigits: minor % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
const kgText = (kilos: number) => `${Number(kilos.toFixed(3)).toLocaleString("en-PH")} kg`;
const round3 = (n: number) => Math.round(n * 1000) / 1000;

/** How a line's amount reads: "2", "2.5 kg", "₱100 worth". */
function amountOf(l: { mode: Mode; value: string }): string {
  return l.mode === "PIECE" ? `${Number(l.value) || 0}` : l.mode === "KILO" ? kgText(Number(l.value) || 0) : `${pesoText(Math.round((Number(l.value) || 0) * 100))} worth`;
}

/** What a line comes to (same arithmetic as the POS). */
export function lineTotal(item: VItem | undefined, l: { mode: Mode; value: string; price?: number }): number {
  if (!item) return 0;
  const unit = l.price ?? item.priceMinor;
  if (l.mode === "PESO") return Math.round((Number(l.value) || 0) * 100);
  if (l.mode === "KILO") { const g = Math.round((Number(l.value) || 0) * 1000); const s = g * unit; return Math.floor(s / 1000) + (s % 1000 >= 500 ? 1 : 0); }
  return (Number(l.value) || 0) * unit;
}

let seq = 0;
const rowId = () => `r${++seq}`;

/** Every size of the rice said, most sold here first, nothing pre-picked (the plan: no size said = all sizes). */
function productChoices(ids: string[], ctx: CardContext): Choice[] {
  const byId = new Map(ctx.items.map((i) => [i.id, i]));
  const sold = ctx.soldCount ?? (() => 0);
  return ids.filter((id) => byId.has(id))
    .sort((a, b) => sold(b) - sold(a) || byId.get(a)!.name.localeCompare(byId.get(b)!.name))
    .map((id, i) => {
      const it = byId.get(id)!;
      const left = it.tracked ? it.stock[ctx.here] ?? 0 : null;
      const bits = ctx.hidePrices ? [] : [`${pesoText(it.priceMinor)}${it.loose ? " / kg" : ""}`];
      if (left !== null) bits.push(left > 0 ? `${it.loose ? kgText(left / 1000) : left} left` : "none here");
      if (i === 0 && sold(id) > 0) bits.push("most sold here");
      return { id, label: it.name, sub: bits.join(" · ") };
    });
}

/** Where a short line can come from: stores this login may take from that have enough, the big store first. */
function sourceChoices(item: VItem, need: number, ctx: CardContext): Choice[] {
  const order = bigStockFirstIds(ctx.locations.filter((l) => ctx.fromIds.includes(l.id) && l.id !== ctx.here));
  const others = order
    .map((id) => ctx.locations.find((l) => l.id === id)!)
    .filter((l) => (item.stock[l.id] ?? 0) >= need)
    .map((l) => ({ id: l.id, label: `From ${l.name}`, sub: `${item.stock[l.id] ?? 0} left` }));
  const hereLeft = item.stock[ctx.here] ?? 0;
  return [...others, ctx.screen === "preorder"
    ? { id: ctx.here, label: "Take all from here", sub: `${hereLeft} left here` }
    : { id: ctx.here, label: "Sell all from here", sub: `${hereLeft} left here (the count goes below zero until the next count)` }];
}

/** The first store (big store first) with enough, for "kahit saan" / "any store". */
function anyStore(item: VItem, need: number, ctx: CardContext): string | null {
  if ((item.stock[ctx.here] ?? 0) >= need) return ctx.here;
  const order = bigStockFirstIds(ctx.locations.filter((l) => ctx.fromIds.includes(l.id) && l.id !== ctx.here));
  return order.find((id) => (item.stock[id] ?? 0) >= need) ?? null;
}

const storeName = (ctx: CardContext, id: string | null) => (id ? ctx.locations.find((l) => l.id === id)?.name ?? "another store" : "");

/** Reads the server's answer into a card. */
export function buildCard(ans: PosAnswer, ctx: CardContext): VoiceCard {
  const byId = new Map(ctx.items.map((i) => [i.id, i]));
  const lineBy = new Map(ctx.lines.map((l) => [l.key, l]));
  const cartEmpty = ctx.lines.length === 0;
  // Pre-order says "order" where POS says "cart", and Save where POS says Pay.
  const pre = ctx.screen === "preorder";
  const cartW = pre ? "order" : "cart";
  const rows: CardRow[] = [];
  const base = (a: PosAction): Omit<CardRow, "tone" | "title"> => ({
    id: rowId(), op: a.op, productId: a.productId, lineKey: a.lineKey && a.lineKey !== "ALL" ? a.lineKey : null, qty: a.qty, pesoAmount: a.pesoAmount,
    priceMinor: a.price !== null ? Math.round(a.price * 100) : null, reason: a.price !== null ? PRICE_REASON[a.reason ?? ""] ?? null : null,
    sourceId: null, saidSource: a.sourceStoreId, heard: a.heard, removable: true,
  });
  const no = (a: PosAction, title: string, sub?: string): CardRow => ({ ...base(a), tone: "no", title, sub, removable: false });
  const info = (a: PosAction, title: string, sub?: string): CardRow => ({ ...base(a), tone: "info", title, sub, removable: false });

  /** The source for a sack line: said, "any", or here; amber when here is short. */
  const placeRow = (row: CardRow, item: VItem, need: number, said: string | null): CardRow => {
    if (!item.tracked) return row;
    if (item.loose) {
      if (said && said !== ctx.here) return { ...row, sub: [row.sub, "Kilos come from this store's rack only."].filter(Boolean).join(" ") };
      return row;
    }
    if (said === "ANY") {
      const at = anyStore(item, need, ctx);
      if (at) return { ...row, sourceId: at === ctx.here ? null : at, sub: [row.sub, at === ctx.here ? null : `from ${storeName(ctx, at)}`].filter(Boolean).join(" · ") };
      return { ...row, tone: "choose", sources: sourceChoices(item, need, ctx), sub: `No store has ${need} ${item.name}. Where from?` };
    }
    if (said && said !== ctx.here) {
      if (!ctx.fromIds.includes(said)) return { ...row, tone: "no", removable: true, sub: `You cannot take rice from ${storeName(ctx, said)} at this login. Tap ✕ or say again.` };
      const left = item.stock[said] ?? 0;
      if (left < need) return { ...row, tone: "choose", sources: sourceChoices(item, need, ctx), sub: `Only ${left} at ${storeName(ctx, said)}. Where from?` };
      return { ...row, sourceId: said, sub: [row.sub, `from ${storeName(ctx, said)}`].filter(Boolean).join(" · ") };
    }
    const left = item.stock[ctx.here] ?? 0;
    if (left < need && ctx.screen === "pos") {
      const sources = sourceChoices(item, need, ctx);
      return { ...row, tone: "choose", sources, sub: left <= 0 ? `No ${item.name} here (0 left). Where from?` : `Only ${left} here. Where from?` };
    }
    return row;
  };

  for (const a of ans.actions) {
    const item = a.productId ? byId.get(a.productId) : undefined;
    const line = a.lineKey && a.lineKey !== "ALL" ? lineBy.get(a.lineKey) : undefined;
    const lineItem = line ? byId.get(line.productId) : undefined;
    switch (a.op) {
      case "add": {
        if (!item) {
          const choices = productChoices(a.options, ctx);
          if (!choices.length) { rows.push(no(a, `Not found: “${a.heard || "?"}”`, "Not on this store's list. Tap it on the price list, or say again.")); break; }
          rows.push({ ...base(a), tone: "choose", title: `“${a.heard || "?"}”${a.qty !== null ? ` ×\u00a0${a.qty}` : ""}: which one?`, sub: "Choose one, or ✕ to remove it", choices });
          break;
        }
        if (item.loose && ctx.screen === "preorder") { rows.push(no(a, `${item.name}: kilo rice is not on Pre-order`, "Sell kilos on POS.")); break; }
        // A count of zero or less, a price of zero or less, pesos' worth of a sack: never a line (libre and returns are tapped).
        if (a.qty !== null && a.qty <= 0) { rows.push(no(a, `${item.name}: how many?`, "Say the count, for example “dalawang Alsa”.")); break; }
        if (a.price !== null && a.price <= 0) { rows.push(no(a, `${item.name}: which price?`, "Say the price, for example “presyo 1150”. A free sack is tapped, not said.")); break; }
        if (!item.loose && a.pesoAmount !== null && a.qty === null) { rows.push(no(a, `${item.name}: ${pesoText(Math.round(a.pesoAmount * 100))} worth?`, "Only kilo rice is sold by pesos. Say how many sacks or packs.")); break; }
        if (!item.loose && a.qty !== null && !Number.isInteger(a.qty)) { rows.push(no(a, `${item.name} ×\u00a0${a.qty}: half a sack?`, `Only kilo rice can be halves. Tap the count on the ${cartW}.`)); break; }
        const row = addRow(a, item);
        rows.push(item.loose ? placeRow(row, item, 0, a.sourceStoreId) : placeRow(row, item, (row.qty ?? 1) + inCart(item.id, a.sourceStoreId), a.sourceStoreId));
        break;
      }
      case "set_qty":
      case "change_qty": {
        if (!line || !lineItem) { rows.push(no(a, `Which line? “${a.heard}”`, "Say the rice name too.")); break; }
        const now = Number(line.value) || 0;
        const next = round3(a.op === "set_qty" ? a.qty ?? now : now + (a.qty ?? 1) * (line.mode === "KILO" ? 1 : 1));
        if (line.mode === "PESO") { rows.push(no(a, `${lineItem.name}: sold by pesos`, "Tap its kilos on the cart to change it.")); break; }
        if (next <= 0) { rows.push({ ...base(a), tone: "sure", op: "remove", title: `Remove ${lineItem.name}`, sub: `${amountOf(line)} → none`, productId: lineItem.id, lineKey: line.key }); break; }
        if (!lineItem.loose && !Number.isInteger(next)) { rows.push(no(a, `${lineItem.name}: ${next}?`, "Only kilo rice can be halves.")); break; }
        const row: CardRow = { ...base(a), tone: "sure", title: lineItem.name, sub: `${amountOf(line)} → ${line.mode === "KILO" ? kgText(next) : next}`, productId: lineItem.id, lineKey: line.key, qty: a.op === "set_qty" ? next : a.qty ?? 1, confirm: line.mode === "KILO" ? sureOfKilos(lineItem.name, next) : undefined };
        rows.push(lineItem.loose ? row : placeRow({ ...row }, lineItem, next + inCart(lineItem.id, line.sourceLocationId, line.key), line.sourceLocationId));
        break;
      }
      case "remove": {
        if (!line || !lineItem) { rows.push(no(a, `Which line? “${a.heard}”`, "Say the rice name too.")); break; }
        rows.push({ ...base(a), tone: "sure", title: `Remove ${lineItem.name}`, sub: `${amountOf(line)} → none`, productId: lineItem.id, lineKey: line.key });
        break;
      }
      case "change_size": {
        if (!line || !lineItem) { rows.push(no(a, `Which line? “${a.heard}”`, "Say the rice name too.")); break; }
        if (!item) {
          const choices = productChoices(a.options, ctx);
          if (!choices.length) { rows.push(no(a, `No other size of ${lineItem.name}`, "Tap it on the price list.")); break; }
          rows.push({ ...base(a), tone: "choose", title: `${lineItem.name}: which size?`, sub: "Choose one", choices, lineKey: line.key });
          break;
        }
        if (item.loose !== lineItem.loose) { rows.push(no(a, `${lineItem.name} → ${item.name}`, "A sack line cannot become kilos. Remove it and add the kilos.")); break; }
        rows.push({ ...base(a), tone: "sure", title: `${lineItem.name} → ${item.name}`, sub: `same count (${amountOf(line)})`, lineKey: line.key });
        break;
      }
      case "set_price": {
        if (a.price === null || a.price <= 0) { rows.push(no(a, "Which price?", "Say the price, for example “presyo 1150”. A free sack is tapped, not said.")); break; }
        if (!line) {
          if (!item) { rows.push(no(a, `Price ${pesoText(Math.round(a.price * 100))}: which rice?`, "Say the rice name too.")); break; }
          // A price for a rice not in the cart: add 1 at that price (this sale or pre-order only).
          const row = addRow({ ...a, op: "add", qty: a.qty ?? 1 }, item);
          rows.push(placeRow({ ...row, sub: [`Not in the ${cartW} yet: adds ${item.loose ? "1 kg" : "1"} at ${pesoText(row.priceMinor ?? 0)}`, row.sub].filter(Boolean).join(" · ") }, item, 1, null));
          break;
        }
        const it = lineItem!;
        const old = line.price ?? it.priceMinor;
        const minor = Math.round(a.price * 100);
        rows.push({ ...base(a), tone: "sure", op: "set_price", title: `${it.name}: price`, sub: `${pesoText(old)} → ${pesoText(minor)} ${it.loose ? "per kilo" : "each"}`, productId: it.id, lineKey: line.key, priceMinor: minor === it.priceMinor ? null : minor, confirm: sureOfPrice(it.priceMinor, minor) });
        break;
      }
      case "set_source": {
        const targets = a.lineKey === "ALL" ? ctx.lines : line ? [line] : [];
        if (!targets.length) { rows.push(no(a, `Which line? “${a.heard}”`, "Say the rice name too.")); break; }
        for (const t of targets) {
          const it = byId.get(t.productId);
          if (!it || it.loose || !it.tracked || t.mode === "PESO") continue;
          const n = Number(t.value) || 0;
          const r = placeRow({ ...base(a), op: "set_source", tone: "sure", title: it.name, sub: undefined, productId: it.id, lineKey: t.key, sourceId: null }, it, n, a.sourceStoreId ?? ctx.here);
          rows.push(r.sourceId || r.tone !== "sure" ? r : { ...r, sub: "from this store" });
        }
        if (!rows.some((r) => r.op === "set_source")) rows.push(no(a, "Kilo rice comes from this store only", "Nothing to change."));
        break;
      }
      case "set_selling_store": {
        const loc = a.storeId ? ctx.locations.find((l) => l.id === a.storeId) : undefined;
        const at = pre ? "Pre-order at" : "Sell at";
        if (!loc) rows.push(no(a, "Which store?", "Say the store name."));
        else if (loc.type === "WAREHOUSE") rows.push(no(a, `${loc.name} does not sell`, "Choose a store."));
        else if (loc.id === ctx.here) rows.push(info(a, `Already ${pre ? "at" : "selling at"} ${loc.name}`));
        else if (!cartEmpty) rows.push(no(a, `${at} ${loc.name}?`, pre ? "To change the store, clear the order first." : "To switch store, hold or clear this sale first."));
        else rows.push({ ...base(a), tone: "sure", title: `${at} ${loc.name}`, sub: "The price list changes to this store's.", removable: false });
        break;
      }
      case "clear_cart":
        rows.push(cartEmpty ? info(a, `The ${cartW} is already empty`) : { ...base(a), tone: "sure", title: `Clear the ${cartW} (${ctx.lines.length} ${ctx.lines.length === 1 ? "line" : "lines"})`, removable: false });
        break;
      case "undo":
        rows.push({ ...base(a), tone: "sure", title: "Undo the last voice change", removable: false });
        break;
      case "go_check":
        rows.push(cartEmpty ? info(a, `The ${cartW} is empty`) : { ...base(a), tone: "sure", title: "Go to Check", sub: `Check the order with the customer, then ${pre ? "Save" : "Pay"}.`, removable: false });
        break;
      case "ask_total": {
        const total = ctx.lines.reduce((s, l) => s + lineTotal(byId.get(l.productId), l), 0);
        rows.push(info(a, `Total ${pesoText(total)}`, `${ctx.lines.length} ${ctx.lines.length === 1 ? "line" : "lines"}`));
        break;
      }
      case "ask_stock": {
        const list = item ? [item] : a.options.map((id) => byId.get(id)).filter((x): x is VItem => !!x);
        if (!list.length) { rows.push(no(a, `Not found: “${a.heard}”`)); break; }
        for (const it of list.slice(0, 8)) rows.push(info(a, it.name, stockWords(it, a.storeId, ctx)));
        break;
      }
      case "ask_price": {
        const list = item ? [item] : a.options.map((id) => byId.get(id)).filter((x): x is VItem => !!x);
        if (!list.length) { rows.push(no(a, `Not found: “${a.heard}”`)); break; }
        if (ctx.hidePrices) { rows.push(no(a, "Prices are hidden on Pre-order at this store")); break; }
        for (const it of list.slice(0, 8)) rows.push(info(a, it.name, `${pesoText(it.priceMinor)} ${it.loose ? "per kilo" : "each"} here`));
        break;
      }
      case "ask_low": {
        const low = ctx.items.filter((i) => i.tracked).sort((x, y) => (x.stock[ctx.here] ?? 0) - (y.stock[ctx.here] ?? 0)).slice(0, 5);
        rows.push(info(a, "Running low here", low.map((i) => `${i.name}: ${i.loose ? kgText((i.stock[ctx.here] ?? 0) / 1000) : i.stock[ctx.here] ?? 0}`).join(" · ") || "Nothing counted yet"));
        break;
      }
      default:
        rows.push(no(a, (STOCK_SCREEN[a.op] ?? "Not by voice").replace("Not on POS", pre ? "Not on Pre-order" : "Not on POS"), undefined));
    }
  }

  function inCart(productId: string, source: string | null, skipKey?: string): number {
    const src = source && source !== "ANY" ? source : null;
    return ctx.lines.filter((l) => l.key !== skipKey && l.productId === productId && l.mode === "PIECE" && (l.sourceLocationId ?? null) === (src === ctx.here ? null : src)).reduce((n, l) => n + (Number(l.value) || 0), 0);
  }

  function addRow(a: PosAction, it: VItem): CardRow {
    const peso = it.loose && a.pesoAmount !== null;
    const qty = peso ? null : a.qty ?? 1;
    const minor = a.price !== null ? Math.round(a.price * 100) : null;
    const unit = minor ?? it.priceMinor;
    const amount = peso ? Math.round(a.pesoAmount! * 100) : it.loose ? lineTotal(it, { mode: "KILO", value: String(qty), price: unit }) : (qty ?? 1) * unit;
    const already = ctx.lines.find((l) => l.productId === it.id && l.mode === (it.loose ? "KILO" : "PIECE") && l.price === undefined && minor === null && !l.sourceLocationId && !(a.sourceStoreId && a.sourceStoreId !== ctx.here));
    const amountWords = peso ? `${pesoText(amount)} worth` : it.loose ? kgText(qty!) : `×\u00a0${qty}`;
    const bits: string[] = [];
    if (already && !peso) bits.push(`${amountOf(already)} → ${it.loose ? kgText(round3((Number(already.value) || 0) + qty!)) : (Number(already.value) || 0) + qty!} in the ${cartW}`);
    if (minor !== null && minor !== it.priceMinor) bits.push(`${pesoText(minor)} ${it.loose ? "per kilo" : "each"} · usual ${pesoText(it.priceMinor)}`);
    return {
      ...base(a), tone: "sure", op: "add", title: `${it.name} ${amountWords}`, sub: bits.join(" · ") || undefined,
      productId: it.id, qty, pesoAmount: peso ? a.pesoAmount : null, priceMinor: minor !== null && minor !== it.priceMinor ? minor : null,
      amountMinor: amount,
      confirm: (it.loose && !peso ? sureOfKilos(it.name, (qty ?? 0) + (already ? Number(already.value) || 0 : 0)) : undefined) ?? (minor !== null ? sureOfPrice(it.priceMinor, minor) : undefined),
    };
  }

  if (ans.notAllowed) rows.push({ id: rowId(), tone: "no", op: "add", title: `Not by voice: ${ans.notAllowed}`, sub: "Tap it on the screen.", productId: null, lineKey: null, qty: null, pesoAmount: null, priceMinor: null, reason: null, sourceId: null, saidSource: null, heard: "", removable: false });

  const customer = customerRow(ans, ctx, cartEmpty);
  const sell = rows.find((r) => r.op === "set_selling_store" && r.tone === "sure");
  const sellAt = sell ? (() => { const a = ans.actions.find((x) => x.op === "set_selling_store")!; const l = ctx.locations.find((x) => x.id === a.storeId)!; return { id: l.id, name: l.name }; })() : null;

  const doing = rows.filter((r) => r.tone === "sure" || r.tone === "choose");
  const kind: CardKind =
    ans.intent === "unclear" && !rows.length && !customer ? "unclear"
      : rows.some((r) => r.op === "clear_cart" && r.tone === "sure") ? "clear"
        : rows.some((r) => r.op === "undo") && doing.length === 1 ? "undo"
          : sellAt && doing.length === 1 && !customer ? "store"
            : rows.some((r) => r.op === "go_check" && r.tone === "sure") && doing.length === 1 && !customer ? "check"
              : !doing.length && !customer ? (rows.some((r) => r.tone === "info") ? "answer" : rows.length ? "refused" : "unclear")
                : cartEmpty ? "order" : "changes";
  const TITLE: Record<CardKind, string> = {
    order: "Is this the order?", changes: "Changes", answer: "Answer", refused: "Not by voice", unclear: "Didn't catch that",
    store: "Change store?", clear: "Are you sure?", undo: "Undo?", check: "Go to Check?",
  };
  const MAIN: Record<CardKind, string | null> = {
    order: pre ? "Add to order" : "Add to cart", changes: "OK change", answer: "OK", refused: "OK", unclear: null, store: "OK change", clear: `Clear the ${cartW}`, undo: "Undo", check: "Go to Check",
  };
  return { kind, title: TITLE[kind], main: MAIN[kind], customer, rows, ignored: ans.ignored, sellAt, screen: ctx.screen, hidePrices: !!ctx.hidePrices };
}

function stockWords(it: VItem, storeId: string | null, ctx: CardContext): string {
  const fmt = (n: number) => (it.loose ? kgText(n / 1000) : `${n}`);
  if (!it.tracked) return "Not counted (sell any time)";
  if (storeId && storeId !== "ALL") return `${fmt(it.stock[storeId] ?? 0)} at ${storeName(ctx, storeId)}`;
  const here = `${fmt(it.stock[ctx.here] ?? 0)} here`;
  const others = ctx.locations.filter((l) => l.id !== ctx.here && (storeId === "ALL" || (it.stock[l.id] ?? 0) > 0)).map((l) => `${l.name} ${fmt(it.stock[l.id] ?? 0)}`);
  return [here, ...others].join(" · ");
}

function customerRow(ans: PosAnswer, ctx: CardContext, cartEmpty: boolean): CustomerRow | null {
  const c = ans.customer;
  const name = (id: string | null) => ctx.customers.find((x) => x.id === id);
  const withTown = (x: VCustomer | undefined) => (x ? `${x.name ?? "?"}${x.town ? ` · ${x.town}` : ""}` : "?");
  const pre = ctx.screen === "preorder";
  // A saved pre-order being changed keeps its customer: a name said is shown, not used.
  if (ctx.whoFixed !== undefined) return c ? { tone: "info", kind: "found", title: `Customer stays: ${ctx.whoFixed || "—"}`, sub: "A saved pre-order keeps its customer.", customerId: null, heard: c.heard } : null;
  const askPre: CustomerRow = { tone: "choose", kind: "ask", title: "Who is it for?", sub: "A pre-order needs the customer's name. Choose below, or say the name with the order.", customerId: null, choices: [], heard: "", noWalkIn: true };
  if (pre && c?.match === "walk_in") return askPre;
  if (!c) {
    if (pre && !ctx.who && cartEmpty && ans.actions.some((a) => a.op === "add")) return askPre;
    // The owner sells for someone: a sale without a name asks (never a silent Walk-in).
    if (ctx.mustChooseWho && !ctx.who && cartEmpty && ans.actions.some((a) => a.op === "add")) {
      return { tone: "choose", kind: "ask", title: "Who is buying?", sub: "Tap Walk-in, or say the name with the order.", customerId: null, choices: [], heard: "" };
    }
    return null;
  }
  const from = ctx.who && ctx.who !== "walkin" ? (name(ctx.who) ? withTown(name(ctx.who)) : null) : ctx.who === "walkin" ? "Walk-in" : null;
  const changing = (to: string) => (from && from !== to ? `${from} → ${to}` : to);
  if (c.match === "walk_in") return { tone: "sure", kind: "walk_in", title: `Customer: ${changing("Walk-in")}`, customerId: null, heard: c.heard };
  if (c.match === "found" && c.customerId && name(c.customerId)) {
    return { tone: "sure", kind: "found", title: `Customer: ${changing(withTown(name(c.customerId)))}`, customerId: c.customerId, heard: c.heard };
  }
  // The server knows this customer but this screen's list does not yet (made on another phone a moment ago):
  // never offered as a new customer, which would make the same person twice.
  if (c.match === "found" && c.customerId) {
    return { tone: "choose", kind: "ask", title: `“${c.heard.replace(NAME_LEAD, "") || "?"}” is not on this screen's list yet`, sub: "A customer made on another phone shows after you reload the page. Choose below for now.", customerId: null, choices: [], heard: c.heard, ...(pre ? { noWalkIn: true } : {}) };
  }
  if (c.match === "choose") {
    const choices = c.options.map((id) => name(id)).filter((x): x is VCustomer => !!x).map((x) => ({ id: x.id, label: x.name ?? "?", sub: x.town ?? undefined }));
    return { tone: "choose", kind: "choose", title: `Who is “${c.heard.replace(/^(kay|para kay|si|kina|for)\s+/i, "") || "?"}”?`, sub: "Tap one, or make a new customer.", customerId: null, choices, newName: c.newName ?? titleCase(c.heard.replace(/^(kay|para kay|si|kina|for)\s+/i, "")), town: c.town ?? ctx.townHere, phone: c.phone ?? undefined, heard: c.heard };
  }
  // New: close names already on the list come first, so nobody is added twice.
  // The name as said, without "kay" / "si" in front (the server sends the words heard when it has no name).
  const newName = (c.newName && c.newName !== c.heard ? c.newName : titleCase(c.heard.replace(NAME_LEAD, ""))).trim();
  const close = closeNames(newName, ctx.customers).map((x) => ({ id: x.id, label: x.name ?? "?", sub: x.town ?? undefined }));
  return {
    tone: close.length ? "choose" : "sure", kind: "new", title: `New customer: ${newName}`, sub: close.length ? "Close names are on the list. Tap one, or keep the new name." : "Made when you tap OK.",
    customerId: null, choices: close, newName, town: c.town ?? ctx.townHere, phone: c.phone ?? undefined, heard: c.heard,
  };
}

/** "kay Nena", "para kay Nena", "si Nena": the words in front of a name. */
const NAME_LEAD = /^(kay|para kay|si|kina|for)\s+/i;
const titleCase = (s: string) => s.trim().replace(/\s+/g, " ").replace(/\b\p{L}/gu, (x) => x.toUpperCase());

/** Names one or two letters apart (Nena / Nenna), or one inside the other. */
export function closeNames(name: string, customers: VCustomer[]): VCustomer[] {
  const n = name.toLowerCase().replace(/[^\p{L}\s]/gu, "").trim();
  if (n.length < 2) return [];
  return customers.filter((c) => {
    const m = (c.name ?? "").toLowerCase().replace(/[-_](bauan|lipa)$/, "").replace(/[^\p{L}\s]/gu, "").trim();
    if (!m) return false;
    if (m === n || m.split(" ").includes(n) || n.split(" ").includes(m)) return true;
    return editDistance(m, n) <= (n.length <= 4 ? 1 : 2);
  }).slice(0, 6);
}

function editDistance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 9;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length]![b.length]!;
}

// ─────────────────────────────── OK on the card ───────────────────────────────

/** What the seller did on the card. */
export interface CardState {
  /** Row id → the rice picked. */
  picks: Record<string, string>;
  /** Row id → the store picked for a short line. */
  sources: Record<string, string>;
  /** Row ids removed with ✕. */
  removed: string[];
  /** Row id → the price reason. */
  reasons: Record<string, string>;
  /** Row ids whose "Are you sure?" got its Yes. */
  sure: string[];
  /** The customer: picked from choices ("id"), Walk-in, or new (the name as edited). */
  customer: { kind: "id"; id: string } | { kind: "walkin" } | { kind: "new"; name: string; phone: string; town: "Lipa" | "Bauan" } | { kind: "keep" } | null;
}

export const emptyState = (): CardState => ({ picks: {}, sources: {}, removed: [], reasons: {}, sure: [], customer: null });

/** The first thing still to choose, in words ("Choose the Dinorado first"), or null when OK may go. */
export function stillToChoose(card: VoiceCard, st: CardState): { rowId: string | "customer"; words: string } | null {
  if (st.customer?.kind === "new" && !st.customer.name.trim()) return { rowId: "customer", words: "Type the new customer's name first" };
  if (card.customer?.tone === "choose" && !st.customer) return { rowId: "customer", words: card.customer.kind === "ask" ? (card.customer.noWalkIn ? "Choose who it is for first" : "Choose who is buying first") : "Choose the customer first" };
  for (const r of card.rows) {
    if (st.removed.includes(r.id) || (r.tone !== "choose" && r.tone !== "sure")) continue;
    if (r.tone === "choose" && r.choices?.length && !st.picks[r.id]) return { rowId: r.id, words: `Choose the ${riceWord(r.heard) || (r.op === "change_size" ? "size" : "rice")} first` };
    if (r.tone === "choose" && r.sources?.length && !st.sources[r.id]) return { rowId: r.id, words: "Choose where it comes from first" };
    if (r.confirm && !st.sure.includes(r.id)) return { rowId: r.id, words: `Tap “${r.confirm.yes}” first, or ✕ to remove it` };
  }
  return null;
}

export interface VoicePlan {
  lines: VLine[];
  /** The line the next follow-up acts on. */
  focusKey: string | null;
  /** Lines whose price changed (the screen runs its below-cost check on them). */
  priced: string[];
  customer: CardState["customer"];
  sellAt: string | null;
  clear: boolean;
  undo: boolean;
  goCheck: boolean;
  /** For the learning score: what was kept, in the answer's terms (prices in pesos). */
  kept: { outcome: "ok" | "changed"; customer: { customerId: string | null; newName: string | null; walkIn?: boolean } | null; rows: { op: string; productId: string | null; lineKey: string | null; qty: number | null; price: number | null; sourceStoreId: string | null; chose?: boolean; toStoreId?: string | null; why?: string | null }[]; porterId?: string | null; orderId?: string | null };
  /** Words learned from picks ("Dino" → the rice picked). */
  learned: { kind: "product" | "customer"; word: string; targetId: string }[];
  /** One line for the next sentence's `previous`. */
  summary: string;
}

const NUMBER_WORDS = /\b(isa|isang|dalawa|dalawang|tatlo|tatlong|apat|apat na|lima|limang|anim|anim na|pito|pitong|walo|walong|siyam|siyam na|sampu|sampung|one|two|three|four|five|six|seven|eight|nine|ten|uno|dos|tres|kuwatro|singko|sais|kalahati|kalahating|pa|na|ng|nang|ang|yung|ung|kay|para|si|sa|at|tsaka|and|of|the|mga|po|lang|sako|sack|sacks|kilo|kilos|kilong|kg|bente|singko|twenty|maliit|malaki|pack|dagdag|padagdag|isa pa|tig|presyo|price|puhunan|cost|kapital|palitan|paltan|change|gawing|gawin|bilang|count|natira|dumating|stock|ilipat|lipat|move|mula|galing|papunta|papuntang|dito|here|ilan|magkano|benta|srp)\b/giu;

/** The rice word in what was said: "dalawang Dino" → "Dino". Empty when nothing is left. */
export function riceWord(heard: string): string {
  const w = heard.toLowerCase().replace(/\d+(\.\d+)?/g, " ").replace(NUMBER_WORDS, " ").replace(/[^\p{L}\s'-]/gu, " ").replace(/\s+/g, " ").trim();
  const parts = w.split(" ").filter(Boolean);
  return parts.length >= 1 && parts.length <= 3 ? titleCase(parts.join(" ")) : "";
}

/** OK: the new cart (as if tapped) and what to tell the server. */
export function planOf(card: VoiceCard, st: CardState, ctx: CardContext, newKey: () => string): VoicePlan {
  const byId = new Map(ctx.items.map((i) => [i.id, i]));
  let lines = ctx.lines.map((l) => ({ ...l }));
  const priced: string[] = [];
  const keptRows: VoicePlan["kept"]["rows"] = [];
  const learned: VoicePlan["learned"] = [];
  let focusKey: string | null = null;
  let changed = st.removed.length > 0;
  let clear = false, undo = false, goCheck = false;
  const said: string[] = [];

  for (const r of card.rows) {
    if (st.removed.includes(r.id) || r.tone === "no" || r.tone === "info") continue;
    const pick = st.picks[r.id];
    const productId = pick ?? r.productId;
    if (pick) { changed = true; const w = riceWord(r.heard); if (w) learned.push({ kind: "product", word: w, targetId: pick }); }
    const srcPick = st.sources[r.id];
    const source = srcPick !== undefined ? (srcPick === ctx.here ? null : srcPick) : r.sourceId;
    const reason = st.reasons[r.id] ?? r.reason ?? undefined;
    keptRows.push({ op: r.op === "set_price" && !r.lineKey ? "set_price" : r.op, productId, lineKey: r.lineKey, qty: r.qty, price: r.priceMinor !== null ? r.priceMinor / 100 : null, sourceStoreId: r.saidSource, chose: !!pick });
    const it = productId ? byId.get(productId) : undefined;
    switch (r.op) {
      case "add":
      case "set_price": {
        if (r.op === "set_price" && r.lineKey) {
          const at = lines.findIndex((l) => l.key === r.lineKey);
          if (at >= 0) {
            lines[at] = { ...lines[at]!, price: r.priceMinor ?? undefined, reason: r.priceMinor !== null ? reason : undefined };
            priced.push(lines[at]!.key); focusKey = lines[at]!.key;
            said.push(`${it?.name ?? "line"} price ${r.priceMinor !== null ? pesoText(r.priceMinor) : "usual"}`);
          }
          break;
        }
        if (!it) break;
        const mode: Mode = it.loose ? (r.pesoAmount !== null ? "PESO" : "KILO") : "PIECE";
        const qty = r.qty ?? 1;
        const same = r.priceMinor === null && mode !== "PESO"
          ? lines.findIndex((l) => l.productId === it.id && l.mode === mode && l.price === undefined && (l.sourceLocationId ?? null) === (source ?? null))
          : -1;
        if (same >= 0) {
          const l = lines[same]!;
          lines[same] = { ...l, value: String(round3((Number(l.value) || 0) + qty)) };
          focusKey = l.key;
        } else {
          const key = newKey();
          lines = [...lines, { key, productId: it.id, mode, value: mode === "PESO" ? String(r.pesoAmount) : String(qty), sourceLocationId: source ?? null, ...(r.priceMinor !== null ? { price: r.priceMinor, reason } : {}) }];
          if (r.priceMinor !== null) priced.push(key);
          focusKey = key;
        }
        said.push(`${it.name} ${mode === "PESO" ? `₱${r.pesoAmount} worth` : mode === "KILO" ? kgText(qty) : `× ${qty}`}`);
        break;
      }
      case "set_qty":
      case "change_qty": {
        const at = lines.findIndex((l) => l.key === r.lineKey);
        if (at < 0) break;
        const l = lines[at]!;
        const next = round3(r.op === "set_qty" ? r.qty ?? 0 : (Number(l.value) || 0) + (r.qty ?? 1));
        lines = next <= 0 ? lines.filter((_, i) => i !== at) : lines.map((x, i) => (i === at ? { ...x, value: String(next), ...(source !== null || srcPick !== undefined ? { sourceLocationId: source } : {}) } : x));
        focusKey = next <= 0 ? null : l.key;
        said.push(`${byId.get(l.productId)?.name ?? "line"} ${next <= 0 ? "removed" : `now ${next}`}`);
        break;
      }
      case "remove": {
        const l = lines.find((x) => x.key === r.lineKey);
        lines = lines.filter((x) => x.key !== r.lineKey);
        if (focusKey === r.lineKey) focusKey = null;
        if (l) said.push(`${byId.get(l.productId)?.name ?? "line"} removed`);
        break;
      }
      case "change_size": {
        const at = lines.findIndex((l) => l.key === r.lineKey);
        if (at < 0 || !it) break;
        lines[at] = { ...lines[at]!, productId: it.id, price: undefined, reason: undefined };
        focusKey = lines[at]!.key;
        said.push(`now ${it.name}`);
        break;
      }
      case "set_source": {
        const at = lines.findIndex((l) => l.key === r.lineKey);
        if (at < 0) break;
        lines[at] = { ...lines[at]!, sourceLocationId: source ?? null };
        focusKey = lines[at]!.key;
        said.push(`${byId.get(lines[at]!.productId)?.name ?? "line"} from ${source ? storeName(ctx, source) : "here"}`);
        break;
      }
      case "clear_cart": clear = true; lines = []; focusKey = null; said.push("cart cleared"); break;
      case "undo": undo = true; said.push("undo"); break;
      case "go_check": goCheck = true; said.push("go to Check"); break;
      default: break;
    }
    // A short line the seller placed with "Sell all from here" or a store: on the line too.
    if (srcPick !== undefined && (r.op === "add" || r.op === "set_qty" || r.op === "change_qty") && focusKey) {
      lines = lines.map((l) => (l.key === focusKey ? { ...l, sourceLocationId: source ?? null } : l));
    }
  }

  // The customer.
  let customer: CardState["customer"] = null;
  let keptCustomer: VoicePlan["kept"]["customer"] = null;
  const cr = card.customer;
  if (cr && st.customer?.kind !== "keep") {
    const asked = cr.kind === "ask"; // the reader heard no name: the owner's pick is not a fix of the reading
    if (st.customer?.kind === "id") { customer = st.customer; keptCustomer = asked ? null : { customerId: st.customer.id, newName: null }; if (cr.tone === "choose" && !asked) { changed = true; const w = cr.heard.replace(/^(kay|para kay|si|kina|for)\s+/i, "").trim(); if (w) learned.push({ kind: "customer", word: titleCase(w), targetId: st.customer.id }); } }
    else if (st.customer?.kind === "walkin") { customer = st.customer; keptCustomer = asked ? null : { customerId: null, newName: null, walkIn: true }; if (cr.kind !== "walk_in" && !asked) changed = true; }
    else if (st.customer?.kind === "new") { customer = st.customer; keptCustomer = asked ? null : { customerId: null, newName: st.customer.name }; if (!asked && st.customer.name !== cr.newName) changed = true; }
    else if (cr.kind === "found" && cr.customerId) { customer = { kind: "id", id: cr.customerId }; keptCustomer = { customerId: cr.customerId, newName: null }; }
    else if (cr.kind === "walk_in") { customer = { kind: "walkin" }; keptCustomer = { customerId: null, newName: null, walkIn: true }; }
    else if (cr.kind === "new" && cr.newName) { customer = { kind: "new", name: cr.newName, phone: cr.phone ?? "", town: cr.town ?? ctx.townHere }; keptCustomer = { customerId: null, newName: cr.newName }; }
  }
  if (customer) {
    const who = customer.kind === "id" ? ctx.customers.find((c) => c.id === (customer as { id: string }).id)?.name ?? "customer" : customer.kind === "walkin" ? "Walk-in" : customer.kind === "new" ? `new customer ${customer.name}` : "";
    if (who) said.unshift(`for ${who}`);
  }

  return {
    lines, focusKey, priced, customer, sellAt: card.sellAt?.id ?? null, clear, undo, goCheck,
    kept: { outcome: changed ? "changed" : "ok", customer: keptCustomer, rows: keptRows },
    learned, summary: said.join(", ").slice(0, 300),
  };
}

/** The card's total: what the order adds (order card), or the cart after the changes (changes card). */
export function cardTotal(card: VoiceCard, st: CardState, ctx: CardContext): number {
  const plan = planOf(card, st, ctx, () => "preview");
  const byId = new Map(ctx.items.map((i) => [i.id, i]));
  const chosen = plan.customer && plan.customer.kind !== "keep" ? (plan.customer.kind === "id" ? plan.customer.id : "") : ctx.who;
  const each = ctx.hubPrices ? levelSale(ctx.hubPrices, plan.lines.map((l): LevelLine => {
    const it = byId.get(l.productId);
    const n = Number(l.value) || 0;
    // Loose rice counts in grams (as on POS); "₱100 worth" is turned into grams at its own price.
    const grams = l.mode === "PESO" ? Math.floor((Math.round(n * 100) * 1000) / Math.max(1, l.price ?? it?.priceMinor ?? 1)) : Math.round(n * 1000);
    return { name: it?.name ?? "", loose: !!it?.loose, gramsPerUnit: it?.gramsPerUnit ?? null, quantity: it?.loose ? grams : n, usualMinor: it?.priceMinor ?? 0, prices: it?.levels, fixed: l.price !== undefined };
  }), !!chosen && !!ctx.getsSpecial?.(chosen)).each : [];
  return plan.lines.reduce((s, l, i) => s + lineTotal(byId.get(l.productId), each[i] != null ? { ...l, price: each[i]! } : l), 0);
}
