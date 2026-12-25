// Voice ordering, phase 3: free word rules. Our own code reads the plainest orders, with no Claude call.
//
// It reads ONLY sentences of this shape and answers nothing ("null") for everything else, so Claude reads those:
//
//     [kay NAME | NAME | walk-in]   COUNT [sako | kilo | five kilo] RICE   [at | tsaka | and | ,   COUNT … RICE] …
//
//   * every word must be known: one word it does not know and it reads nothing;
//   * the customer must be said by a whole saved name (or nickname) that no other customer sounds like;
//   * the rice must be said by a whole saved name (or "also called"), and no other rice may share those words;
//   * no prices, no rice source, no store, no commands, no "five kilo" guessing: all of those stay with Claude.
//
// The answer has the same shape as Claude's (voice-answer.ts), so the card, the app checks and "what the seller
// kept" work the same. The plan's test list holds it to "right or silent" on every sentence (voice-word-rules.test.ts).

import type { VoiceAction, VoiceAnswer, VoiceCustomer, VoiceInput } from "./voice-answer.js";
import type { VoiceCatalog } from "./voice-catalog.js";

type Product = VoiceCatalog["products"][number];

export const COUNTS: Record<string, number> = {
  isa: 1, isang: 1, dalawa: 2, dalawang: 2, tatlo: 3, tatlong: 3, apat: 4, lima: 5, limang: 5, anim: 6, pito: 7, pitong: 7, walo: 8, walong: 8,
  siyam: 9, sampu: 10, sampung: 10, labingisa: 11, labingisang: 11, labindalawa: 12, labindalawang: 12, labintatlo: 13, labintatlong: 13,
  labingapat: 14, labinlima: 15, labinlimang: 15, labinganim: 16, labimpito: 17, labimpitong: 17, labingwalo: 18, labingwalong: 18, labinsiyam: 19,
  dalawampu: 20, dalawampung: 20, tatlumpu: 30, tatlumpung: 30, apatnapu: 40, apatnapung: 40, limampu: 50, limampung: 50,
  uno: 1, dos: 2, tres: 3, kuwatro: 4, kwatro: 4, singko: 5, sais: 6, siyete: 7, syete: 7, otso: 8, nuwebe: 9, nwebe: 9, diyes: 10, dyes: 10, onse: 11,
  dose: 12, trese: 13, katorse: 14, kinse: 15, bente: 20, beinte: 20, trenta: 30, treinta: 30, kuwarenta: 40, kwarenta: 40, singkwenta: 50,
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14,
  fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50,
};
export const SACK = new Set(["sako", "sakong", "sack", "sacks", "kaban", "kabang"]);
export const KILO = new Set(["kilo", "kilong", "kilos", "kg"]);
export const FIVE = new Set(["five", "lima", "limang", "5"]);
const HALF = new Set(["kalahati", "kalahating"]);
const JOIN = new Set([",", "at", "tsaka", "saka", "and"]);
/** Small words that carry no meaning between a count and its rice. */
const LINK = new Set(["ng", "na", "nang"]);
export const POLITE = new Set(["po", "ho"]);

const norm = (s: string): string => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();

