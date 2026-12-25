// Stock voice, word rules (2026-12-25): our own code reads the plainest stock sentences, with no Claude call.
//
//   readFixed        whole sentences that can mean one thing only ("tapos na", "ibalik mo", "ulitin mo"): always read here;
//   readStockByRules "Alsa walo", "sampung sako Alsa at limang Planters", "mali, siyam", "dagdag tatlo" on Count and
//                    Stock in. Shown only once the owner turns word rules on; read quietly before that, to be compared.
//
// The same promise as the selling rules (voice-word-rules.ts): right or silent. One word it does not know, a rice name
// that two rices share, kilo rice, "bente singko" (a size or a number?) and it answers nothing, so Claude reads it.
// The stock test list holds it to that on every sentence (voice-stock-word-rules.test.ts).

import type { StockAction, StockAnswer, StockInput } from "./voice-stock-answer.js";
import type { StockCatalog } from "./voice-stock.js";
import { COUNTS, FIVE, KILO, POLITE, riceFor, riceNames, SACK, words, type Size } from "./voice-word-rules.js";
import type { VoiceCatalog } from "./voice-catalog.js";

type Rice = VoiceCatalog["products"][number];

const MORE_COUNTS: Record<string, number> = {
  apatna: 4, disisais: 16, disisyete: 17, disisiyete: 17, disiotso: 18, disinuwebe: 19,
  animnapu: 60, animnapung: 60, pitumpu: 70, pitumpung: 70, walumpu: 80, walumpung: 80, siyamnapu: 90, siyamnapung: 90,
  sisenta: 60, setenta: 70, otsenta: 80, nobenta: 90, sixty: 60, seventy: 70, eighty: 80, ninety: 90, singkuwenta: 50, labingpito: 17,
};
const numberOf = (w: string | undefined): number | undefined => (w === undefined ? undefined : /^\d{1,3}$/.test(w) ? Number(w) : COUNTS[w] ?? MORE_COUNTS[w]);
const TENS = new Set([20, 30, 40, 50, 60, 70, 80, 90]);

/** A whole number from position i: "walo", "dose", "bente uno", "dalawampu't tatlo". Null = not sure. */
function numberAt(w: string[], i: number): { n: number; next: number } | null {
  const t = w[i];
  if (t === undefined) return null;
  const tied = /^([a-z]+)'t$/.exec(t);
  const first = numberOf(tied ? tied[1] : t);
  if (first === undefined) return null;
  const unit = numberOf(w[i + 1]);
  if (TENS.has(first) && !/^\d/.test(t) && unit !== undefined && unit >= 1 && unit <= 9 && !/^\d/.test(w[i + 1]!)) {
    const n = first + unit;
    return n === 25 ? null : { n, next: i + 2 }; // "bente singko": the 25 kg sack, or 25 of them?
  }
  if (tied) return null; // "tatlo't kalahati" is kilo rice: Claude's job
  return first === 25 ? null : { n: first, next: i + 1 };
}

const NONE: StockAnswer = {
  intent: "unclear", actions: [], supplier: null, order_id: null, porter_id: null, porter_options: [], note: null, count_start: "none", count_kind: null, count_days: null,
  size_first: "none", command: "none", target: "none", nth: null, ignored: [], not_allowed: "",
};
const action = (x: Partial<StockAction>): StockAction => ({ op: "count", heard: "", product_id: null, options: [], qty: null, price: null, why: "none", store_id: null, to_store_id: null, ...x });

const plain = (s: string): string => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim().replace(/ (po|ho)$/, "").replace(/^(po|ho) /, "");
const DONE = new Set(["tapos na", "tapos", "tapos na ako", "yun lang", "iyon lang", "done", "thats all", "that s all", "finished"]);
const UNDO = new Set(["ibalik", "ibalik mo", "undo", "undo that"]);
const AGAIN = new Set(["ulitin mo", "basahin ulit", "basahin mo ulit", "say it again", "read it again", "repeat"]);
const LEAVE = new Set(["cancel", "wag na", "huwag na", "balik", "bumalik", "go back"]);
const SKIP = new Set(["skip", "laktawan", "laktawan mo"]);

/** A whole sentence that means one thing on every stock form. Free in every mode. */
export function readFixed(input: StockInput): StockAnswer | null {
  const t = plain(input.transcript);
  if (DONE.has(t)) return { ...NONE, intent: "command", command: "done" };
  if (AGAIN.has(t)) return { ...NONE, intent: "command", command: "again" };
  if (SKIP.has(t)) return { ...NONE, intent: "command", command: "skip" };
  if (LEAVE.has(t)) return { ...NONE, intent: "cancel" };
  if (UNDO.has(t)) return { ...NONE, intent: intentOf(input), actions: [action({ op: "undo", heard: t })] };
  return null;
}

const intentOf = (input: StockInput): StockAnswer["intent"] =>
  ({ home: "question", stockin: "stock_in", counthome: "count", count: "count", countcheck: "count", move: "move", resack: "resack", writeoff: "write_off" } as const)[input.form];

const START = new Set(["bilang", "ang", "yung", "yun", "iyong", "dumating", "may", "tsaka", "at", "tapos", "saka", "and"]);
const BETWEEN = new Set([",", "at", "tsaka", "saka", "and", "tapos"]);
const LINK = new Set(["ng", "na", "nang"]);

