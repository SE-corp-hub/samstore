// Voice on the stock and price screens (2026-12-19): Products, Stock in, Count and Move stock.
// 2026-12-25: Resack, Write-off, starting a count and the reasons of a count too; suppliers, orders, porters, several
// moves, "dagdag tatlo", "sako muna", and removing or undoing by voice.
// The same answer the selling screens get becomes a card here. On Products the card is "Is this right?" and its
// green button saves the price or cost with the same rights as tapping. On Stock in, Count and Move the voice only
// FILLS the screen's own form: the screen's own button (with its signature or check) still saves.
// Pure: no React, no fetch, so it is tested on its own.

import { packMarkup } from "./below-cost";
import { riceWord, sureOfPrice, type Choice, type CardRow, type PosAction, type PosAnswer, type VLoc, type VoiceCard, type CardState, type VoiceOp, type VoicePlan } from "./voice-card";

/** "inventory" = the Inventory screen and the Inventory manager's Home: stock questions only, nothing to save. */
export type FormKind = "products" | "stockin" | "counthome" | "count" | "countcheck" | "move" | "resack" | "writeoff" | "inventory";

export type SizeFirst = "sack" | "pack";

export interface FItem {
  id: string;
  name: string;
  loose: boolean;
  /** The main selling price (centavos; per kilo for kilo rice). */
  priceMinor: number;
  /** Cost, only when this login sees it. */
  costMinor: number | null;
  /** Stock per store (pieces, or grams for kilo rice). */
  stock: Record<string, number>;
  tracked: boolean;
  /** A store's own selling price, where it has one. */
  storePrice?: Record<string, number>;
}

export interface FormContext {
  kind: FormKind;
  items: FItem[];
  /** Active places (stores and the Bodega). */
  locations: VLoc[];
  /** The screen's store: Stock in / Count store, Move "from"; on Products the manager's store ("" for the owner). */
  here: string;
  /** Products: what this login may change (the same as tapping). */
  rights?: { mainPrice: boolean; storePrices: string[]; cost: boolean; seesCost: boolean };
  /** Count: the rice on the open count sheet (or that differs, when checking); Stock in on an order: the rice on it. */
  only?: string[] | null;
  /** What is on the form now, per rice (pieces or kilos): "dagdag tatlo" adds to it. */
  now?: Record<string, number>;
  /** "Sako muna" / "five kilo muna", said before: the size when none is said. */
  sizeFirst?: SizeFirst | null;
  /** Stock in: the open supplier orders here, and the one the form is on now. */
  orders?: { id: string; label: string; supplier: string; only: string[] }[];
  orderNow?: string | null;
  /** Resack: the porters who may be chosen; `finishing` = what went in is already saved. */
  porters?: { id: string; name: string }[];
  finishing?: boolean;
  /** Resack: the side a rice is on now ("dagdag dalawa" goes there). */
  side?: Record<string, "in" | "out">;
  /** Write-off: the reasons with their labels. */
  whys?: { code: string; label: string }[];
  /** Checking a count: the reasons each rice may have, and whether it is short. */
  differs?: Record<string, { short: boolean; reason: string | null; whys: { code: string; label: string }[] }>;
  /** Starting a count: the kinds of rice here, and how many rice each way of starting has. */
  kinds?: { id: string; label: string; n: number }[];
  staleCount?: (days: number) => number;
  /** Move: stores this login may move out of / into. */
  moveFrom?: string[];
  moveTo?: string[];
}

/** What OK does on a stock or price screen. */
export interface FormPlan {
  prices: { productId: string; target: string; priceMinor: number }[];
  costs: { productId: string; costMinor: number }[];
  /** Stock in / Count lines: the rice and how many (null = type it), Stock in cost for the owner. */
  fills: { productId: string; qty: number | null; costMinor?: number | null }[];
  moves: { productId: string; qty: number | null; from: string; to: string | null }[];
  /** Resack. */
  ins: { productId: string; qty: number | null }[];
  outs: { productId: string; qty: number | null }[];
  writeOff: { productId: string; qty: number | null; why: string | null; note: string | null } | null;
  /** Checking a count: a reason per rice, or one reason for everything short without a reason. */
  reasons: { productId: string; why: string; note: string | null }[];
  allShort: string | null;
  /** A note said beside the rice (Move, Write-off). */
  note: string | null;
  start: { how: "all" | "kind" | "stale" | "suggested" | "best_sellers" | "pick"; kind: string | null; days: number | null } | null;
  supplier: string | null;
  orderId: string | null;
  porterId: string | null;
  removes: string[];
  clear: boolean;
  undo: boolean;
  kept: VoicePlan["kept"];
  learned: VoicePlan["learned"];
  summary: string;
}

