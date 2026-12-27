// Photo of paper, step 0: the paper test (Settings, owner only). The owner's own papers grade the readers.
//
// Every paper is read by all four readers and fixed once by the owner. The fixed copy is the truth; from there the app
// grades by itself, with the very same checks the store will use (paper-check.ts). Nothing here touches stock or money.
//
// It passes for a pair (one of Claude's and Google's) when no wrong number and no wrong rice turned green, at least 9
// of 10 lines needed no fixing, and the photo was faster than typing on 10 papers timed both ways. The cheapest pair
// that passes is the one to use. Until one does, no photo is read in the stores: photos are only kept as proof.

import type { PaperTest, Prisma } from "@prisma/client";
import { manilaDate } from "../domain/reports.js";
import { prisma } from "../persistence/prisma-repositories.js";
import { cleanWords } from "../voice/voice-catalog.js";
import { checkPaper, type PaperCheck } from "./paper-check.js";
import type { PaperAnswer, SecondAnswer } from "./paper-answer.js";
import { isPaperKind, PHOTO_MODES, photoDailyLimit, photoMode, type PaperKind } from "./paper-kinds.js";
import { WRITTEN_NAMES, type PaperProduct } from "./paper-names.js";
import {
  CLAUDE_READERS, costOf, firstOf, isPhotoPair, PHOTO_PAIRS, paperList, paperReaderReady, READER_LABEL, readSecond, readWhole, type ClaudeReader, type PaperReader, type PhotoPair, type Read, type Usage,
} from "./paper-read.js";
import { bytes, conflict, invalid, missing, paperProducts, photoFrom, readToday, type PaperResult, type PhotoIn } from "./paper.service.js";

export const TRAPS = ["WRONG_SUM", "CROSSED", "SAME_PRICE", "NO_SIZE", "WRONG_DATE", "NO_PRICES"] as const;
export type Trap = (typeof TRAPS)[number];
export const TRAP_LABEL: Record<Trap, string> = { WRONG_SUM: "The paper's own sum is wrong", CROSSED: "A crossed-out line", SAME_PRICE: "Two rice with the same price", NO_SIZE: "No size written", WRONG_DATE: "A wrong date", NO_PRICES: "No prices at all" };
export const GOAL = { papers: 30, traps: 6, timed: 10, rightPercent: 90 } as const;
/** Only for the "about ₱" beside each pair (25 December 2026). */
const PESOS_PER_DOLLAR = 64;
/** The test has its own limit, so a stuck screen cannot keep reading. */
const TEST_A_DAY = 60;

export interface TruthLine { productId: string; quantity: number }
export interface Truth { kind: PaperKind; lines: TruthLine[] }
export interface TestAnswers { products?: Record<string, string>; sonnet?: Read<PaperAnswer>; opus?: Read<PaperAnswer>; fable?: Read<PaperAnswer>; gemini?: Read<SecondAnswer> }

// ───────────────────────── grading (pure) ─────────────────────────

export interface PaperGrade { green: number; wrongGreen: number; right: number; lines: number }

const near = (a: number, b: number) => Math.abs(a - b) < 0.0005;
/** One paper, one pair: which lines the store would have seen green, and which rice and numbers were right as shown. */
export function gradePaper(check: PaperCheck, truth: Truth): PaperGrade {
  const left = truth.lines.map((l) => ({ ...l }));
  const take = (productId: string | null, n: number | null): boolean => {
    const at = left.findIndex((l) => l.productId === productId && n !== null && near(l.quantity, n));
    if (at < 0) return false;
    left.splice(at, 1);
    return true;
  };
  const rice = check.lines.filter((l) => l.what === "rice");
  // Green lines are matched first: a yellow line never uses up the place of a green one.
  let wrongGreen = 0, right = 0;
  const greens = rice.filter((l) => l.state === "green");
  for (const l of greens) if (take(l.productId, l.paper)) right++; else wrongGreen++;
  for (const l of rice.filter((x) => x.state === "yellow")) if (take(l.productId, l.paper)) right++;
  return { green: greens.length, wrongGreen, right, lines: truth.lines.length };
}