/** Reads a plain stock sentence. Null = not for these rules (Claude reads it). */
export function readStockByRules(catalog: StockCatalog, input: StockInput): StockAnswer | null {
  if (input.form !== "count" && input.form !== "stockin") return null;
  const all = words(input.transcript);
  if (!all) return null;
  const w = all.filter((x) => !POLITE.has(x));
  if (!w.length || w.length > 40) return null;
  const op = input.form === "count" ? "count" as const : "stock_in" as const;
  const intent = intentOf(input);

  // The line just said: "mali, siyam", "siyam pala", "gawing siyam", "dagdag tatlo", "bawas isa".
  const focus = input.focus_product_id;
  const bare = w.filter((x) => x !== ",");
  const fix = (): StockAnswer | null => {
    let i = 0, how: "set" | "more" | "less" | null = null;
    if (bare[0] === "mali" || bare[0] === "gawing" || bare[0] === "gawin") { how = "set"; i = 1; if (bare[1] === "mo") i = 2; }
    else if (bare[0] === "dagdag" || bare[0] === "plus") { how = "more"; i = 1; }
    else if (bare[0] === "bawas") { how = "less"; i = 1; }
    const n = numberAt(bare, i);
    if (!n) return null;
    let j = n.next;
    if (bare[j] === "pala") { if (how && how !== "set") return null; how = "set"; j++; }
    else if (bare[j] === "pa" && (how === "more" || how === null)) { how = "more"; j++; }
    if (how === null || j !== bare.length) return null;
    if (!focus || !input.lines.some((l) => l.product_id === focus)) return null;
    // "Dagdag" needs a rice with one number on the form; kilo rice stays with Claude.
    if (catalog.products.find((p) => p.id === focus)?.size === "kilo") return null;
    const heard = bare.join(" ");
    return { ...NONE, intent, actions: [how === "set" ? action({ op, heard, product_id: focus, qty: n.n }) : action({ op: "count_add", heard, product_id: focus, qty: how === "more" ? n.n : -n.n })] };
  };
  const fixed = fix();
  if (fixed) return fixed;

  const products = catalog.products.map((p) => ({ ...p, sold_at: null, price: 0 })) as unknown as Rice[];
  const names = new Set(products.flatMap(riceNames));
  /** The longest whole rice name from position i. */
  const riceAt = (i: number): { phrase: string; next: number } | null => {
    for (let j = Math.min(w.length, i + 6); j > i; j--) { const phrase = w.slice(i, j).join(" "); if (names.has(phrase)) return { phrase, next: j }; }
    return null;
  };
  const sizeAt = (i: number): { size: Size; next: number } | null => {
    if (SACK.has(w[i] ?? "")) return { size: "sack", next: i + 1 };
    if (w[i] === "5kg") return { size: "5kg", next: i + 1 };
    if (FIVE.has(w[i] ?? "") && KILO.has(w[i + 1] ?? "")) return { size: "5kg", next: i + 2 };
    return null;
  };
  const skip = (i: number, set: Set<string>) => { while (set.has(w[i] ?? "")) i++; return i; };

  interface Line { phrase: string; size: Size; n: number; heard: string }
  /** "Alsa walo", "Alsa sako walo". */
  const riceFirst = (from: number): { line: Line; next: number } | null => {
    const rice = riceAt(from);
    if (!rice) return null;
    let i = rice.next, size: Size = null;
    if (w[i] === ",") i++;
    const s = sizeAt(i);
    if (s) { size = s.size; i = s.next; }
    if (w[i] === "na" || w[i] === "ay") i++;
    const n = numberAt(w, i);
    if (!n) return null;
    i = n.next;
    if (size === null && SACK.has(w[i] ?? "")) { size = "sack"; i++; }
    if (KILO.has(w[i] ?? "") || w[i] === "pa" || w[i] === "five") return null; // kilos, "more", or the next one's size
    return { line: { phrase: rice.phrase, size, n: n.n, heard: w.slice(from, i).join(" ") }, next: i };
  };
  /** "walong Alsa", "sampung sako Alsa", "limang five kilo Mango". */
  const countFirst = (from: number): { line: Line; next: number } | null => {
    const n = numberAt(w, from);
    if (!n) return null;
    let i = n.next, size: Size = null;
    if (w[i] === "pa" || w[i] === "pang") return null;
    i = skip(i, LINK);
    const s = sizeAt(i);
    if (s) { size = s.size; i = s.next; } else if (KILO.has(w[i] ?? "")) return null;
    i = skip(i, LINK);
    const rice = riceAt(i);
    if (!rice) return null;
    i = rice.next;
    if (size === null && SACK.has(w[i] ?? "")) { size = "sack"; i++; }
    return { line: { phrase: rice.phrase, size, n: n.n, heard: w.slice(from, i).join(" ") }, next: i };
  };

  let i = skip(0, START);
  const read = riceAt(i) ? riceFirst : countFirst; // a list keeps the order it starts with
  const lines: Line[] = [];
  while (i < w.length) {
    const got = read(i);
    if (!got) return null;
    lines.push(got.line);
    i = got.next;
    if (i >= w.length) break;
    if (read === countFirst && !BETWEEN.has(w[i]!)) return null;
    i = skip(i, BETWEEN);
    if (w[i] === "ang") i++;
    if (i >= w.length) return null;
  }
  const seen = new Set<string>();
  const actions: StockAction[] = [];
  for (const l of lines) {
    const rice = riceFor(products, l.phrase, l.size);
    if (!rice) return null;
    const list = "one" in rice ? [rice.one] : rice.many;
    // A nickname of one size only ("Masterchief") may mean that size: not for these rules to choose.
    if (list.length > 1 && list.some((p) => !riceNames(p).includes(l.phrase))) return null;
    if (list.some((p) => seen.has(p.id) || p.size === "kilo")) return null;
    list.forEach((p) => seen.add(p.id));
    actions.push(action({ op, heard: l.heard, qty: l.n, ...("one" in rice ? { product_id: rice.one.id } : { options: list.map((p) => p.id) }) }));
  }
  return { ...NONE, intent, actions };
}