/** The sentence as words. Commas stay as their own word; anything that is not a plain word makes it unreadable. */
export function words(sentence: string): string[] | null {
  const s = sentence.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[’`]/g, "'").replace(/\bwalk[\s-]?in\b/g, "walkin");
  if (/[?₱%:;/\\+=]|\.\.\.|…/.test(s)) return null;
  const out: string[] = [];
  for (const raw of s.replace(/,/g, " , ").replace(/[.!]+(\s|$)/g, " ").split(/\s+/)) {
    if (!raw) continue;
    if (raw === ",") { out.push(raw); continue; }
    const w = raw.replace(/-/g, "");
    if (!/^[a-z0-9]+('t)?$/.test(w)) return null;
    out.push(w);
  }
  return out;
}

/** Edit distance, stopped early: we only need "the same", "one letter apart" or "further". */
function near(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  const [ra, rb] = a.length === b.length ? [a.slice(i + 1), b.slice(i + 1)] : a.length > b.length ? [a.slice(i + 1), b.slice(i)] : [a.slice(i), b.slice(i + 1)];
  return ra === rb;
}

/** Every way a customer may be called, as word lists: the whole name, each side of a "/", each nickname. */
function customerNames(c: VoiceCatalog["customers"][number]): string[][] {
  return [c.name, ...c.name.split("/"), ...(c.also_called ?? [])].map((n) => norm(n).split(" ").filter(Boolean)).filter((n) => n.length > 0);
}

/** The customer said by these words: exactly one customer by a whole name, and nobody else sounds like it. */
function customerFor(catalog: VoiceCatalog, said: string[]): string | null {
  const key = said.join(" ");
  const hits = catalog.customers.filter((c) => customerNames(c).some((n) => n.join(" ") === key));
  if (hits.length !== 1) return null;
  for (const other of catalog.customers) {
    if (other.id === hits[0]!.id) continue;
    for (const w of customerNames(other).flat()) {
      for (const s of said) {
        if (s.length < 3 && w.length < 3) { if (s === w) return null; continue; }
        if (near(s, w) || s.startsWith(w) || w.startsWith(s)) return null; // Nena / Nina, Len / Leni / Lenlen
      }
    }
  }
  return hits[0]!.id;
}

const sansSize = (name: string): string => norm(name.replace(/\(.*?\)/g, " ").replace(/\b\d+(?:\.\d+)?\s*(?:kg|kilos?)\b/gi, " "));

/** The names a rice answers to, each as one normalised string. */
export function riceNames(p: Product): string[] {
  return [...new Set([norm(p.rice), sansSize(p.name), ...p.also_called.map(norm)].filter(Boolean))];
}

const has = (hay: string, needle: string): boolean => ` ${hay} `.includes(` ${needle} `);

export type Size = "sack" | "5kg" | "kilo" | null;
const kgOf = (p: Product): number => (p.size && p.size !== "kilo" ? parseFloat(p.size) : 0);
const fits = (p: Product, size: Size): boolean => (size === null ? true : size === "kilo" ? p.size === "kilo" : size === "5kg" ? kgOf(p) === 5 : kgOf(p) >= 25);

/**
 * The rice these words name. `one` = exactly that product; `many` = the same rice in several sizes (the card asks).
 * Null = not sure: the words are not a whole saved name, or another rice shares them.
 */
export function riceFor(products: Product[], phrase: string, size: Size): { one: Product } | { many: Product[] } | null {
  const exact = products.filter((p) => riceNames(p).includes(phrase));
  if (!exact.length) return null;
  const family = products.filter((p) => exact.some((e) => norm(e.rice) === norm(p.rice)));
  // Every rice whose names hold these words must be this same rice, at the size said.
  const sharing = products.filter((p) => fits(p, size) && riceNames(p).some((n) => has(n, phrase)));
  const mine = family.filter((p) => fits(p, size));
  if (!mine.length || sharing.some((p) => !mine.includes(p))) return null;
  return mine.length === 1 ? { one: mine[0]! } : { many: mine };
}

interface Item { qty: number; size: Size; phrase: string; heard: string; more: boolean }

/** One "COUNT [size] RICE [sako]" from position i. Returns the item and where it ends, or null. */
function itemAt(w: string[], i: number, knownRice: (phrase: string) => boolean): { item: Item; next: number } | null {
  const start = i;
  let qty: number | null = null;
  let size: Size = null;
  const t = w[i];
  if (t === undefined) return null;
  const half = /^([a-z]+)'t$/.exec(t);
  if (HALF.has(t)) { qty = 0.5; i++; }
  else if (half && COUNTS[half[1]!] !== undefined && HALF.has(w[i + 1] ?? "")) { qty = COUNTS[half[1]!]! + 0.5; i += 2; }
  else if (/^\d{1,3}$/.test(t)) { qty = Number(t); i++; }
  else if (COUNTS[t] !== undefined) { qty = COUNTS[t]!; i++; }
  if (qty === null || qty <= 0) return null;
  let more = false;
  if (w[i] === "pa" || w[i] === "pang") { more = true; i++; }
  if (w[i] === "5kg") { size = "5kg"; i++; }
  else if (FIVE.has(w[i] ?? "") && KILO.has(w[i + 1] ?? "")) { size = "5kg"; i += 2; }
  else if (KILO.has(w[i] ?? "")) { size = "kilo"; i++; }
  else if (SACK.has(w[i] ?? "")) { size = "sack"; i++; }
  while (LINK.has(w[i] ?? "")) i++;
  // The longest run of words that is a whole rice name.
  let end = -1;
  for (let j = Math.min(w.length, i + 6); j > i; j--) {
    if (knownRice(w.slice(i, j).join(" "))) { end = j; break; }
  }
  if (end < 0) return null;
  const phrase = w.slice(i, end).join(" ");
  i = end;
  if (size === null && SACK.has(w[i] ?? "")) { size = "sack"; i++; }
  // "limang kilo Mango" may be five kilos or one 5 kg pack, and half a sack is nothing we sell: not for these rules.
  if (size === "kilo" && (qty === 5 || qty === 25)) return null;
  if (size !== "kilo" && !Number.isInteger(qty)) return null;
  return { item: { qty, size, phrase, heard: w.slice(start, i).join(" "), more }, next: i };
}

const action = (x: Partial<VoiceAction>): VoiceAction => ({
  op: "add", heard: "", product_id: null, options: [], line_id: null, qty: null, price: null, reason: null, peso_amount: null,
  store_id: null, to_store_id: null, source_store_id: null, ...x,
});

/** Reads the sentence by the word rules. Null = not for these rules (Claude reads it). */
export function readByRules(catalog: VoiceCatalog, input: VoiceInput): VoiceAnswer | null {
  if (input.screen !== "pos") return null;
  const all = words(input.transcript ?? "");
  if (!all) return null;
  const w = all.filter((x) => !POLITE.has(x));
  if (!w.length || w.length > 40) return null;

  // Rice this store lists (kilo rice only where it is sold).
  const products = catalog.products.filter((p) => !p.sold_at || p.sold_at.includes(input.store));
  const riceWords = new Set(products.flatMap(riceNames));
  const knownRice = (phrase: string) => riceWords.has(phrase);

  const cartEmpty = !input.cart.lines.length && !input.cart.customer_id && !input.cart.new_customer_name;
  let i = 0;
  while (JOIN.has(w[i] ?? "") && w[i] !== ",") i++; // "tsaka tatlong Planters"

  // The customer, said first: "kay Nena", "para kay Nena", "Nena," or "walk-in".
  let customer: VoiceCustomer | null = null;
  const firstItem = (() => { for (let j = i; j < w.length; j++) if (itemAt(w, j, knownRice)) return j; return -1; })();
  if (firstItem < 0) return null;
  if (firstItem > i) {
    let said = w.slice(i, firstItem);
    while (said[said.length - 1] === ",") said = said.slice(0, -1);
    if (said[0] === "para") said = said.slice(1);
    if (said[0] === "kay") said = said.slice(1);
    if (!said.length || said.includes(",") || !cartEmpty) return null;
    const heard = said.join(" ");
    if (heard === "walkin") customer = { heard: "walk-in", match: "walk_in", customer_id: null, options: [], new_name: null, town: null, phone: null };
    else {
      // A name that is also a rice or a store is too easy to mix up.
      if (products.some((p) => riceNames(p).some((n) => said.some((s) => has(n, s)))) || catalog.stores.some((s) => said.some((x) => has(norm(s.name), x)))) return null;
      const id = customerFor(catalog, said);
      if (!id) return null;
      customer = { heard, match: "found", customer_id: id, options: [], new_name: null, town: null, phone: null };
    }
    i = firstItem;
  }

  // The items.
  const items: Item[] = [];
  for (;;) {
    const got = itemAt(w, i, knownRice);
    if (!got) return null;
    items.push(got.item);
    i = got.next;
    if (i >= w.length) break;
    if (!JOIN.has(w[i]!)) return null;
    while (JOIN.has(w[i] ?? "")) i++;
    if (i >= w.length) return null;
  }

  const actions: VoiceAction[] = [];
  const seen = new Set<string>();
  for (const it of items) {
    if (it.more && cartEmpty) return null; // "isa pa" needs something to add to
    const rice = riceFor(products, it.phrase, it.size);
    if (!rice) return null;
    const list = "one" in rice ? [rice.one] : rice.many;
    if (list.some((p) => seen.has(p.id))) return null; // the same rice twice in one sentence
    list.forEach((p) => seen.add(p.id));
    const onCart = input.cart.lines.filter((l) => list.some((p) => p.id === l.product_id));
    if ("one" in rice) {
      if (onCart.length > 1) return null;
      // A rice already in the cart: its line gets more (the card shows 2 → 4).
      actions.push(onCart.length === 1
        ? action({ op: "change_qty", heard: it.heard, product_id: rice.one.id, line_id: onCart[0]!.line_id, qty: it.qty })
        : action({ op: "add", heard: it.heard, product_id: rice.one.id, qty: it.qty }));
    } else {
      if (onCart.length) return null; // which size is meant may depend on the cart: Claude's job
      actions.push(action({ op: "add", heard: it.heard, options: rice.many.map((p) => p.id), qty: it.qty }));
    }
  }
  return { intent: input.cart.lines.length ? "cart_edit" : "sale", customer, actions, ignored: [], not_allowed: null };
}