export interface PairScore { pair: PhotoPair; label: string; papers: number; green: number; wrongGreen: number; lines: number; right: number; rightPercent: number; pesosEach: number; failed: number; passes: boolean; why: string[] }
export interface TestScore { papers: number; fixed: number; traps: Trap[]; timed: number; photoSeconds: number; typingSeconds: number; faster: boolean | null; pairs: PairScore[]; best: PhotoPair | null }

export interface Graded { trap: string | null; truth: Truth | null; answers: TestAnswers; photoSeconds: number | null; typingSeconds: number | null }

export function scoreTest(rows: readonly Graded[], products: readonly PaperProduct[]): TestScore {
  const fixed = rows.filter((r): r is Graded & { truth: Truth } => !!r.truth);
  const traps = TRAPS.filter((t) => fixed.some((r) => r.trap === t));
  const timed = rows.filter((r) => r.photoSeconds && r.typingSeconds);
  const photo = timed.reduce((s, r) => s + r.photoSeconds!, 0), typing = timed.reduce((s, r) => s + r.typingSeconds!, 0);
  const faster = timed.length ? photo < typing : null;
  const pairs = PHOTO_PAIRS.map((pair): PairScore => {
    const reader = firstOf(pair);
    const t = { papers: 0, green: 0, wrongGreen: 0, lines: 0, right: 0, cost: 0, failed: 0 };
    for (const r of fixed) {
      const first = r.answers[reader], second = r.answers.gemini;
      t.papers++;
      t.cost += costOf(reader, (first?.usage ?? null) as Usage | null) + costOf("gemini", (second?.usage ?? null) as Usage | null);
      if (!first?.answer || !second?.answer) { t.failed++; if (!r.trap) t.lines += r.truth.lines.length; continue; } // read by hand: every line needed fixing
      const g = gradePaper(checkPaper({ kind: r.truth.kind, main: first.answer, second: second.answer, products, productOf: (x) => r.answers.products?.[x] ?? null }), r.truth);
      t.green += g.green; t.wrongGreen += g.wrongGreen;
      // The six traps are made to need a person, so they count for wrong green lines only.
      if (!r.trap) { t.lines += g.lines; t.right += g.right; }
    }
    const rightPercent = t.lines ? Math.floor((t.right * 1000) / t.lines) / 10 : 0;
    const why: string[] = [];
    if (fixed.length < GOAL.papers) why.push(`${GOAL.papers - fixed.length} more papers to add and fix`);
    if (traps.length < GOAL.traps) why.push(`${GOAL.traps - traps.length} of the ${GOAL.traps} hard papers are missing`);
    if (timed.length < GOAL.timed) why.push(`${GOAL.timed - timed.length} more papers to time both ways`);
    else if (!faster) why.push("The photo was not faster than typing");
    if (t.wrongGreen) why.push(`${t.wrongGreen} wrong line${t.wrongGreen === 1 ? "" : "s"} turned green`);
    if (t.lines && rightPercent < GOAL.rightPercent) why.push(`Only ${rightPercent}% of the lines needed no fixing`);
    return { pair, label: `${READER_LABEL[reader]} + ${READER_LABEL.gemini}`, papers: t.papers, green: t.green, wrongGreen: t.wrongGreen, lines: t.lines, right: t.right, rightPercent, pesosEach: t.papers ? Math.round((t.cost / t.papers) * PESOS_PER_DOLLAR * 100) / 100 : 0, failed: t.failed, passes: why.length === 0, why };
  });
  const best = pairs.filter((p) => p.passes).sort((a, b) => a.pesosEach - b.pesosEach)[0]?.pair ?? null;
  return { papers: rows.length, fixed: fixed.length, traps: [...traps], timed: timed.length, photoSeconds: photo, typingSeconds: typing, faster, pairs, best };
}

