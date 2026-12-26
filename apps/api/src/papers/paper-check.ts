// Photo of paper: the three proofs a line needs before it turns green. Pure; runs after the reading, in the app's own code.
//
//   1. The numbers: quantity × price = the amount on the paper, and all lines add up to the paper's total.
//      A paper with no prices: the person types the total sacks and how many lines, and both must match.
//   2. A second reader from another company, which never saw the first answer, reads the same quantity.
//   3. The name is the app's own name or a saved "Also called" name.
//
// One proof missing = the line stays yellow until a person settles it. A number that is in doubt is never shown: the
// person types it from the photo, because a suggested number is too easy to accept. The reader's own opinion of how
// sure it is counts for nothing.

import type { PaperAnswer, PaperLineAnswer, PaperPay, SecondAnswer, SecondLineAnswer, ZoomAnswer } from "./paper-answer.js";
import { AMOUNT_KINDS, PRICED_KINDS, type PaperKind } from "./paper-kinds.js";
import { alike, bare, isDitto, kilosIn, matchRice, riceChoices, type PaperProduct } from "./paper-names.js";

/** Why a line is yellow. The screen has the words for each. */
export type Why =
  | "NO_NUMBER" // the reader could not read the number
  | "READERS" // the two readers read different numbers
  | "ONE_READER" // only one reader answered
  | "LINE_SUM" // quantity × price is not the amount on the paper
  | "TOTAL_SUM" // the lines do not add up to the paper's total
  | "COUNT" // no prices or no total: type the total sacks and the number of lines
  | "NAME" // the name is not a rice name in the app
  | "NAME_OTHER" // the two readers read two different rice
  | "SIZE" // 25kg or 5kg is not written
  | "PRICE_FAR" // the price is more than 20% from the usual
  | "NO_COST" // the app has no usual price to compare with
  | "CONVERT" // 50 kg sacks or kilos, changed to the app's packs
  | "ADDED" // the second reader saw a line the first did not
  | "CUSTOMER"; // whose sale it is, is not clear

/** Reasons that mean the number itself is in doubt: it is left empty and typed by the person. */
const NUMBER_IN_DOUBT: readonly Why[] = ["NO_NUMBER", "READERS", "ONE_READER", "LINE_SUM", "ADDED"];
/** Usual cost or price: more than this far from it is asked again. */
export const FAR_PERCENT = 20;

export type LineState = "green" | "yellow" | "crossed" | "blank" | "other";

export interface CheckLine {
  i: number;
  page: number;
  text: string;
  state: LineState;
  what: PaperLineAnswer["what"];
  side: PaperLineAnswer["side"];
  productId: string | null;
  /** Rice to choose from when the name or the size is not clear. */
  options: string[];
  /** The paper's number in the app's own packs (kilos for kilo rice). Null when the person must type it. */
  paper: number | null;
  askNumber: boolean;
  /** How the number was read, when it was not one plain number: "10 + 10 + 5 = 25", "10 sacks of 50 kg = 20 of 25kg". */
  shown: string | null;
  /** How many of the app's packs one of the paper's is (a 50 kg sack = 2). */
  factor: number;
  /** Price of one app pack, and the row's amount (centavos). */
  priceMinor: number | null;
  amountMinor: number | null;
  /** The price itself is written on the row; false when it was worked out from the amount. */
  priceRead: boolean;
  why: Why[];
  customer: string;
  pay: PaperPay;
  top: number;
  bottom: number;
}

export interface PaperCheck {
  kind: PaperKind;
  lines: CheckLine[];
  /** The paper's own total, what its rice lines add up to, and the other amounts (hauling, discount). */
  totalMinor: number | null;
  linesSumMinor: number | null;
  othersMinor: number;
  sumsMatch: boolean | null;
  /** The person must type the total sacks and the number of lines. */
  countNeeded: boolean;
  /** One-amount papers: the amount both readers read, null = type it. */
  amountMinor: number | null;
  twoReaders: boolean;
}

