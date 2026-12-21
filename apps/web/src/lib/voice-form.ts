// Voice on the stock and price screens (2026-12-19): Products, Stock in, Count and Move stock.
// The same answer the selling screens get becomes a card here. On Products the card is "Is this right?" and its
// green button saves the price or cost with the same rights as tapping. On Stock in, Count and Move the voice only
// FILLS the screen's own form: the screen's own button (with its signature or check) still saves.
// Pure: no React, no fetch, so it is tested on its own.

import { riceWord, sureOfPrice, type Choice, type CardRow, type PosAction, type PosAnswer, type VLoc, type VoiceCard, type CardState, type VoicePlan } from "./voice-card";

/** "inventory" = the Inventory screen and the Inventory manager's Home: stock questions only, nothing to save. */
export type FormKind = "products" | "stockin" | "count" | "move" | "inventory";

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
  /** Count: the rice on the open count sheet; Stock in on a supplier order: the rice on that order. */
  only?: string[] | null;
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
  move: { productId: string; qty: number | null; from: string; to: string | null } | null;
  kept: VoicePlan["kept"];
  learned: VoicePlan["learned"];
  summary: string;
}

const SCREEN: Record<FormKind, string> = { products: "Products", stockin: "Stock in", count: "Count", move: "Move stock", inventory: "Inventory" };
const GO: Record<string, string> = {
  stock_in: "Do this on Stock in.", count: "Do this on Count.", move: "Do this on Move stock.",
  set_price: "Change prices on Products.", set_cost: "Change the cost on Products.",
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
  const choicesOf = (ids: string[], only?: string[] | null): Choice[] => ids.map((id) => byId.get(id)).filter((x): x is FItem => !!x && (!only || only.includes(x.id)))
    .map((x) => ({ id: x.id, label: x.name, sub: ctx.kind === "count" ? undefined : stockText(x, ctx.here) }));
  /** The rice of an action, or an amber row to choose it (null when it is already pushed). */
  const riceOf = (a: PosAction, row: CardRow, title: (heard: string) => string): FItem | null => {
    const item = a.productId ? byId.get(a.productId) : undefined;
    if (item) return item;
    const choices = choicesOf(a.options, ctx.kind === "count" ? ctx.only : null);
    rows.push(choices.length
      ? { ...row, tone: "choose", title: title(a.heard || "?"), sub: [row.sub, "Choose one, or ✕ to remove it"].filter(Boolean).join(" · "), choices, productId: null }
      : no(a, `Not found: “${a.heard || "?"}”`, "Not on the list. Say again, or tap it."));
    return null;
  };
  const qtyWords = (it: FItem | null, q: number | null) => (q === null ? "how many? (type it)" : it?.loose ? kgText(q) : `×\u00a0${q}`);

  for (const a0 of ans.actions) {
    // A bare "sampung sako Alsa" on Stock in is stock arriving; on Count it is the number counted; on Move it is the rice to move.
    const op = ctx.kind === "stockin" && (a0.op === "add" || a0.op === "set_qty") ? "stock_in"
      : ctx.kind === "count" && (a0.op === "add" || a0.op === "set_qty" || a0.op === "stock_in") ? "count"
        : ctx.kind === "move" && (a0.op === "add" || a0.op === "set_qty") ? "move" : a0.op;
    const a: PosAction = { ...a0, op };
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
        if ((op === "stock_in" && ctx.kind !== "stockin") || (op === "count" && ctx.kind !== "count")) { rows.push(no(a, `Not on ${screen}.`, GO[op])); break; }
        if (a.storeId && a.storeId !== ctx.here && a.storeId !== "ANY" && a.storeId !== ALL) { rows.push(no(a, `This ${screen} is for ${placeName(ctx.here)}`, `For ${placeName(a.storeId)}, choose that store at the top first.`)); break; }
        const q = a.qty !== null && a.qty >= 0 ? a.qty : null;
        const row: CardRow = { ...base(a), op, qty: q };
        const it = riceOf(a, { ...row, sub: q === null ? undefined : `${q}` }, (h) => `“${h}”${q !== null ? ` ×\u00a0${q}` : ""}: which rice?`);
        if (!it) break;
        if (op === "count" && ctx.only && !ctx.only.includes(it.id)) { rows.push(no(a, `${it.name} is not on this count`, "Only the rice on the count sheet.")); break; }
        if (op === "stock_in" && ctx.only && !ctx.only.includes(it.id)) { rows.push(no(a, `${it.name} is not on this order`, "Choose “No order” to receive other rice.")); break; }
        if (!it.loose && q !== null && !Number.isInteger(q)) { rows.push(no(a, `${it.name}: ${q}?`, "Only kilo rice can be halves.")); break; }
        rows.push({ ...row, productId: it.id, title: `${it.name} ${qtyWords(it, q)}`, sub: op === "count" ? "counted" : undefined });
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
        rows.push({ ...row, productId: it.id, title: `${it.name} ${qtyWords(it, q)}`, sub: `${row.sub}${it.tracked && q !== null && left < q ? ` · only ${left} at ${placeName(from)}` : ""}` });
        break;
      }
      case "ask_stock": {
        if (ctx.kind === "count") { rows.push(no(a, "Not while counting", "The count is blind: count what is on the shelf.")); break; }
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
  // Move fills one move at a time.
  const moves = rows.filter((r) => r.op === "move" && r.tone !== "no");
  for (const extra of moves.slice(1)) Object.assign(extra, { tone: "no", removable: false, title: `${extra.title}: one move at a time`, sub: "Move now, then say the next one.", choices: undefined });

  const doing = rows.filter((r) => r.tone === "sure" || r.tone === "choose");
  const kind = !rows.length ? "unclear" : doing.length ? "changes" : rows.some((r) => r.tone === "info") ? "answer" : "refused";
  const TITLE = { unclear: "Didn't catch that", answer: "Answer", refused: "Not by voice", changes: ctx.kind === "products" ? "Is this right?" : `Fill ${screen}?` } as const;
  const MAIN_BTN = { unclear: null, answer: "OK", refused: "OK", changes: ctx.kind === "products" ? "OK save" : "Fill the form" } as const;
  return { kind, title: TITLE[kind], main: MAIN_BTN[kind], customer: null, rows, ignored: ans.ignored, sellAt: null, screen: "form" };
}

/** The owner's usual profit on a pack: ₱50 on a 25 kg sack, ₱10 on a 5 kg pack; nothing for other sizes or kilo rice. */
export function markupFor(it: { name: string; loose: boolean }): number | null {
  if (it.loose) return null;
  const kg = Number(/\b(\d+(?:\.\d+)?)\s*(?:kg|kilos?)\b/i.exec(it.name)?.[1] ?? 0);
  return kg === 25 ? 5000 : kg === 5 ? 1000 : null;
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

/** True when the card has nothing to choose and nothing refused: a stock form is filled at once. */
export const fillsAtOnce = (card: VoiceCard) => card.kind === "changes" && card.rows.every((r) => r.tone === "sure");

/** OK on a stock or price card: what to save or fill, and what to tell the server. */
export function formPlan(card: VoiceCard, st: CardState): FormPlan {
  const plan: FormPlan = { prices: [], costs: [], fills: [], move: null, kept: { outcome: "ok", customer: null, rows: [] }, learned: [], summary: "" };
  const said: string[] = [];
  let changed = false;
  for (const r of card.rows) {
    if (r.tone === "no" || r.tone === "info") continue;
    if (st.removed.includes(r.id)) { changed = true; continue; }
    const pick = st.picks[r.id];
    const productId = pick ?? r.productId;
    if (!productId) continue;
    if (pick) {
      changed = true;
      const w = riceWord(r.heard);
      if (w) plan.learned.push({ kind: "product", word: w, targetId: pick });
    }
    plan.kept.rows.push({ op: r.op, productId, lineKey: null, qty: r.qty, price: r.priceMinor !== null ? r.priceMinor / 100 : null, sourceStoreId: r.op === "move" ? r.saidSource : r.sourceId, chose: !!pick });
    const name = pick ? r.choices?.find((c) => c.id === pick)?.label ?? "" : r.title;
    if (r.op === "set_price" && r.priceMinor !== null && r.sourceId) { plan.prices.push({ productId, target: r.sourceId, priceMinor: r.priceMinor }); said.push(`${name} ${pesoText(r.priceMinor)}`); }
    else if (r.op === "set_cost" && r.priceMinor !== null) {
      // On Stock in a cost said goes on that rice's line (with its count if said in the same sentence).
      if (card.title.startsWith("Fill")) {
        const line = plan.fills.find((f) => f.productId === productId);
        if (line) line.costMinor = r.priceMinor; else plan.fills.push({ productId, qty: null, costMinor: r.priceMinor });
      } else plan.costs.push({ productId, costMinor: r.priceMinor });
      said.push(`${name} cost ${pesoText(r.priceMinor)}`);
    } else if (r.op === "stock_in" || r.op === "count") {
      const line = plan.fills.find((f) => f.productId === productId && f.qty === null);
      if (line) line.qty = r.qty; else plan.fills.push({ productId, qty: r.qty });
      said.push(name);
    } else if (r.op === "move" && !plan.move && r.saidSource) { plan.move = { productId, qty: r.qty, from: r.saidSource, to: r.sourceId }; said.push(name); }
  }
  plan.kept.outcome = changed ? "changed" : "ok";
  plan.summary = said.join(", ").slice(0, 300);
  return plan;
}