// ───────────────────────── the page ─────────────────────────

const graded = (t: Pick<PaperTest, "trap" | "truth" | "answers" | "photoSeconds" | "typingSeconds">): Graded => ({ trap: t.trap, truth: t.truth as unknown as Truth | null, answers: t.answers as unknown as TestAnswers, photoSeconds: t.photoSeconds, typingSeconds: t.typingSeconds });
const trapOf = (v: unknown): Trap | null => ((TRAPS as readonly unknown[]).includes(v) ? (v as Trap) : null);

export async function testList(storeId: string) {
  const [rows, products] = await Promise.all([prisma.paperTest.findMany({ where: { storeId }, orderBy: { number: "asc" } }), paperProducts(storeId, null)]);
  return {
    goal: GOAL, traps: TRAPS.map((id) => ({ id, label: TRAP_LABEL[id] })), score: scoreTest(rows.map(graded), products),
    ready: { claude: paperReaderReady("sonnet"), gemini: paperReaderReady("gemini") }, readers: ([...CLAUDE_READERS, "gemini"] as PaperReader[]).map((id) => ({ id, label: READER_LABEL[id] })),
    papers: rows.map((t) => {
      const a = t.answers as unknown as TestAnswers;
      return { id: t.id, number: t.number, trap: t.trap, fixed: !!t.truth, photoSeconds: t.photoSeconds, typingSeconds: t.typingSeconds, read: ([...CLAUDE_READERS, "gemini"] as const).filter((r) => a[r]?.answer).length, tried: !!a.gemini, createdAt: t.createdAt.toISOString() };
    }),
  };
}

export async function addTestPaper(storeId: string, userId: string, input: PhotoIn & { trap?: unknown }): Promise<PaperResult<{ id: string; number: number }>> {
  const photo = photoFrom(input);
  if (!photo) return invalid("That photo could not be used. Take it again.");
  const had = await prisma.paperPhoto.findFirst({ where: { storeId, testId: { not: null }, hash: photo.hash }, select: { test: { select: { id: true, number: true } } } });
  if (had?.test) return { ok: true, value: had.test }; // the same photo: the same test paper
  for (let i = 0; i < 3; i++) {
    const last = await prisma.paperTest.aggregate({ where: { storeId }, _max: { number: true } });
    try {
      return { ok: true, value: await prisma.paperTest.create({ data: { storeId, number: (last._max.number ?? 0) + 1, trap: trapOf(input.trap), createdById: userId, photos: { create: { storeId, page: 1, hash: photo.hash, big: bytes(photo.big), small: bytes(photo.small) } } }, select: { id: true, number: true } }) };
    } catch (e) { if ((e as { code?: string }).code !== "P2002") throw e; }
  }
  return conflict("Try again.");
}

