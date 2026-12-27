// Photo of paper: the exact shape each reader answers in.
//
// The first reader copies the whole paper. The second reader is from another company, never sees the first answer, and
// copies names and quantities only. Neither does any arithmetic: the app does the sums (paper-check.ts).
// A missing word is "" and a missing number is null, so the shape stays inside what Claude's structured outputs allow.

import { PAPER_KINDS, type PaperKind } from "./paper-kinds.js";

const str = { type: "string" } as const;
const numOrNull = { type: ["number", "null"] } as const;
const oneOf = (values: readonly string[]) => ({ type: "string", enum: [...values] }) as const;

export const PAGE_WHAT = ["paper", "price_list", "chat", "rice_photo", "app_receipt", "two_papers", "not_paper"] as const;
export const LINE_WHAT = ["rice", "add", "less", "old_balance", "money"] as const;
export const UNITS = ["none", "sack", "pack", "kilo"] as const;
export const SIDES = ["none", "in", "out"] as const;
export const PAYS = ["none", "cash", "gcash", "maya", "bank", "check", "credit"] as const;
export const DAMAGE_WHY = ["none", "TAPON", "BASA", "BUKBOK", "SAMPLE", "BIGAY", "IBA"] as const;

export type PaperPay = (typeof PAYS)[number];

export interface PaperLineAnswer {
  page: number;
  /** The words of the line exactly as written, without the numbers. */
  text: string;
  what: (typeof LINE_WHAT)[number];
  /** The rice as a short id of the list (P1), "" when not sure. */
  product: string;
  options: string[];
  /** The number exactly as written; null when it is a sum, a tally or not readable. */
  quantity: number | null;
  /** "10 + 10 + 5" when a sum or tally marks are written. */
  quantity_text: string;
  unit: (typeof UNITS)[number];
  /** The size as written ("25kg", "50 kilos"), "" when none is written. */
  size: string;
  price: number | null;
  amount: number | null;
  crossed: boolean;
  side: (typeof SIDES)[number];
  customer: string;
  pay: PaperPay;
  /** Where the line is on its page, 0 (top) to 100 (bottom). */
  top: number;
  bottom: number;
}

export interface PaperAnswer {
  page: (typeof PAGE_WHAT)[number];
  kind: PaperKind | "UNKNOWN";
  store: string;
  to_store: string;
  party: string;
  paper_no: string;
  date_written: string;
  date: string;
  time: string;
  /** A number of this app written or printed on the paper (IN-000123), "" when none. */
  app_number: string;
  reference: string;
  pay: PaperPay;
  why: (typeof DAMAGE_WHY)[number];
  note: string;
  total: number | null;
  lines: PaperLineAnswer[];
}

const LINE_PROPS = {
  page: { type: "integer" },
  text: str,
  what: oneOf(LINE_WHAT),
  product: str,
  options: { type: "array", items: str },
  quantity: numOrNull,
  quantity_text: str,
  unit: oneOf(UNITS),
  size: str,
  price: numOrNull,
  amount: numOrNull,
  crossed: { type: "boolean" },
  side: oneOf(SIDES),
  customer: str,
  pay: oneOf(PAYS),
  top: { type: "number" },
  bottom: { type: "number" },
} as const;

const PAPER_PROPS = {
  page: oneOf(PAGE_WHAT),
  kind: oneOf([...PAPER_KINDS, "UNKNOWN"]),
  store: str,
  to_store: str,
  party: str,
  paper_no: str,
  date_written: str,
  date: str,
  time: str,
  app_number: str,
  reference: str,
  pay: oneOf(PAYS),
  why: oneOf(DAMAGE_WHY),
  note: str,
  total: numOrNull,
  lines: { type: "array", items: { type: "object", additionalProperties: false, required: Object.keys(LINE_PROPS), properties: LINE_PROPS } },
} as const;

export const PAPER_SCHEMA = { type: "object", additionalProperties: false, required: Object.keys(PAPER_PROPS), properties: PAPER_PROPS } as const;

/** The second reader: names and quantities, and the one amount of a payment or an expense. */
export interface SecondLineAnswer { page: number; text: string; quantity: number | null; quantity_text: string; crossed: boolean; is_rice: boolean }
export interface SecondAnswer { total: number | null; lines: SecondLineAnswer[] }

