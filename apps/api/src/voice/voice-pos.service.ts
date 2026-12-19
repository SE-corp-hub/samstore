// Voice ordering on the selling and stock screens (2026-12-19): one spoken step from the screen to a card.
//
//   listen   the main listening service (VOICE_MAIN_LISTENER, Google first); the next one when it fails
//   read     learning: Sonnet reads and the card shows its answer; Haiku reads the same words in the background
//            haiku:    Haiku reads; Sonnet reads too only when Haiku's answer fails the app checks
//   log      the voice log (words only, never the recording, 30 days), then what the seller kept on the card
//
// Nothing here changes a cart, a price or stock: the screen shows a card and its own buttons do the rest, with the
// same rights and checks as tapping.

import { prisma } from "../persistence/prisma-repositories.js";
import { buildCatalog, catalogWords, cleanWords, type CatalogIds, type VoiceCatalog } from "./voice-catalog.js";
import { LISTENERS, listenWith, listenerReady, type Clip, type HeardResult, type ListenerId } from "./voice-listen.js";
import { readSentence, readerReady, type ReaderKind, type ReadResult } from "./voice-read.js";
import { claudeCart, compareToFinal, failsChecks, mapAnswer, type KeptStep, type PosAnswer, type ScreenCart, type VoiceScreen } from "./voice-pos.js";
import { dailyLimit, sellingPlaces, usedToday } from "./voice.service.js";
import { testListSize } from "./voice-test-list.js";
import type { VoiceInput } from "./voice-answer.js";

const DAY_MS = 86_400_000;
const MANILA_MS = 8 * 3_600_000;

export type VoiceWho = "owner" | "managers" | "all";
export type VoiceMode = "learning" | "haiku";

export interface VoiceSettings {
  who: VoiceWho;
  practice: boolean;
  mode: VoiceMode;
  switchedAt: Date | null;
  /** Speak on (true) or off per location (Warehouse.id). */
  on: Record<string, boolean>;
  /** The locations, for the switches (the Bodega: stock screens only). */
  places: { id: string; name: string; code: string | null; type: string }[];
}

const whoOf = (v: string | null | undefined): VoiceWho => (v === "managers" || v === "all" ? v : "owner");
const modeOf = (v: string | null | undefined): VoiceMode => (v === "haiku" ? "haiku" : "learning");

export async function voiceSettings(storeId: string): Promise<VoiceSettings> {
  const [s, places] = await Promise.all([
    prisma.storeSettings.findUnique({ where: { storeId }, select: { voiceWho: true, voicePractice: true, voiceMode: true, voiceSwitchedAt: true } }),
    prisma.warehouse.findMany({ where: { storeId, isActive: true }, select: { id: true, name: true, code: true, type: true, voiceOn: true }, orderBy: [{ code: "asc" }, { name: "asc" }] }),
  ]);
  return {
    who: whoOf(s?.voiceWho), practice: !!s?.voicePractice, mode: modeOf(s?.voiceMode), switchedAt: s?.voiceSwitchedAt ?? null,
    on: Object.fromEntries(places.map((p) => [p.id, p.voiceOn])),
    places: places.filter((p) => p.type !== "BUFFER").map(({ id, name, code, type }) => ({ id, name, code, type })),
  };
}

export interface SettingsPatch { who?: VoiceWho; practice?: boolean; on?: Record<string, boolean> }

/** The owner's switches. Only locations of this business can be switched. */
export async function saveVoiceSettings(storeId: string, patch: SettingsPatch): Promise<VoiceSettings> {
  const data: { voiceWho?: string; voicePractice?: boolean } = {};
  if (patch.who) data.voiceWho = whoOf(patch.who);
  if (typeof patch.practice === "boolean") data.voicePractice = patch.practice;
  if (Object.keys(data).length) await prisma.storeSettings.upsert({ where: { storeId }, create: { storeId, ...data }, update: data });
  for (const [id, on] of Object.entries(patch.on ?? {})) {
    if (typeof on !== "boolean") continue;
    await prisma.warehouse.updateMany({ where: { id, storeId }, data: { voiceOn: on } });
  }
  return voiceSettings(storeId);
}