/** All four readers, at the same time. A reader that already answered is not asked (or paid) again. */
export async function readTestPaper(storeId: string, id: string): Promise<PaperResult<{ read: number; errors: string[] }>> {
  const t = await prisma.paperTest.findFirst({ where: { id, storeId }, include: { photos: { orderBy: { page: "asc" }, select: { big: true, small: true } } } });
  if (!t) return missing("Test paper not found");
  if (!t.photos.length) return conflict("This paper has no photo.");
  const day = new Date(Date.now() - 86_400_000);
  if ((await prisma.paperPhoto.count({ where: { storeId, testId: { not: null }, readAt: { gt: day } } })) >= TEST_A_DAY) return { ok: false, error: { type: "rate_limited", message: "Enough test papers for today. Go on tomorrow." } };
  const [stores, products] = await Promise.all([prisma.warehouse.findMany({ where: { storeId, isActive: true, type: { not: "BUFFER" } }, orderBy: { name: "asc" }, select: { id: true, name: true, code: true } }), paperProducts(storeId, null)]);
  const { list, ids } = paperList(stores, products);
  const images = t.photos.map((p) => Buffer.from(p.big ?? p.small));
  const had = t.answers as unknown as TestAnswers;
  const about = { today: manilaDate(new Date()), store: stores[0]?.name ?? "the store", kind: null };
  await prisma.paperPhoto.updateMany({ where: { testId: id }, data: { readAt: new Date() } });
  const again = !!had.products; // the short names (P1, P2) of an earlier reading stay with it
  const missingOnes = CLAUDE_READERS.filter((r) => !had[r]?.answer);
  const [claude, gemini] = await Promise.all([
    Promise.all((again ? CLAUDE_READERS : missingOnes).map((r) => (had[r]?.answer && !changed(had.products, ids.product) ? had[r]! : readWhole(r, list, images, about)))),
    had.gemini?.answer ? had.gemini : readSecond(images),
  ]);
  const answers: TestAnswers = { ...had, products: Object.fromEntries(ids.product), gemini };
  for (const r of claude) answers[r.reader as ClaudeReader] = r;
  await prisma.paperTest.update({ where: { id }, data: { answers: answers as unknown as Prisma.InputJsonValue } });
  const all = [...claude, gemini];
  return { ok: true, value: { read: all.filter((r) => r.answer).length, errors: [...new Set(all.flatMap((r) => (r.error ? [`${READER_LABEL[r.reader]}: ${r.error}`] : [])))] } };
}
const changed = (had: Record<string, string> | undefined, now: Map<string, string>): boolean => !had || [...now].some(([k, v]) => had[k] !== v) || Object.keys(had).length !== now.size;

/** One test paper: the photo, what the readers read (to start the fixed copy from), and the owner's fixed copy. */
export async function testDetail(storeId: string, id: string): Promise<PaperResult<unknown>> {
  const t = await prisma.paperTest.findFirst({ where: { id, storeId }, include: { photos: { orderBy: { page: "asc" }, select: { big: true, small: true } } } });
  if (!t) return missing("Test paper not found");
  const a = t.answers as unknown as TestAnswers, products = await paperProducts(storeId, null);
  const start = (["opus", "fable", "sonnet"] as const).map((r) => a[r]).find((r) => r?.answer);
  const main = start?.answer ?? null;
  const kind: PaperKind = main && isPaperKind(main.kind) ? main.kind : "DELIVERY";
  const check = main ? checkPaper({ kind, main, second: a.gemini?.answer ?? null, products, productOf: (x) => a.products?.[x] ?? null }) : null;
  return { ok: true, value: {
    id: t.id, number: t.number, trap: t.trap, photoSeconds: t.photoSeconds, typingSeconds: t.typingSeconds,
    photos: t.photos.map((p) => `data:image/jpeg;base64,${Buffer.from(p.big ?? p.small).toString("base64")}`),
    truth: t.truth, start: { kind, lines: (check?.lines ?? []).filter((l) => l.what === "rice" && (l.state === "green" || l.state === "yellow")).map((l) => ({ text: l.text, productId: l.productId, quantity: l.paper })) },
    products: products.map((p) => ({ id: p.id, name: p.name, loose: p.loose })),
    readers: ([...CLAUDE_READERS, "gemini"] as const).map((r) => { const x = a[r]; return { id: r, label: READER_LABEL[r], ok: !!x?.answer, error: x?.error ?? null, seconds: x ? Math.round(x.ms / 100) / 10 : null }; }),
  } };
}

