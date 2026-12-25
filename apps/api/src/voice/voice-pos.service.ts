// Voice ordering on the selling and stock screens (2026-12-19): one spoken step from the screen to a card.
//
//   listen   the main listening service (VOICE_MAIN_LISTENER, Google first); the next one when it fails
//   read     learning: Sonnet reads and the card shows its answer; Haiku reads the same words in the background
//            haiku:    Haiku reads; Sonnet reads too only when Haiku's answer fails the app checks
//            rules:    our own word rules read the plainest orders (free, no Claude); Haiku reads the rest
//            The word rules also read every sentence quietly in the other two modes, so
//            "Word rules" in Settings can show how often they would have been right.
//   log      the voice log (words only, never the recording, 30 days), then what the seller kept on the card
//
// Nothing here changes a cart, a price or stock: the screen shows a card and its own buttons do the rest, with the
// same rights and checks as tapping.

import { prisma } from "../persistence/prisma-repositories.js";
import { buildCatalog, catalogWords, cleanWords, type CatalogIds, type VoiceCatalog } from "./voice-catalog.js";
import { LISTENERS, listenWith, listenerReady, type Clip, type HeardResult, type ListenerId } from "./voice-listen.js";
import { readSentence, readStockSentence, readerModel, readerReady, type ReaderKind, type ReadResult } from "./voice-read.js";
import { claudeCart, compareToFinal, failsChecks, mapAnswer, type KeptStep, type PosAnswer, type ScreenCart, type VoiceScreen } from "./voice-pos.js";
import { dailyLimit, sellingPlaces, TEST_LIST_LOG, usedToday, YES_LOG, yesLimit, yesToday, type VoiceGroup } from "./voice.service.js";
import { isRunning, startTestList, testListSize } from "./voice-test-list.js";
import type { VoiceInput } from "./voice-answer.js";
import { readByRules } from "./voice-word-rules.js";
import { readFixed, readStockByRules } from "./voice-stock-word-rules.js";
import { buildStockCatalog, compareStock, mapStockAnswer, stockInput, stockWords, type StockPeople } from "./voice-stock.js";
import type { StockForm } from "./voice-stock-answer.js";

const DAY_MS = 86_400_000;
const MANILA_MS = 8 * 3_600_000;

/** "inventory" = the owner and the Inventory managers (stock screens only). */
export type VoiceWho = "owner" | "inventory" | "managers" | "all";
export type VoiceMode = "learning" | "haiku" | "rules";
/** Saving a stock change by a spoken "Yes, move": off (voice only fills) | practice (asks and listens, saves nothing) | on. */
export type VoiceSave = "off" | "practice" | "on";

/** What an owner's own command word may mean (a fixed list, so a word can never carry anything else to Claude). */
export const COMMAND_MEANINGS = {
  cost: "the cost (puhunan) of a rice",
  price: "the selling price of a rice",
  stock_in: "rice arrived (stock in)",
  count: "the number counted on the shelf",
  move: "move rice to another store",
  more: "add more of the rice just said",
  remove: "remove it",
  stock: "how many are left",
} as const;
export type CommandMeaning = keyof typeof COMMAND_MEANINGS;
export interface CommandWord { word: string; means: CommandMeaning }