/** Who may tap Speak: the owner always; managers (and store heads) when "managers"; every selling login when "all". */
export function mayUseVoice(who: VoiceWho, role: string, isHead = false): boolean {
  if (["OWNER", "STORE_OWNER", "PLATFORM_ADMIN"].includes(role)) return true;
  if (who === "managers") return role === "MANAGER" || isHead;
  if (who === "all") return ["MANAGER", "STAFF", "INVENTORY"].includes(role);
  return false;
}

/** The list Claude may pick from for one screen. Stock screens may be at the Bodega; selling screens may not. */
export async function screenCatalog(storeId: string, locationId: string, screen: VoiceScreen): Promise<{ catalog: VoiceCatalog; ids: CatalogIds } | null> {
  const locations = await sellingPlaces(storeId);
  const place = locations.find((l) => l.id === locationId);
  if (!place) return null;
  const selling = screen === "pos" || screen === "preorder";
  if (selling && place.type === "WAREHOUSE") return null;
  const [products, hidden, prices, customers] = await Promise.all([
    prisma.product.findMany({
      where: { storeId, isActive: true, deletedAt: null, mergedIntoId: null },
      select: { id: true, name: true, variety: true, priceMinor: true, stockBaseUnit: true, stockBaseQuantity: true, alsoCalled: true, category: { select: { name: true } } },
    }),
    selling ? prisma.productHiddenAt.findMany({ where: { storeId, warehouseId: locationId }, select: { productId: true } }) : Promise.resolve([]),
    prisma.locationPrice.findMany({ where: { storeId, warehouseId: locationId }, select: { productId: true, priceMinor: true } }),
    selling ? prisma.storeCustomer.findMany({ where: { storeId }, select: { id: true, addedAtId: true, nicknames: true, customer: { select: { name: true, address: true } } } }) : Promise.resolve([]),
  ]);
  const hiddenIds = new Set(hidden.map((h) => h.productId));
  const placeName = new Map(locations.map((l) => [l.id, l.name]));
  return buildCatalog({
    // The Bodega keeps rice: on stock screens its kilo rice (if any) is listed like a store's.
    locations: selling ? locations : locations.map((l) => (l.id === locationId ? { ...l, sellPerKilo: true } : l)),
    sellingAtId: locationId,
    products: products.filter((p) => !hiddenIds.has(p.id)).map((p) => ({
      id: p.id, name: p.name, variety: p.variety, priceMinor: p.priceMinor, group: p.category?.name ?? null, alsoCalled: p.alsoCalled,
      loose: p.stockBaseUnit === "g" && p.stockBaseQuantity === 1,
    })),
    storePrices: new Map(prices.map((p) => [p.productId, p.priceMinor])),
    customers: customers.map((c) => ({ id: c.id, name: c.customer.name, address: c.customer.address, addedAtName: c.addedAtId ? placeName.get(c.addedAtId) ?? null : null, nicknames: c.nicknames })),
  });
}

/** The listening services in the order they are tried: the main one first (VOICE_MAIN_LISTENER), then the rest. */
export function listenOrder(env: NodeJS.ProcessEnv = process.env): ListenerId[] {
  const first = (env.VOICE_MAIN_LISTENER?.trim() || "google") as ListenerId;
  return [first, ...LISTENERS.map((l) => l.id).filter((id) => id !== first)].filter((id) => LISTENERS.some((l) => l.id === id) && listenerReady(id, env));
}

export interface StepRequest {
  storeId: string;
  userId: string;
  locationId: string;
  screen: VoiceScreen;
  clip?: Clip;
  seconds?: number;
  mic?: string;
  typed?: string;
  cart?: ScreenCart | null;
  previous?: string;
}

export interface StepRead { reader: ReaderKind; model: string; ms: number; error: string | null; answer: PosAnswer | null; check: string | null }

export interface StepResult {
  id: string;
  heard: string | null;
  service: string | null;
  /** The answer the card shows (null when nothing could be read: `error` says why in plain words). */
  answer: PosAnswer | null;
  error: string | null;
  reader: ReaderKind | null;
  model: string | null;
  /** From the server getting the recording to the answer (ms). */
  ms: number;
}