export interface CheckInput {
  kind: PaperKind;
  main: PaperAnswer;
  /** Null: the second reader did not answer. */
  second: SecondAnswer | null;
  products: readonly PaperProduct[];
  /** Short id → the app's product id. */
  productOf: (short: string) => string | null;
}

const minor = (pesos: number | null): number | null => (pesos === null ? null : Math.round(pesos * 100));
const close = (a: number, b: number): boolean => Math.abs(a - b) <= 1; // one centavo of rounding

/** The written quantity: the plain number, or the sum of the written parts ("10 + 10 + 5" → 25). The app adds, never the reader. */
export function quantityOf(q: number | null, parts: string): { value: number | null; summed: string | null } {
  const text = parts.trim();
  if (/^\d+(?:\.\d+)?(?:\s*\+\s*\d+(?:\.\d+)?)+$/.test(text)) {
    const value = Math.round(text.split("+").reduce((s, x) => s + Number(x), 0) * 1000) / 1000;
    // A plain number next to the parts must agree with them, else nobody knows which one is meant.
    if (q !== null && q !== value) return { value: null, summed: text };
    return { value, summed: `${text.replace(/\s*\+\s*/g, " + ")} = ${value}` };
  }
  return { value: q !== null && q >= 0 ? q : null, summed: null };
}

