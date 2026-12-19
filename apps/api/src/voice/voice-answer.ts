// Voice ordering, Phase 0: the exact shape of Claude's answer for one spoken sentence (rules v7.2,
// "Answer: JSON only, this exact shape"). Claude's structured outputs hold the answer to this schema, so a
// reply can never come back in another shape; our own code still checks every id against the catalog.

const nullable = (schema: Record<string, unknown>) => ({ anyOf: [schema, { type: "null" }] });
const str = { type: "string" } as const;
const num = { type: "number" } as const;
const strList = { type: "array", items: { type: "string" } } as const;

export const INTENTS = ["sale", "cart_edit", "price_change", "cost_change", "stock_in", "count", "move", "question", "cancel", "not_allowed", "unclear"] as const;
export const OPS = [
  "add", "set_qty", "change_qty", "remove", "change_size", "set_price", "set_cost", "stock_in", "count", "move",
  "ask_stock", "ask_price", "ask_low", "set_source", "set_selling_store", "clear_cart", "undo", "go_check", "ask_total",
] as const;
export const MATCHES = ["found", "choose", "new", "walk_in"] as const;
export const REASONS = ["Discount", "Regular customer", "Quota promo", "Other"] as const;

/** JSON Schema for Claude's structured output (every object closed, every field present, "null" when not said). */
export const ANSWER_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["intent", "customer", "actions", "ignored", "not_allowed"],
  properties: {
    intent: { type: "string", enum: [...INTENTS] },
    customer: nullable({
      type: "object",
      additionalProperties: false,
      required: ["heard", "match", "customer_id", "options", "new_name", "town", "phone"],
      properties: {
        heard: str,
        match: { type: "string", enum: [...MATCHES] },
        customer_id: nullable(str),
        options: strList,
        new_name: nullable(str),
        town: nullable({ type: "string", enum: ["Lipa", "Bauan"] }),
        phone: nullable(str),
      },
    }),
    actions: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["op", "heard", "product_id", "options", "line_id", "qty", "price", "reason", "peso_amount", "store_id", "to_store_id", "source_store_id"],
        properties: {
          op: { type: "string", enum: [...OPS] },
          heard: str,
          product_id: nullable(str),
          options: strList,
          line_id: nullable(str),
          qty: nullable(num),
          price: nullable(num),
          reason: nullable({ type: "string", enum: [...REASONS] }),
          peso_amount: nullable(num),
          store_id: nullable(str),
          to_store_id: nullable(str),
          source_store_id: nullable(str),
        },
      },
    },
    ignored: strList,
    not_allowed: nullable(str),
  },
} as const;

export interface VoiceCustomer {
  heard: string;
  match: (typeof MATCHES)[number];
  customer_id: string | null;
  options: string[];
  new_name: string | null;
  town: "Lipa" | "Bauan" | null;
  phone: string | null;
}

export interface VoiceAction {
  op: (typeof OPS)[number];
  heard: string;
  product_id: string | null;
  options: string[];
  line_id: string | null;
  qty: number | null;
  price: number | null;
  reason: (typeof REASONS)[number] | null;
  peso_amount: number | null;
  store_id: string | null;
  to_store_id: string | null;
  source_store_id: string | null;
}

export interface VoiceAnswer {
  intent: (typeof INTENTS)[number];
  customer: VoiceCustomer | null;
  actions: VoiceAction[];
  ignored: string[];
  not_allowed: string | null;
}

/** What goes to Claude with the sentence (rules: "You receive"). */
export interface VoiceInput {
  screen: "pos" | "products" | "inventory";
  store: string;
  cart: { customer_id: string | null; new_customer_name?: string | null; focus_line_id?: string | null; lines: { line_id: string; product_id: string; qty: number; source_store_id?: string | null }[] };
  previous: string;
  transcript: string;
}
