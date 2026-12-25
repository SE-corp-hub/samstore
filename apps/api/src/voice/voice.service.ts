// Voice ordering, Phase 0: the database side. The store's list for Claude, the voice log (what was heard and read,
// never the recording, 30 days), the daily limit, and the owner's marks on each test.

import { prisma } from "../persistence/prisma-repositories.js";
import { buildCatalog, catalogWords, readableAnswer, type CatalogIds, type VoiceCatalog } from "./voice-catalog.js";
import { listenAll, LISTENERS, type Clip, type HeardResult, type ListenerId } from "./voice-listen.js";
import { readSentence, type ReaderKind, type ReadResult } from "./voice-read.js";
import type { VoiceInput } from "./voice-answer.js";

const DAY_MS = 86_400_000;
const MANILA_MS = 8 * 3_600_000;

/** Midnight in the Philippines (UTC+8, no daylight saving) at or before `now`. */
export function manilaMidnight(now = new Date()): Date {
  const local = now.getTime() + MANILA_MS;
  return new Date(local - (local % DAY_MS) - MANILA_MS);
}

/** The selling screens (POS, Pre-order, Products) and the stock screens each have their own switches, learning and limit. */
export type VoiceGroup = "pos" | "stock";
/** The voice log's name for a kept "Run the test list", per group. */
export const TEST_LIST_LOG: Record<VoiceGroup, string> = { pos: "test-list", stock: "test-list-stock" };
/** The voice log's name for a spoken "Yes, move": it only turns sound into words, so it never uses up the day's limit. */
export const YES_LOG = "yes";

/** Voice uses allowed per business per day (every step and every test counts). VOICE_DAILY_LIMIT, VOICE_STOCK_DAILY_LIMIT on Render. */
export function dailyLimit(env: NodeJS.ProcessEnv = process.env, group: VoiceGroup = "pos"): number {
  const n = Number(group === "stock" ? env.VOICE_STOCK_DAILY_LIMIT : env.VOICE_DAILY_LIMIT);
  return Number.isInteger(n) && n > 0 ? n : 300;
}

export async function usedToday(storeId: string, group: VoiceGroup = "pos"): Promise<number> {
  // Every voice step and test counts; the owner's "Run the test list" record does not. A long count by voice never
  // uses up the counter's own limit: stock steps are counted apart.
  const screen = group === "stock" ? { equals: "inventory" } : { notIn: ["inventory", YES_LOG, ...Object.values(TEST_LIST_LOG)] };
  return prisma.voiceLog.count({ where: { storeId, createdAt: { gte: manilaMidnight() }, screen } });
}

/** Spoken answers to a read-back allowed per business per day. Far more than a real day needs: it only stops a runaway screen. */
export const yesLimit = (env: NodeJS.ProcessEnv = process.env): number => dailyLimit(env, "stock") * 4;
export const yesToday = (storeId: string): Promise<number> => prisma.voiceLog.count({ where: { storeId, createdAt: { gte: manilaMidnight() }, screen: YES_LOG } });

/** The plan's safety rule: the voice log keeps 30 days. */
async function dropOld(storeId: string): Promise<void> {
  await prisma.voiceLog.deleteMany({ where: { storeId, createdAt: { lt: new Date(Date.now() - 30 * DAY_MS) } } });
}

/** The selling locations the screen offers (the Bodega does not sell). */
export async function sellingPlaces(storeId: string) {
  const all = await prisma.warehouse.findMany({ where: { storeId, isActive: true }, select: { id: true, name: true, code: true, type: true, sellPerKilo: true }, orderBy: [{ code: "asc" }, { name: "asc" }] });
  return all;
}

/** The list Claude may pick from, for one store being sold at. */
export async function storeCatalog(storeId: string, sellingAtId: string): Promise<{ catalog: VoiceCatalog; ids: CatalogIds } | null> {
  const locations = await sellingPlaces(storeId);
  // Only a place of this business that sells (the Bodega keeps stock but does not sell).
  if (!locations.some((l) => l.id === sellingAtId && l.type !== "WAREHOUSE")) return null;
  const [products, hidden, prices, customers] = await Promise.all([
    prisma.product.findMany({
      where: { storeId, isActive: true, deletedAt: null, mergedIntoId: null },
      select: { id: true, name: true, variety: true, priceMinor: true, stockBaseUnit: true, stockBaseQuantity: true, alsoCalled: true, category: { select: { name: true } } },
    }),
    prisma.productHiddenAt.findMany({ where: { storeId, warehouseId: sellingAtId }, select: { productId: true } }),
    prisma.locationPrice.findMany({ where: { storeId, warehouseId: sellingAtId }, select: { productId: true, priceMinor: true } }),
    prisma.storeCustomer.findMany({ where: { storeId }, select: { id: true, addedAtId: true, nicknames: true, customer: { select: { name: true, address: true } } } }),
  ]);
  const hiddenIds = new Set(hidden.map((h) => h.productId));
  const placeName = new Map(locations.map((l) => [l.id, l.name]));
  return buildCatalog({
    locations,
    sellingAtId,
    products: products.filter((p) => !hiddenIds.has(p.id)).map((p) => ({
      id: p.id, name: p.name, variety: p.variety, priceMinor: p.priceMinor, group: p.category?.name ?? null, alsoCalled: p.alsoCalled,
      loose: p.stockBaseUnit === "g" && p.stockBaseQuantity === 1,
    })),
    storePrices: new Map(prices.map((p) => [p.productId, p.priceMinor])),
    customers: customers.map((c) => ({ id: c.id, name: c.customer.name, address: c.customer.address, addedAtName: c.addedAtId ? placeName.get(c.addedAtId) ?? null : null, nicknames: c.nicknames })),
  });
}