const SECOND_LINE = { page: { type: "integer" }, text: str, quantity: numOrNull, quantity_text: str, crossed: { type: "boolean" }, is_rice: { type: "boolean" } } as const;
export const SECOND_SCHEMA = {
  type: "object", additionalProperties: false, required: ["total", "lines"],
  properties: { total: numOrNull, lines: { type: "array", items: { type: "object", additionalProperties: false, required: Object.keys(SECOND_LINE), properties: SECOND_LINE } } },
} as const;

/** One cut-out line asked again, closer. */
export interface ZoomAnswer { strips: { strip: number; quantity: number | null; quantity_text: string; price: number | null; amount: number | null }[] }
const STRIP = { strip: { type: "integer" }, quantity: numOrNull, quantity_text: str, price: numOrNull, amount: numOrNull } as const;
export const ZOOM_SCHEMA = {
  type: "object", additionalProperties: false, required: ["strips"],
  properties: { strips: { type: "array", items: { type: "object", additionalProperties: false, required: Object.keys(STRIP), properties: STRIP } } },
} as const;

// ───────────────────────── reading an answer safely ─────────────────────────

const s = (v: unknown, max = 200): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const n = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && Math.abs(v) < 1e9 ? v : null);
const pick = <T extends string>(v: unknown, of: readonly T[], or: T): T => ((of as readonly unknown[]).includes(v) ? (v as T) : or);
const pct = (v: unknown): number => Math.min(100, Math.max(0, n(v) ?? 0));
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === "object").slice(0, 120) : []);

/** The first reader's answer, checked field by field. A field of the wrong shape becomes "nothing read", never an error. */
export function paperAnswerFrom(v: unknown): PaperAnswer | null {
  if (!v || typeof v !== "object") return null;
  const a = v as Record<string, unknown>;
  return {
    page: pick(a.page, PAGE_WHAT, "paper"),
    kind: pick(a.kind, [...PAPER_KINDS, "UNKNOWN"] as const, "UNKNOWN"),
    store: s(a.store, 12), to_store: s(a.to_store, 12), party: s(a.party, 80), paper_no: s(a.paper_no, 40),
    date_written: s(a.date_written, 40), date: /^\d{4}-\d{2}-\d{2}$/.test(s(a.date, 10)) ? s(a.date, 10) : "", time: /^\d{1,2}:\d{2}$/.test(s(a.time, 5)) ? s(a.time, 5) : "",
    app_number: s(a.app_number, 20).toUpperCase(), reference: s(a.reference, 60), pay: pick(a.pay, PAYS, "none"), why: pick(a.why, DAMAGE_WHY, "none"), note: s(a.note, 200),
    total: n(a.total),
    lines: list(a.lines).map((l) => ({
      page: Math.max(1, Math.round(n(l.page) ?? 1)), text: s(l.text, 120), what: pick(l.what, LINE_WHAT, "rice"), product: s(l.product, 12),
      options: Array.isArray(l.options) ? l.options.map((o) => s(o, 12)).filter(Boolean).slice(0, 12) : [],
      quantity: n(l.quantity), quantity_text: s(l.quantity_text, 80), unit: pick(l.unit, UNITS, "none"), size: s(l.size, 20), price: n(l.price), amount: n(l.amount),
      crossed: l.crossed === true, side: pick(l.side, SIDES, "none"), customer: s(l.customer, 80), pay: pick(l.pay, PAYS, "none"), top: pct(l.top), bottom: pct(l.bottom),
    })),
  };
}

export function secondAnswerFrom(v: unknown): SecondAnswer | null {
  if (!v || typeof v !== "object") return null;
  const a = v as Record<string, unknown>;
  if (!Array.isArray(a.lines)) return null;
  return {
    total: n(a.total),
    lines: list(a.lines).map((l) => ({ page: Math.max(1, Math.round(n(l.page) ?? 1)), text: s(l.text, 120), quantity: n(l.quantity), quantity_text: s(l.quantity_text, 80), crossed: l.crossed === true, is_rice: l.is_rice !== false })),
  };
}

export function zoomAnswerFrom(v: unknown): ZoomAnswer | null {
  if (!v || typeof v !== "object" || !Array.isArray((v as Record<string, unknown>).strips)) return null;
  return { strips: list((v as Record<string, unknown>).strips).map((x) => ({ strip: Math.round(n(x.strip) ?? 0), quantity: n(x.quantity), quantity_text: s(x.quantity_text, 80), price: n(x.price), amount: n(x.amount) })) };
}
