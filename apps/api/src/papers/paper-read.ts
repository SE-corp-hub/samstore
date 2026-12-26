// Photo of paper: asking the readers. The first reader is one of Claude's (it copies the whole paper), the second is
// Google's (names and quantities only). They are asked at the same time and never see each other's answer.
//
// The keys live only on the server (ANTHROPIC_API_KEY and GEMINI_API_KEY, already there for voice). A photo of a page
// takes 10 to 20 seconds, so this has its own Claude client with a longer wait than voice (60 s against 20 s).

import Anthropic from "@anthropic-ai/sdk";
import { betaJSONSchemaOutputFormat } from "@anthropic-ai/sdk/helpers/beta/json-schema";
import { claudeErrorWords } from "../voice/voice-read.js";
import { PAPER_SCHEMA, paperAnswerFrom, SECOND_SCHEMA, secondAnswerFrom, ZOOM_SCHEMA, zoomAnswerFrom, type PaperAnswer, type SecondAnswer, type ZoomAnswer } from "./paper-answer.js";
import { PAPER_RULES, SECOND_RULES, ZOOM_RULES } from "./paper-rules.js";
import type { PaperProduct } from "./paper-names.js";

export const CLAUDE_READERS = ["sonnet", "opus", "fable"] as const;
export type ClaudeReader = (typeof CLAUDE_READERS)[number];
export type PaperReader = ClaudeReader | "gemini";
export const READER_LABEL: Record<PaperReader, string> = { sonnet: "Claude Sonnet 5.6", opus: "Claude Opus 5.6", fable: "Claude Fable 5.2", gemini: "Google Gemini 4 Carbon" };
/** US dollars for a million units read and written, December 2026. Only for the "about ₱" on the paper test. */
export const READER_PRICE: Record<PaperReader, { input: number; output: number }> = {
  sonnet: { input: 2, output: 10 }, opus: { input: 4, output: 20 }, fable: { input: 8, output: 40 }, gemini: { input: 4, output: 20 },
};

/** The pair in use: a Claude reader first, Google second. "sonnet+gemini" is the one the plan starts with. */
export type PhotoPair = `${ClaudeReader}+gemini`;
export const PHOTO_PAIRS: readonly PhotoPair[] = ["sonnet+gemini", "opus+gemini", "fable+gemini"];
export const isPhotoPair = (v: unknown): v is PhotoPair => (PHOTO_PAIRS as readonly unknown[]).includes(v);
export const firstOf = (pair: PhotoPair): ClaudeReader => pair.split("+")[0] as ClaudeReader;

export function paperModel(r: PaperReader, env: NodeJS.ProcessEnv = process.env): string {
  // The plan named Gemini 4 Argon. Google closed it to new users (its own answer, 26 December 2026) and names Carbon as
  // the one to use instead, at the same price.
  if (r === "gemini") return env.PHOTO_GEMINI_MODEL?.trim() || "gemini-4-carbon";
  if (r === "opus") return env.PHOTO_OPUS_MODEL?.trim() || "claude-opus-5-6";
  if (r === "fable") return env.PHOTO_FABLE_MODEL?.trim() || "claude-fable-5-2";
  return env.PHOTO_SONNET_MODEL?.trim() || "claude-sonnet-5-6";
}
export const paperReaderReady = (r: PaperReader, env: NodeJS.ProcessEnv = process.env): boolean => !!(r === "gemini" ? env.GEMINI_API_KEY : env.ANTHROPIC_API_KEY)?.trim();

export interface Usage { input: number; output: number }
export interface Read<A> { reader: PaperReader; model: string; ms: number; answer: A | null; error: string | null; usage: Usage | null }