const toRead = (r: ReadResult, ids: CatalogIds, lineKeys: Map<string, string>): StepRead => {
  const answer = r.answer ? mapAnswer(r.answer, ids, lineKeys) : null;
  return { reader: r.reader, model: r.model, ms: r.ms, error: r.error, answer, check: r.error ? null : failsChecks(answer) };
};

/** Shadow reads still running, so tests can wait for them. */
const shadows = new Set<Promise<void>>();
export const shadowsDone = (): Promise<unknown> => Promise.all([...shadows]);

/** One voice step: listen, read, log. Never throws for a service problem: the words come back in `error`. */
export async function voiceStep(req: StepRequest, env: NodeJS.ProcessEnv = process.env): Promise<StepResult | null> {
  const started = Date.now();
  const built = await screenCatalog(req.storeId, req.locationId, req.screen);
  if (!built) return null;
  const { catalog, ids } = built;
  const settings = await voiceSettings(req.storeId);

  // 1. Listen: the main service, then the next one when it fails (an outage costs one more second, not the sale).
  const heard: HeardResult[] = [];
  let text: string | null = req.typed ?? null;
  let service: string | null = req.typed ? "typed" : null;
  if (req.clip && !text) {
    for (const id of listenOrder(env)) {
      const h = await listenWith(id, req.clip, catalogWords(catalog), env);
      heard.push(h);
      if (h.text) { text = h.text; service = h.service; break; }
      if (h.error === "Heard nothing.") break; // the service worked: there were no words
    }
  }

  // 2. Read.
  const { cart, lineKeys } = claudeCart(req.cart, ids);
  const input: VoiceInput = {
    screen: req.screen === "preorder" ? "pos" : req.screen,
    store: ids.here,
    cart,
    previous: (req.previous ?? "").slice(0, 400),
    transcript: text ?? "",
  };
  const reads: StepRead[] = [];
  let main: StepRead | null = null;
  if (text) {
    const first: ReaderKind = settings.mode === "haiku" ? "fast" : "strong";
    main = toRead(await readSentence(first, catalog, input, env), ids, lineKeys);
    reads.push(main);
    // Haiku's answer failed the app checks (or Haiku failed): Sonnet reads it and its answer is shown.
    if (first === "fast" && (main.error || main.check)) {
      const backup = toRead(await readSentence("strong", catalog, input, env), ids, lineKeys);
      reads.push(backup);
      if (!backup.error && !backup.check) main = backup;
    }
  }
  const ms = Date.now() - started;
  const hearError = heard.length && !text ? heard[heard.length - 1]!.error : null;
  const error = !text
    ? (hearError === "Heard nothing." ? "Didn't hear anything. Speak after the beep, close to the microphone." : hearError ?? "No listening service is set up on the server.")
    : main?.answer ? null : main?.error ?? "Could not read it. Say again, or tap.";

  await dropOld(req.storeId);
  const row = await prisma.voiceLog.create({
    data: {
      storeId: req.storeId, locationId: req.locationId, userId: req.userId, screen: req.screen,
      seconds: req.seconds ?? null, mic: req.mic?.slice(0, 120) ?? null, typed: req.typed ?? null,
      heard: heard as unknown as object,
      read: reads.map((r) => ({ ...r, main: r === main })) as unknown as object,
      check: { mode: settings.mode, practice: settings.practice, ms, text, previous: input.previous || null } as unknown as object,
    },
    select: { id: true },
  });

  // 3. Learning: Haiku reads the same words quietly; its answer is kept for "Haiku matches the final cart".
  if (text && settings.mode === "learning" && readerReady(env)) {
    const p = (async () => {
      const shadow = toRead(await readSentence("fast", catalog, input, env), ids, lineKeys);
      const now = await prisma.voiceLog.findUnique({ where: { id: row.id }, select: { read: true } });
      if (!now) return;
      await prisma.voiceLog.update({ where: { id: row.id }, data: { read: [...((now.read ?? []) as unknown[]), { ...shadow, main: false, shadow: true }] as unknown as object } });
    })().catch(() => undefined);
    shadows.add(p);
    void p.finally(() => shadows.delete(p));
  }

  return { id: row.id, heard: text, service, answer: main?.answer ?? null, error, reader: main?.reader ?? null, model: main?.model ?? null, ms };
}