export async function saveTestPaper(storeId: string, id: string, input: { truth?: unknown; trap?: unknown; photoSeconds?: unknown; typingSeconds?: unknown }): Promise<PaperResult<{ id: string }>> {
  const t = await prisma.paperTest.findFirst({ where: { id, storeId }, select: { id: true } });
  if (!t) return missing("Test paper not found");
  const secs = (v: unknown) => (v === null ? null : typeof v === "number" && Number.isFinite(v) && v >= 1 && v <= 3600 ? Math.round(v) : undefined);
  const data: Prisma.PaperTestUpdateInput = {};
  if (input.trap !== undefined) data.trap = trapOf(input.trap);
  if (input.photoSeconds !== undefined) { const v = secs(input.photoSeconds); if (v === undefined) return invalid("Wrong time"); data.photoSeconds = v; }
  if (input.typingSeconds !== undefined) { const v = secs(input.typingSeconds); if (v === undefined) return invalid("Wrong time"); data.typingSeconds = v; }
  if (input.truth !== undefined) {
    const x = (input.truth ?? {}) as { kind?: unknown; lines?: unknown };
    if (!isPaperKind(x.kind)) return invalid("Choose what this paper is.");
    const known = new Set((await prisma.product.findMany({ where: { storeId }, select: { id: true } })).map((p) => p.id));
    const lines = (Array.isArray(x.lines) ? x.lines : []).slice(0, 100) as { productId?: unknown; quantity?: unknown }[];
    if (!lines.length) return invalid("Add the lines of the paper.");
    if (lines.some((l) => typeof l.productId !== "string" || !known.has(l.productId))) return invalid("Choose the rice on every line.");
    if (lines.some((l) => typeof l.quantity !== "number" || !Number.isFinite(l.quantity) || l.quantity < 0 || l.quantity > 100_000)) return invalid("Type the number on every line.");
    data.truth = { kind: x.kind, lines: lines.map((l) => ({ productId: l.productId, quantity: l.quantity })) } as Prisma.InputJsonValue;
  }
  await prisma.paperTest.update({ where: { id }, data });
  return { ok: true, value: { id } };
}

export async function dropTestPaper(storeId: string, id: string): Promise<PaperResult<{ id: string }>> {
  const r = await prisma.paperTest.deleteMany({ where: { id, storeId } });
  return r.count ? { ok: true, value: { id } } : missing("Test paper not found");
}

// ───────────────────────── Settings ─────────────────────────

/** Papers saved in Practice since the last wrong green line. 50 in a row is the sign to turn On. */
export const PRACTICE_GOAL = 50;
async function streakAt(storeId: string, locationId: string): Promise<number> {
  const wrong = await prisma.paperScan.findFirst({ where: { storeId, locationId, status: "SAVED", wrongGreen: { gt: 0 } }, orderBy: { savedAt: "desc" }, select: { savedAt: true } });
  return prisma.paperScan.count({ where: { storeId, locationId, status: "SAVED", ...(wrong?.savedAt ? { savedAt: { gt: wrong.savedAt } } : {}) } });
}

export async function photoSettings(storeId: string) {
  const [settings, stores, used, kept] = await Promise.all([
    prisma.storeSettings.findUnique({ where: { storeId }, select: { photoPair: true, photoPairAt: true } }),
    prisma.warehouse.findMany({ where: { storeId, isActive: true, type: { not: "BUFFER" } }, orderBy: [{ isDefault: "desc" }, { name: "asc" }], select: { id: true, name: true, photoPaper: true } }),
    readToday(storeId), prisma.paperPhoto.count({ where: { storeId, paperId: { not: null } } }),
  ]);
  const streaks = await Promise.all(stores.map((s) => streakAt(storeId, s.id)));
  const pair = isPhotoPair(settings?.photoPair) ? settings.photoPair : null;
  return {
    pair, pairLabel: pair ? `${READER_LABEL[firstOf(pair)]} + ${READER_LABEL.gemini}` : null, pairAt: settings?.photoPairAt?.toISOString() ?? null,
    ready: { claude: paperReaderReady("sonnet"), gemini: paperReaderReady("gemini") }, limit: { used, of: photoDailyLimit() }, photosKept: kept, practiceGoal: PRACTICE_GOAL,
    stores: stores.map((s, i) => ({ id: s.id, name: s.name, mode: photoMode(s.photoPaper), streak: streaks[i]! })),
  };
}

