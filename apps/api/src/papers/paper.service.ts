// Photo of paper: taking the photo, reading it, and everything before the save (paper-save.ts saves it).
//
// The photo is kept first and read second, so a reader that is down, or a daily limit that is reached, never loses a
// paper: the form is then filled in by hand beside the photo. Nothing in this file changes stock or money.

import { createHash } from "node:crypto";
import { Prisma, type PaperScan } from "@prisma/client";
import type { ApiError } from "@sam-store/contracts";
import { seesCost, redactMoney } from "../domain/cost-redact.js";
import { isInventoryRole, seesEveryStore } from "../domain/people.js";
import { dayRange, manilaDate } from "../domain/reports.js";
import { locationRefusal, type Actor } from "../people/people.service.js";
import { prisma } from "../persistence/prisma-repositories.js";
import { checkPaper, linesToZoom, withZoom, type PaperCheck } from "./paper-check.js";
import type { PaperAnswer, SecondAnswer } from "./paper-answer.js";
import { EMPTY_FORM, formFrom, startForm, type PaperForm } from "./paper-form.js";
import {
  CUSTOMER_KINDS, isOwnerLogin, isOwnerOrManager, isPaperKind, KIND_LABEL, kindRefusal, kindsFor, MAX_BIG_BYTES, MAX_PAGES, MAX_SMALL_BYTES, MAX_TINY_BYTES, PHOTO_KEEP_DAYS, photoDailyLimit, photoMode,
  REFUSED_PAGE, type PaperKind, type PhotoMode,
} from "./paper-kinds.js";
import { bare, kilosIn, matchPerson, type PaperPerson, type PaperProduct } from "./paper-names.js";
import { firstOf, isPhotoPair, paperList, paperReaderReady, readSecond, readWhole, readZoom, type PhotoPair, type Read } from "./paper-read.js";

export type PaperResult<T> = { ok: true; value: T } | { ok: false; error: ApiError };
export const invalid = (m: string | string[]): { ok: false; error: ApiError } => ({ ok: false, error: { type: "validation", errors: Array.isArray(m) ? m : [m] } });
export const conflict = (message: string): { ok: false; error: ApiError } => ({ ok: false, error: { type: "conflict", message } });
export const forbidden = (message: string): { ok: false; error: ApiError } => ({ ok: false, error: { type: "forbidden", message } });
export const missing = (message = "Paper not found"): { ok: false; error: ApiError } => ({ ok: false, error: { type: "not_found", message } });

export interface DocRef { n: number; type: string; id: string; no: string }
/** A question for the owner. COST: `appMinor` is the cost used, `wasMinor` the one before this paper. PRICE: `appMinor` is the selling price now, `offerMinor` the one offered, `chosenMinor` the one the owner said Yes to. OWE: `paperMinor` is what it comes to. SUPPLIER: `like` are names on the list almost like the new one, `chosenName` the one it was. */
export interface PaperAsk {
  id: string; type: "COST" | "OWE" | "SUPPLIER" | "PRICE"; productId?: string; name?: string; orderId?: string; text: string; state: "open" | "yes" | "no";
  paperMinor?: number; appMinor?: number; wasMinor?: number; costMinor?: number; offerMinor?: number; chosenMinor?: number; like?: { id: string; name: string }[]; chosenName?: string;
}
/** What each reader answered, with the short ids they were given. Never changed after, except by a closer look. */
export interface KeptReading { pair: PhotoPair; first: Read<PaperAnswer>; second: Read<SecondAnswer>; products: Record<string, string>; stores: Record<string, string>; zoomed: number[] }

/** Somebody has the paper open: others wait this long after their last sign of life. */
const CHECKING_MS = 3 * 60_000;
export const WORKING_MS = 2 * 60_000;

// ───────────────────────── the business's rice, people and stores ─────────────────────────

export async function paperProducts(storeId: string, locationId: string | null): Promise<PaperProduct[]> {
  const place = locationId ? await prisma.warehouse.findUnique({ where: { id: locationId }, select: { sellPerKilo: true } }) : null;
  const [products, prices] = await Promise.all([
    prisma.product.findMany({ where: { storeId, isActive: true, deletedAt: null, mergedIntoId: null, reviewStatus: { not: "MERGED" },
      // As on the Count screen: a store that sells by the sack only has kilo rice only when some is on its shelf.
      ...(place && !place.sellPerKilo ? { OR: [{ soldByWeight: false }, { stockLevels: { some: { warehouseId: locationId!, quantityOnHand: { gt: 0 } } } }] } : {}) }, orderBy: { name: "asc" }, select: { id: true, name: true, stockBaseUnit: true, stockBaseQuantity: true, alsoCalled: true, costMinor: true, priceMinor: true } }),
    locationId ? prisma.locationPrice.findMany({ where: { storeId, warehouseId: locationId }, select: { productId: true, priceMinor: true } }) : Promise.resolve([]),
  ]);
  const here = new Map(prices.map((p) => [p.productId, p.priceMinor]));
  return products.map((p) => {
    const grams = p.stockBaseUnit === "g" ? p.stockBaseQuantity ?? 0 : 0;
    const loose = grams === 1;
    const kg = loose ? null : grams > 1 ? grams / 1000 : kilosIn(p.name);
    return { id: p.id, name: p.name, rice: bare(p.name) || p.name, kg, loose, alsoCalled: p.alsoCalled, costMinor: p.costMinor, priceMinor: here.get(p.id) ?? p.priceMinor };
  });
}