/** What the first reader may pick from. No costs, no prices, no customer names: the app matches those itself. */
export interface PaperList { stores: { id: string; name: string }[]; rice: { id: string; name: string; size: string; also_called: string[] }[] }
export interface PaperListIds { store: Map<string, string>; product: Map<string, string> }
export function paperList(stores: readonly { id: string; name: string; code: string | null }[], products: readonly PaperProduct[]): { list: PaperList; ids: PaperListIds } {
  const ids: PaperListIds = { store: new Map(), product: new Map() };
  const az = [...products].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true }));
  return {
    list: {
      stores: stores.map((s, i) => { ids.store.set(`S${i + 1}`, s.id); return { id: `S${i + 1}`, name: s.code ? `${s.name} (${s.code})` : s.name }; }),
      rice: az.map((p, i) => { ids.product.set(`P${i + 1}`, p.id); return { id: `P${i + 1}`, name: p.name, size: p.loose ? "kilo" : p.kg ? `${p.kg}kg` : "", also_called: p.alsoCalled }; }),
    },
    ids,
  };
}

export type ClaudeClient = Pick<Anthropic, "beta">;
let client: ClaudeClient | null = null;
let clientForTests: ClaudeClient | null = null;
type Fetch = typeof fetch;
let fetchForTests: Fetch | null = null;
/** Tests (and only tests) swap the two services. */
export function setPaperReadersForTests(c: ClaudeClient | null, f: Fetch | null): void { clientForTests = c; fetchForTests = f; }
const claude = (): ClaudeClient => clientForTests ?? (client ??= new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY?.trim(), timeout: 60_000, maxRetries: 1 }));

const WAIT_MS = 60_000;
type Schema = typeof PAPER_SCHEMA | typeof SECOND_SCHEMA | typeof ZOOM_SCHEMA;
interface Ask<A> { system: string[]; words: string; images: Buffer[]; schema: Schema; from: (v: unknown) => A | null; env?: NodeJS.ProcessEnv }

async function askClaude<A>(r: ClaudeReader, a: Ask<A>): Promise<Read<A>> {
  const env = a.env ?? process.env, model = paperModel(r, env), started = Date.now();
  const none = (error: string, usage: Usage | null = null): Read<A> => ({ reader: r, model, ms: Date.now() - started, answer: null, error, usage });
  if (!clientForTests && !paperReaderReady(r, env)) return none("No Claude key on the server yet (ANTHROPIC_API_KEY).");
  try {
    const res = await claude().beta.messages.parse({
      model,
      max_tokens: 16_000, // thinking counts too, and a full count sheet is long
      system: a.system.map((text) => ({ type: "text" as const, text, cache_control: { type: "ephemeral" as const } })),
      messages: [{ role: "user", content: [
        ...a.images.map((b) => ({ type: "image" as const, source: { type: "base64" as const, media_type: "image/jpeg" as const, data: b.toString("base64") } })),
        { type: "text" as const, text: a.words },
      ] }],
      output_config: { effort: "medium", format: betaJSONSchemaOutputFormat(a.schema) },
      // A refusal for safety reasons is answered by the next model instead of failing (server-side fallback).
      betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const,
    });
    const usage = { input: (res.usage.input_tokens ?? 0) + (res.usage.cache_read_input_tokens ?? 0) + (res.usage.cache_creation_input_tokens ?? 0), output: res.usage.output_tokens ?? 0 };
    const stop = res.stop_reason as string;
    if (stop === "refusal") return none("Claude declined this photo.", usage);
    if (stop === "max_tokens") return none("Claude's answer was cut off. Take fewer lines in one photo.", usage);
    if (stop === "schema_enforcement_failed") return none("Claude's answer could not be read. Try again.", usage);
    const answer = a.from(res.parsed_output);
    return answer ? { reader: r, model, ms: Date.now() - started, answer, error: null, usage } : none("Claude's answer could not be read. Try again.", usage);
  } catch (e) {
    return none(e instanceof Anthropic.APIConnectionTimeoutError ? "Claude took too long (over a minute)." : claudeErrorWords(e));
  }
}

function googleWords(status: number): string {
  if (status === 401 || status === 403) return "Google did not accept the key. Check GEMINI_API_KEY on Render.";
  if (status === 404) return "Google does not know this model name.";
  if (status === 429) return "Google is busy or its limit is used up. Try again later.";
  if (status === 400) return "Google could not read the photo.";
  return `Google answered with error ${status}.`;
}