/** Lines the second reader's rows up with the first's, in order, by their names only (never by the numbers being compared). */
export function lineUp(main: readonly { page: number; text: string }[], second: readonly { page: number; text: string }[]): (number | null)[] {
  const m = main.length, k = second.length;
  const sameCount = m === k;
  const score = (i: number, j: number): number => {
    if (main[i]!.page !== second[j]!.page) return -1;
    const a = alike(main[i]!.text, second[j]!.text);
    return a >= 0.35 || (sameCount && i === j) ? a + 0.2 : -1;
  };
  const best: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(k + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) for (let j = k - 1; j >= 0; j--) {
    const s = score(i, j);
    best[i]![j] = Math.max(best[i + 1]![j]!, best[i]![j + 1]!, s >= 0 ? s + best[i + 1]![j + 1]! : 0);
  }
  const out: (number | null)[] = new Array<number | null>(m).fill(null);
  let i = 0, j = 0;
  while (i < m && j < k) {
    const s = score(i, j);
    if (s >= 0 && Math.abs(best[i]![j]! - (s + best[i + 1]![j + 1]!)) < 1e-9) { out[i] = j; i++; j++; }
    else if (best[i + 1]![j]! >= best[i]![j + 1]!) i++;
    else j++;
  }
  return out;
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** The rice of one line: the name proof, then the size. */
function riceOf(line: PaperLineAnswer, text: string, input: CheckInput): { product: PaperProduct | null; options: string[]; why: Why[] } {
  const byId = new Map(input.products.map((p) => [p.id, p]));
  const readerPick = input.productOf(line.product);
  const readerOptions = [readerPick, ...line.options.map((o) => input.productOf(o))].filter((x): x is string => !!x);
  const found = matchRice(text, input.products);
  if (found.how === "none") return { product: null, options: riceChoices(text, readerOptions, input.products), why: ["NAME"] };
  const written = kilosIn(line.size) ?? kilosIn(text);
  let hits = found.hits;
  if (written !== null) {
    const exact = hits.filter((p) => p.kg === written);
    // A size the app does not have: 50 kg sacks of a 25 kg rice are changed, with a question (packsOf).
    hits = exact.length ? exact : hits.filter((p) => p.kg !== null && Number.isInteger(written / p.kg) && p.kg >= 10);
    if (!hits.length) return { product: null, options: found.hits.map((p) => p.id), why: ["SIZE"] };
  } else if (line.unit === "kilo" && hits.some((p) => p.loose)) {
    hits = hits.filter((p) => p.loose);
  } else if (hits.length > 1 && hits.some((p) => !p.loose)) {
    hits = hits.filter((p) => !p.loose); // kilo rice is never delivered or listed as sacks
  }
  if (hits.length > 1) {
    const sameRice = new Set(hits.map((p) => bare(p.name))).size === 1 || new Set(hits.map((p) => bare(p.rice))).size === 1;
    return { product: null, options: hits.map((p) => p.id), why: [sameRice ? "SIZE" : "NAME"] };
  }
  const product = hits[0]!;
  // The words say one rice and the reader chose another: someone must look.
  if (readerPick && readerPick !== product.id && byId.get(readerPick)?.rice !== product.rice) return { product: null, options: [product.id, readerPick], why: ["NAME"] };
  return { product, options: [], why: [] };
}

/** The paper's number in the app's packs, with the change shown first ("10 sacks of 50 kg = 20 of 25kg"). */
export function packsOf(value: number, line: Pick<PaperLineAnswer, "unit" | "size" | "text">, p: PaperProduct): { packs: number | null; factor: number; shown: string | null } {
  if (p.loose) return { packs: value, factor: 1, shown: null };
  const whole = (n: number): number | null => (Number.isInteger(Math.round(n * 1000) / 1000) ? Math.round(n) : null);
  if (line.unit === "kilo" && p.kg) {
    const packs = whole(value / p.kg);
    return { packs, factor: 1 / p.kg, shown: packs === null ? null : `${value} kilos = ${plural(packs, "sack")} of ${p.kg} kg` };
  }
  const written = kilosIn(line.size) ?? kilosIn(line.text);
  if (written !== null && p.kg && written !== p.kg && Number.isInteger(written / p.kg)) {
    const factor = written / p.kg, packs = whole(value * factor);
    return { packs, factor, shown: packs === null ? null : `${plural(value, "sack")} of ${written} kg = ${packs} of ${p.kg} kg` };
  }
  return { packs: whole(value), factor: 1, shown: null };
}

export function checkPaper(input: CheckInput): PaperCheck {
  const { kind, main, second, products } = input;
  const selling = kind === "SLIP" || kind === "NOTEBOOK" || kind === "ORDER";
  const priced = PRICED_KINDS.includes(kind);
  const pair = lineUp(main.lines, second?.lines ?? []);
  const byId = new Map(products.map((p) => [p.id, p]));

  // One-amount papers (a payment, an expense): both readers must read the same amount, and any rows must add up to it.
  if (AMOUNT_KINDS.includes(kind)) {
    const total = minor(main.total);
    const rows = main.lines.filter((l) => !l.crossed && l.amount !== null);
    const sum = rows.length ? rows.reduce((s, l) => s + (l.what === "less" ? -Math.abs(l.amount!) : l.amount!), 0) : null;
    const sumsMatch = total === null || sum === null ? null : close(total, minor(sum)!);
    const agreed = total !== null && total > 0 && !!second && second.total !== null && close(minor(second.total)!, total) && sumsMatch !== false;
    return {
      kind, totalMinor: total, linesSumMinor: sum === null ? null : minor(sum), othersMinor: 0, sumsMatch, countNeeded: false, amountMinor: agreed ? total : null, twoReaders: !!second,
      lines: main.lines.map((l, i) => ({ ...plain(l, i), state: l.crossed ? "crossed" as const : "other" as const, what: "money" as const, amountMinor: minor(l.amount), priceMinor: minor(l.price) })),
    };
  }

  // ── first pass: the rice, the number and the row's own sum ──
  let above = "", aboveSize = "";
  const lines: CheckLine[] = main.lines.map((l, i) => {
    const base = plain(l, i);
    if (l.what !== "rice") return { ...base, state: l.crossed ? "crossed" : "other", amountMinor: minor(l.amount ?? l.price) };
    const ditto = isDitto(l.text);
    const text = ditto && above ? above : l.text;
    const line = ditto && aboveSize && !l.size ? { ...l, size: aboveSize } : l;
    if (!l.crossed) { above = text; aboveSize = line.size; }
    const rice = riceOf(line, text, input);
    const qty = quantityOf(l.quantity, l.quantity_text);
    const other = pair[i] === null || pair[i] === undefined ? null : second!.lines[pair[i]!]!;
    const otherQty = other ? quantityOf(other.quantity, other.quantity_text).value : null;
    const shownText = ditto && above ? `${l.text} (${text})` : l.text;
    if (l.crossed && (!second || other?.crossed !== false)) return { ...base, text: shownText, state: "crossed", productId: rice.product?.id ?? null, paper: qty.value, shown: qty.summed };

    // Nothing written in the count box: not counted, and the stock stays the same. Both readers must see it empty.
    if (kind === "COUNT" && qty.value === null && !qty.summed && second && other && otherQty === null) return { ...base, text: shownText, state: "blank", productId: rice.product?.id ?? null, options: rice.options };

    const why: Why[] = [...rice.why];
    if (qty.value === null) why.push("NO_NUMBER");
    if (!second) why.push("ONE_READER");
    else if (qty.value !== null && (!other || otherQty !== qty.value || other.crossed !== l.crossed)) why.push("READERS");
    if (second && other && !isDitto(other.text) && rice.product) {
      const theirs = matchRice(other.text, products);
      if (theirs.how !== "none" && !theirs.hits.some((p) => p.rice === rice.product!.rice)) why.push("NAME_OTHER");
    }

    const packs = qty.value !== null && rice.product ? packsOf(qty.value, line, rice.product) : { packs: qty.value, factor: 1, shown: null };
    if (qty.value !== null && packs.packs === null) why.push("NO_NUMBER");
    if (packs.shown) why.push("CONVERT");

    const amount = minor(l.amount), price = minor(l.price);
    let rowSum: number | null = amount;
    if (priced && qty.value !== null) {
      if (price !== null && amount !== null && !close(Math.round(price * qty.value), amount)) why.push("LINE_SUM");
      if (amount === null && price !== null) rowSum = Math.round(price * qty.value);
    }
    const unitPrice = price !== null ? price : amount !== null && qty.value ? Math.round(amount / qty.value) : null;
    const packPrice = unitPrice === null ? null : Math.round(unitPrice / packs.factor);
    if (priced && packPrice !== null && rice.product) {
      const usual = selling ? rice.product.priceMinor : rice.product.costMinor;
      if (!usual) why.push("NO_COST");
      else if (Math.abs(packPrice - usual) * 100 > usual * FAR_PERCENT) why.push("PRICE_FAR");
      // Only the row's amount is written: the number is proven when it gives exactly the app's own price.
      if (price === null && packPrice !== usual) why.push("COUNT");
    }
    if (!priced || (price === null && amount === null)) why.push("COUNT");
    return {
      ...base, text: shownText, state: "yellow", productId: rice.product?.id ?? null, options: rice.options, paper: packs.packs, shown: [qty.summed, packs.shown].filter(Boolean).join(", ") || null,
      factor: packs.factor, priceMinor: packPrice, amountMinor: rowSum, priceRead: price !== null, why,
    };
  });

  // A rice row only the second reader saw: added at the end, empty, for the person to look at.
  if (second) {
    const used = new Set(pair.filter((x): x is number => x !== null));
    second.lines.forEach((l, j) => {
      if (used.has(j) || l.crossed || !l.is_rice || (l.quantity === null && !l.quantity_text)) return;
      const rice = matchRice(l.text, products);
      lines.push({ ...plain(secondAsLine(l), lines.length), state: "yellow", options: rice.hits.length ? rice.hits.map((p) => p.id) : riceChoices(l.text, [], products), why: ["ADDED"] });
    });
  }

  // ── second pass: all lines against the paper's total ──
  const rice = lines.filter((l) => l.state === "yellow" && l.what === "rice");
  const totalMinor = minor(main.total);
  const everySum = priced && rice.length > 0 && rice.every((l) => l.amountMinor !== null);
  const linesSumMinor = everySum ? rice.reduce((s, l) => s + l.amountMinor!, 0) : null;
  const sumOf = (what: PaperLineAnswer["what"]) => lines.filter((l) => l.state === "other" && l.what === what).reduce((s, l) => s + Math.abs(l.amountMinor ?? 0), 0);
  const add = sumOf("add"), less = sumOf("less"), old = sumOf("old_balance");
  const sumsMatch = linesSumMinor === null || totalMinor === null ? null
    : [linesSumMinor, linesSumMinor + add, linesSumMinor + add - less, linesSumMinor - less, linesSumMinor + add - less + old, linesSumMinor + old].some((x) => close(x, totalMinor));
  for (const l of rice) {
    if (l.why.includes("ADDED")) continue;
    if (sumsMatch === false) l.why.push("TOTAL_SUM");
    if (sumsMatch === null && !l.why.includes("COUNT")) l.why.push("COUNT");
  }

  for (const l of rice) {
    l.why = [...new Set(l.why)];
    l.askNumber = l.why.some((w) => NUMBER_IN_DOUBT.includes(w));
    // A number in doubt never leaves the server, and neither does a hint of it.
    if (l.askNumber) { l.paper = null; l.shown = null; if (!l.priceRead) l.priceMinor = null; } // amount ÷ price would tell it
    if (l.why.length === 0) l.state = "green";
    if (l.productId && !byId.has(l.productId)) l.productId = null;
  }
  return {
    kind, lines, totalMinor, linesSumMinor, othersMinor: add - less, sumsMatch,
    countNeeded: rice.some((l) => l.why.includes("COUNT")), amountMinor: null, twoReaders: !!second,
  };
}

const plain = (l: PaperLineAnswer, i: number): CheckLine => ({
  i, page: l.page, text: l.text, state: "yellow", what: l.what, side: l.side, productId: null, options: [], paper: null, askNumber: false, shown: null, factor: 1,
  priceMinor: null, amountMinor: null, priceRead: false, why: [], customer: l.customer, pay: l.pay, top: l.top, bottom: Math.max(l.bottom, l.top),
});
const secondAsLine = (l: SecondLineAnswer): PaperLineAnswer => ({
  page: l.page, text: l.text, what: "rice", product: "", options: [], quantity: null, quantity_text: "", unit: "none", size: "", price: null, amount: null, crossed: false, side: "none", customer: "", pay: "none", top: 0, bottom: 0,
});

/** Lines worth a closer look: the number is in doubt and the reader said where the row is. At most 6, to keep the cost small. */
export function linesToZoom(check: PaperCheck, max = 6): number[] {
  return check.lines.filter((l) => l.state === "yellow" && l.askNumber && l.bottom - l.top > 0.3 && !l.why.includes("ONE_READER") && !l.why.includes("ADDED")).slice(0, max).map((l) => l.i);
}

/**
 * The closer look replaces both readers' numbers for those lines, and every proof runs again from the start. The
 * readers were asked without being told which number was expected, so agreeing now is still a real agreement.
 */
export function withZoom(main: PaperAnswer, second: SecondAnswer, asked: readonly number[], a: ZoomAnswer, b: ZoomAnswer): { main: PaperAnswer; second: SecondAnswer } {
  const pair = lineUp(main.lines, second.lines);
  const lines = main.lines.map((l) => ({ ...l }));
  const others = second.lines.map((l) => ({ ...l }));
  asked.forEach((i, at) => {
    const one = a.strips.find((s) => s.strip === at + 1), two = b.strips.find((s) => s.strip === at + 1);
    const line = lines[i];
    if (!line || !one || !two) return;
    line.quantity = one.quantity; line.quantity_text = one.quantity_text;
    if (one.price !== null) line.price = one.price;
    if (one.amount !== null) line.amount = one.amount;
    const j = pair[i];
    if (j !== null && j !== undefined) { others[j]!.quantity = two.quantity; others[j]!.quantity_text = two.quantity_text; }
    else others.splice(Math.min(i, others.length), 0, { page: line.page, text: line.text, quantity: two.quantity, quantity_text: two.quantity_text, crossed: line.crossed, is_rice: true });
  });
  return { main: { ...main, lines }, second: { ...second, lines: others } };
}

// ───────────────────────── what the person kept ─────────────────────────

export interface KeptLine {
  /** The line on the paper; null for a line the person added. */
  i: number | null;
  productId: string | null;
  /** What the paper says, and what really came or was counted (the app's packs; kilos for kilo rice). */
  paper: number | null;
  got: number | null;
  /** Left out on purpose. */
  skip: boolean;
  /** The person tapped "This is right" on a line that needed it. */
  ok: boolean;
  priceMinor: number | null;
  side: "in" | "out" | null;
  /** Sales papers: which sale of the page the line belongs to. */
  sale: number;
}
export interface SettledLine extends KeptLine { productId: string; paper: number; got: number }
export interface Settled { lines: SettledLine[]; different: boolean; wrongGreen: number; errors: string[] }

/**
 * Is the paper ready to save? Every written rice line must be answered: green as read, or settled by the person. In
 * Practice every line needs the person's tap, the green ones too.
 */
export function settle(check: PaperCheck | null, kept: readonly KeptLine[], opts: { practice: boolean; typedPacks: number | null; typedLines: number | null; name: (productId: string) => string; loose: (productId: string) => boolean }): Settled {
  const errors: string[] = [];
  const asked = (check?.lines ?? []).filter((l) => (l.state === "green" || l.state === "yellow") && l.what === "rice");
  const byLine = new Map(kept.filter((k) => k.i !== null).map((k) => [k.i!, k]));
  const lines: SettledLine[] = [];
  let different = false, wrongGreen = 0;
  const whole = (n: number | null, id: string): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 100_000 && (opts.loose(id) || Number.isInteger(n));

  for (const l of asked) {
    const k = byLine.get(l.i);
    const at = `Line ${l.i + 1} (${l.text || "no name"})`;
    if (!k) { errors.push(`${at} is not answered yet.`); continue; }
    if (k.skip) { different = true; if (l.state === "green") wrongGreen++; continue; }
    if (!k.productId) { errors.push(`${at}: choose the rice.`); continue; }
    if (!whole(k.paper, k.productId)) { errors.push(`${at}: type the number on the paper.`); continue; }
    if (!whole(k.got, k.productId)) { errors.push(`${at}: type how many you got.`); continue; }
    const changed = k.productId !== l.productId || k.paper !== l.paper;
    if (l.state === "green") {
      if (changed) wrongGreen++;
      if (opts.practice && !k.ok) errors.push(`${at}: tap "This is right". This store is in Practice.`);
    } else {
      // Only the typed totals were missing: they settle the line when they match (below). Anything else needs a tap.
      const onlyCount = l.why.length === 1 && l.why[0] === "COUNT";
      if (!k.ok && (!onlyCount || opts.practice)) errors.push(`${at}: check it and tap "This is right".`);
    }
    if (k.got !== k.paper) different = true;
    lines.push({ ...k, productId: k.productId, paper: k.paper, got: k.got });
  }
  // Lines the person added (a row nobody read, or a paper the readers could not read at all).
  for (const k of kept.filter((x) => x.i === null && !x.skip)) {
    if (!k.productId) { errors.push("Choose the rice for the line you added."); continue; }
    if (!whole(k.paper, k.productId) || !whole(k.got, k.productId)) { errors.push(`${opts.name(k.productId)}: type the number.`); continue; }
    if (k.got !== k.paper) different = true;
    lines.push({ ...k, productId: k.productId, paper: k.paper, got: k.got });
  }
  // No prices to check the numbers with: the typed totals are the proof, unless every such line was tapped one by one.
  if (check?.countNeeded && !errors.length) {
    const open = asked.filter((l) => l.why.includes("COUNT") && !byLine.get(l.i)?.skip && !byLine.get(l.i)?.ok);
    if (open.length) {
      const packs = Math.round(lines.reduce((s, l) => s + l.paper, 0) * 1000) / 1000;
      if (opts.typedPacks === null || opts.typedLines === null) errors.push("Type all the numbers on the paper added up, and how many lines have a number.");
      else if (opts.typedPacks !== packs || opts.typedLines !== lines.length) errors.push("The two totals you typed do not match the lines here. Check each line beside the photo.");
    }
  }
  if (!lines.length && !errors.length) errors.push("There is no rice line to save.");
  return { lines, different, wrongGreen, errors };
}