const SCREEN: Record<FormKind, string> = {
  products: "Products", stockin: "Stock in", counthome: "Count", count: "Count", countcheck: "Check the count", move: "Move stock", resack: "Resack", writeoff: "Write-off", inventory: "Inventory",
};
const COUNTS: FormKind[] = ["counthome", "count", "countcheck"];
/** A bare "sampung sako Alsa" (no action word) is this, on each form. */
const OWN_OP: Partial<Record<FormKind, VoiceOp>> = { stockin: "stock_in", counthome: "count", count: "count", countcheck: "count", move: "move", writeoff: "write_off" };
const GO: Record<string, string> = {
  stock_in: "Do this on Stock in.", count: "Do this on Count.", move: "Do this on Move stock.",
  set_price: "Change prices on Products.", set_cost: "Change the cost on Products.",
  resack_in: "Do this on Resack.", resack_out: "Do this on Resack.", write_off: "Do this on Count › Write-off.",
  set_reason: "Reasons are chosen when you check the count.", reason_all_short: "Reasons are chosen when you check the count.",
};
/** The size was said, so "sako muna" does not choose another one. */
const SAID_SIZE = /\b(sako|sakong|sack|sacks|kaban|kabang|five|kilo|kilong|kg|pack|packs|supot|maliit|malaki|bente singko|twenty.?five|25|5)\b/i;
const sizeOf = (it: { name: string; loose: boolean }): SizeFirst | null => {
  const kg = it.loose ? 0 : Number(/\b(\d+(?:\.\d+)?)\s*(?:kg|kilos?)\b/i.exec(it.name)?.[1] ?? 0);
  return kg >= 20 ? "sack" : kg > 0 ? "pack" : null;
};
export const MAIN = "MAIN";
export const ALL = "ALL";

