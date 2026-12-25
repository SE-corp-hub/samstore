// Voice ordering, Phase 0: Claude reads the words heard and answers in the exact cart shape (voice-answer.ts).
//
// Two readers, as the plan says: Claude Haiku 5.5 (fast, cheap: the one that stays) and Claude Sonnet 5.5 (stronger:
// the "learning" reader and the backup). The key lives only on the server (ANTHROPIC_API_KEY on Render), never on the
// tablet. Nothing here changes a cart: the answer is shown on a card and checked by our own code first.
//
// The rules and the store's catalog go first in every request and are cached by Claude (two cache points), so a
// sentence costs about the sentence itself plus a few hundred answer tokens.

import Anthropic from "@anthropic-ai/sdk";
import { betaJSONSchemaOutputFormat } from "@anthropic-ai/sdk/helpers/beta/json-schema";
import { ANSWER_SCHEMA, type VoiceAnswer, type VoiceInput } from "./voice-answer.js";
import { VOICE_RULES } from "./voice-rules.js";
import { STOCK_SCHEMA, type StockAnswer, type StockInput } from "./voice-stock-answer.js";
import { STOCK_RULES } from "./voice-stock-rules.js";

export type ReaderKind = "fast" | "strong";
type Effort = "low" | "medium" | "high";

/** What a reader reads by: the rules and the exact answer shape. The selling screens and the stock screens have their own. */
export interface VoiceBook { rules: string; schema: typeof ANSWER_SCHEMA | typeof STOCK_SCHEMA }
export const SELLING_BOOK: VoiceBook = { rules: VOICE_RULES, schema: ANSWER_SCHEMA };
export const STOCK_BOOK: VoiceBook = { rules: STOCK_RULES, schema: STOCK_SCHEMA };

export interface ReadResult<A = VoiceAnswer> {
  reader: ReaderKind;
  model: string;
  ms: number;
  answer: A | null;
  /** Plain words for the owner when there is no answer ("No Claude key on the server", "Claude is busy"). */
  error: string | null;
  usage?: { input: number; output: number; cacheRead: number; cacheWrite: number };
}

const effortOf = (v: string | undefined): Effort => (v === "low" || v === "high" ? v : "medium");

/** Which model and effort each reader uses (env can change them without a code change). */
export function readerModel(kind: ReaderKind, env: NodeJS.ProcessEnv = process.env): { model: string; effort: Effort } {
  return kind === "fast"
    ? { model: env.VOICE_FAST_MODEL?.trim() || "claude-haiku-5-5", effort: effortOf(env.VOICE_FAST_EFFORT) }
    : { model: env.VOICE_STRONG_MODEL?.trim() || "claude-sonnet-5-5", effort: effortOf(env.VOICE_STRONG_EFFORT) };
}

export const readerReady = (env: NodeJS.ProcessEnv = process.env): boolean => !!env.ANTHROPIC_API_KEY?.trim();

/** The two system blocks: the rules (cached on their own, they rarely change) and the catalog (cached too). */
export function systemBlocks(catalog: unknown, examples?: string, rules: string = VOICE_RULES) {
  return [
    { type: "text" as const, text: rules, cache_control: { type: "ephemeral" as const } },
    { type: "text" as const, text: `## Catalog\n\`\`\`json\n${JSON.stringify(catalog)}\n\`\`\``, cache_control: { type: "ephemeral" as const } },
    // Real sentences of this store and what the seller kept (changes once a day at most, so it is cached too).
    ...(examples ? [{ type: "text" as const, text: examples, cache_control: { type: "ephemeral" as const } }] : []),
  ];
}

let client: Anthropic | null = null;
let clientForTests: Pick<Anthropic, "beta"> | null = null;
/** Tests (and only tests) swap the Claude client. */
export function setClaudeForTests(c: Pick<Anthropic, "beta"> | null): void {
  clientForTests = c;
}
function claude(): Pick<Anthropic, "beta"> {
  if (clientForTests) return clientForTests;
  // timeout in ms; the SDK retries once by itself on 429/5xx/connection errors.
  if (!client) client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY?.trim(), timeout: 20_000, maxRetries: 1 });
  return client;
}

