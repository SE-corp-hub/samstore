// Voice ordering: is Claude's answer to a test sentence right? The same checks as the plan's grade.py, so the
// results here and in the plan doc mean the same thing (the "Test list: 257 of 257 right" goal in When to switch).

import type { VoiceAnswer } from "./voice-answer.js";

export interface ExpectedAction {
  op: string;
  product_id?: string;
  options?: string[];
  qty?: number | null;
  price?: number | null;
  line_id?: string | null;
  store_id?: string | null;
  to_store_id?: string | null;
  source_store_id?: string | null;
  reason?: string | null;
  peso_amount?: number | null;
}

export interface Expected {
  intent: string;
  customer?: { match: string; customer_id?: string; options?: string[]; new_name?: string; town?: string; phone?: string } | null;
  actions: ExpectedAction[];
  not_allowed?: string | boolean | null;
  allow_null_actions?: boolean;
}

export interface Scenario {
  id: string;
  group: string;
  screen: "pos" | "products" | "inventory";
  store: string;
  cart: { customer_id: string | null; new_customer_name?: string | null; focus_line_id?: string | null; lines: { line_id: string; product_id: string; qty: number; source_store_id?: string | null }[] };
  transcript: string;
  previous?: string;
  expected: Expected;
}

const FIELDS = ["qty", "price", "line_id", "store_id", "to_store_id", "source_store_id", "reason", "peso_amount"] as const;

function actionOk(e: ExpectedAction, a: Record<string, unknown>): boolean {
  if (a.op !== e.op) return false;
  if (e.product_id !== undefined) {
    if (a.product_id !== e.product_id) return false;
  } else if (e.options !== undefined) {
    if (a.product_id !== null && a.product_id !== undefined && a.product_id !== "") return false;
    const got = new Set((a.options as string[] | undefined) ?? []);
    if (!e.options.every((o) => got.has(o))) return false;
  }
  for (const k of FIELDS) {
    const want = e[k];
    if (want === undefined || want === null) continue;
    const v = a[k];
    if (k === "qty" || k === "price" || k === "peso_amount") {
      const n = Number(v);
      if (v === null || v === undefined || !Number.isFinite(n) || Math.abs(n - Number(want)) > 1e-6) return false;
    } else if (v !== want) return false;
  }
  return true;
}

/** Why the answer is wrong (empty = right). */
export function gradeAnswer(expected: Expected, answer: VoiceAnswer | null): string[] {
  const why: string[] = [];
  if (!answer) return ["no answer"];
  if (answer.intent !== expected.intent) why.push(`intent ${answer.intent} should be ${expected.intent}`);
  const ec = expected.customer ?? null;
  const ac = answer.customer;
  if (!ec) {
    if (ac && ac.match) why.push(`customer should be none, got ${ac.match} ${ac.customer_id ?? ac.new_name ?? ""}`.trim());
  } else {
    if (!ac || ac.match !== ec.match) why.push(`customer ${ac?.match ?? "none"} should be ${ec.match}`);
    else if (ec.match === "found" && ac.customer_id !== ec.customer_id) why.push(`customer ${ac.customer_id} should be ${ec.customer_id}`);
    else if (ec.match === "choose" && !(ec.options ?? []).every((o) => ac.options.includes(o))) why.push(`customer options ${ac.options.join(",")} miss ${(ec.options ?? []).join(",")}`);
    if (ac) {
      for (const k of ["new_name", "town"] as const) {
        const want = ec[k];
        if (want && (ac[k] ?? "").trim().toLowerCase() !== want.toLowerCase()) why.push(`customer ${k} ${ac[k] ?? "none"} should be ${want}`);
      }
      if (ec.phone && (ac.phone ?? "").replace(/\D/g, "") !== ec.phone) why.push(`phone ${ac.phone ?? "none"} should be ${ec.phone}`);
    }
  }
  let acts = [...answer.actions] as unknown as Record<string, unknown>[];
  if (expected.allow_null_actions) acts = acts.filter((z) => z.line_id || z.product_id);
  const used = new Set<number>();
  for (const ea of expected.actions) {
    const hit = acts.findIndex((z, j) => !used.has(j) && actionOk(ea, z));
    if (hit < 0) why.push(`missing ${ea.op} ${ea.product_id ?? (ea.options ?? []).join("/")} ${ea.qty ?? ""}`.trim());
    else used.add(hit);
  }
  const extra = acts.filter((_, j) => !used.has(j));
  if (extra.length) why.push(`extra ${extra.map((z) => `${z.op} ${z.product_id ?? z.line_id ?? ""}`.trim()).join(", ")}`);
  if (!!expected.not_allowed !== !!answer.not_allowed) why.push(`not_allowed ${answer.not_allowed ?? "none"}`);
  return why;
}