async function dropOld(storeId: string): Promise<void> {
  await prisma.voiceLog.deleteMany({ where: { storeId, createdAt: { lt: new Date(Date.now() - 30 * DAY_MS) } } });
}

/** A word the seller used for the rice or customer they picked on the card (learned, waits for the owner). */
export interface LearnedWord { kind: "product" | "customer"; word: string; targetId: string }

/** What the seller kept on the card (for the learning goals), plus words learned from their picks. */
export async function saveKept(storeId: string, id: string, kept: KeptStep, learned: LearnedWord[] = []): Promise<boolean> {
  const row = await prisma.voiceLog.findFirst({ where: { id, storeId, screen: { notIn: ["test", "test-list"] } }, select: { id: true, check: true, typed: true, read: true } });
  if (!row) return false;
  const before = (row.check ?? {}) as Record<string, unknown>;
  await prisma.voiceLog.update({ where: { id: row.id }, data: { check: { ...before, kept } as unknown as object } });
  const said = typeof before.text === "string" ? before.text : row.typed;
  for (const w of learned.slice(0, 10)) await learnWord(storeId, w, said ?? null);
  return true;
}

/** The word is already said by the name itself ("Alsa" in "Alsa 25kg"; "Dino" in "Riz Dinorado" is not). */
function inName(name: string | null | undefined, word: string): boolean {
  const norm = (x: string) => ` ${x.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
  return norm(name ?? "").includes(norm(word));
}

/** "Dino" → Riz Dinorado: saved once per word and target, counted each time, never again once the owner said No. */
export async function learnWord(storeId: string, w: LearnedWord, said: string | null): Promise<void> {
  const word = w.word.replace(/[^\p{L}\p{N}\s'-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 40);
  if (!word || word.length < 2 || !["product", "customer"].includes(w.kind)) return;
  // Only a target of this business, and a word it does not already have.
  if (w.kind === "product") {
    const p = await prisma.product.findFirst({ where: { id: w.targetId, storeId }, select: { name: true, alsoCalled: true } });
    if (!p || inName(p.name, word) || p.alsoCalled.some((x) => x.toLowerCase() === word.toLowerCase())) return;
  } else {
    const c = await prisma.storeCustomer.findFirst({ where: { id: w.targetId, storeId }, select: { nicknames: true, customer: { select: { name: true } } } });
    if (!c || inName(c.customer.name, word) || c.nicknames.some((x) => x.toLowerCase() === word.toLowerCase())) return;
  }
  const key = { storeId_kind_word_targetId: { storeId, kind: w.kind, word, targetId: w.targetId } };
  await prisma.voiceWord.upsert({ where: key, create: { storeId, kind: w.kind, word, targetId: w.targetId, lastSaid: said?.slice(0, 300) ?? null }, update: { count: { increment: 1 }, lastSaid: said?.slice(0, 300) ?? null } });
}

export async function waitingWords(storeId: string) {
  const rows = await prisma.voiceWord.findMany({ where: { storeId, status: "waiting" }, orderBy: [{ count: "desc" }, { createdAt: "asc" }], take: 100 });
  const pids = rows.filter((r) => r.kind === "product").map((r) => r.targetId);
  const cids = rows.filter((r) => r.kind === "customer").map((r) => r.targetId);
  const [ps, cs] = await Promise.all([
    prisma.product.findMany({ where: { storeId, id: { in: pids } }, select: { id: true, name: true } }),
    prisma.storeCustomer.findMany({ where: { storeId, id: { in: cids } }, select: { id: true, customer: { select: { name: true } } } }),
  ]);
  const names = new Map<string, string>([...ps.map((p) => [p.id, p.name] as const), ...cs.map((c) => [c.id, c.customer.name ?? ""] as const)]);
  return rows.filter((r) => names.has(r.targetId)).map((r) => ({ id: r.id, kind: r.kind, word: r.word, targetId: r.targetId, target: names.get(r.targetId)!, count: r.count, lastSaid: r.lastSaid }));
}

/** The owner's Yes (the word goes on the rice's "Also called" or the customer's nicknames) or No (never asked again). */
export async function decideWord(storeId: string, id: string, yes: boolean, userId: string): Promise<boolean> {
  const w = await prisma.voiceWord.findFirst({ where: { id, storeId, status: "waiting" } });
  if (!w) return false;
  if (yes) {
    if (w.kind === "product") {
      const p = await prisma.product.findFirst({ where: { id: w.targetId, storeId }, select: { alsoCalled: true } });
      if (!p) return false;
      await prisma.product.update({ where: { id: w.targetId }, data: { alsoCalled: cleanWords([...p.alsoCalled, w.word]).slice(0, 20) } });
    } else {
      const c = await prisma.storeCustomer.findFirst({ where: { id: w.targetId, storeId }, select: { nicknames: true } });
      if (!c) return false;
      await prisma.storeCustomer.update({ where: { id: w.targetId }, data: { nicknames: cleanWords([...c.nicknames, w.word]).slice(0, 20) } });
    }
  }
  await prisma.voiceWord.update({ where: { id: w.id }, data: { status: yes ? "yes" : "no", decidedAt: new Date(), decidedBy: userId } });
  return true;
}

/** Every rice and customer with the other names saved for them (Settings › Voice ordering › Other names). */
export async function alsoCalledList(storeId: string) {
  const [products, customers] = await Promise.all([
    prisma.product.findMany({ where: { storeId, isActive: true, deletedAt: null, mergedIntoId: null }, select: { id: true, name: true, alsoCalled: true }, orderBy: { name: "asc" } }),
    prisma.storeCustomer.findMany({ where: { storeId }, select: { id: true, nicknames: true, customer: { select: { name: true } } } }),
  ]);
  return {
    products: products.map((p) => ({ id: p.id, name: p.name, words: p.alsoCalled })),
    customers: customers.filter((c) => c.customer.name?.trim()).map((c) => ({ id: c.id, name: c.customer.name!, words: c.nicknames })).sort((a, b) => a.name.localeCompare(b.name)),
  };
}

/** Set a rice's or a customer's other names by hand (Products › Also called, Customers › Nicknames). */
export async function setAlsoCalled(storeId: string, kind: "product" | "customer", id: string, words: string[]): Promise<string[] | null> {
  const clean = cleanWords(words.map((w) => w.slice(0, 40))).slice(0, 20);
  if (kind === "product") {
    const n = await prisma.product.updateMany({ where: { id, storeId }, data: { alsoCalled: clean } });
    return n.count ? clean : null;
  }
  const n = await prisma.storeCustomer.updateMany({ where: { id, storeId }, data: { nicknames: clean } });
  return n.count ? clean : null;
}

// ─────────────────────────────── learning progress ───────────────────────────────

type ReadRow = StepRead & { main?: boolean; shadow?: boolean };
interface StepCheck { mode?: VoiceMode; practice?: boolean; ms?: number; kept?: KeptStep }

const dayOf = (d: Date) => new Date(d.getTime() + MANILA_MS).toISOString().slice(0, 10);
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : null);

export interface Goal { id: string; label: string; done: boolean; now: string; goal: string }

export interface Progress {
  mode: VoiceMode;
  switchedAt: Date | null;
  goals: Goal[];
  ready: boolean;
  /** Haiku: under 92% three days in a row. */
  slipping: boolean;
  days: number;
  steps: number;
  haikuMatch: number | null;
  sonnetMatch: number | null;
  priceCustomer: number | null;
  speedS: number | null;
  under6: number | null;
  testList: { right: number; total: number; at: string | null } | null;
}

/** "When to switch": the five goals, from the voice log of the selling screens. */
export async function learningProgress(storeId: string, now = new Date()): Promise<Progress> {
  const settings = await voiceSettings(storeId);
  const since = new Date(now.getTime() - 30 * DAY_MS);
  const rows = await prisma.voiceLog.findMany({
    where: { storeId, screen: { in: ["pos", "preorder"] }, createdAt: { gte: since } },
    select: { createdAt: true, heard: true, read: true, check: true },
    orderBy: { createdAt: "asc" },
  });
  const steps = rows.map((r) => {
    const reads = (r.read ?? []) as unknown as ReadRow[];
    const check = (r.check ?? {}) as StepCheck;
    const heard = (r.heard ?? []) as unknown as HeardResult[];
    const listenMs = heard.reduce((s, h) => s + (h.ms ?? 0), 0);
    const fast = reads.find((x) => x.reader === "fast");
    const strong = reads.find((x) => x.reader === "strong");
    const kept = check.kept;
    return {
      at: r.createdAt, day: dayOf(r.createdAt), learning: (check.mode ?? "learning") === "learning", practice: !!check.practice,
      fast: kept && fast ? compareToFinal(fast.answer, kept) : null,
      strong: kept && strong ? compareToFinal(strong.answer, kept) : null,
      fastMs: fast && !fast.error ? listenMs + fast.ms : null,
    };
  });
  const learningSteps = steps.filter((s) => s.learning && !s.practice);
  const days = new Set(learningSteps.map((s) => s.day)).size;
  const last14 = steps.filter((s) => s.at.getTime() >= now.getTime() - 14 * DAY_MS);
  const compared = last14.filter((s) => s.fast);
  const haikuMatch = pct(compared.filter((s) => s.fast!.match).length, compared.length);
  const strongCompared = last14.filter((s) => s.strong);
  const sonnetMatch = pct(strongCompared.filter((s) => s.strong!.match).length, strongCompared.length);
  const pcChecks = compared.flatMap((s) => [s.fast!.priceRight, s.fast!.customerRight]).filter((x): x is boolean => x !== null);
  const priceCustomer = pct(pcChecks.filter(Boolean).length, pcChecks.length);
  const times = last14.map((s) => s.fastMs).filter((x): x is number => x !== null);
  const speedS = times.length ? Math.round(times.reduce((a, b) => a + b, 0) / times.length / 100) / 10 : null;
  const under6 = pct(times.filter((t) => t < 6000).length, times.length);
  const tl = await lastTestList(storeId);

  const goals: Goal[] = [
    { id: "use", label: "Enough real use", done: days >= 14 && learningSteps.length >= 300, now: `${days} days · ${learningSteps.length} voice steps`, goal: "14 days and 300 voice steps" },
    { id: "match", label: "Haiku matches the final cart", done: haikuMatch !== null && haikuMatch >= 95 && compared.length >= 50, now: haikuMatch === null ? "Not yet" : `${haikuMatch}% of ${compared.length}`, goal: "95% (last 14 days)" },
    { id: "money", label: "Price and customer right", done: priceCustomer !== null && priceCustomer >= 99, now: priceCustomer === null ? "Not yet" : `${priceCustomer}%`, goal: "99% (last 14 days)" },
    { id: "list", label: "Test list", done: !!tl && tl.right === tl.total && tl.total === testListSize(), now: tl ? `${tl.right}/${tl.total}` : "Not run yet", goal: `${testListSize()}/${testListSize()}` },
    { id: "speed", label: "Speed", done: speedS !== null && speedS < 4 && (under6 ?? 0) >= 90, now: speedS === null ? "Not yet" : `${speedS} s average · ${under6}% under 6 s`, goal: "under 4 s, 9 in 10 under 6 s" },
  ];

  // After the switch: Haiku under 92% three days in a row (the days it was used) → "Haiku is slipping".
  let slipping = false;
  if (settings.mode === "haiku") {
    const byDay = new Map<string, { right: number; all: number }>();
    for (const s of steps.filter((x) => !x.learning && x.fast && (!settings.switchedAt || x.at >= settings.switchedAt))) {
      const d = byDay.get(s.day) ?? { right: 0, all: 0 };
      d.all++; if (s.fast!.match) d.right++;
      byDay.set(s.day, d);
    }
    const lastDays = [...byDay].sort(([a], [b]) => a.localeCompare(b)).slice(-3);
    slipping = lastDays.length === 3 && lastDays.every(([, d]) => d.right / d.all < 0.92);
  }

  return {
    mode: settings.mode, switchedAt: settings.switchedAt, goals, ready: goals.every((g) => g.done), slipping,
    days, steps: learningSteps.length, haikuMatch, sonnetMatch, priceCustomer, speedS, under6, testList: tl,
  };
}

/** The owner's tap: Switch to Haiku (only when every goal is met) or Go back to Sonnet (any time). */
export async function switchMode(storeId: string, to: VoiceMode): Promise<{ ok: true; mode: VoiceMode } | { ok: false; message: string }> {
  if (to === "haiku") {
    const p = await learningProgress(storeId);
    if (!p.ready) return { ok: false, message: "Not ready yet: every goal in Learning progress must have a tick first." };
  }
  await prisma.storeSettings.upsert({ where: { storeId }, create: { storeId, voiceMode: to, voiceSwitchedAt: new Date() }, update: { voiceMode: to, voiceSwitchedAt: new Date() } });
  return { ok: true, mode: to };
}

// ─────────────────────────────── the test list, kept ───────────────────────────────

/** A finished "Run the test list" (Haiku), kept in the voice log so the result outlives a server restart. */
export async function keepTestList(storeId: string, run: { reader: ReaderKind; model: string; right: number; total: number; avgMs: number; wrong: unknown[]; stopped: string | null }): Promise<void> {
  await prisma.voiceLog.create({ data: { storeId, userId: "system", screen: "test-list", heard: [], read: [run] as unknown as object } });
}

export async function lastTestList(storeId: string): Promise<{ right: number; total: number; at: string | null } | null> {
  const rows = await prisma.voiceLog.findMany({ where: { storeId, screen: "test-list" }, orderBy: { createdAt: "desc" }, take: 10, select: { read: true, createdAt: true } });
  for (const r of rows) {
    const run = ((r.read ?? []) as unknown as { reader: ReaderKind; right: number; total: number; stopped: string | null }[])[0];
    if (run && run.reader === "fast" && !run.stopped) return { right: run.right, total: run.total, at: r.createdAt.toISOString() };
  }
  return null;
}

// ─────────────────────────────── the voice log ───────────────────────────────

/** The last voice steps on every screen (owner): who spoke, where, the words heard, what the card said, what was kept. */
export async function voiceLogList(storeId: string, limit = 100) {
  const rows = await prisma.voiceLog.findMany({
    where: { storeId, screen: { notIn: ["test", "test-list"] } }, orderBy: { createdAt: "desc" }, take: Math.min(200, Math.max(1, limit)),
    select: { id: true, createdAt: true, userId: true, locationId: true, screen: true, typed: true, heard: true, read: true, check: true },
  });
  const users = await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.userId))] } }, select: { id: true, name: true } });
  const places = await prisma.warehouse.findMany({ where: { storeId }, select: { id: true, name: true } });
  const who = new Map(users.map((u) => [u.id, u.name?.trim() || "A login"]));
  const where = new Map(places.map((p) => [p.id, p.name]));
  return rows.map((r) => {
    const check = (r.check ?? {}) as StepCheck & { text?: string | null };
    const reads = (r.read ?? []) as unknown as ReadRow[];
    const main = reads.find((x) => x.main) ?? null;
    return {
      id: r.id, at: r.createdAt, who: who.get(r.userId) ?? "Someone", store: r.locationId ? where.get(r.locationId) ?? "" : "", screen: r.screen,
      heard: check.text ?? r.typed ?? null, reader: main?.model ?? null, error: main?.error ?? null,
      intent: main?.answer?.intent ?? null, rows: main?.answer?.actions.length ?? 0,
      outcome: check.kept?.outcome ?? null, practice: !!check.practice,
    };
  });
}

export { dailyLimit, usedToday };