const pesoText = (minor: number) => `₱${(minor / 100).toLocaleString("en-PH", { minimumFractionDigits: minor % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
const kgText = (kilos: number) => `${Number(kilos.toFixed(3)).toLocaleString("en-PH")} kg`;
let seq = 0;
const rid = () => `f${++seq}`;

/** The words a stock or price answer becomes on its screen. */
export function formCard(ans: PosAnswer, ctx: FormContext): VoiceCard {
  const byId = new Map(ctx.items.map((i) => [i.id, i]));
  const place = (id: string | null | undefined) => ctx.locations.find((l) => l.id === id);
  const placeName = (id: string | null | undefined) => place(id)?.name ?? "that store";
  const stores = ctx.locations.filter((l) => l.type === "STORE");
  const screen = SCREEN[ctx.kind];
  const rows: CardRow[] = [];
  const base = (a: PosAction): CardRow => ({
    id: rid(), tone: "sure", op: a.op, title: "", productId: a.productId, lineKey: null, qty: a.qty, pesoAmount: null,
    priceMinor: a.price !== null ? Math.round(a.price * 100) : null, reason: null, sourceId: null, saidSource: null, heard: a.heard, removable: true,
  });
  const no = (a: PosAction, title: string, sub?: string): CardRow => ({ ...base(a), tone: "no", title, sub, removable: false });
  const info = (a: PosAction, title: string, sub?: string): CardRow => ({ ...base(a), tone: "info", title, sub, removable: false });
  const blind = COUNTS.includes(ctx.kind);
  // An order said in this sentence decides which rice can arrive.
  const order = ans.stock?.orderId ? ctx.orders?.find((o) => o.id === ans.stock!.orderId) : undefined;
  const only = order ? order.only : ctx.only;
  // What each rice becomes, line by line: "Alsa walo, dagdag dalawa" = 10.
  const now: Record<string, number> = { ...(ctx.now ?? {}) };
  /** Lines whose rice the app chose (rice|words said): for the score, the same as a pick. */
  const autos = new Set<string>();
  const itemsOf = (ids: string[]): FItem[] => [...new Set(ids)].map((id) => byId.get(id)).filter((x): x is FItem => !!x);
  /** The rice of an action, or an amber row to choose it (null when it is already pushed). */
  const riceOf = (a: PosAction, row: CardRow, title: (heard: string) => string): FItem | null => {
    const item = a.productId ? byId.get(a.productId) : undefined;
    if (item) return item;
    let list = itemsOf(a.options);
    const all = list.length;
    if (blind && only) list = list.filter((x) => only.includes(x.id));
    // "Sako muna": the size when none was said. Only the app narrows it, and only when that size exists.
    if (ctx.sizeFirst && !SAID_SIZE.test(a.heard)) { const fit = list.filter((x) => sizeOf(x) === ctx.sizeFirst); if (fit.length) list = fit; }
    // One left of several, with no size said: there is nothing to ask.
    if (list.length === 1 && all > 1 && !SAID_SIZE.test(a.heard)) { autos.add(`${list[0]!.id}|${a.heard}`); return list[0]!; }
    const choices: Choice[] = list.map((x) => ({ id: x.id, label: x.name, sub: blind || !ctx.locations.length ? undefined : stockText(x, ctx.here) || undefined }));
    rows.push(choices.length
      ? { ...row, tone: "choose", title: title(a.heard || "?"), sub: [row.sub, "Choose one, or ✕ to remove it"].filter(Boolean).join(" · "), choices, productId: null }
      : no(a, `Not found: “${a.heard || "?"}”`, "Not on the list. Say again, or tap it."));
    return null;
  };
  const whole = (a: PosAction, it: FItem, q: number | null): boolean => {
    if (it.loose || q === null || Number.isInteger(q)) return true;
    rows.push(no(a, `${it.name}: ${q}?`, "Only kilo rice can be halves."));
    return false;
  };
  const qtyWords = (it: FItem | null, q: number | null) => (q === null ? "how many? (type it)" : it?.loose ? kgText(q) : `×\u00a0${q}`);

  if (ctx.kind !== "products" && ans.stock) extras(ans.stock);

  for (const a0 of ans.actions) {
    // A bare "sampung sako Alsa" on Stock in is stock arriving; on Count it is the number counted; on Move it is the rice to move.
    let op: VoiceOp = (a0.op === "add" || a0.op === "set_qty" || (a0.op === "stock_in" && ctx.kind === "count")) && OWN_OP[ctx.kind] ? OWN_OP[ctx.kind]! : a0.op;
    let a: PosAction = { ...a0, op };
    let by: number | null = null;
    // "Dagdag tatlo", "bawas isa": the line's own number, more or less.
    if (op === "count_add") {
      const it = a.productId ? byId.get(a.productId) : undefined;
      if (!it) {
        // The rice is not sure, so its number now is not known either: ask for the whole number.
        rows.push(no(a, `Which rice? “${a.heard || "?"}”`, "Say the rice too, for example “dagdag tatlo sa Alsa”.")); continue;
      }
      if (a.qty === null || a.qty === 0) { rows.push(no(a, `${it.name}: how many more?`, "Say “dagdag tatlo” or “bawas isa”.")); continue; }
      const was = now[it.id];
      if (was === undefined && a.qty < 0) { rows.push(no(a, `${it.name} has no number yet`, "Say how many there are.")); continue; }
      const total = Number(((was ?? 0) + a.qty).toFixed(3));
      if (total < 0) { rows.push(no(a, `${it.name}: ${was} take away ${-a.qty}?`, "That is less than none. Say the whole number.")); continue; }
      if (ctx.kind === "inventory" || ctx.kind === "products") { rows.push(no(a, `Not on ${screen}.`, GO.count)); continue; }
      by = a.qty;
      op = ctx.kind === "resack" ? (ctx.side?.[it.id] === "in" ? "resack_in" : "resack_out") : OWN_OP[ctx.kind]!;
      a = { ...a, op, qty: total };
    }
    /** A line said as "more": it shows 8 → 11, and the score keeps what was said. */
    const more = (r: CardRow, it: FItem): CardRow => (by === null ? r : { ...r, op: "count_add", adds: op, qty: by, total: a.qty!, title: `${it.name} ${it.loose ? kgText(a.qty!) : a.qty}`, sub: `was ${now[it.id] ?? 0}, ${by > 0 ? "+" : "−"}${Math.abs(by)}${r.sub ? ` · ${r.sub}` : ""}` });
    const keepNow = (it: FItem, q: number | null) => { if (q !== null) now[it.id] = q; };
    switch (op) {
      case "set_price": {
        if (ctx.kind !== "products") { rows.push(no(a, `Not on ${screen}.`, GO.set_price)); break; }
        const r = ctx.rights ?? { mainPrice: false, storePrices: [], cost: false, seesCost: false };
        if (a.price === null || a.price <= 0) { rows.push(no(a, "Which price?", "Say the price, for example “presyo ng Alsa 1200”.")); break; }
        const target = a.storeId === ALL ? ALL : a.storeId && a.storeId !== "ANY" ? a.storeId : r.mainPrice ? MAIN : ctx.here || null;
        if (!target) { rows.push(no(a, "Price: not by your login", "Ask the owner to change prices.")); break; }
        if (target !== MAIN && target !== ALL && place(target)?.type === "WAREHOUSE") { rows.push(no(a, `${placeName(target)} does not sell`, "Say a store.")); break; }
        const may = target === MAIN || target === ALL ? r.mainPrice : r.mainPrice || r.storePrices.includes(target);
        if (!may) { rows.push(no(a, target === MAIN || target === ALL ? "Only the owner changes the price for every store" : `Only ${placeName(target)}'s own login or the owner changes its price`, ctx.here && r.storePrices.includes(ctx.here) ? `You can change ${placeName(ctx.here)}'s price.` : undefined)); break; }
        const minor = Math.round(a.price * 100);
        const where = target === MAIN ? "main price" : target === ALL ? `price at all ${stores.length} stores` : `price at ${placeName(target)}`;
        const row: CardRow = { ...base(a), op: "set_price", sourceId: target, priceMinor: minor };
        const it = riceOf(a, { ...row, sub: `${where} → ${pesoText(minor)}` }, (h) => `“${h}”: which rice?`);
        if (!it) break;
        const old = target === MAIN || target === ALL ? it.priceMinor : it.storePrice?.[target] ?? it.priceMinor;
        const notes: string[] = [`${pesoText(old)} → ${pesoText(minor)}${it.loose ? " per kilo" : ""}`];
        const own = stores.filter((s) => it.storePrice?.[s.id] !== undefined && it.storePrice[s.id] !== minor);
        if (target === MAIN && own.length) notes.push(`Stores with their own price keep it: ${own.map((s) => `${s.name} ${pesoText(it.storePrice![s.id]!)}`).join(", ")}`);
        if (target === ALL && own.length) notes.push(`Own prices go too: ${own.map((s) => `${s.name} ${pesoText(it.storePrice![s.id]!)}`).join(", ")}`);
        const cost = newCostOf(ans, it.id) ?? it.costMinor;
        if (r.seesCost && cost !== null && cost > 0) {
          notes.push(minor < cost ? `Below the cost of ${pesoText(cost)}` : `Profit ${pesoText(minor - cost)}${it.loose ? " per kilo" : " each"}${old !== minor ? ` (was ${pesoText(old - (it.costMinor ?? cost))})` : ""}`);
        }
        rows.push({ ...row, productId: it.id, title: `${it.name} · ${where}`, sub: notes.join(" · "), confirm: sureOfPrice(old, minor) });
        break;
      }
      case "set_cost": {
        const r = ctx.rights;
        if (ctx.kind !== "products" && ctx.kind !== "stockin") { rows.push(no(a, `Not on ${screen}.`, GO.set_cost)); break; }
        if (!r?.cost) { rows.push(no(a, "Cost is set by the owner", ctx.kind === "stockin" ? "Stock in uses the rice's cost." : undefined)); break; }
        if (a.price === null || a.price <= 0) { rows.push(no(a, "Which cost?", "Say the cost, for example “puhunan ng Alsa 1100”.")); break; }
        const minor = Math.round(a.price * 100);
        const row: CardRow = { ...base(a), op: "set_cost", priceMinor: minor };
        const it = riceOf(a, { ...row, sub: `cost → ${pesoText(minor)}` }, (h) => `“${h}”: which rice?`);
        if (!it) break;
        const notes = [r.seesCost && it.costMinor !== null ? `${pesoText(it.costMinor)} → ${pesoText(minor)}` : pesoText(minor)];
        if (ctx.kind === "stockin") notes.push("cost of this delivery");
        const noPriceSaid = !ans.actions.some((x) => x.op === "set_price" && x.productId === it.id);
        const atOrAbove = ctx.kind === "products" && minor >= it.priceMinor && noPriceSaid;
        if (atOrAbove) notes.push(`${minor === it.priceMinor ? "The same as" : "Above"} the selling price ${pesoText(it.priceMinor)}: no profit`);
        rows.push({ ...row, productId: it.id, title: `${it.name} · cost${it.loose ? " per kilo" : ""}`, sub: notes.join(" · "), confirm: ctx.kind === "products" && r.seesCost && it.costMinor ? sureOfPrice(it.costMinor, minor, "cost") : undefined });
        // The owner's price rule (2026-11-05): selling = cost + ₱50 for a 25 kg sack, + ₱10 for a 5 kg pack. Offered as
        // its own row when the new cost reaches the selling price; ✕ leaves the price as it is.
        const add = markupFor(it);
        if (atOrAbove && add && r.mainPrice) {
          rows.push({
            ...base(a), op: "set_price", sourceId: MAIN, priceMinor: minor + add, productId: it.id, title: `${it.name} · main price too?`,
            sub: `${pesoText(it.priceMinor)} → ${pesoText(minor + add)} (the new cost + ${pesoText(add)}). Tap ✕ to keep ${pesoText(it.priceMinor)}.`,
          });
        }
        break;
      }
      case "stock_in":
      case "count": {
        if ((op === "stock_in" && ctx.kind !== "stockin") || (op === "count" && !blind)) { rows.push(no(a, `Not on ${screen}.`, GO[op])); break; }
        if (a.storeId && a.storeId !== ctx.here && a.storeId !== "ANY" && a.storeId !== ALL) { rows.push(no(a, `This ${screen} is for ${placeName(ctx.here)}`, `For ${placeName(a.storeId)}, choose that store at the top first.`)); break; }
        const q = a.qty !== null && a.qty >= 0 ? a.qty : null;
        const row: CardRow = { ...base(a), op, qty: q };
        const it = riceOf(a, { ...row, sub: q === null ? undefined : `${q}` }, (h) => `“${h}”${q !== null ? ` ×\u00a0${q}` : ""}: which rice?`);
        if (!it) break;
        if (op === "count" && only && !only.includes(it.id)) {
          rows.push(ctx.kind === "countcheck" ? no(a, `${it.name} does not differ`, "Only the rice below needs an answer. To change another one, go back to counting.")
            : no(a, `${it.name} is not on this count`, "Only the rice on the count sheet.")); break;
        }
        if (op === "stock_in" && only && !only.includes(it.id)) { rows.push(no(a, `${it.name} is not on this order`, "Choose “No order” to receive other rice.")); break; }
        if (!whole(a, it, q)) break;
        if (ctx.kind === "count" && q === null) { rows.push(no(a, `${it.name}: how many?`, "Say the rice and the number, for example “Alsa walo”.")); break; }
        const what = ctx.kind === "countcheck" ? "count again" : ctx.kind === "counthome" ? (q === null ? "to count" : "counted") : op === "count" ? "counted" : undefined;
        rows.push(more({ ...row, productId: it.id, title: ctx.kind === "counthome" && q === null ? it.name : `${it.name} ${qtyWords(it, q)}`, sub: what }, it));
        keepNow(it, q);
        break;
      }
      case "resack_in":
      case "resack_out": {
        if (ctx.kind !== "resack") { rows.push(no(a, `Not on ${screen}.`, GO[op])); break; }
        const into = op === "resack_in";
        if (into && ctx.finishing) { rows.push(no(a, "What went in is already saved", "Say only what came out.")); break; }
        const q = a.qty !== null && a.qty > 0 ? a.qty : null;
        const row: CardRow = { ...base(a), op, qty: q, sub: into ? "going in" : "coming out" };
        const it = riceOf(a, row, (h) => `“${h}”${q !== null ? ` ×\u00a0${q}` : ""}: which rice?`);
        if (!it || !whole(a, it, q)) break;
        rows.push(more({ ...row, productId: it.id, title: `${it.name} ${qtyWords(it, q)}` }, it));
        keepNow(it, q);
        break;
      }
      case "write_off": {
        if (ctx.kind !== "writeoff") { rows.push(no(a, `Not on ${screen}.`, GO.write_off)); break; }
        const q = a.qty !== null && a.qty > 0 ? a.qty : null;
        const why = ctx.whys?.find((w) => w.code === a.why);
        const row: CardRow = { ...base(a), op: "write_off", qty: q, why: why?.code, sub: why?.label ?? undefined };
        const it = riceOf(a, row, (h) => `“${h}”${q !== null ? ` ×\u00a0${q}` : ""}: which rice?`);
        if (!it || !whole(a, it, q)) break;
        rows.push(more({ ...row, productId: it.id, title: q === null ? it.name : `${it.name} ${qtyWords(it, q)}` }, it));
        break;
      }
      case "set_reason": {
        if (ctx.kind !== "countcheck") { rows.push(no(a, `Not on ${screen}.`, GO.set_reason)); break; }
        const row: CardRow = { ...base(a), op: "set_reason", why: a.why };
        const it = riceOf(a, row, (h) => `“${h}”: which rice?`);
        if (!it) break;
        const d = ctx.differs?.[it.id];
        if (!d) { rows.push(no(a, `${it.name} does not differ`, "Only the rice below needs a reason.")); break; }
        const w = d.whys.find((x) => x.code === a.why);
        if (!w) { rows.push(no(a, `${it.name}: which reason?`, `It is ${d.short ? "short" : "over"}: ${d.whys.map((x) => x.label).join(", ")}.`)); break; }
        const old = d.reason && d.reason !== w.code ? d.whys.find((x) => x.code === d.reason)?.label : null;
        rows.push({ ...row, productId: it.id, title: `${it.name}: ${w.label}`, sub: old ? `was ${old}` : undefined });
        break;
      }
      case "reason_all_short": {
        if (ctx.kind !== "countcheck") { rows.push(no(a, `Not on ${screen}.`, GO.set_reason)); break; }
        const code = a.why ?? "UNRINGED";
        const open = Object.values(ctx.differs ?? {}).filter((d) => d.short && !d.reason);
        const fits = open.filter((d) => d.whys.some((w) => w.code === code));
        const label = fits[0]?.whys.find((w) => w.code === code)?.label;
        if (!label) { rows.push(no(a, open.length ? "That reason does not fit these" : "Nothing short is waiting for a reason", open.length ? "Say the rice and its reason." : undefined)); break; }
        rows.push({ ...base(a), op: "reason_all_short", why: code, title: `All ${fits.length} short: ${label}` });
        break;
      }
      case "remove": {
        if (ctx.kind === "products" || ctx.kind === "inventory" || ctx.kind === "countcheck" || ctx.kind === "counthome") { rows.push(no(a, `Not on ${screen}.`)); break; }
        const on = (id: string) => now[id] !== undefined || !!order;
        const row: CardRow = { ...base(a), op: "remove", qty: null };
        const it = a.productId ? byId.get(a.productId) : itemsOf(a.options).filter((x) => on(x.id))[0];
        if (!it || !on(it.id)) { rows.push(no(a, `${it?.name ?? `“${a.heard || "?"}”`} is not on the form`, "Nothing to take off.")); break; }
        rows.push({ ...row, productId: it.id, title: `Take off ${it.name}` });
        delete now[it.id];
        break;
      }
      case "clear": {
        if (ctx.kind === "products" || ctx.kind === "inventory" || ctx.kind === "countcheck" || ctx.kind === "counthome") { rows.push(no(a, `Not on ${screen}.`)); break; }
        rows.push({ ...base(a), op: "clear", title: ctx.kind === "count" ? "Clear every number on this sheet" : "Clear the form" });
        for (const k of Object.keys(now)) delete now[k];
        break;
      }
      case "undo": {
        rows.push(ctx.kind === "products" || ctx.kind === "inventory" ? no(a, `Not on ${screen}.`) : { ...base(a), op: "undo", title: "Undo the last thing said" });
        break;
      }
      case "move": {
        if (ctx.kind !== "move") { rows.push(no(a, `Not on ${screen}.`, GO.move)); break; }
        const from = a.storeId && a.storeId !== "ANY" && a.storeId !== ALL ? a.storeId : ctx.here;
        const to = a.toStoreId && a.toStoreId !== from ? a.toStoreId : null;
        if (!from) { rows.push(no(a, "From which store?", "Say “mula Bodega”, or choose it at the top.")); break; }
        if (ctx.moveFrom && !ctx.moveFrom.includes(from)) { rows.push(no(a, `You cannot move rice out of ${placeName(from)}`, "Only out of, or into, your own store.")); break; }
        if (to && ctx.moveTo && !ctx.moveTo.includes(to)) { rows.push(no(a, `You cannot move rice into ${placeName(to)}`, "Only out of, or into, your own store.")); break; }
        const q = a.qty !== null && a.qty > 0 ? a.qty : null;
        const row: CardRow = { ...base(a), op: "move", qty: q, saidSource: from, sourceId: to, sub: `From ${placeName(from)} → ${to ? placeName(to) : "choose where to"}` };
        const it = riceOf(a, row, (h) => `“${h}”${q !== null ? ` ×\u00a0${q}` : ""}: which rice?`);
        if (!it) break;
        if (it.loose) { rows.push(no(a, `${it.name}: kilo rice is not moved`, "Kilos stay at the store's rack.")); break; }
        if (q !== null && !Number.isInteger(q)) { rows.push(no(a, `${it.name}: ${q}?`, "Whole sacks or packs only.")); break; }
        const left = it.stock[from] ?? 0;
        rows.push(more({ ...row, productId: it.id, title: `${it.name} ${qtyWords(it, q)}`, sub: `${row.sub}${it.tracked && q !== null && left < q ? ` · only ${left} at ${placeName(from)}` : ""}` }, it));
        break;
      }
      case "ask_stock": {
        if (blind) { rows.push(no(a, "Not while counting", "The count is blind: count what is on the shelf.")); break; }
        const list = a.productId && byId.get(a.productId) ? [byId.get(a.productId)!] : a.options.map((id) => byId.get(id)).filter((x): x is FItem => !!x);
        if (!list.length) { rows.push(no(a, `Not found: “${a.heard}”`)); break; }
        for (const it of list.slice(0, 8)) rows.push(info(a, it.name, a.storeId && a.storeId !== ALL ? `${amount(it, it.stock[a.storeId] ?? 0)} at ${placeName(a.storeId)}` : stockText(it, ctx.here, ctx.locations)));
        break;
      }
      case "ask_price": {
        if (ctx.kind === "count") { rows.push(no(a, "Not while counting")); break; }
        const list = a.productId && byId.get(a.productId) ? [byId.get(a.productId)!] : a.options.map((id) => byId.get(id)).filter((x): x is FItem => !!x);
        if (!list.length) { rows.push(no(a, `Not found: “${a.heard}”`)); break; }
        // A screen with no prices on it (Inventory, and every screen of the Inventory manager) says none by voice either.
        if (list.every((it) => it.priceMinor <= 0)) { rows.push(no(a, "No prices on this screen", "Prices are on Products.")); break; }
        for (const it of list.slice(0, 8)) {
          const own = stores.filter((s) => it.storePrice?.[s.id] !== undefined).map((s) => `${s.name} ${pesoText(it.storePrice![s.id]!)}`);
          rows.push(info(a, it.name, [`${pesoText(it.priceMinor)}${it.loose ? " per kilo" : " each"}`, ...own].join(" · ")));
        }
        break;
      }
      case "ask_low": {
        if (ctx.kind === "count") { rows.push(no(a, "Not while counting")); break; }
        const at = a.storeId && a.storeId !== ALL ? a.storeId : ctx.here;
        // With no store on screen (Inventory on "All stores") the amount is every place together, never a blank store's 0.
        const has = (i: FItem) => (at ? i.stock[at] ?? 0 : ctx.locations.reduce((n, l) => n + (i.stock[l.id] ?? 0), 0));
        const low = ctx.items.filter((i) => i.tracked).sort((x, y) => has(x) - has(y)).slice(0, 5);
        rows.push(info(a, at ? `Running low at ${placeName(at)}` : "Running low, all stores together", low.map((i) => `${i.name}: ${amount(i, has(i))}`).join(" · ") || "Nothing counted yet"));
        break;
      }
      default:
        rows.push(no(a, `Not on ${screen}.`, ctx.kind === "inventory" ? "Ask about stock here: “ilan pa ang Alsa?”" : "Selling and the cart are on POS."));
    }
  }
  if (ans.notAllowed) rows.push({ ...no({ op: "add", heard: "", productId: null, options: [], lineKey: null, qty: null, price: null, reason: null, pesoAmount: null, storeId: null, toStoreId: null, sourceStoreId: null }, `Not by voice: ${ans.notAllowed}`, "Tap it on the screen.") });
  for (const r of rows) if (autos.has(`${r.productId}|${r.heard}`)) r.auto = true;
  // One write-off at a time (each has its own signature).
  for (const extra of rows.filter((r) => ctx.kind === "writeoff" && (r.op === "write_off" || r.op === "count_add") && r.tone !== "no").slice(1)) {
    Object.assign(extra, { tone: "no", removable: false, title: `${extra.title}: one write-off at a time`, sub: "Write this one off, then say the next one.", choices: undefined });
  }

  const doing = rows.filter((r) => r.tone === "sure" || r.tone === "choose");
  const kind = !rows.length ? "unclear" : doing.length ? "changes" : rows.some((r) => r.tone === "info") ? "answer" : "refused";
  // Products and Check the count save on OK; starting a count opens it; the rest only fill the form.
  const saves = ctx.kind === "products" || ctx.kind === "countcheck";
  const TITLE = { unclear: "Didn't catch that", answer: "Answer", refused: "Not by voice", changes: saves ? "Is this right?" : ctx.kind === "counthome" ? "Start this count?" : `Fill ${screen}?` } as const;
  const MAIN_BTN = { unclear: null, answer: "OK", refused: "OK", changes: saves ? "OK save" : ctx.kind === "counthome" ? "Start counting" : "Fill the form" } as const;
  return { kind, title: TITLE[kind], main: MAIN_BTN[kind], customer: null, rows, ignored: ans.ignored, sellAt: null, screen: "form" };

  /** What was said beside the rice: supplier, order, porter, a note, starting a count. */
  function extras(s: NonNullable<PosAnswer["stock"]>): void {
    const blank: PosAction = { op: "supplier", heard: "", productId: null, options: [], lineKey: null, qty: null, price: null, reason: null, pesoAmount: null, storeId: null, toStoreId: null, sourceStoreId: null };
    const extra = (op: VoiceOp, title: string, sourceId: string | null, sub?: string): CardRow => ({ ...base({ ...blank, op }), title, sub, sourceId });
    if (ctx.kind === "stockin") {
      if (order) { if (order.id !== ctx.orderNow) rows.push(extra("order", `Order ${order.label}`, order.id, "What is still to arrive fills the lines")); }
      else if (s.orderId) rows.push(no({ ...blank, op: "order" }, "That order is not open here", "Choose it on the list, or enter the rice."));
      if (s.supplier && !order) {
        const cur = ctx.orders?.find((o) => o.id === ctx.orderNow);
        if (!cur) rows.push(extra("supplier", `Supplier: ${s.supplier}`, s.supplier));
        else if (cur.supplier.toLowerCase() !== s.supplier.toLowerCase()) rows.push(no({ ...blank, op: "supplier" }, `This order is from ${cur.supplier}`, "Choose “No order” first for another supplier."));
      }
    }
    if (ctx.kind === "resack" && (s.porterId || s.porterOptions.length)) {
      const list = (s.porterId ? [s.porterId] : s.porterOptions).map((id) => ctx.porters?.find((p) => p.id === id)).filter((p): p is { id: string; name: string } => !!p);
      if (ctx.finishing) rows.push(no({ ...blank, op: "porter" }, "The porter is already on this resack"));
      else if (list.length === 1) rows.push(extra("porter", `Porter: ${list[0]!.name}`, list[0]!.id));
      else if (list.length) rows.push({ ...extra("porter", "Which porter?", null, "Choose one, or ✕ to remove it"), tone: "choose", choices: list.map((p) => ({ id: p.id, label: p.name })) });
    }
    if (ctx.kind === "counthome" && s.start && s.start.how !== "pick") {
      const st = s.start;
      const n = (k: number) => `${k} item${k === 1 ? "" : "s"}`;
      if (st.how === "all") rows.push(extra("start", "Count everything here", "all", n(ctx.items.length)));
      else if (st.how === "suggested") rows.push(extra("start", "Today's suggested list", "suggested"));
      else if (st.how === "best_sellers") rows.push(extra("start", "Quick count: 5 best sellers", "best_sellers"));
      else if (st.how === "stale") {
        const days = st.days ?? 14; const k = ctx.staleCount?.(days) ?? 0;
        rows.push(k ? { ...extra("start", `Not counted in the last ${days} days`, "stale", n(k)), value: String(days) } : no({ ...blank, op: "start" }, `Everything was counted in the last ${days} days`));
      } else {
        const q = (st.kind ?? "").trim().toLowerCase();
        const kinds = ctx.kinds ?? [];
        const exact = kinds.filter((k) => k.label.toLowerCase() === q);
        const fit = exact.length ? exact : kinds.filter((k) => q && (k.label.toLowerCase().includes(q) || q.includes(k.label.toLowerCase())));
        if (fit.length === 1) rows.push({ ...extra("start", `Count every ${fit[0]!.label}`, "kind", n(fit[0]!.n)), value: fit[0]!.id });
        else if (fit.length) rows.push({ ...extra("start", `“${st.kind}”: which kind?`, "kind", "Choose one, or ✕ to remove it"), tone: "choose", choices: fit.map((k) => ({ id: k.id, label: k.label, sub: n(k.n) })) });
        else {
          // No kind by that name: the rice named so ("lahat ng Dinorado") become a picked list.
          const named = ctx.items.filter((i) => q && i.name.toLowerCase().includes(q));
          if (!named.length) rows.push(no({ ...blank, op: "start" }, `No rice here is called “${st.kind ?? "?"}”`));
          for (const i of named) rows.push({ ...extra("count", i.name, null, "to count"), productId: i.id });
        }
      }
    }
    if (s.note && (ctx.kind === "writeoff" || ctx.kind === "countcheck" || ctx.kind === "move")) rows.push(extra("note", `Note: ${s.note}`, s.note));
  }
}

/** The owner's usual profit on a pack: ₱50 on a 25 kg sack, ₱10 on a 5 kg pack; nothing for other sizes or kilo rice. */
export function markupFor(it: { name: string; loose: boolean }): number | null {
  if (it.loose) return null;
  const kg = Number(/\b(\d+(?:\.\d+)?)\s*(?:kg|kilos?)\b/i.exec(it.name)?.[1] ?? 0);
  return packMarkup(kg);
}

/** A new cost said in the same sentence (for the profit on the price row). */
function newCostOf(ans: PosAnswer, productId: string): number | null {
  const c = ans.actions.find((x) => x.op === "set_cost" && x.productId === productId && x.price !== null);
  return c ? Math.round(c.price! * 100) : null;
}

const amount = (it: FItem, n: number) => (it.loose ? kgText(n / 1000) : `${n}`);
function stockText(it: FItem, here: string, locations?: VLoc[]): string {
  if (!it.tracked) return "stock not counted";
  if (!locations) return here ? `${amount(it, it.stock[here] ?? 0)} here` : "";
  const first = here ? [`${amount(it, it.stock[here] ?? 0)} here`] : [];
  return [...first, ...locations.filter((l) => l.id !== here && (it.stock[l.id] ?? 0) > 0).map((l) => `${l.name} ${amount(it, it.stock[l.id] ?? 0)}`)].join(" · ") || "none anywhere";
}

/**
 * True when the card has nothing to choose and nothing refused: a stock form is filled at once. Reasons are saved, so
 * they always show first; so does a count that would be started (one rice, or the suggested list, only opens a screen).
 */
export const fillsAtOnce = (card: VoiceCard, kind?: FormKind) => card.kind === "changes" && card.rows.every((r) => r.tone === "sure") && kind !== "products" && kind !== "countcheck"
  && (kind !== "counthome" || (card.rows.length === 1 && (card.rows[0]!.op === "count" || card.rows[0]!.sourceId === "suggested")));

/** OK on a stock or price card: what to save or fill, and what to tell the server. */
export function formPlan(card: VoiceCard, st: CardState): FormPlan {
  const plan: FormPlan = {
    prices: [], costs: [], fills: [], moves: [], ins: [], outs: [], writeOff: null, reasons: [], allShort: null, note: null, start: null,
    supplier: null, orderId: null, porterId: null, removes: [], clear: false, undo: false,
    kept: { outcome: "ok", customer: null, rows: [] }, learned: [], summary: "",
  };
  const note = card.rows.find((r) => r.op === "note" && !st.removed.includes(r.id))?.sourceId ?? null;
  const said: string[] = [];
  plan.note = note;
  if (note) said.push(`note: ${note}`);
  let changed = false;
  for (const r of card.rows) {
    if (r.tone === "no" || r.tone === "info") continue;
    if (st.removed.includes(r.id)) { changed = true; continue; }
    const pick = st.picks[r.id];
    // What is not a rice line.
    if (r.op === "supplier") { plan.supplier = r.sourceId; said.push(r.title); continue; }
    if (r.op === "order") { plan.orderId = r.sourceId; plan.kept.orderId = r.sourceId; said.push(r.title); continue; }
    if (r.op === "porter") { plan.porterId = pick ?? r.sourceId; plan.kept.porterId = plan.porterId; if (pick) changed = true; said.push(`Porter: ${r.choices?.find((c) => c.id === pick)?.label ?? r.title.replace(/^Porter: /, "")}`); continue; }
    if (r.op === "note") continue;
    if (r.op === "clear") { plan.clear = true; said.push("cleared"); continue; }
    if (r.op === "undo") { plan.undo = true; continue; }
    if (r.op === "reason_all_short") { plan.allShort = r.why ?? null; said.push(r.title); continue; }
    if (r.op === "start") {
      plan.start = { how: r.sourceId as NonNullable<FormPlan["start"]>["how"], kind: r.sourceId === "kind" ? pick ?? r.value ?? null : null, days: r.sourceId === "stale" ? Number(r.value) : null };
      said.push(r.title); continue;
    }
    const productId = pick ?? r.productId;
    if (!productId) continue;
    if (pick) {
      changed = true;
      const w = riceWord(r.heard);
      if (w) plan.learned.push({ kind: "product", word: w, targetId: pick });
    }
    if (r.op === "remove") { plan.removes.push(productId); said.push(r.title); continue; }
    plan.kept.rows.push({
      op: r.op, productId, lineKey: null, qty: r.qty, price: r.priceMinor !== null ? r.priceMinor / 100 : null, sourceStoreId: r.op === "move" ? r.saidSource : r.sourceId, chose: !!pick || !!r.auto,
      ...(r.op === "move" ? { toStoreId: r.sourceId } : {}), ...(r.why ? { why: r.why } : {}),
    });
    const n = r.total ?? r.qty;
    // "Dagdag" keeps its own name for the score, and fills like the line it adds to.
    const op = r.op === "count_add" ? r.adds : r.op;
    const name = pick ? r.choices?.find((c) => c.id === pick)?.label ?? "" : r.title;
    if (r.op === "set_price" && r.priceMinor !== null && r.sourceId) { plan.prices.push({ productId, target: r.sourceId, priceMinor: r.priceMinor }); said.push(`${name} ${pesoText(r.priceMinor)}`); }
    else if (r.op === "set_cost" && r.priceMinor !== null) {
      // On Stock in a cost said goes on that rice's line (with its count if said in the same sentence).
      if (card.title.startsWith("Fill")) {
        const line = plan.fills.find((f) => f.productId === productId);
        if (line) line.costMinor = r.priceMinor; else plan.fills.push({ productId, qty: null, costMinor: r.priceMinor });
      } else plan.costs.push({ productId, costMinor: r.priceMinor });
      said.push(`${name} cost ${pesoText(r.priceMinor)}`);
    } else if (op === "stock_in" || op === "count") {
      // The same rice twice (a cost first, or "dagdag" after a number) is one line, with the last number.
      const line = plan.fills.find((f) => f.productId === productId);
      if (line) line.qty = n ?? line.qty; else plan.fills.push({ productId, qty: n });
      said.push(name);
    } else if (op === "move" && r.saidSource) { plan.moves.push({ productId, qty: n, from: r.saidSource, to: r.sourceId }); said.push(`${name}${r.sub ? ` (${r.sub.split(" · ").pop()})` : ""}`); }
    else if (op === "resack_in" || op === "resack_out") {
      const side = op === "resack_in" ? plan.ins : plan.outs;
      const line = side.find((f) => f.productId === productId);
      if (line) line.qty = n ?? line.qty; else side.push({ productId, qty: n });
      said.push(`${name} ${op === "resack_in" ? "in" : "out"}`);
    } else if (op === "write_off") { plan.writeOff = { productId, qty: n, why: r.why ?? null, note }; said.push(name); }
    else if (op === "set_reason" && r.why) { plan.reasons.push({ productId, why: r.why, note }); said.push(name); }
  }
  plan.kept.outcome = changed ? "changed" : "ok";
  plan.summary = said.join(", ").slice(0, 300);
  return plan;
}