async function people(storeId: string): Promise<{ suppliers: PaperPerson[]; customers: PaperPerson[] }> {
  const [sup, cus] = await Promise.all([
    prisma.supplier.findMany({ where: { storeId }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    prisma.storeCustomer.findMany({ where: { storeId }, select: { id: true, nicknames: true, creditApproved: true, customer: { select: { name: true } } } }),
  ]);
  return {
    suppliers: sup.map((x) => ({ id: x.id, name: x.name, alsoCalled: [] })),
    customers: cus.filter((c) => c.customer.name).map((c) => ({ id: c.id, name: c.customer.name!, alsoCalled: c.nicknames, credit: c.creditApproved })).sort((a, b) => a.name.localeCompare(b.name)),
  };
}

/** Everything the paper screen needs, in one answer. */
export async function paperSetup(storeId: string, actor: Actor, locationId: string | undefined) {
  const own = seesEveryStore(actor.role) ? null : actor.homeLocationId;
  const [places, settings, used] = await Promise.all([
    prisma.warehouse.findMany({ where: { storeId, isActive: true, type: { not: "BUFFER" } }, orderBy: [{ isDefault: "desc" }, { name: "asc" }], select: { id: true, name: true, code: true, type: true, photoPaper: true } }),
    prisma.storeSettings.findUnique({ where: { storeId }, select: { photoPair: true } }),
    readToday(storeId),
  ]);
  const mine = places.filter((p) => !own || p.id === own);
  const here = mine.find((p) => p.id === locationId) ?? mine.find((p) => photoMode(p.photoPaper) !== "off") ?? null;
  const kinds = kindsFor(actor.role);
  const selling = kinds.some((k) => CUSTOMER_KINDS.includes(k));
  const [products, who, orders, porters] = here
    ? await Promise.all([
        paperProducts(storeId, here.id),
        people(storeId),
        prisma.purchaseOrder.findMany({ where: { storeId, locationId: here.id, status: { in: ["OPEN", "PARTLY"] } }, orderBy: { createdAt: "desc" }, take: 50, select: { id: true, docNumber: true, supplierId: true, supplierName: true, createdAt: true, lines: { select: { productId: true, quantity: true, receivedQty: true } } } }),
        prisma.kargador.findMany({ where: { storeId, isActive: true, OR: [{ homeLocationId: here.id }, { homeLocationId: null }] }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
      ])
    : [[], { suppliers: [], customers: [] }, [], []];
  const cost = seesCost(actor.role);
  return {
    stores: places.map((p) => ({ id: p.id, name: p.name, code: p.code, warehouse: p.type === "WAREHOUSE", mode: photoMode(p.photoPaper), mine: !own || p.id === own })),
    locationId: here?.id ?? null,
    kinds: kinds.map((k) => ({ id: k, label: KIND_LABEL[k] })),
    owner: isOwnerLogin(actor.role), ownerOrManager: isOwnerOrManager(actor.role), money: !isInventoryRole(actor.role), cost,
    readers: !!settings?.photoPair && readersReady(settings.photoPair),
    limit: { used, of: photoDailyLimit() }, maxPages: MAX_PAGES,
    // The app's cost only for those who may see it; the selling price is on every price list.
    products: products.map((p) => ({ id: p.id, name: p.name, kg: p.kg, loose: p.loose, priceMinor: p.priceMinor, ...(cost ? { costMinor: p.costMinor } : {}) })),
    suppliers: who.suppliers.map((x) => ({ id: x.id, name: x.name })),
    customers: selling ? who.customers.map((x) => ({ id: x.id, name: x.name, credit: !!x.credit })) : [],
    orders: orders.map((o) => ({ id: o.id, docNumber: o.docNumber, supplierId: o.supplierId, supplierName: o.supplierName, createdAt: o.createdAt.toISOString(), lines: o.lines.map((l) => ({ productId: l.productId, left: l.quantity - l.receivedQty })) })),
    porters,
  };
}

const readersReady = (pair: string): boolean => isPhotoPair(pair) && paperReaderReady(firstOf(pair)) && paperReaderReady("gemini");
export async function readToday(storeId: string, now = new Date()): Promise<number> {
  const { from, to } = dayRange(manilaDate(now));
  return prisma.paperPhoto.count({ where: { storeId, paperId: { not: null }, readAt: { gte: from, lt: to } } });
}

// ───────────────────────── a new photo ─────────────────────────

export interface PhotoIn { image?: unknown; small?: unknown; tiny?: unknown; hash?: unknown }
export interface Photo { big: Buffer; small: Buffer; tiny: Buffer | null; hash: string }

const jpeg = (v: unknown, max: number): Buffer | null => {
  const m = typeof v === "string" ? /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(v) : null;
  if (!m) return null;
  const b = Buffer.from(m[1]!, "base64");
  // A JPEG starts with FF D8 FF, whatever its name says.
  return b.length > 200 && b.length <= max && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? b : null;
};

export function photoFrom(p: PhotoIn): Photo | null {
  const big = jpeg(p.image, MAX_BIG_BYTES), small = jpeg(p.small, MAX_SMALL_BYTES);
  if (!big || !small) return null;
  // The hash of the photo as the camera made it, worked out on the tablet: the same picture chosen twice is the same paper.
  const hash = typeof p.hash === "string" && /^[a-f0-9]{64}$/.test(p.hash) ? p.hash : createHash("sha256").update(big).digest("hex");
  return { big, small, tiny: jpeg(p.tiny, MAX_TINY_BYTES), hash };
}
/** The big photo as Prisma wants bytes. */
export const bytes = (b: Buffer): Uint8Array<ArrayBuffer> => new Uint8Array(b);
const dataUrl = (b: Uint8Array): string => `data:image/jpeg;base64,${Buffer.from(b).toString("base64")}`;

/** Where may this login use Photo of paper? */
async function placeFor(storeId: string, actor: Actor, locationId: string | undefined) {
  const id = locationId || actor.homeLocationId;
  const loc = id ? await prisma.warehouse.findFirst({ where: { id, storeId, isActive: true, type: { not: "BUFFER" } }, select: { id: true, name: true, code: true, photoPaper: true } }) : null;
  if (!loc) return invalid("Choose the store.");
  const refusal = locationRefusal(actor, loc.id);
  if (refusal) return forbidden(refusal);
  const mode = photoMode(loc.photoPaper);
  if (mode === "off") return conflict(`Photo of paper is off at ${loc.name}. The owner turns it on in Settings, Photo of paper.`);
  return { ok: true as const, value: { ...loc, mode } };
}

const NO_PHOTO = "That photo could not be used. Take it again.";

export async function newPaper(storeId: string, actor: Actor, input: PhotoIn & { locationId?: string; kind?: unknown }): Promise<PaperResult<{ id: string; again: boolean; no: string | null; status: string }>> {
  const place = await placeFor(storeId, actor, input.locationId);
  if (!place.ok) return place;
  const photo = photoFrom(input);
  if (!photo) return invalid(NO_PHOTO);
  const kind = isPaperKind(input.kind) ? input.kind : null;
  if (kind) {
    const no = kindRefusal(actor.role, kind);
    if (no) return forbidden(no);
  }
  void dropOldPhotos(storeId).catch(() => undefined);
  try {
    const p = await prisma.paperScan.create({
      data: {
        storeId, locationId: place.value.id, kind: kind ?? "UNKNOWN", photoHash: photo.hash, takenById: actor.userId, checkingById: actor.userId, checkingAt: new Date(),
        photos: { create: { storeId, page: 1, hash: photo.hash, big: bytes(photo.big), small: bytes(photo.small), tiny: photo.tiny && bytes(photo.tiny) } },
      },
      select: { id: true, status: true },
    });
    return { ok: true, value: { id: p.id, again: false, no: null, status: p.status } };
  } catch (e) {
    if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")) throw e;
    // The same photo: the first paper is the answer (also when only the tablet's signal was lost).
    const first = await prisma.paperScan.findFirst({ where: { storeId, photoHash: photo.hash }, select: { id: true, documentNo: true, status: true, locationId: true } });
    if (!first) return conflict("Try again.");
    if (locationRefusal(actor, first.locationId)) return conflict("This photo was already used at another store.");
    return { ok: true, value: { id: first.id, again: true, no: first.documentNo, status: first.status } };
  }
}

export async function addPage(storeId: string, actor: Actor, id: string, input: PhotoIn): Promise<PaperResult<{ pages: number }>> {
  const got = await paperFor(storeId, actor, id);
  if (!got.ok) return got;
  if (got.value.status !== "READING") return conflict("This paper was already read. Take a new photo for another page.");
  const photo = photoFrom(input);
  if (!photo) return invalid(NO_PHOTO);
  const pages = await prisma.paperPhoto.findMany({ where: { paperId: id }, select: { page: true, hash: true } });
  if (pages.some((p) => p.hash === photo.hash)) return { ok: true, value: { pages: pages.length } }; // sent twice
  if (pages.length >= MAX_PAGES) return invalid(`Up to ${MAX_PAGES} pages for one paper.`);
  await prisma.paperPhoto.create({ data: { storeId, paperId: id, page: Math.max(...pages.map((p) => p.page)) + 1, hash: photo.hash, big: bytes(photo.big), small: bytes(photo.small) } });
  return { ok: true, value: { pages: pages.length + 1 } };
}

/** Photos older than 6 months go; the lines and the numbers stay. Runs by itself with a new photo. */
export async function dropOldPhotos(storeId: string, now = new Date()): Promise<number> {
  const r = await prisma.paperPhoto.deleteMany({ where: { storeId, paperId: { not: null }, createdAt: { lt: new Date(now.getTime() - PHOTO_KEEP_DAYS * 86_400_000) } } });
  return r.count;
}

/** One paper, when this login may work on it. */
export async function paperFor(storeId: string, actor: Actor, id: string): Promise<PaperResult<PaperScan>> {
  const p = await prisma.paperScan.findFirst({ where: { id, storeId } });
  if (!p) return missing();
  const refusal = locationRefusal(actor, p.locationId);
  if (refusal) return missing(); // another store's paper is not there for this login
  // The Inventory manager works on stock papers only.
  if (isPaperKind(p.kind) && isInventoryRole(actor.role) && kindRefusal(actor.role, p.kind)) return missing();
  return { ok: true, value: p };
}

// ───────────────────────── reading ─────────────────────────

/** A number this app gave ("IN-000123"): the paper is already in it. */
export async function docByNumber(storeId: string, no: string): Promise<DocRef | null> {
  const m = /^(IN|TRK|TR|CNT|WO|RSK|SPY)-\d{4,}$/.exec(no.trim().toUpperCase());
  if (!m) return null;
  const at = { where: { storeId, docNumber: m[0] }, select: { id: true } };
  // Every number the app asks people to write on a paper after saving it.
  const find: Record<string, [string, () => Promise<{ id: string } | null>]> = {
    IN: ["STOCK_IN", () => prisma.stockIn.findFirst(at)], TR: ["TRANSFER", () => prisma.stockTransfer.findFirst(at)], TRK: ["TRUCK", () => prisma.truckDelivery.findFirst(at)], CNT: ["COUNT", () => prisma.stockCount.findFirst(at)],
    WO: ["WRITE_OFF", () => prisma.stockWriteOff.findFirst(at)], RSK: ["RESACK", () => prisma.resackJob.findFirst(at)], SPY: ["SUPPLIER_PAYMENT", () => prisma.supplierPayment.findFirst(at)],
  };
  const [type, look] = find[m[1]!]!, hit = await look();
  return hit ? { n: 1, type, id: hit.id, no: m[0] } : null;
}

/** Were the walk-ins of that day at that store already recorded by Close the store? */
export async function walkInsCovered(storeId: string, locationId: string, date: string): Promise<boolean> {
  if (!date) return false;
  const { from, to } = dayRange(date);
  return (await prisma.order.count({ where: { storeId, sellingLocationId: locationId, occurredAt: { gte: from, lt: to }, status: { not: "CANCELLED" }, snapshot: { path: ["fromCount", "countId"], string_contains: "" } } })) > 0;
}

/** The checks, run again from what the readers answered (a new kind or store never asks the readers twice). */
async function checkAgain(storeId: string, locationId: string, kind: PaperKind, r: KeptReading): Promise<{ check: PaperCheck; form: PaperForm; supplierId: string | null }> {
  const a = r.first.answer!;
  const [products, who] = await Promise.all([paperProducts(storeId, locationId), people(storeId)]);
  const check = checkPaper({ kind, main: a, second: r.second.answer, products, productOf: (short) => r.products[short] ?? null });
  const supplier = matchPerson(a.party, who.suppliers);
  const covered = kind === "NOTEBOOK" || kind === "SLIP" ? await walkInsCovered(storeId, locationId, a.date) : false;
  const to = r.stores[a.to_store] ?? null;
  const form = startForm(kind, a, check, { supplier, customerOf: (w) => matchPerson(w, who.customers).id, toLocationId: to && to !== locationId ? to : null, walkInsCovered: covered });
  return { check, form, supplierId: supplier.id };
}

const NOTES = {
  off: "The app does not read photos yet: the paper test in Settings has not been passed. Fill in the form beside the photo.",
  keys: "The readers are not set up on the server. Fill in the form beside the photo.",
  limit: "Today's photo limit is used up. Fill in the form beside the photo.",
  down: "The app could not read this photo. Fill in the form beside it.",
  second: "Only one reader answered, so every line needs you.",
};

export async function readPaper(storeId: string, actor: Actor, id: string): Promise<PaperResult<{ refused: string | null; doc: DocRef | null }>> {
  const got = await paperFor(storeId, actor, id);
  if (!got.ok) return got;
  const p = got.value;
  if (p.status !== "READING") return { ok: true, value: { refused: null, doc: null } }; // already read: the answer was lost on the way
  const now = new Date();
  const claimed = await prisma.paperScan.updateMany({ where: { id, status: "READING", OR: [{ savingAt: null }, { savingAt: { lt: new Date(now.getTime() - WORKING_MS) } }] }, data: { savingAt: now } });
  if (claimed.count === 0) return conflict("The app is reading this paper now. Wait a moment.");

  const done = async (data: Prisma.PaperScanUncheckedUpdateInput) => { await prisma.paperScan.update({ where: { id }, data: { status: "WAITING", savingAt: null, ...data } }); return { ok: true as const, value: { refused: null, doc: null } }; };
  const byHand = (note: string) => done({ notes: [note], kept: { ...EMPTY_FORM } as unknown as Prisma.InputJsonValue });

  const [settings, photos, place, stores, used] = await Promise.all([
    prisma.storeSettings.findUnique({ where: { storeId }, select: { photoPair: true } }),
    prisma.paperPhoto.findMany({ where: { paperId: id }, orderBy: { page: "asc" }, select: { id: true, big: true, small: true } }),
    prisma.warehouse.findUnique({ where: { id: p.locationId }, select: { name: true } }),
    prisma.warehouse.findMany({ where: { storeId, isActive: true, type: { not: "BUFFER" } }, orderBy: { name: "asc" }, select: { id: true, name: true, code: true } }),
    readToday(storeId, now),
  ]);
  const pair = settings?.photoPair;
  if (!pair || !isPhotoPair(pair)) return byHand(NOTES.off);
  if (!readersReady(pair)) return byHand(NOTES.keys);
  if (used + photos.length > photoDailyLimit()) return byHand(NOTES.limit);

  await prisma.paperPhoto.updateMany({ where: { paperId: id }, data: { readAt: now } });
  const products = await paperProducts(storeId, p.locationId);
  const { list, ids } = paperList(stores, products);
  const images = photos.map((x) => Buffer.from(x.big ?? x.small));
  const [first, second] = await Promise.all([
    readWhole(firstOf(pair), list, images, { today: manilaDate(now), store: place?.name ?? "the store", kind: isPaperKind(p.kind) ? KIND_LABEL[p.kind] : null }),
    readSecond(images),
  ]);
  const reading: KeptReading = { pair, first, second, products: Object.fromEntries(ids.product), stores: Object.fromEntries(ids.store), zoomed: [] };
  const read = reading as unknown as Prisma.InputJsonValue;
  const a = first.answer;
  if (!a) return done({ read, notes: [NOTES.down, first.error ?? ""].filter(Boolean), kept: { ...EMPTY_FORM } as unknown as Prisma.InputJsonValue });

  // Not a paper the app takes, or one that is already in it: nothing to check. The photo is not kept.
  const refuse = async (words: string, doc: DocRef | null) => {
    await prisma.$transaction([prisma.paperPhoto.deleteMany({ where: { paperId: id } }), prisma.paperScan.update({ where: { id }, data: { status: "CANCELLED", photoHash: null, savingAt: null, read, notes: [words] } })]);
    return { ok: true as const, value: { refused: words, doc } };
  };
  if (a.page !== "paper") return refuse(REFUSED_PAGE[a.page] ?? REFUSED_PAGE.not_paper!, null);
  const doc = a.app_number ? await docByNumber(storeId, a.app_number) : null;
  if (doc) return refuse(`This paper has ${doc.no} written on it, so it is already saved.`, doc);

  const allowed = kindsFor(actor.role);
  const kind = isPaperKind(p.kind) ? p.kind : a.kind !== "UNKNOWN" && allowed.includes(a.kind) ? a.kind : null;
  // Never a guess: a paper the app cannot name waits for the person to say what it is, and its lines are checked then.
  if (!kind) return done({ read, kept: { ...EMPTY_FORM } as unknown as Prisma.InputJsonValue, paperNo: a.paper_no || null, paperDate: a.date || null, partyName: a.party || null, notes: second.answer ? [] : [NOTES.second, second.error ?? ""].filter(Boolean) });
  const again = await checkAgain(storeId, p.locationId, kind, reading);
  return done({
    read, kind, check: again.check as unknown as Prisma.InputJsonValue, kept: again.form as unknown as Prisma.InputJsonValue,
    paperNo: a.paper_no || null, paperDate: a.date || null, partyName: a.party || null, supplierId: again.supplierId,
    notes: second.answer ? [] : [NOTES.second, second.error ?? ""].filter(Boolean),
  });
}

/** Rows cut out of the photo on the tablet and enlarged: both readers look again, and every proof runs again. */
export async function zoomPaper(storeId: string, actor: Actor, id: string, strips: { i?: unknown; image?: unknown }[]): Promise<PaperResult<{ looked: number }>> {
  const got = await paperFor(storeId, actor, id);
  if (!got.ok) return got;
  const p = got.value;
  const r = p.read as unknown as KeptReading | null, check = p.check as unknown as PaperCheck | null;
  if (p.status !== "WAITING" || !r?.first.answer || !r.second.answer || !check || r.zoomed.length) return { ok: true, value: { looked: 0 } }; // once per paper
  const want = new Set(linesToZoom(check));
  const use = strips.flatMap((x) => { const b = jpeg(x.image, MAX_SMALL_BYTES); return typeof x.i === "number" && want.has(x.i) && b ? [{ i: x.i, b }] : []; });
  if (!use.length) return { ok: true, value: { looked: 0 } };
  const [one, two] = await readZoom(firstOf(r.pair), use.map((u) => u.b));
  if (!one.answer || !two.answer) return { ok: true, value: { looked: 0 } };
  const next = withZoom(r.first.answer, r.second.answer, use.map((u) => u.i), one.answer, two.answer);
  const reading: KeptReading = { ...r, first: { ...r.first, answer: next.main }, second: { ...r.second, answer: next.second }, zoomed: use.map((u) => u.i) };
  const again = await checkAgain(storeId, p.locationId, p.kind as PaperKind, reading);
  // Only while the paper is still untouched: a line the person already settled is never changed under them.
  const done = await prisma.paperScan.updateMany({ where: { id, status: "WAITING", updatedAt: p.updatedAt }, data: { read: reading as unknown as Prisma.InputJsonValue, check: again.check as unknown as Prisma.InputJsonValue, kept: again.form as unknown as Prisma.InputJsonValue } });
  return { ok: true, value: { looked: done.count ? use.length : 0 } };
}

/** "What is this paper?": another kind or store. The checks run again, the readers are not asked again. */
export async function setKind(storeId: string, actor: Actor, id: string, input: { kind?: unknown; locationId?: string }): Promise<PaperResult<{ id: string }>> {
  const got = await paperFor(storeId, actor, id);
  if (!got.ok) return got;
  const p = got.value;
  if (p.status !== "WAITING") return conflict("This paper is already saved.");
  const held = await heldRefusal(p, actor);
  if (held) return held;
  // Half of it is saved as what it was: the rest would be saved as something else, and rice would be counted twice or not at all.
  if ((p.docs as unknown as DocRef[]).length) return conflict("Part of this paper is already saved, so what it is and its store stay the same. Finish it.");
  const kind = isPaperKind(input.kind) ? input.kind : isPaperKind(p.kind) ? p.kind : null;
  if (!kind) return invalid("Choose what this paper is.");
  const no = kindRefusal(actor.role, kind);
  if (no) return forbidden(no);
  // A paper that already waits at its store is finished there, also when the owner turned the switch off since.
  const at = input.locationId && input.locationId !== p.locationId ? await placeFor(storeId, actor, input.locationId) : null;
  if (at && !at.ok) return at;
  const locationId = at?.value.id ?? p.locationId;
  if (kind === p.kind && locationId === p.locationId) return { ok: true, value: { id } };
  const r = p.read as unknown as KeptReading | null;
  const again = r?.first.answer ? await checkAgain(storeId, locationId, kind, r) : null;
  await prisma.paperScan.update({ where: { id }, data: {
    kind, locationId,
    ...(again ? { check: again.check as unknown as Prisma.InputJsonValue, kept: again.form as unknown as Prisma.InputJsonValue, supplierId: again.supplierId } : {}),
  } });
  return { ok: true, value: { id } };
}

// ───────────────────────── looking at a paper ─────────────────────────

/** Names of logins, for "Ana is checking this" and "saved by". */
export async function namesOf(ids: (string | null | undefined)[]): Promise<Map<string, string>> {
  const want = [...new Set(ids.filter((x): x is string => !!x))];
  const rows = want.length ? await prisma.user.findMany({ where: { id: { in: want } }, select: { id: true, name: true, email: true } }) : [];
  return new Map(rows.map((u) => [u.id, u.name || u.email || "Someone"]));
}

/** May this login see the photo? Saved papers show prices, so they open for the owner and the managers only. */
export const seesPhoto = (actor: Actor, p: Pick<PaperScan, "status">): boolean => isOwnerOrManager(actor.role) || p.status === "WAITING" || p.status === "READING";

/** Pesos of a delivery are for those who may see cost; the Inventory manager's answers lose every peso in the wall as well. */
const hideMoney = (role: string, kind: string): boolean => isInventoryRole(role) || (kind === "DELIVERY" && !seesCost(role));

/** Is another login working on it now? */
export const heldBy = (p: Pick<PaperScan, "checkingById" | "checkingAt">, userId: string, now = Date.now()): string | null =>
  p.checkingById && p.checkingById !== userId && p.checkingAt && now - p.checkingAt.getTime() < CHECKING_MS ? p.checkingById : null;

/** Which form is on the server now. A tablet that lost the internet knows by it if its own newer copy still belongs on top. */
const stampOf = (kept: unknown): string => createHash("sha1").update(JSON.stringify(kept ?? null)).digest("hex").slice(0, 16);

export async function paperDetail(storeId: string, actor: Actor, id: string) {
  const got = await paperFor(storeId, actor, id);
  if (!got.ok) return got;
  const p = got.value;
  const [names, photos, place] = await Promise.all([
    namesOf([p.takenById, p.savedById, p.undoneById, p.checkingById]),
    prisma.paperPhoto.findMany({ where: { paperId: id }, orderBy: { page: "asc" }, select: { page: true } }),
    prisma.warehouse.findUnique({ where: { id: p.locationId }, select: { name: true, code: true, photoPaper: true } }),
  ]);
  const r = p.read as unknown as KeptReading | null, a = r?.first.answer ?? null;
  const says = a ? r!.stores[a.store] : undefined; // the store written on the paper
  const saysName = !says ? null : says === p.locationId ? place?.name ?? null : (await prisma.warehouse.findFirst({ where: { id: says, storeId }, select: { name: true } }))?.name ?? null;
  const check = p.check as unknown as PaperCheck | null;
  // A written name that is almost one on the list: offered to choose, never chosen by the app.
  const whose = p.status !== "WAITING" || !a?.party ? null : p.kind === "DELIVERY" || p.kind === "SUPPLIER_PAYMENT" ? "suppliers" as const : p.kind === "ORDER" || p.kind === "CREDIT_PAYMENT" ? "customers" as const : null;
  const like = whose ? matchPerson(a!.party, (await people(storeId))[whose]).options.slice(0, 3) : [];
  const holder = p.status === "WAITING" ? heldBy(p, actor.userId) : null;
  const body = {
    id: p.id, kind: p.kind, kindLabel: isPaperKind(p.kind) ? KIND_LABEL[p.kind] : "Paper", status: p.status, locationId: p.locationId, locationName: place?.name ?? "", locationCode: place?.code ?? null,
    practice: photoMode(place?.photoPaper) === "practice", pages: photos.map((x) => x.page), photo: photos.length > 0 && seesPhoto(actor, p),
    check, form: p.kept ? formFrom(p.kept) : { ...EMPTY_FORM }, stamp: stampOf(p.kept), notes: p.notes as string[],
    /** What the paper says about itself, to show beside the form. */
    written: a ? { store: saysName, date: a.date_written, party: a.party, note: a.note, toHere: r!.stores[a.to_store] === p.locationId, like } : null,
    /** The reader sees another kind than the one chosen (or none is chosen yet). `who`: this login may not save that kind, and these may. */
    looksLike: a && isPaperKind(a.kind) && a.kind !== p.kind ? { kind: a.kind, label: KIND_LABEL[a.kind], who: !kindRefusal(actor.role, a.kind) ? null : a.kind === "SUPPLIER_PAYMENT" ? "the owner" : "the owner or a manager" } : null,
    zoom: p.status === "WAITING" && r && !r.zoomed.length && check ? linesToZoom(check) : [],
    docs: p.docs as unknown as DocRef[], asks: isOwnerLogin(actor.role) ? (p.asks as unknown as PaperAsk[]) : [], different: p.different,
    documentNo: p.documentNo, takenBy: names.get(p.takenById) ?? "Someone", createdAt: p.createdAt.toISOString(),
    savedBy: p.savedById ? names.get(p.savedById) ?? "Someone" : null, savedAt: p.savedAt?.toISOString() ?? null,
    undoneBy: p.undoneById ? names.get(p.undoneById) ?? "Someone" : null, undoneAt: p.undoneAt?.toISOString() ?? null,
    checkingBy: holder ? names.get(holder) ?? "Someone" : null,
    canUndo: p.status === "SAVED" && !p.undoneAt && isOwnerOrManager(actor.role) && !!p.savedAt && manilaDate(p.savedAt) === manilaDate(new Date()) && UNDO_KINDS.includes(p.kind as PaperKind),
  };
  return { ok: true as const, value: hideMoney(actor.role, p.kind) ? redactMoney(body) : body };
}
/** Papers whose record can be taken back the same day. The rest are corrected on their own screen. */
export const UNDO_KINDS: readonly PaperKind[] = ["DELIVERY", "MOVE", "COUNT", "SUPPLIER_PAYMENT", "EXPENSE", "ORDER"];

export async function paperPhoto(storeId: string, actor: Actor, id: string, page: number, big: boolean): Promise<PaperResult<{ dataUrl: string }>> {
  const got = await paperFor(storeId, actor, id);
  if (!got.ok) return got;
  if (!seesPhoto(actor, got.value)) return forbidden("Saved photos show prices, so they open for the owner and the managers only.");
  const x = await prisma.paperPhoto.findFirst({ where: { storeId, paperId: id, page }, select: { small: true, ...(big ? { big: true } : {}) } }) as { small: Uint8Array; big?: Uint8Array | null } | null;
  if (!x) return missing("This photo is no longer kept. The lines and the numbers are.");
  return { ok: true, value: { dataUrl: dataUrl(x.big ?? x.small) } };
}

/** Another login is checking it now: nobody changes the paper under them. */
export async function heldRefusal(p: PaperScan, actor: Actor) {
  const holder = heldBy(p, actor.userId);
  return holder ? conflict(`${(await namesOf([holder])).get(holder) ?? "Someone"} is checking this paper.`) : null;
}

/** Open a waiting paper to check it, and say so again every minute while it is open. */
export async function openPaper(storeId: string, actor: Actor, id: string): Promise<PaperResult<{ mine: boolean; checkingBy: string | null }>> {
  const got = await paperFor(storeId, actor, id);
  if (!got.ok) return got;
  const now = new Date();
  const mine = await prisma.paperScan.updateMany({ where: { id, status: { in: ["WAITING", "READING"] }, OR: [{ checkingById: null }, { checkingById: actor.userId }, { checkingAt: null }, { checkingAt: { lt: new Date(now.getTime() - CHECKING_MS) } }] }, data: { checkingById: actor.userId, checkingAt: now, updatedAt: got.value.updatedAt } });
  if (mine.count || (got.value.status !== "WAITING" && got.value.status !== "READING")) return { ok: true, value: { mine: true, checkingBy: null } };
  const p = await prisma.paperScan.findUnique({ where: { id }, select: { checkingById: true } });
  return { ok: true, value: { mine: false, checkingBy: (await namesOf([p?.checkingById])).get(p?.checkingById ?? "") ?? "Someone" } };
}

/** The pesos on the form come from the reading when this login cannot see them, so its copy never empties them. */
export function trustForm(form: PaperForm, p: PaperScan, role: string): PaperForm {
  if (!hideMoney(role, p.kind)) return form;
  const check = p.check as unknown as PaperCheck | null;
  const price = new Map((check?.lines ?? []).map((l) => [l.i, l.priceMinor]));
  return { ...form, lines: form.lines.map((l) => ({ ...l, priceMinor: l.i === null ? null : price.get(l.i) ?? null })) };
}

/** "Finish later": the form is kept and the paper goes back to Waiting for whoever checks it next. */
export async function keepDraft(storeId: string, actor: Actor, id: string, input: unknown, leave: boolean): Promise<PaperResult<{ id: string; stamp: string }>> {
  const got = await paperFor(storeId, actor, id);
  if (!got.ok) return got;
  const p = got.value;
  if (p.status !== "WAITING") return conflict("This paper is already saved.");
  const held = await heldRefusal(p, actor);
  if (held) return held;
  await prisma.paperScan.updateMany({ where: { id, status: "WAITING" }, data: { kept: trustForm(formFrom(input), p, actor.role) as unknown as Prisma.InputJsonValue, ...(leave ? { checkingById: null, checkingAt: null } : { checkingById: actor.userId, checkingAt: new Date() }) } });
  return { ok: true, value: { id, stamp: stampOf((await prisma.paperScan.findUnique({ where: { id }, select: { kept: true } }))?.kept) } };
}

/** "Throw away": the photo goes too. The one who took it, or the owner or a manager. */
export async function cancelPaper(storeId: string, actor: Actor, id: string): Promise<PaperResult<{ id: string }>> {
  const got = await paperFor(storeId, actor, id);
  if (!got.ok) return got;
  const p = got.value;
  if (p.takenById !== actor.userId && !isOwnerOrManager(actor.role)) return forbidden("Only the person who took this photo, the owner or a manager can throw it away.");
  if ((p.docs as unknown as DocRef[]).length) return conflict("Part of this paper is already saved, so it cannot be thrown away. Finish it.");
  const held = await heldRefusal(p, actor);
  if (held) return held;
  const done = await prisma.paperScan.updateMany({ where: { id, status: { in: ["READING", "WAITING"] } }, data: { status: "CANCELLED", photoHash: null, checkingById: null } });
  if (!done.count) return conflict("This paper is already saved.");
  await prisma.paperPhoto.deleteMany({ where: { paperId: id } });
  return { ok: true, value: { id } };
}

/** "Already counted, keep the paper only": the photo and the lines stay, no stock changes. */
export async function keepOnly(storeId: string, actor: Actor, id: string): Promise<PaperResult<{ id: string }>> {
  const got = await paperFor(storeId, actor, id);
  if (!got.ok) return got;
  if ((got.value.docs as unknown as DocRef[]).length) return conflict("Part of this paper is already saved. Finish it.");
  const held = await heldRefusal(got.value, actor);
  if (held) return held;
  const done = await prisma.paperScan.updateMany({ where: { id, status: "WAITING" }, data: { status: "KEPT_ONLY", savedById: actor.userId, savedAt: new Date(), checkingById: null } });
  if (!done.count) return conflict("This paper is already saved.");
  await prisma.paperPhoto.updateMany({ where: { paperId: id }, data: { big: null } });
  return { ok: true, value: { id } };
}

// ───────────────────────── Papers: the list ─────────────────────────

export type PaperTab = "waiting" | "saved" | "different";

export async function paperListOf(storeId: string, actor: Actor, q: { tab?: string; locationId?: string; before?: string }) {
  const own = seesEveryStore(actor.role) ? q.locationId || null : actor.homeLocationId ?? "__no_store__";
  const tab: PaperTab = q.tab === "saved" || q.tab === "different" ? q.tab : "waiting";
  const before = q.before && !Number.isNaN(Date.parse(q.before)) ? new Date(q.before) : null;
  const where: Prisma.PaperScanWhereInput = {
    storeId, ...(own ? { locationId: own } : {}), ...(isInventoryRole(actor.role) ? { kind: { in: ["UNKNOWN", ...kindsFor(actor.role)] } } : {}),
    ...(tab === "waiting" ? { status: { in: ["READING", "WAITING", "SAVING"] } } : tab === "saved" ? { status: { in: ["SAVED", "KEPT_ONLY"] } } : { status: "SAVED", different: true }),
  };
  const total = tab === "waiting" ? await prisma.paperScan.count({ where }) : null; // the page below has 40 at most
  const rows = await prisma.paperScan.findMany({
    where: { ...where, ...(before ? { createdAt: { lt: before } } : {}) },
    orderBy: { createdAt: "desc" }, take: 40,
    select: { id: true, kind: true, status: true, locationId: true, location: { select: { name: true, code: true } }, partyName: true, paperNo: true, paperDate: true, documentNo: true, docs: true, asks: true, different: true, takenById: true, savedById: true, savedAt: true, undoneAt: true, checkingById: true, checkingAt: true, createdAt: true, kept: true, check: true, photos: { where: { page: 1 }, take: 1, select: { tiny: true } } },
  });
  const names = await namesOf(rows.flatMap((r) => [r.takenById, r.savedById, r.checkingById]));
  const owner = isOwnerLogin(actor.role);
  return {
    tab, total, more: rows.length === 40,
    papers: rows.map((r) => ({
      id: r.id, kind: r.kind, label: isPaperKind(r.kind) ? KIND_LABEL[r.kind] : r.status === "WAITING" ? "Choose what it is" : "Paper", status: r.status, locationId: r.locationId, store: r.location.name, code: r.location.code,
      // A small picture of page 1, so a paper is found by its looks. The same people see it as see the photo.
      tiny: r.photos[0]?.tiny && seesPhoto(actor, r) ? dataUrl(r.photos[0].tiny) : null,
      party: r.partyName, paperNo: r.paperNo, paperDate: r.paperDate, documentNo: r.documentNo, docs: (r.docs as unknown as DocRef[]).length,
      asks: owner ? (r.asks as unknown as PaperAsk[]).filter((a) => a.state === "open").length : 0, undone: !!r.undoneAt,
      lines: ((r.kept as unknown as PaperForm | null)?.lines ?? []).filter((l) => !l.skip).length,
      // Different from the paper: how many packs fewer or more, and who saved it.
      short: r.different ? shortOf(r.kept as unknown as PaperForm | null) : null,
      takenBy: names.get(r.takenById) ?? "Someone", savedBy: r.savedById ? names.get(r.savedById) ?? "Someone" : null,
      checkingBy: r.status === "WAITING" && heldBy(r, actor.userId) ? names.get(r.checkingById!) ?? "Someone" : null,
      createdAt: r.createdAt.toISOString(), savedAt: r.savedAt?.toISOString() ?? null,
    })),
  };
}
const shortOf = (f: PaperForm | null): number => Math.round((f?.lines ?? []).reduce((s, l) => s + (l.skip ? -(l.paper ?? 0) : (l.got ?? 0) - (l.paper ?? 0)), 0) * 1000) / 1000;

/** For Home and Close the store: how many papers still wait, and what the owner has to answer. */
export async function paperWaiting(storeId: string, actor: Actor, locationId?: string) {
  const own = seesEveryStore(actor.role) ? locationId || null : actor.homeLocationId ?? "__no_store__";
  const at = { storeId, ...(own ? { locationId: own } : {}), ...(isInventoryRole(actor.role) ? { kind: { in: ["UNKNOWN", ...kindsFor(actor.role)] } } : {}) };
  const [waiting, places, asked] = await Promise.all([
    prisma.paperScan.count({ where: { ...at, status: { in: ["READING", "WAITING", "SAVING"] } } }),
    prisma.warehouse.findMany({ where: { storeId, isActive: true, ...(own ? { id: own } : {}) }, select: { photoPaper: true } }),
    isOwnerLogin(actor.role) ? prisma.paperScan.findMany({ where: { ...at, status: "SAVED", undoneAt: null, asks: { not: [] } }, select: { asks: true } }) : Promise.resolve([]),
  ]);
  const mode: PhotoMode = places.some((p) => photoMode(p.photoPaper) === "on") ? "on" : places.some((p) => photoMode(p.photoPaper) === "practice") ? "practice" : "off";
  return { on: mode !== "off", waiting, asks: asked.reduce((s, r) => s + (r.asks as unknown as PaperAsk[]).filter((a) => a.state === "open").length, 0) };
}