async function askGoogle<A>(a: Ask<A>): Promise<Read<A>> {
  const env = a.env ?? process.env, model = paperModel("gemini", env), started = Date.now();
  const none = (error: string, usage: Usage | null = null): Read<A> => ({ reader: "gemini", model, ms: Date.now() - started, answer: null, error, usage });
  if (!fetchForTests && !paperReaderReady("gemini", env)) return none("No Google key on the server yet (GEMINI_API_KEY).");
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), WAIT_MS);
  try {
    const res = await (fetchForTests ?? fetch)(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST", signal: ctrl.signal, headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY?.trim() ?? "" },
      body: JSON.stringify({
        systemInstruction: { parts: a.system.map((text) => ({ text })) },
        contents: [{ role: "user", parts: [...a.images.map((b) => ({ inlineData: { mimeType: "image/jpeg", data: b.toString("base64") } })), { text: a.words }] }],
        generationConfig: { responseMimeType: "application/json", responseJsonSchema: a.schema },
      }),
    });
    if (!res.ok) return none(googleWords(res.status));
    const d = (await res.json().catch(() => null)) as { candidates?: { finishReason?: string; content?: { parts?: { text?: string; thought?: boolean }[] } }[]; usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number } } | null;
    const u = d?.usageMetadata;
    const usage = u ? { input: u.promptTokenCount ?? 0, output: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0) } : null;
    const got = d?.candidates?.[0];
    if (got?.finishReason && got.finishReason !== "STOP") return none(got.finishReason === "MAX_TOKENS" ? "Google's answer was cut off." : "Google declined this photo.", usage);
    let parsed: unknown = null;
    try { parsed = JSON.parse((got?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? "").join("")); } catch { /* not JSON: said below */ }
    const answer = a.from(parsed);
    return answer ? { reader: "gemini", model, ms: Date.now() - started, answer, error: null, usage } : none("Google's answer could not be read. Try again.", usage);
  } catch (e) {
    return none(e instanceof Error && e.name === "AbortError" ? "Google took too long (over a minute)." : "Could not reach Google. Check the server's internet.");
  } finally {
    clearTimeout(timer);
  }
}

const pages = (n: number) => (n === 1 ? "One picture." : `${n} pictures, the pages of one paper, in order.`);

/** The first reader copies the whole paper. `today` helps with dates that have no year. */
export const readWhole = (r: ClaudeReader, list: PaperList, images: Buffer[], about: { today: string; store: string; kind: string | null }, env?: NodeJS.ProcessEnv): Promise<Read<PaperAnswer>> =>
  askClaude(r, {
    system: [PAPER_RULES, `## Our list\n${JSON.stringify(list)}`],
    words: `${pages(images.length)} Today is ${about.today}. The photo was taken at ${about.store}.${about.kind ? ` The person says it is: ${about.kind}. Look for yourself.` : ""} Copy the paper.`,
    images, schema: PAPER_SCHEMA, from: paperAnswerFrom, env,
  });

/** The second reader copies names and quantities. It is not told what the first one read. */
export const readSecond = (images: Buffer[], env?: NodeJS.ProcessEnv): Promise<Read<SecondAnswer>> =>
  askGoogle({ system: [SECOND_RULES], words: `${pages(images.length)} Copy the rows.`, images, schema: SECOND_SCHEMA, from: secondAnswerFrom, env });

/** Rows cut out of the photo and enlarged, asked once more of both readers. Neither is told what was expected. */
export async function readZoom(r: ClaudeReader, strips: Buffer[], env?: NodeJS.ProcessEnv): Promise<[Read<ZoomAnswer>, Read<ZoomAnswer>]> {
  const ask: Ask<ZoomAnswer> = { system: [ZOOM_RULES], words: `${strips.length} rows, one per picture. Copy the numbers.`, images: strips, schema: ZOOM_SCHEMA, from: zoomAnswerFrom, env };
  return Promise.all([askClaude(r, ask), askGoogle(ask)]);
}

/** About how much one reading cost, in US dollars. */
export const costOf = (r: PaperReader, u: Usage | null): number => (u ? (u.input * READER_PRICE[r].input + u.output * READER_PRICE[r].output) / 1_000_000 : 0);