/** The owner's list as saved: plain words only (letters, numbers, spaces), a known meaning, no repeats, 30 at most. */
export function cleanCommands(v: unknown): CommandWord[] {
  const out: CommandWord[] = [];
  const seen = new Set<string>();
  for (const x of Array.isArray(v) ? v : []) {
    if (!x || typeof x !== "object") continue;
    const { word: w, means } = x as Record<string, unknown>;
    const word = typeof w === "string" ? w.replace(/[^\p{L}\p{N}\s'-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 30) : "";
    if (word.length < 2 || typeof means !== "string" || !(means in COMMAND_MEANINGS) || seen.has(word.toLowerCase())) continue;
    seen.add(word.toLowerCase());
    out.push({ word, means: means as CommandMeaning });
    if (out.length >= 30) break;
  }
  return out;
}

/** The words as Claude reads them, after the rules and the catalog. */
export function commandText(list: CommandWord[]): string | undefined {
  if (!list.length) return undefined;
  return `## This store's own command words\nAt this store these words mean:\n${list.map((c) => `- ${JSON.stringify(c.word)} = ${COMMAND_MEANINGS[c.means]}`).join("\n")}`;
}

export interface VoiceSettings {
  who: VoiceWho;
  practice: boolean;
  /** Stock screens only: what a spoken "Yes, move" does. */
  save: VoiceSave;
  /** The owner's own command words. */
  commands: CommandWord[];
  mode: VoiceMode;
  switchedAt: Date | null;
  /** Speak on (true) or off per location (Warehouse.id). */
  on: Record<string, boolean>;
  /** The locations, for the switches (the Bodega: stock screens only). */
  places: { id: string; name: string; code: string | null; type: string }[];
}

const whoOf = (v: string | null | undefined, group: VoiceGroup = "pos"): VoiceWho => (v === "managers" || v === "all" || (v === "inventory" && group === "stock") ? v : "owner");
const saveOf = (v: string | null | undefined): VoiceSave => (v === "off" || v === "on" ? v : "practice");
const modeOf = (v: string | null | undefined): VoiceMode => (v === "haiku" || v === "rules" ? v : "learning");

/** Which switches a screen follows: the stock screens have their own, apart from selling and prices. */
export const groupOf = (screen: VoiceScreen): VoiceGroup => (screen === "inventory" ? "stock" : "pos");

export async function voiceSettings(storeId: string, group: VoiceGroup = "pos"): Promise<VoiceSettings> {
  const stock = group === "stock";
  const [s, places] = await Promise.all([
    prisma.storeSettings.findUnique({ where: { storeId }, select: { voiceWho: true, voicePractice: true, voiceMode: true, voiceSwitchedAt: true, voiceCommands: true, voiceStockWho: true, voiceStockPractice: true, voiceStockMode: true, voiceStockSwitchedAt: true, voiceStockSave: true } }),
    prisma.warehouse.findMany({ where: { storeId, isActive: true }, select: { id: true, name: true, code: true, type: true, voiceOn: true, voiceStockOn: true }, orderBy: [{ code: "asc" }, { name: "asc" }] }),
  ]);
  return {
    who: whoOf(stock ? s?.voiceStockWho : s?.voiceWho, group), practice: !!(stock ? s?.voiceStockPractice : s?.voicePractice),
    save: stock ? saveOf(s?.voiceStockSave) : "off",
    mode: modeOf(stock ? s?.voiceStockMode : s?.voiceMode), switchedAt: (stock ? s?.voiceStockSwitchedAt : s?.voiceSwitchedAt) ?? null,
    commands: cleanCommands(s?.voiceCommands),
    on: Object.fromEntries(places.map((p) => [p.id, stock ? p.voiceStockOn : p.voiceOn])),
    places: places.filter((p) => p.type !== "BUFFER").map(({ id, name, code, type }) => ({ id, name, code, type })),
  };
}

export interface SettingsPatch { who?: VoiceWho; practice?: boolean; save?: VoiceSave; on?: Record<string, boolean> }

/** The owner's switches. Only locations of this business can be switched. */
export async function saveVoiceSettings(storeId: string, patch: SettingsPatch, group: VoiceGroup = "pos"): Promise<VoiceSettings> {
  const stock = group === "stock";
  const data: { voiceWho?: string; voicePractice?: boolean; voiceStockWho?: string; voiceStockPractice?: boolean; voiceStockSave?: string } = {};
  if (patch.who) data[stock ? "voiceStockWho" : "voiceWho"] = whoOf(patch.who, group);
  if (typeof patch.practice === "boolean") data[stock ? "voiceStockPractice" : "voicePractice"] = patch.practice;
  if (stock && patch.save) data.voiceStockSave = saveOf(patch.save);
  if (Object.keys(data).length) await prisma.storeSettings.upsert({ where: { storeId }, create: { storeId, ...data }, update: data });
  for (const [id, on] of Object.entries(patch.on ?? {})) {
    if (typeof on !== "boolean") continue;
    await prisma.warehouse.updateMany({ where: { id, storeId }, data: stock ? { voiceStockOn: on } : { voiceOn: on } });
  }
  return voiceSettings(storeId, group);
}

/** The owner's own command words (Settings › Voice ordering). Returns the list as saved. */
export async function saveCommandWords(storeId: string, list: unknown): Promise<CommandWord[]> {
  const commands = cleanCommands(list);
  await prisma.storeSettings.upsert({ where: { storeId }, create: { storeId, voiceCommands: commands as unknown as object }, update: { voiceCommands: commands as unknown as object } });
  return commands;
}

/**
 * Who may tap Speak: the owner always; managers, store heads and the Inventory manager (stock screens only, the
 * only screens that login has) when "managers"; every counter login when "all".
 */
export function mayUseVoice(who: VoiceWho, role: string, isHead = false): boolean {
  if (["OWNER", "STORE_OWNER", "PLATFORM_ADMIN"].includes(role)) return true;
  if (who === "inventory") return role === "INVENTORY";
  if (who === "managers") return role === "MANAGER" || role === "INVENTORY" || isHead;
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
  /** Stock screens: which form the words were said on. */
  form?: StockForm;
}

export type StepReader = ReaderKind | "rules";
export interface StepRead { reader: StepReader; model: string; ms: number; error: string | null; answer: PosAnswer | null; check: string | null }

export interface StepResult {
  id: string;
  heard: string | null;
  service: string | null;
  /** The answer the card shows (null when nothing could be read: `error` says why in plain words). */
  answer: PosAnswer | null;
  error: string | null;
  reader: StepReader | null;
  model: string | null;
  /** From the server getting the recording to the answer (ms). */
  ms: number;
}

/** The porters, suppliers and open supplier orders a stock sentence may name at one place (a store's own porters and those who work everywhere). */
export async function stockPeople(storeId: string, locationId: string): Promise<StockPeople> {
  const [porters, suppliers, used, orders] = await Promise.all([
    prisma.kargador.findMany({ where: { storeId, isActive: true, OR: [{ homeLocationId: locationId }, { homeLocationId: null }] }, select: { id: true, name: true }, orderBy: { name: "asc" }, take: 60 }),
    prisma.supplier.findMany({ where: { storeId }, select: { name: true }, orderBy: { name: "asc" }, take: 60 }),
    prisma.stockIn.findMany({ where: { storeId, supplierName: { not: null } }, select: { supplierName: true }, distinct: ["supplierName"], orderBy: { createdAt: "desc" }, take: 40 }),
    prisma.purchaseOrder.findMany({ where: { storeId, locationId, status: { in: ["OPEN", "PARTLY"] } }, select: { id: true, docNumber: true, supplierName: true, lines: { select: { productId: true, quantity: true, receivedQty: true } } }, orderBy: { createdAt: "desc" }, take: 20 }),
  ]);
  const productIds = [...new Set(orders.flatMap((o) => o.lines.map((l) => l.productId)))];
  const loose = new Set((productIds.length ? await prisma.product.findMany({ where: { storeId, id: { in: productIds }, stockBaseUnit: "g", stockBaseQuantity: 1 }, select: { id: true } }) : []).map((p) => p.id));
  return {
    porters, suppliers: cleanWords([...suppliers.map((s) => s.name), ...used.map((s) => s.supplierName ?? "")]).slice(0, 60),
    orders: orders.map((o) => ({ id: o.id, docNumber: o.docNumber, supplierName: o.supplierName, lines: o.lines.filter((l) => l.quantity > l.receivedQty).map((l) => ({ productId: l.productId, left: l.quantity - l.receivedQty, loose: loose.has(l.productId) })) })),
  };
}

const readOf = (r: ReadResult<unknown>, answer: PosAnswer | null): StepRead => ({ reader: r.reader, model: r.model, ms: r.ms, error: r.error, answer, check: r.error ? null : failsChecks(answer) });
const toRead = (r: ReadResult, ids: CatalogIds, lineKeys: Map<string, string>): StepRead => {
  return readOf(r, r.answer ? mapAnswer(r.answer, ids, lineKeys) : null);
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
  const group = groupOf(req.screen);
  const settings = await voiceSettings(req.storeId, group);
  const stock = group === "stock" ? buildStockCatalog(catalog, ids, await stockPeople(req.storeId, req.locationId)) : null;
  const words = stock ? stockWords(stock.catalog) : catalogWords(catalog);

  // 1. Listen: the main service, then the next one when it fails (an outage costs one more second, not the sale).
  const heard: HeardResult[] = [];
  let text: string | null = req.typed ?? null;
  let service: string | null = req.typed ? "typed" : null;
  if (req.clip && !text) {
    for (const id of listenOrder(env)) {
      const h = await listenWith(id, req.clip, words, env);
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
  const forStock = stock ? stockInput(req.form ?? "home", req.cart, ids, req.previous ?? "", text ?? "") : null;
  /** One reader on this sentence, by the rules of the screen it was said on. */
  const readBy = async (kind: ReaderKind, extra?: string): Promise<StepRead> => {
    if (stock && forStock) {
      const r = await readStockSentence(kind, stock.catalog, forStock, env, extra);
      return readOf(r, r.answer ? mapStockAnswer(r.answer, ids, stock.stockIds) : null);
    }
    return toRead(await readSentence(kind, catalog, input, env, extra), ids, lineKeys);
  };
  const reads: StepRead[] = [];
  let main: StepRead | null = null;
  // What goes after the rules and the catalog: the owner's own command words (both readers) and, for Haiku, real
  // sentences of this store (Sonnet is the teacher: it reads without them).
  const own = commandText(settings.commands);
  const extraFor = async (kind: ReaderKind): Promise<string | undefined> =>
    [own, kind === "fast" && input.screen === "pos" ? await storeExamples(req.storeId, ids) : undefined].filter(Boolean).join("\n\n") || undefined;
  // The word rules (POS, and Count and Stock in): free and instant. Shown only in "rules" mode; kept quietly otherwise.
  let rules: StepRead | null = null;
  if (text && input.screen === "pos") {
    const t0 = Date.now();
    const byRules = readByRules(catalog, input);
    if (byRules) {
      const answer = mapAnswer(byRules, ids, lineKeys);
      rules = { reader: "rules", model: RULES_NAME, ms: Date.now() - t0, error: null, answer, check: failsChecks(answer) };
      reads.push(rules);
    }
  }
  // On a stock form a whole sentence that means one thing ("tapos na", "ibalik mo") never needs Claude, in any mode.
  let plain = false;
  if (text && stock && forStock) {
    const t0 = Date.now();
    const fixed = readFixed(forStock);
    const byRules = fixed ?? readStockByRules(stock.catalog, forStock);
    if (byRules) {
      const answer = mapStockAnswer(byRules, ids, stock.stockIds);
      rules = { reader: "rules", model: RULES_NAME, ms: Date.now() - t0, error: null, answer, check: failsChecks(answer) };
      reads.push(rules);
      if (fixed) { main = rules; plain = true; }
    }
  }
  if (text && settings.mode === "rules" && rules && !rules.check) main = rules;
  if (text && !main) {
    const first: ReaderKind = settings.mode === "learning" ? "strong" : "fast";
    main = await readBy(first, first === "fast" ? await extraFor("fast") : own);
    reads.push(main);
    // Haiku's answer failed the app checks (or Haiku failed): Sonnet reads it and its answer is shown.
    if (first === "fast" && (main.error || main.check)) {
      const backup = await readBy("strong", own);
      reads.push(backup);
      if (!backup.error && !backup.check) main = backup;
    }
  }
  // Numbers that fail the app checks (a count of 5,000, a price below zero) never reach a card. Ids not on the
  // list are different: they were dropped above, and the card asks for what is missing.
  const unsafe = !!main?.answer && !!main.check && !main.check.startsWith("ids not on the list");
  const ms = Date.now() - started;
  const hearError = heard.length && !text ? heard[heard.length - 1]!.error : null;
  const error = !text
    ? (hearError === "Heard nothing." ? "Didn't hear anything. Speak after the beep, close to the microphone." : hearError ?? "No listening service is set up on the server.")
    : unsafe ? "Could not read the numbers. Say again, or tap."
      : main?.answer ? null : main?.error ?? "Could not read it. Say again, or tap.";

  await dropOld(req.storeId);
  const row = await prisma.voiceLog.create({
    data: {
      storeId: req.storeId, locationId: req.locationId, userId: req.userId, screen: req.screen,
      seconds: req.seconds ?? null, mic: req.mic?.slice(0, 120) ?? null, typed: req.typed ?? null,
      heard: heard as unknown as object,
      read: reads.map((r) => ({ ...r, main: r === main, ...(r === rules && r !== main ? { shadow: true } : {}) })) as unknown as object,
      check: { mode: settings.mode, practice: settings.practice, ms, text, previous: input.previous || null, cartLines: cart.lines.length, ...(forStock ? { form: forStock.form } : {}) } as unknown as object,
    },
    select: { id: true },
  });

  // 3. Learning: Haiku reads the same words quietly; its answer is kept for "Haiku matches the final cart".
  if (text && !plain && settings.mode === "learning" && readerReady(env)) {
    const p = (async () => {
      const shadow = await readBy("fast", await extraFor("fast"));
      const now = await prisma.voiceLog.findUnique({ where: { id: row.id }, select: { read: true } });
      if (!now) return;
      await prisma.voiceLog.update({ where: { id: row.id }, data: { read: [...((now.read ?? []) as unknown[]), { ...shadow, main: false, shadow: true }] as unknown as object } });
    })().catch(() => undefined);
    shadows.add(p);
    void p.finally(() => shadows.delete(p));
  }

  return { id: row.id, heard: text, service, answer: unsafe ? null : main?.answer ?? null, error, reader: main?.reader ?? null, model: main?.model ?? null, ms };
}

/** The words of a spoken answer to a read-back, so the listening service spells them right. */
const YES_WORDS = ["Yes, move", "Yes, receive", "Yes, submit", "Yes, resack", "Yes, write off", "Yes, cancel", "Oo, ilipat", "Oo, tanggapin", "Oo, i-submit", "Oo", "cancel", "ulitin mo"];

/**
 * The answer to "Say Yes, move" (2026-12-25): sound to words, and nothing else. No Claude, no reading, no saving: the
 * screen checks the exact words itself. Not counted in the daily limit; its own much higher cap stops a runaway screen.
 */
export async function hearYes(req: { storeId: string; userId: string; locationId: string; clip: Clip; seconds?: number; mic?: string; about: string }, env: NodeJS.ProcessEnv = process.env): Promise<{ heard: string | null; error: string | null }> {
  if ((await yesToday(req.storeId)) >= yesLimit(env)) return { heard: null, error: "Too many spoken answers today. Tap the button." };
  const heard: HeardResult[] = [];
  let text: string | null = null;
  for (const id of listenOrder(env)) {
    const h = await listenWith(id, req.clip, YES_WORDS, env);
    heard.push(h);
    if (h.text) { text = h.text; break; }
    if (h.error === "Heard nothing.") break;
  }
  await prisma.voiceLog.create({
    data: {
      storeId: req.storeId, locationId: req.locationId, userId: req.userId, screen: YES_LOG, seconds: req.seconds ?? null, mic: req.mic?.slice(0, 120) ?? null,
      heard: heard as unknown as object, read: [], check: { text, about: req.about.slice(0, 20) } as unknown as object,
    },
  });
  return { heard: text, error: text ? null : "Didn't hear a yes. Say it again, or tap." };
}

// ─────────────────────────────── learning carried to Haiku ───────────────────────────────

const EXAMPLES_MAX = 30;
const examplesByStore = new Map<string, { day: string; text: string | undefined }>();
/** Tests start each case with no remembered examples. */
export const forgetExamples = (): void => examplesByStore.clear();

/**
 * Up to 30 real sentences of this business and what the seller kept for each, in plain words, for Haiku to read
 * with the rules ("learning carried to Haiku"). Only whole new orders (empty cart, nothing said before), from the
 * voice log's 30 days; never practice. Made once a day per business so Claude's cache of the prompt holds all day.
 */
export async function storeExamples(storeId: string, ids: CatalogIds, now = new Date()): Promise<string | undefined> {
  const day = dayOf(now);
  const had = examplesByStore.get(storeId);
  if (had?.day === day) return had.text;
  const rows = await prisma.voiceLog.findMany({
    where: { storeId, screen: { in: ["pos", "preorder"] }, createdAt: { gte: new Date(now.getTime() - 30 * DAY_MS) } },
    select: { check: true }, orderBy: { createdAt: "desc" }, take: 600,
  });
  const nameOf = (kind: "product" | "customer" | "store", appId: string | null): string | null => {
    if (!appId) return null;
    for (const [short, app] of ids[kind]) if (app === appId) return ids.name.get(short) ?? null;
    return null;
  };
  const lines: string[] = [];
  const seen = new Set<string>();
  for (const r of rows) {
    if (lines.length >= EXAMPLES_MAX) break;
    const c = (r.check ?? {}) as StepCheck & { text?: string | null; previous?: string | null; cartLines?: number };
    const said = c.text?.replace(/\s+/g, " ").trim();
    const kept = c.kept;
    if (!said || said.length > 160 || c.practice || c.previous || c.cartLines !== 0 || !kept || kept.outcome === "cancel" || !kept.rows?.length) continue;
    if (seen.has(said.toLowerCase())) continue;
    const parts: string[] = [];
    if (kept.customer?.walkIn) parts.push("customer: walk-in");
    else if (kept.customer?.customerId) { const n = nameOf("customer", kept.customer.customerId); if (!n) continue; parts.push(`customer: ${n}`); }
    else if (kept.customer?.newName) parts.push(`new customer: ${kept.customer.newName}`);
    let ok = true;
    for (const row of kept.rows) {
      const product = nameOf("product", row.productId);
      if (row.op !== "add" || !product || row.qty === null) { ok = false; break; }
      const from = row.sourceStoreId === "ANY" ? "any store that has it" : nameOf("store", row.sourceStoreId);
      parts.push(`add ${row.qty} × ${product}${row.price !== null ? ` at ₱${row.price} each` : ""}${from ? `, from ${from}` : ""}`);
    }
    if (!ok) continue;
    seen.add(said.toLowerCase());
    lines.push(`- ${JSON.stringify(said)} → ${parts.join("; ")}`);
  }
  const text = lines.length >= 3
    ? `## How this store's sellers talk\nReal sentences heard at this store and what the seller kept on the card. Use them to learn this store's words and habits. The rules above still decide, and the catalog is the only source of ids.\n${lines.join("\n")}`
    : undefined;
  examplesByStore.set(storeId, { day, text });
  return text;
}

/** Voice log rows that are tests, not something said on a screen. */
const NOT_STEPS = ["test", YES_LOG, ...Object.values(TEST_LIST_LOG)];

/** The name the voice log shows for a sentence our own word rules read. */
export const RULES_NAME = "word rules";

async function dropOld(storeId: string): Promise<void> {
  await prisma.voiceLog.deleteMany({ where: { storeId, createdAt: { lt: new Date(Date.now() - 30 * DAY_MS) } } });
}

/** A word the seller used for the rice or customer they picked on the card (learned, waits for the owner). */
export interface LearnedWord { kind: "product" | "customer"; word: string; targetId: string }

/** What the seller kept on the card (for the learning goals), plus words learned from their picks. */
export async function saveKept(storeId: string, id: string, kept: KeptStep, learned: LearnedWord[] = [], userId?: string): Promise<boolean> {
  // Only the login that spoke may say what was kept (the screen sends it right after its own step).
  const row = await prisma.voiceLog.findFirst({ where: { id, storeId, ...(userId ? { userId } : {}), screen: { notIn: NOT_STEPS } }, select: { id: true, check: true, typed: true, read: true } });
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

/** "Word rules" in Settings: how the free reader would have done, and whether the owner may turn it on. */
export interface WordRulesProgress {
  /** Of the selling sentences of the last 14 days, how many the rules could read. */
  read: number;
  of: number;
  /** Right in a row, counted back from the newest sentence the rules read and the seller answered. */
  streak: number;
  goals: Goal[];
  ready: boolean;
  /** Rules mode: two or more misses in the last 7 days. */
  slipping: boolean;
}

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
  wordRules: WordRulesProgress;
}

/** "When to switch": the five goals, from the voice log of the selling screens, or of the stock screens on their own. */
export async function learningProgress(storeId: string, now = new Date(), group: VoiceGroup = "pos"): Promise<Progress> {
  const settings = await voiceSettings(storeId, group);
  const stock = group === "stock";
  const compare = stock ? compareStock : compareToFinal;
  const listSize = testListSize(group);
  const since = new Date(now.getTime() - 30 * DAY_MS);
  const rows = await prisma.voiceLog.findMany({
    where: { storeId, screen: { in: stock ? ["inventory"] : ["pos", "preorder"] }, createdAt: { gte: since } },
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
    const byRules = reads.find((x) => x.reader === "rules");
    const kept = check.kept;
    return {
      rulesRead: !!byRules,
      rules: kept && byRules ? compare(byRules.answer, kept) : null,
      at: r.createdAt, day: dayOf(r.createdAt), learning: (check.mode ?? "learning") === "learning", practice: !!check.practice,
      fast: kept && fast ? compare(fast.answer, kept) : null,
      strong: kept && strong ? compare(strong.answer, kept) : null,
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
  const tl = await lastTestList(storeId, group);

  // Word rules (phase 3): 50 right in a row, then a week with no miss, and only after Haiku took over.
  const judged = steps.filter((s) => s.rules && !s.practice);
  let streak = 0;
  for (let i = judged.length - 1; i >= 0 && judged[i]!.rules!.match; i--) streak++;
  const weekAgo = now.getTime() - 7 * DAY_MS;
  const missesThisWeek = judged.filter((s) => s.at.getTime() >= weekAgo && !s.rules!.match).length;
  const watchedAWeek = judged.length > 0 && judged[0]!.at.getTime() <= weekAgo;
  const ruleGoals: Goal[] = [
    { id: "haiku", label: "Haiku is the reader", done: settings.mode !== "learning", now: settings.mode === "learning" ? "Still learning with Sonnet" : "Yes", goal: "after Switch to Haiku" },
    { id: "row", label: "Right in a row", done: streak >= 50, now: `${streak}`, goal: "50" },
    { id: "week", label: "A week with no miss", done: watchedAWeek && missesThisWeek === 0, now: !judged.length ? "Not yet" : missesThisWeek ? `${missesThisWeek} missed this week` : watchedAWeek ? "No miss" : "Under a week so far", goal: "7 days" },
  ];
  const wordRules: WordRulesProgress = {
    read: last14.filter((s) => s.rulesRead).length, of: last14.length, streak, goals: ruleGoals, ready: ruleGoals.every((g) => g.done),
    slipping: settings.mode === "rules" && missesThisWeek >= 2,
  };

  const goals: Goal[] = [
    { id: "use", label: "Enough real use", done: days >= 14 && learningSteps.length >= 300, now: `${days} days · ${learningSteps.length} voice steps`, goal: "14 days and 300 voice steps" },
    { id: "match", label: stock ? "Haiku matches the form as kept" : "Haiku matches the final cart", done: haikuMatch !== null && haikuMatch >= 95 && compared.length >= 50, now: haikuMatch === null ? "Not yet" : `${haikuMatch}% of ${compared.length}`, goal: "95% (last 14 days)" },
    { id: "money", label: stock ? "Numbers right" : "Price and customer right", done: priceCustomer !== null && priceCustomer >= 99, now: priceCustomer === null ? "Not yet" : `${priceCustomer}%`, goal: "99% (last 14 days)" },
    { id: "list", label: "Test list", done: !!tl && tl.right === tl.total && tl.total === listSize, now: tl ? `${tl.right}/${tl.total}` : "Not run yet", goal: `${listSize}/${listSize}` },
    { id: "speed", label: "Speed", done: speedS !== null && speedS < 4 && (under6 ?? 0) >= 90, now: speedS === null ? "Not yet" : `${speedS} s average · ${under6}% under 6 s`, goal: "under 4 s, 9 in 10 under 6 s" },
  ];

  // After the switch: Haiku under 92% three days in a row (the days it was used) → "Haiku is slipping".
  let slipping = false;
  if (settings.mode !== "learning") { // on word rules too: Haiku still reads everything the rules leave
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
    days, steps: learningSteps.length, haikuMatch, sonnetMatch, priceCustomer, speedS, under6, testList: tl, wordRules,
  };
}

/**
 * The owner's tap: Switch to Haiku (only when every goal is met), Turn on word rules (only when its goals are met),
 * or go back a step (any time: word rules → Haiku, Haiku → Sonnet).
 */
export async function switchMode(storeId: string, to: VoiceMode, group: VoiceGroup = "pos"): Promise<{ ok: true; mode: VoiceMode } | { ok: false; message: string }> {
  if (to !== "learning") {
    const p = await learningProgress(storeId, new Date(), group);
    if (to === "haiku" && p.mode === "learning" && !p.ready) return { ok: false, message: "Not ready yet: every goal in Learning progress must have a tick first." };
    if (to === "rules" && !p.wordRules.ready) return { ok: false, message: "Not ready yet: every goal in Word rules must have a tick first." };
  }
  const data = group === "stock" ? { voiceStockMode: to, voiceStockSwitchedAt: new Date() } : { voiceMode: to, voiceSwitchedAt: new Date() };
  await prisma.storeSettings.upsert({ where: { storeId }, create: { storeId, ...data }, update: data });
  return { ok: true, mode: to };
}

// ─────────────────────────────── the test list, kept ───────────────────────────────

/** A finished "Run the test list" (Haiku), kept in the voice log so the result outlives a server restart. */
export async function keepTestList(storeId: string, run: { reader: ReaderKind; model: string; right: number; total: number; avgMs: number; wrong: unknown[]; stopped: string | null }, group: VoiceGroup = "pos"): Promise<void> {
  await prisma.voiceLog.create({ data: { storeId, userId: "system", screen: TEST_LIST_LOG[group], heard: [], read: [run] as unknown as object } });
}

export async function lastTestList(storeId: string, group: VoiceGroup = "pos"): Promise<{ right: number; total: number; at: string | null } | null> {
  const rows = await prisma.voiceLog.findMany({ where: { storeId, screen: TEST_LIST_LOG[group] }, orderBy: { createdAt: "desc" }, take: 10, select: { read: true, createdAt: true } });
  for (const r of rows) {
    const run = ((r.read ?? []) as unknown as { reader: ReaderKind; right: number; total: number; stopped: string | null }[])[0];
    if (run && run.reader === "fast" && !run.stopped) return { right: run.right, total: run.total, at: r.createdAt.toISOString() };
  }
  return null;
}

const HOUR_MS = 3_600_000;
const testListLooked = new Map<string, number>();

/**
 * The plan's "test list re-run": the 257 sentences go through Haiku again by themselves when the last whole run is
 * old (a day while learning, a week after the switch), so the "Test list" goal and a Claude model change are caught
 * without the owner tapping. Called when a selling screen asks for the voice status (the server sleeps at night, so
 * there is no clock to hang it on); looks at most once an hour per business. Returns true when a run was started.
 */
export async function refreshTestList(storeId: string, mode: VoiceMode, env: NodeJS.ProcessEnv = process.env, now = Date.now(), group: VoiceGroup = "pos"): Promise<boolean> {
  if (!readerReady(env)) return false;
  const key = `${storeId}:${group}`;
  if (now - (testListLooked.get(key) ?? 0) < HOUR_MS) return false;
  testListLooked.set(key, now);
  if (isRunning(storeId)) return false;
  const last = await lastTestList(storeId, group);
  const every = mode === "learning" ? DAY_MS : 7 * DAY_MS;
  if (last?.at && now - Date.parse(last.at) < every) return false;
  // Two at a time (the owner's own run uses four): it shares the Claude account's requests a minute with real orders.
  startTestList(storeId, "fast", { model: readerModel("fast", env).model, concurrency: 2, group, onDone: (run) => keepTestList(storeId, run, group) });
  return true;
}

// ─────────────────────────────── the voice log ───────────────────────────────

/** The last voice steps on every screen (owner): who spoke, where, the words heard, what the card said, what was kept. */
export async function voiceLogList(storeId: string, limit = 100) {
  const rows = await prisma.voiceLog.findMany({
    where: { storeId, screen: { notIn: NOT_STEPS } }, orderBy: { createdAt: "desc" }, take: Math.min(200, Math.max(1, limit)),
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