/** Too many requests in a minute (or the account's limit): waiting helps, so the test list waits and tries again. */
export const CLAUDE_BUSY = "Claude is busy (too many requests in a minute, or the account's limit). Try again in a minute.";

/** Plain words for an error, never the key or the raw body. */
export function claudeErrorWords(e: unknown): string {
  if (e instanceof Anthropic.AuthenticationError) return "Claude did not accept the key on the server. Check ANTHROPIC_API_KEY on Render.";
  if (e instanceof Anthropic.PermissionDeniedError) return "The Claude key may not use this model.";
  if (e instanceof Anthropic.NotFoundError) return "Claude does not know this model name. Check VOICE_FAST_MODEL / VOICE_STRONG_MODEL.";
  if (e instanceof Anthropic.RateLimitError) return CLAUDE_BUSY;
  // No money left on the Claude account comes back as a refused request, not as "busy".
  if (e instanceof Anthropic.BadRequestError && /credit balance/i.test(e.message)) return "The money on the Claude account ran out. Add credits on platform.claude.com (Billing).";
  if (e instanceof Anthropic.BadRequestError) return `Claude refused the request: ${e.message.slice(0, 160)}`;
  if (e instanceof Anthropic.APIConnectionTimeoutError) return "Claude took too long (over 20 seconds).";
  if (e instanceof Anthropic.APIConnectionError) return "Could not reach Claude. Check the server's internet.";
  if (e instanceof Anthropic.APIError) return `Claude error ${e.status ?? ""}`.trim();
  return "Claude could not read it.";
}

/** One sentence through one reader. Never throws: a problem comes back in `error`. */
export const readSentence = (kind: ReaderKind, catalog: unknown, input: VoiceInput, env: NodeJS.ProcessEnv = process.env, examples?: string): Promise<ReadResult> =>
  readBy<VoiceAnswer>(SELLING_BOOK, kind, catalog, input, env, examples);

/** The same for a sentence said on a stock screen, by the stock rules. */
export const readStockSentence = (kind: ReaderKind, catalog: unknown, input: StockInput, env: NodeJS.ProcessEnv = process.env, examples?: string): Promise<ReadResult<StockAnswer>> =>
  readBy<StockAnswer>(STOCK_BOOK, kind, catalog, input, env, examples);

async function readBy<A>(book: VoiceBook, kind: ReaderKind, catalog: unknown, input: VoiceInput | StockInput, env: NodeJS.ProcessEnv, examples?: string): Promise<ReadResult<A>> {
  const { model, effort } = readerModel(kind, env);
  const started = Date.now();
  if (!clientForTests && !readerReady(env)) return { reader: kind, model, ms: 0, answer: null, error: "No Claude key on the server yet (ANTHROPIC_API_KEY)." };
  try {
    const res = await claude().beta.messages.parse({
      model,
      max_tokens: 4000,
      system: systemBlocks(catalog, examples, book.rules),
      messages: [{ role: "user", content: JSON.stringify(input) }],
      output_config: { effort, format: betaJSONSchemaOutputFormat(book.schema) },
      // Sonnet 5.5: if it declines a sentence for safety reasons, the API answers with the next model instead
      // (server-side fallback). Haiku has no such fallback; a decline shows "could not read" and the seller taps.
      ...(kind === "strong" ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
    });
    const ms = Date.now() - started;
    const usage = {
      input: res.usage.input_tokens ?? 0,
      output: res.usage.output_tokens ?? 0,
      cacheRead: res.usage.cache_read_input_tokens ?? 0,
      cacheWrite: res.usage.cache_creation_input_tokens ?? 0,
    };
    if (res.stop_reason === "refusal") return { reader: kind, model, ms, answer: null, error: "Claude declined this sentence.", usage };
    if (res.stop_reason === "max_tokens") return { reader: kind, model, ms, answer: null, error: "Claude's answer was cut off.", usage };
    const answer = res.parsed_output as A | null;
    if (!answer) return { reader: kind, model, ms, answer: null, error: "Claude's answer could not be read.", usage };
    return { reader: kind, model, ms, answer, error: null, usage };
  } catch (e) {
    return { reader: kind, model, ms: Date.now() - started, answer: null, error: claudeErrorWords(e) };
  }
}