export async function savePhotoSettings(storeId: string, userId: string, input: { stores?: unknown; pair?: unknown }): Promise<PaperResult<Awaited<ReturnType<typeof photoSettings>>>> {
  if (input.pair !== undefined) {
    if (input.pair !== null) {
      if (!isPhotoPair(input.pair)) return invalid("Unknown pair of readers.");
      const [rows, products] = await Promise.all([prisma.paperTest.findMany({ where: { storeId } }), paperProducts(storeId, null)]);
      const p = scoreTest(rows.map(graded), products).pairs.find((x) => x.pair === input.pair)!;
      // Stock cannot change from a reading before the paper test passes: the plan's own rule, kept on the server.
      if (!p.passes) return conflict(`This pair has not passed the paper test yet: ${p.why.join(", ")}.`);
    }
    await prisma.storeSettings.upsert({ where: { storeId }, create: { storeId, photoPair: input.pair as PhotoPair | null, photoPairAt: new Date() }, update: { photoPair: input.pair as PhotoPair | null, photoPairAt: new Date() } });
    await prisma.auditLog.create({ data: { storeId, actorType: "USER", actorId: userId, action: "photo.pair", entityType: "StoreSettings", entityId: storeId, after: { pair: input.pair as string | null } } });
  }
  if (input.stores && typeof input.stores === "object") {
    for (const [id, mode] of Object.entries(input.stores as Record<string, unknown>).slice(0, 50)) {
      if (!(PHOTO_MODES as readonly unknown[]).includes(mode)) return invalid("Choose Off, Practice or On.");
      const r = await prisma.warehouse.updateMany({ where: { id, storeId }, data: { photoPaper: mode as string } });
      if (!r.count) return missing("Store not found");
      await prisma.auditLog.create({ data: { storeId, actorType: "USER", actorId: userId, action: "photo.store", entityType: "Warehouse", entityId: id, after: { mode: mode as string } } });
    }
  }
  return { ok: true, value: await photoSettings(storeId) };
}

// ───────────────────────── the 17 written names ─────────────────────────

/** The other ways the rice names were written in the store's own Excel, still waiting for a Yes or a No. */
export async function writtenNames(storeId: string) {
  const [products, asked] = await Promise.all([prisma.product.findMany({ where: { storeId, isActive: true, deletedAt: null, mergedIntoId: null }, select: { id: true, name: true, alsoCalled: true } }), prisma.voiceWord.findMany({ where: { storeId, kind: "product", status: { in: ["yes", "no"] } }, select: { word: true, targetId: true } })]);
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  return WRITTEN_NAMES.flatMap((w) => {
    const p = products.find((x) => same(x.name, w.product));
    if (!p || p.alsoCalled.some((a) => same(a, w.word)) || asked.some((a) => a.targetId === p.id && same(a.word, w.word))) return [];
    return [{ word: w.word, productId: p.id, product: p.name }];
  });
}

export async function answerWrittenName(storeId: string, userId: string, input: { word?: unknown; productId?: unknown; yes?: unknown }): Promise<PaperResult<{ left: number }>> {
  const hit = (await writtenNames(storeId)).find((w) => w.word === input.word && w.productId === input.productId);
  if (hit) {
    const status = input.yes === true ? "yes" : "no", key = { storeId_kind_word_targetId: { storeId, kind: "product", word: hit.word, targetId: hit.productId } };
    await prisma.$transaction(async (tx) => {
      if (input.yes === true) {
        const p = await tx.product.findUniqueOrThrow({ where: { id: hit.productId }, select: { alsoCalled: true } });
        await tx.product.update({ where: { id: hit.productId }, data: { alsoCalled: cleanWords([...p.alsoCalled, hit.word]).slice(0, 20) } });
      }
      await tx.voiceWord.upsert({ where: key, create: { storeId, kind: "product", word: hit.word, targetId: hit.productId, status, lastSaid: "Written in the store's Excel", decidedAt: new Date(), decidedBy: userId }, update: { status, decidedAt: new Date(), decidedBy: userId } });
    });
  }
  return { ok: true, value: { left: (await writtenNames(storeId)).length } };
}
