// Stock voice (2026-12-25): the exact shape of Claude's answer for one sentence on a stock screen. It is separate from
// the selling screens' shape (voice-answer.ts), so the POS rules, their 257 test sentences and Claude's saved copy of
// them do not change when the stock rules do.
//
// Claude's structured outputs allow 16 fields that may be null in one shape; this one uses 11. A choice that may be
// missing says "none" instead of null.

const nullable = (schema: Record<string, unknown>) => ({ anyOf: [schema, { type: "null" }] });
const str = { type: "string" } as const;
const num = { type: "number" } as const;
const strList = { type: "array", items: { type: "string" } } as const;

/** The stock screen the words were said on. */
export const STOCK_FORMS = ["home", "stockin", "counthome", "count", "countcheck", "move", "resack", "writeoff"] as const;
export type StockForm = (typeof STOCK_FORMS)[number];

export const STOCK_INTENTS = ["stock_in", "count", "move", "resack", "write_off", "question", "cancel", "not_allowed", "unclear"] as const;
export const STOCK_OPS = [
  "stock_in", "set_cost", "count", "count_add", "move", "resack_in", "resack_out", "write_off", "set_reason", "reason_all_short",
  "remove", "clear", "undo", "ask_stock", "ask_low",
] as const;
export type StockOp = (typeof STOCK_OPS)[number];

/** Why rice is written off (the Write-off buttons), then why a count is short or over (Check the count). */
export const WRITE_OFF_WHY = ["TAPON", "BASA", "BUKBOK", "SAMPLE", "BIGAY", "IBA"] as const;
export const COUNT_WHY = ["UNRINGED", "OPENED_SACK", "SPILLED", "WET", "WEEVILS", "GIVEN", "MOVED_OUT", "STOCKIN_MISSING", "RETURN_MISSING", "MOVED_IN", "MISCOUNT", "SCALE", "UNKNOWN"] as const;
export type StockWhy = (typeof WRITE_OFF_WHY)[number] | (typeof COUNT_WHY)[number];

export const COUNT_STARTS = ["all", "kind", "stale", "suggested", "best_sellers", "pick"] as const;
export type CountStart = (typeof COUNT_STARTS)[number];

export const STOCK_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["intent", "actions", "supplier", "order_id", "porter_id", "porter_options", "note", "count_start", "count_kind", "count_days", "size_first", "ignored", "not_allowed"],
  properties: {
    intent: { type: "string", enum: [...STOCK_INTENTS] },
    actions: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["op", "heard", "product_id", "options", "qty", "price", "why", "store_id", "to_store_id"],
        properties: {
          op: { type: "string", enum: [...STOCK_OPS] },
          heard: str,
          product_id: nullable(str),
          options: strList,
          qty: nullable(num),
          price: nullable(num),
          why: { type: "string", enum: ["none", ...WRITE_OFF_WHY, ...COUNT_WHY] },
          store_id: nullable(str),
          to_store_id: nullable(str),
        },
      },
    },
    supplier: nullable(str),
    order_id: nullable(str),
    porter_id: nullable(str),
    porter_options: strList,
    note: nullable(str),
    count_start: { type: "string", enum: ["none", ...COUNT_STARTS] },
    count_kind: nullable(str),
    count_days: nullable(num),
    size_first: { type: "string", enum: ["none", "sack", "pack"] },
    ignored: strList,
    not_allowed: { type: "string" },
  },
} as const;

export interface StockAction {
  op: StockOp;
  heard: string;
  product_id: string | null;
  options: string[];
  qty: number | null;
  price: number | null;
  why: StockWhy | "none";
  store_id: string | null;
  to_store_id: string | null;
}

export interface StockAnswer {
  intent: (typeof STOCK_INTENTS)[number];
  actions: StockAction[];
  supplier: string | null;
  order_id: string | null;
  porter_id: string | null;
  porter_options: string[];
  note: string | null;
  count_start: CountStart | "none";
  count_kind: string | null;
  count_days: number | null;
  size_first: "none" | "sack" | "pack";
  ignored: string[];
  /** Empty = nothing refused. */
  not_allowed: string;
}

/** One line already on the form. `part` only on Resack: going in or coming out. */
export interface StockLine { product_id: string; qty: number | null; part?: "in" | "out" }

/** What goes to Claude with a sentence said on a stock screen. */
export interface StockInput {
  form: StockForm;
  store: string;
  lines: StockLine[];
  /** The rice last said or changed, for "dagdag dalawa" with no rice named. */
  focus_product_id: string | null;
  previous: string;
  transcript: string;
}