/** Which listening service's words go to Claude: the first that heard something, Google first (VOICE_MAIN_LISTENER). */
export function mainHeard(heard: HeardResult[], env: NodeJS.ProcessEnv = process.env): HeardResult | null {
  const first = (env.VOICE_MAIN_LISTENER?.trim() || "google") as ListenerId;
  const order: ListenerId[] = [first, ...LISTENERS.map((l) => l.id).filter((id) => id !== first)];
  for (const id of order) {
    const h = heard.find((x) => x.service === id && x.text);
    if (h) return h;
  }
  return null;
}

export interface TestRequest {
  storeId: string;
  userId: string;
  locationId: string;
  clip?: Clip;
  seconds?: number;
  mic?: string;
  typed?: string;
  readers: ReaderKind[];
}

export interface ReadOut {
  reader: ReaderKind;
  model: string;
  ms: number;
  error: string | null;
  readable: ReturnType<typeof readableAnswer> | null;
}

export async function runTest(req: TestRequest) {
  const built = await storeCatalog(req.storeId, req.locationId);
  if (!built) return null;
  const { catalog, ids } = built;
  const heard: HeardResult[] = req.clip ? await listenAll(req.clip, catalogWords(catalog)) : [];
  const main = req.typed ? { service: "typed" as const, text: req.typed } : mainHeard(heard);
  let read: ReadResult[] = [];
  if (main?.text) {
    const input: VoiceInput = { screen: "pos", store: ids.here, cart: { customer_id: null, lines: [] }, previous: "", transcript: main.text };
    read = await Promise.all(req.readers.map((r) => readSentence(r, catalog, input)));
  }
  const readOut: ReadOut[] = read.map((r) => ({ reader: r.reader, model: r.model, ms: r.ms, error: r.error, readable: r.answer ? readableAnswer(r.answer, ids) : null }));
  await dropOld(req.storeId);
  const row = await prisma.voiceLog.create({
    data: {
      storeId: req.storeId, locationId: req.locationId, userId: req.userId, screen: "test",
      seconds: req.seconds ?? null, mic: req.mic?.slice(0, 120) ?? null, typed: req.typed ?? null,
      heard: heard as unknown as object,
      read: read.map((r, i) => ({ reader: r.reader, model: r.model, ms: r.ms, error: r.error, usage: r.usage ?? null, answer: r.answer, readable: readOut[i]!.readable })) as unknown as object,
    },
    select: { id: true, createdAt: true },
  });
  return { id: row.id, at: row.createdAt, heard, main: main ? { service: main.service, text: main.text } : null, read: readOut };
}

export interface TestCheck {
  /** Which listening service got the words right ("none" = none did). */
  rightService?: ListenerId | "none" | null;
  /** What was really said, typed by the owner. */
  said?: string | null;
  /** Each reader right (true), wrong (false) or not marked (null). */
  readers?: Partial<Record<ReaderKind, boolean | null>>;
}

export async function saveCheck(storeId: string, id: string, check: TestCheck): Promise<boolean> {
  const row = await prisma.voiceLog.findFirst({ where: { id, storeId }, select: { id: true, check: true } });
  if (!row) return false;
  const before = (row.check ?? {}) as TestCheck;
  const next: TestCheck = {
    rightService: check.rightService !== undefined ? check.rightService : before.rightService ?? null,
    said: check.said !== undefined ? (check.said?.trim().slice(0, 300) || null) : before.said ?? null,
    readers: { ...(before.readers ?? {}), ...(check.readers ?? {}) },
  };
  await prisma.voiceLog.update({ where: { id: row.id }, data: { check: next as unknown as object } });
  return true;
}

const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null);

/** The last tests and how each service and reader is doing (the Phase 0 score). */
export async function testHistory(storeId: string) {
  const rows = await prisma.voiceLog.findMany({ where: { storeId, screen: "test" }, orderBy: { createdAt: "desc" }, take: 200 });
  const tests = rows.map((r) => ({
    id: r.id, at: r.createdAt, locationId: r.locationId, seconds: r.seconds, mic: r.mic, typed: r.typed,
    heard: (r.heard ?? []) as unknown as HeardResult[],
    read: ((r.read ?? []) as unknown as (ReadOut & { usage?: unknown })[]).map(({ reader, model, ms, error, readable }) => ({ reader, model, ms, error, readable })),
    check: (r.check ?? null) as TestCheck | null,
  }));
  const spoken = tests.filter((t) => !t.typed);
  const services = LISTENERS.map((l) => {
    const runs = spoken.map((t) => t.heard.find((h) => h.service === l.id)).filter((h): h is HeardResult => !!h);
    const marked = spoken.filter((t) => t.check?.rightService);
    return {
      id: l.id, label: l.label, tests: runs.length,
      heardSomething: runs.filter((h) => h.text).length,
      right: marked.filter((t) => t.check!.rightService === l.id).length,
      marked: marked.filter((t) => t.heard.some((h) => h.service === l.id)).length,
      avgMs: avg(runs.filter((h) => h.text).map((h) => h.ms)),
    };
  });
  const readers = (["fast", "strong"] as const).map((k) => {
    const runs = tests.map((t) => ({ r: t.read.find((x) => x.reader === k), mark: t.check?.readers?.[k] })).filter((x) => x.r);
    return {
      reader: k, model: runs[0]?.r?.model ?? "", tests: runs.length,
      right: runs.filter((x) => x.mark === true).length, wrong: runs.filter((x) => x.mark === false).length,
      avgMs: avg(runs.filter((x) => !x.r!.error).map((x) => x.r!.ms)),
    };
  });
  return { tests: tests.slice(0, 100), total: tests.length, spoken: spoken.length, services, readers };
}
