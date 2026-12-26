// Photo of paper: saving a checked paper.
//
// Nothing here writes stock or money itself. Each kind of paper goes through the same service as its screen (Stock in,
// Count, Move stock, POS, …), with the same login, the same signature and the same refusals, so a photo never gives
// anyone more than tapping does. What this file adds is around that: is every line settled, was it already entered,
// one save only (two tablets, a double tap, a lost signal), and the record of which paper became what.

import type { PaperScan, Prisma } from "@prisma/client";
import { CreditService } from "../credit/credit.service.js";
import { DEFAULT_APPROVERS } from "../domain/people.js";
import { dayRange, manilaDate } from "../domain/reports.js";
import { limitCheck } from "../domain/utang.js";
import { closedDay } from "../day/day-gate.js";
import { CountService } from "../counts/count.service.js";
import { ExpensesService } from "../expenses/expenses.service.js";
import { LoyaltyService } from "../loyalty/loyalty.service.js";
import { nextDocNumber, requestApproval, type Actor, type SignatureInput } from "../people/people.service.js";
import { cacheBust, cacheKey } from "../persistence/ttl-cache.js";
import { prisma } from "../persistence/prisma-repositories.js";
import { txOptions } from "../persistence/tx-options.js";
import { PosService } from "../pos/pos.service.js";
import { PurchaseOrderService } from "../purchase-orders/purchase-order.service.js";
import { applyReceipt } from "../purchase-orders/receive.js";
import { ResackService } from "../resack/resack.service.js";
import { BentaService, type BentaInput } from "../selling/benta.service.js";
import { TransferFlowService } from "../transfers/transfer-flow.service.js";
import { UtangService } from "../utang/utang.service.js";
import { learnWord } from "../voice/voice-pos.service.js";
import { settle, type PaperCheck, type SettledLine } from "./paper-check.js";
import { formFrom, type PaperForm, type PaperSaleForm } from "./paper-form.js";
import { AMOUNT_KINDS, isOwnerLogin, isOwnerOrManager, isPaperKind, KIND_LABEL, kindRefusal, photoMode, type PaperKind } from "./paper-kinds.js";
import { bare, type PaperProduct } from "./paper-names.js";
import {
  conflict, forbidden, heldRefusal, invalid, missing, paperFor, paperProducts, trustForm, UNDO_KINDS, walkInsCovered, WORKING_MS, type DocRef, type KeptReading, type PaperAsk, type PaperResult,
} from "./paper.service.js";

const credit = new CreditService(), benta = new BentaService(), counts = new CountService(), flow = new TransferFlowService(), resacks = new ResackService(), orders = new PurchaseOrderService();
const utang = new UtangService(), expenses = new ExpensesService(), pos = new PosService(new LoyaltyService());

/** Something to look at before saving. The person says "Save anyway" (the code comes back in `accept`) or goes back. */
export interface PaperWarning {
  code: "DATE" | "DIRECTION" | "SAME_NO" | "SAME_LINES" | "SAME_PAPER" | "RECENT" | "COUNTED" | "BELOW_COST" | "WALKINS" | "SAME_SALE" | "SAME_AMOUNT";
  text: string;
  doc?: DocRef;
}
export type SaveAnswer = { saved: true; docs: DocRef[]; no: string; next: string | null; asked: number } | { saved: false; warnings: PaperWarning[] };

const peso = (minor: number) => `₱${(minor / 100).toLocaleString("en-PH", { minimumFractionDigits: minor % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
const day = (ymd: string) => new Date(`${ymd}T12:00:00+08:00`).toLocaleDateString("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric", year: "numeric" });
const dayOf = (d: Date) => day(manilaDate(d));
const unit = (p: PaperProduct | undefined, n: number) => (p?.loose ? `${n} kg` : `${n}`);
/** What the services count in: packs, or grams for kilo rice. */
const stockQty = (p: PaperProduct, n: number) => (p.loose ? Math.round(n * 1000) : n);
/** The paper's own short mark in a note, to find its records again. */
export const paperRef = (id: string) => id.slice(-6).toUpperCase();

/** When the paper happened. No time written: noon, but never later than now. */
export function paperTime(form: Pick<PaperForm, "date" | "time">, now = new Date()): Date {
  if (!form.date) return now;
  const at = new Date(`${form.date}T${form.time || "12:00"}:00+08:00`);
  return at.getTime() > now.getTime() && (!form.time || form.date === manilaDate(now)) && form.date <= manilaDate(now) ? now : at;
}

interface Work {
  storeId: string; actor: Actor; paper: PaperScan; kind: PaperKind; form: PaperForm; lines: SettledLine[]; products: Map<string, PaperProduct>;
  signatures: SignatureInput[]; at: Date;
  /** The first try was cut off half-way: look for records it already made. */
  retry: boolean;
}

/** One row per rice: a rice written on two lines is added up (its price then is the average, so the amount stays the same). */
function perRice(lines: readonly SettledLine[]): { productId: string; got: number; priceMinor: number | null }[] {
  const by = new Map<string, { productId: string; got: number; sum: number; priced: boolean }>();
  for (const l of lines) {
    if (l.got <= 0) continue;
    const r = by.get(l.productId) ?? { productId: l.productId, got: 0, sum: 0, priced: true };
    r.got = Math.round((r.got + l.got) * 1000) / 1000;
    if (l.priceMinor === null) r.priced = false; else r.sum += l.priceMinor * l.got;
    by.set(l.productId, r);
  }
  return [...by.values()].map((r) => ({ productId: r.productId, got: r.got, priceMinor: r.priced && r.got > 0 ? Math.round(r.sum / r.got) : null }));
}

// ───────────────────────── is it ready? ─────────────────────────

/** What this kind of paper still needs, in plain words. */
function needs(w: Pick<Work, "kind" | "form" | "actor" | "at" | "signatures">, lines: readonly SettledLine[]): string[] {
  const { kind, form, actor } = w, out: string[] = [];
  const today = manilaDate(new Date());
  if (form.date && form.date > today) out.push(`The date ${day(form.date)} is in the future. Correct it.`);
  if (kind === "DELIVERY") {
    if (form.makeOrder && !isOwnerLogin(actor.role)) out.push("Only the owner makes a supplier order.");
    if (form.makeOrder && !form.supplierId && form.supplierName.length < 2) out.push("Choose or type the supplier.");
    if (form.makeOrder && lines.some((l) => l.got > 0 && !l.priceMinor)) out.push("Type the price of every rice, so what you owe is right.");
    if (!form.purchaseOrderId && !form.makeOrder && !lines.some((l) => l.got > 0)) out.push("Nothing arrived on this paper.");
  }
  if (kind === "COUNT") {
    if (!form.date || !form.time) out.push("What time was this counted? Choose the date and the time.");
    else if (w.at.getTime() > Date.now() + 60_000) out.push("The time of the count is in the future. Correct it.");
  }
  if (kind === "MOVE" && !form.toLocationId) out.push("Choose where the rice went.");
  if (kind === "RESACK") {
    if (!form.kargadorId) out.push("Choose the porter who did the resack.");
    if (!lines.some((l) => l.side === "in") || !lines.some((l) => l.side === "out")) out.push("Mark which rice went in and which came out.");
    if (lines.some((l) => !l.side)) out.push("Mark every line as In or Out.");
  }
  if (kind === "DAMAGE") {
    if (!form.reason) out.push("Choose what happened to the rice.");
    if (form.reason === "IBA" && form.note.length < 3) out.push("Write what happened to the rice.");
  }
  if (kind === "SLIP" || kind === "NOTEBOOK") {
    const live = form.sales.filter((s) => !s.skip && lines.some((l) => l.sale === s.n));
    if (!form.date) out.push("What date is on the paper?");
    if (kind === "SLIP" && !/^[A-Za-z0-9][A-Za-z0-9-]{0,15}$/.test(form.paperNo)) out.push("Type the number on the slip.");
    if (!live.length) out.push("Every sale on this page is set to Skip.");
    for (const s of live) {
      const who = s.written || "Walk-in";
      if (!s.method) out.push(`${who}: how was it paid?`);
      if (s.written && !s.customerId && !s.newName && s.method === "utang") out.push(`${who}: choose the customer.`);
      if (s.method === "utang" && !s.customerId && !s.newName && !s.written) out.push("A credit sale needs a customer.");
      if (s.method === "utang" && !isOwnerOrManager(actor.role)) out.push(`${who}: a credit sale from paper is signed by the owner or a manager.`);
    }
    if (live.some((s) => s.method === "cash") && !form.cash) out.push("Where is the cash of these sales?");
  }
  if (AMOUNT_KINDS.includes(kind) && !form.amountMinor) out.push("Type the amount on the paper.");
  if (kind === "SUPPLIER_PAYMENT" && !form.supplierId) out.push("Choose the supplier you paid.");
  if (kind === "EXPENSE" && !form.category) out.push("Choose what it was for.");
  if (kind === "EXPENSE" && !form.cash) out.push("Was it paid from the drawer? Choose Yes or No."); // no answer is not a No: the drawer would be short
  if (kind === "CREDIT_PAYMENT") {
    if (!form.customerId) out.push("Choose the customer who paid.");
    if (form.method !== "cash" && form.method !== "gcash") out.push("Cash or GCash?");
  }
  if (kind === "ORDER" && !form.customerId && form.customerName.length < 2) out.push("Choose or type the customer.");
  if (kind !== "COUNT" && !w.signatures.length) out.push("Sign in the box first.");
  return out;
}

// ───────────────────────── was it already entered? ─────────────────────────

/** What a paper says, to find the same one photographed twice. */
const saysOf = (kind: string, f: PaperForm): string => ((AMOUNT_KINDS as readonly string[]).includes(kind) ? [f.amountMinor, f.supplierId ?? f.customerId ?? f.category].join(":")
  : f.lines.filter((l) => !l.skip && l.productId && l.got !== null).map((l) => [l.productId, l.got, l.side].join(":")).sort().join("|"));

/** Another photo of a paper that is already saved: the same kind, store and day, with the same rice and numbers. */
async function samePaper(w: Work, recent: Date): Promise<PaperWarning | null> {
  const says = saysOf(w.kind, w.form);
  if (!says) return null;
  const saved = await prisma.paperScan.findMany({
    where: { storeId: w.storeId, locationId: w.paper.locationId, kind: w.kind, status: "SAVED", undoneAt: null, id: { not: w.paper.id }, savedAt: { gte: new Date(Date.now() - 31 * 86_400_000) } },
    orderBy: { savedAt: "desc" }, take: 200, select: { documentNo: true, documentType: true, documentId: true, savedAt: true, paperNo: true, paperDate: true, kept: true },
  });
  const hit = saved.find((p) => (w.form.date && p.paperDate ? p.paperDate === w.form.date : p.savedAt! >= recent) && !(w.form.paperNo && p.paperNo && p.paperNo !== w.form.paperNo) && saysOf(w.kind, formFrom(p.kept)) === says);
  return hit ? { code: "SAME_PAPER", text: `This looks like a paper that was already saved on ${dayOf(hit.savedAt!)} (${hit.documentNo}), with the same ${AMOUNT_KINDS.includes(w.kind) ? "amount" : "rice and numbers"}. Is this another one?`, ...(hit.documentId ? { doc: { n: 1, type: hit.documentType!, id: hit.documentId, no: hit.documentNo ?? "" } } : {}) } : null;
}

const inRef = (d: { id: string; docNumber: string }): DocRef => ({ n: 1, type: "STOCK_IN", id: d.id, no: d.docNumber });

async function warningsFor(w: Work): Promise<PaperWarning[]> {
  const { storeId, kind, form, paper, products } = w, out: PaperWarning[] = [];
  const now = new Date(), nameOf = (id: string) => products.get(id)?.name ?? "rice";
  if (form.date && now.getTime() - w.at.getTime() > 31 * 86_400_000) out.push({ code: "DATE", text: `The date on this paper is ${day(form.date)}, more than 31 days ago. Is it right?` });
  const rice = perRice(w.lines);
  const recent = new Date(now.getTime() - 3 * 86_400_000), mine = `(${paperRef(paper.id)}-`; // in the note of everything this paper made

  if (kind === "DELIVERY") {
    const supplier = form.supplierName.trim();
    const sameSupplier = supplier ? { supplierName: { equals: supplier, mode: "insensitive" as const } } : {};
    // A Stock in made by hand has no paper key; SQL leaves empty ones out of a NOT, so they are named.
    const other = { storeId, undoneAt: null, OR: [{ paperKey: null }, { NOT: { paperKey: { startsWith: `${paper.id}:` } } }] };
    const select = { id: true, docNumber: true, createdAt: true, supplierName: true, paperNo: true, lines: { select: { productId: true, quantity: true } } } as const;
    const [sameNo, sameDay, lately] = await Promise.all([
      form.paperNo ? prisma.stockIn.findFirst({ where: { ...other, ...sameSupplier, paperNo: { equals: form.paperNo, mode: "insensitive" } }, select }) : null,
      form.date && supplier ? prisma.stockIn.findMany({ where: { ...other, ...sameSupplier, paperDate: form.date }, select }) : [],
      prisma.stockIn.findMany({ where: { ...other, locationId: paper.locationId, createdAt: { gte: recent }, lines: { some: { productId: { in: rice.map((r) => r.productId) } } } }, orderBy: { createdAt: "desc" }, take: 30, select }),
    ]);
    const kinds = new Set(rice.map((r) => r.productId));
    const twin = sameDay.find((d) => d.lines.length === kinds.size && d.lines.every((l) => kinds.has(l.productId)));
    if (sameNo) out.push({ code: "SAME_NO", text: `This looks like ${sameNo.docNumber}: receipt number ${sameNo.paperNo}${sameNo.supplierName ? ` from ${sameNo.supplierName}` : ""} was saved on ${dayOf(sameNo.createdAt)}.`, doc: inRef(sameNo) });
    else if (twin) out.push({ code: "SAME_LINES", text: `This looks like ${twin.docNumber}: the same supplier, date and rice.`, doc: inRef(twin) });
    else {
      const hit = lately.flatMap((d) => d.lines.filter((l) => rice.some((r) => r.productId === l.productId && stockQty(products.get(r.productId)!, r.got) === l.quantity)).map((l) => ({ d, l })))[0];
      if (hit) {
        const p = products.get(hit.l.productId);
        out.push({ code: "RECENT", text: `${unit(p, p?.loose ? hit.l.quantity / 1000 : hit.l.quantity)} ${nameOf(hit.l.productId)} already came in on ${dayOf(hit.d.createdAt)} (${hit.d.docNumber}). Is this another delivery?`, doc: inRef(hit.d) });
      }
    }
    // The count saw these sacks already. With no time on the paper, any count of that day may have.
    const arrived = !form.date ? now : form.time ? w.at : dayRange(form.date).from;
    const counted = await prisma.stockCountLine.findFirst({ where: { storeId, productId: { in: [...kinds] }, countedAt: { gt: arrived }, count: { locationId: paper.locationId, status: "APPROVED" } }, orderBy: { countedAt: "desc" }, select: { productId: true, countedAt: true, count: { select: { id: true, docNumber: true } } } });
    if (counted) out.push({ code: "COUNTED", text: `${nameOf(counted.productId)} was counted on ${dayOf(counted.countedAt!)} (${counted.count.docNumber}). If these sacks were already there, the count has them.`, doc: { n: 1, type: "COUNT", id: counted.count.id, no: counted.count.docNumber } });
    if (isOwnerLogin(w.actor.role)) {
      const high = rice.filter((r) => r.priceMinor !== null && (products.get(r.productId)?.priceMinor ?? 0) > 0 && r.priceMinor >= products.get(r.productId)!.priceMinor);
      if (high.length) out.push({ code: "BELOW_COST", text: `The new cost is not below the selling price: ${high.map((r) => `${nameOf(r.productId)} costs ${peso(r.priceMinor!)}, sells at ${peso(products.get(r.productId)!.priceMinor)}`).join("; ")}.` });
    }
  }
  if (kind === "COUNT") {
    const later = await prisma.stockCountLine.findFirst({ where: { storeId, productId: { in: rice.map((r) => r.productId) }, countedAt: { gt: w.at }, count: { locationId: paper.locationId, status: "APPROVED" } }, orderBy: { countedAt: "desc" }, select: { productId: true, countedAt: true, count: { select: { id: true, docNumber: true } } } });
    if (later) out.push({ code: "COUNTED", text: `${nameOf(later.productId)} was counted again after this sheet (${later.count.docNumber}). Is this sheet still the right one?`, doc: { n: 1, type: "COUNT", id: later.count.id, no: later.count.docNumber } });
  }
  if (kind === "MOVE") {
    const read = paper.read as unknown as KeptReading | null, a = read?.first.answer;
    if (a && read.stores[a.to_store] === paper.locationId) out.push({ code: "DIRECTION", text: "The paper says this rice came to this store. Saving it here takes the rice out of this store. Is that right?" });
    const moved = await prisma.stockTransfer.findFirst({ where: { storeId, kind: "RESTOCK", status: "COMPLETED", fromWarehouseId: paper.locationId, toWarehouseId: form.toLocationId ?? "", createdAt: { gte: recent }, AND: [{ OR: [{ reason: null }, { NOT: { reason: { contains: mine } } }] }, { OR: rice.map((r) => ({ productId: r.productId, quantity: r.got })) }] }, orderBy: { createdAt: "desc" }, select: { id: true, docNumber: true, productId: true, quantity: true, createdAt: true } });
    if (moved) out.push({ code: "RECENT", text: `${moved.quantity} ${nameOf(moved.productId)} was already sent there on ${dayOf(moved.createdAt)} (${moved.docNumber}). Is this another one?`, doc: { n: 1, type: "TRANSFER", id: moved.id, no: moved.docNumber ?? "" } });
  }
  if (kind === "RESACK") {
    const went = perRice(w.lines.filter((l) => l.side === "in")).map((l) => ({ inputProductId: l.productId, inputQty: stockQty(products.get(l.productId)!, l.got) }));
    const job = await prisma.resackJob.findFirst({ where: { storeId, locationId: paper.locationId, status: { not: "CANCELLED" }, startedAt: { gte: recent }, OR: went }, orderBy: { startedAt: "desc" }, select: { id: true, docNumber: true, inputProductId: true, startedAt: true } });
    if (job) out.push({ code: "RECENT", text: `The same number of ${nameOf(job.inputProductId)} was already resacked on ${dayOf(job.startedAt)} (${job.docNumber}). Is this another one?`, doc: { n: 1, type: "RESACK", id: job.id, no: job.docNumber } });
  }
  if (kind === "ORDER" && form.customerId) {
    const had = await prisma.order.findFirst({ where: { storeId, source: "PRE_ORDER", storeCustomerId: form.customerId, status: { not: "CANCELLED" }, createdAt: { gte: recent }, items: { some: { OR: rice.map((r) => ({ productId: r.productId, quantity: r.got })) } } }, orderBy: { createdAt: "desc" }, select: { id: true, orderNumber: true, createdAt: true } });
    if (had) out.push({ code: "RECENT", text: `This customer already has a pre-order with the same rice from ${dayOf(had.createdAt)} (${had.orderNumber}). Is this another one?`, doc: { n: 1, type: "PRE_ORDER", id: had.id, no: had.orderNumber } });
  }
  if (kind === "DAMAGE") {
    const wo = await prisma.stockWriteOff.findFirst({ where: { storeId, locationId: paper.locationId, createdAt: { gte: recent }, AND: [{ OR: [{ note: null }, { NOT: { note: { contains: mine } } }] }, { OR: rice.map((r) => ({ productId: r.productId, quantity: stockQty(products.get(r.productId)!, r.got) })) }] }, select: { id: true, docNumber: true, productId: true, createdAt: true } });
    if (wo) out.push({ code: "RECENT", text: `The same ${nameOf(wo.productId)} was already written off on ${dayOf(wo.createdAt)} (${wo.docNumber}). Is this another one?`, doc: { n: 1, type: "WRITE_OFF", id: wo.id, no: wo.docNumber } });
  }
  if (kind === "SLIP" || kind === "NOTEBOOK") {
    const live = form.sales.filter((s) => !s.skip && w.lines.some((l) => l.sale === s.n));
    if (live.some((s) => !s.customerId && !s.newName) && (await walkInsCovered(storeId, paper.locationId, form.date))) out.push({ code: "WALKINS", text: `Close the store already recorded the walk-in sales of ${day(form.date)}. Saving them here takes the same sacks out twice.` });
    const { from, to } = dayRange(form.date);
    for (const s of live.filter((x) => x.customerId)) {
      const had = await prisma.order.findMany({ where: { storeId, storeCustomerId: s.customerId!, occurredAt: { gte: from, lt: to }, status: { not: "CANCELLED" } }, select: { id: true, orderNumber: true, snapshot: true, items: { select: { productId: true, quantity: true } } } });
      const sold = perRice(w.lines.filter((l) => l.sale === s.n));
      const same = had.find((o) => (o.snapshot as { paperId?: string } | null)?.paperId !== paper.id && sold.some((m) => o.items.some((i) => i.productId === m.productId && i.quantity === stockQty(products.get(m.productId)!, m.got))));
      if (same) { out.push({ code: "SAME_SALE", text: `${s.written || "This customer"} already has the same rice on ${day(form.date)} (${same.orderNumber}). Is this another sale?`, doc: { n: 1, type: "SALE", id: same.id, no: same.orderNumber } }); break; }
    }
  }
  if (AMOUNT_KINDS.includes(kind)) {
    const amountMinor = form.amountMinor ?? 0;
    const hit = kind === "SUPPLIER_PAYMENT" ? await prisma.supplierPayment.findFirst({ where: { storeId, supplierId: form.supplierId ?? "", amountMinor, createdAt: { gte: recent } }, select: { id: true, docNumber: true, createdAt: true } })
      : kind === "EXPENSE" ? await prisma.expense.findFirst({ where: { storeId, locationId: paper.locationId, amountMinor, category: form.category, voidedAt: null, spentAt: { gte: new Date(w.at.getTime() - 86_400_000), lte: new Date(w.at.getTime() + 86_400_000) } }, select: { id: true, createdAt: true } })
        : await prisma.creditEntry.findFirst({ where: { storeId, storeCustomerId: form.customerId ?? "", type: "payment", amountMinor: -amountMinor, createdAt: { gte: recent } }, select: { id: true, createdAt: true } });
    if (hit) out.push({ code: "SAME_AMOUNT", text: `${peso(amountMinor)} was already recorded for this on ${dayOf(hit.createdAt)}. Is this another one?` });
  }
  // The same paper photographed again later, when nothing above saw it. A sales slip has its own number, which is never saved twice.
  if (kind !== "SLIP" && !out.some((x) => x.code === "RECENT" || x.code.startsWith("SAME_"))) {
    const twin = await samePaper(w, recent);
    if (twin) out.push(twin);
  }
  return out;
}

// ───────────────────────── one save per kind ─────────────────────────

type Step = { n: number; run: () => Promise<PaperResult<Omit<DocRef, "n">>> };
const say = (r: { ok: false; error: { type: string } & Partial<{ message: string; errors: string[] }> }) => r.error.message ?? r.error.errors?.[0] ?? "It could not be saved.";
const as = <T>(r: { ok: true; value: T } | { ok: false; error: import("@sam-store/contracts").ApiError }, ref: (v: T) => Omit<DocRef, "n">): PaperResult<Omit<DocRef, "n">> => (r.ok ? { ok: true, value: ref(r.value) } : r);
const tag = (w: Work, n: number) => `(${paperRef(w.paper.id)}-${n})`;
/** The person's note, then the paper's number, its day when that is not today, and the mark. Only the person's words are ever cut: a second try finds its record by the mark. */
const noteOf = (w: Work, n: number) => {
  const { note, paperNo, date } = w.form, end = `From paper${paperNo ? ` ${paperNo}` : ""}${date && date !== manilaDate(new Date()) ? `, ${day(date)}` : ""} ${tag(w, n)}`;
  return `${note.slice(0, 199 - end.length)} ${end}`.trim();
};

function deliverySteps(w: Work): Step[] {
  const { storeId, actor, form, paper, products } = w;
  const rice = perRice(w.lines);
  const owner = isOwnerLogin(actor.role);
  let orderId = form.purchaseOrderId;
  const steps: Step[] = [];
  if (form.makeOrder && !orderId) {
    // "50 on the paper, 48 came": the order is made for the 48, so the stock and what you owe say the same.
    steps.push({ n: 1, run: async () => {
      const had = await prisma.purchaseOrder.findFirst({ where: { storeId, note: { contains: tag(w, 1) }, status: { not: "CANCELLED" } }, select: { id: true, docNumber: true } });
      const r = had ? { ok: true as const, value: had } : await orders.create(storeId, actor.userId, {
        ...(form.supplierId ? { supplierId: form.supplierId } : { supplierName: form.supplierName }), locationId: paper.locationId, note: noteOf(w, 1),
        lines: rice.map((l) => ({ productId: l.productId, quantity: stockQty(products.get(l.productId)!, l.got), unitCostMinor: l.priceMinor })),
      });
      if (r.ok) orderId = r.value.id;
      return as(r, (v) => ({ type: "PURCHASE_ORDER", id: v.id, no: v.docNumber }));
    } });
  }
  steps.push({ n: 2, run: async () => {
    if (form.makeOrder && !orderId) orderId = (await prisma.purchaseOrder.findFirst({ where: { storeId, note: { contains: tag(w, 1) } }, select: { id: true } }))?.id ?? null;
    return as(await benta.stockIn(storeId, actor, {
      locationId: paper.locationId, supplierName: form.supplierName, note: form.note, ...(orderId ? { purchaseOrderId: orderId } : {}), signatures: w.signatures,
      // Only the owner sets a cost; the service uses the app's own cost for everyone else.
      lines: rice.map((l) => ({ productId: l.productId, quantity: stockQty(products.get(l.productId)!, l.got), ...(owner && l.priceMinor ? { unitCostMinor: l.priceMinor } : {}) })),
    }, { no: form.paperNo || null, date: form.date || null, key: `${paper.id}:1` }), (v) => ({ type: "STOCK_IN", id: v.id, no: v.docNumber }));
  } });
  return steps;
}

function countSteps(w: Work): Step[] {
  const { storeId, actor, paper, products } = w;
  // 0 counts too ("none left"); a blank box is not in the lines at all.
  const by = new Map<string, number>();
  for (const l of w.lines) by.set(l.productId, Math.round(((by.get(l.productId) ?? 0) + l.got) * 1000) / 1000);
  const ids = [...by.keys()];
  return [{ n: 1, run: async () => {
    const open = await prisma.stockCount.findFirst({ where: { storeId, locationId: paper.locationId, status: "OPEN", startedById: actor.userId, kind: { in: ["FULL", "PARTIAL", "CLOSING"] } }, orderBy: { startedAt: "desc" }, select: { id: true, docNumber: true, kind: true } });
    let id = open?.id ?? "", no = open?.docNumber ?? "";
    if (open) {
      const more = await counts.addItems(storeId, actor, open.id, ids);
      if (!more.ok) return more;
    } else {
      const made = await counts.start(storeId, actor, { locationId: paper.locationId, productIds: ids, note: noteOf(w, 1) });
      if (!made.ok) return made;
      id = made.value.id; no = made.value.docNumber;
    }
    const r = await counts.record(storeId, actor, id, ids.map((productId) => ({ productId, counted: products.get(productId)?.loose ? String(by.get(productId)) : by.get(productId) })), w.at);
    return as(r, () => ({ type: "COUNT", id, no }));
  } }];
}

function moveSteps(w: Work): Step[] {
  return perRice(w.lines).map((l, i) => ({ n: i + 1, run: async () => {
    const had = w.retry ? await prisma.stockTransfer.findFirst({ where: { storeId: w.storeId, reason: { contains: tag(w, i + 1) }, status: "COMPLETED" }, select: { id: true, docNumber: true } }) : null;
    if (had) return { ok: true as const, value: { type: "TRANSFER", id: had.id, no: had.docNumber ?? "" } };
    return as(await flow.moveNow(w.storeId, w.actor, { fromLocationId: w.paper.locationId, toLocationId: w.form.toLocationId ?? undefined, productId: l.productId, quantity: l.got, note: noteOf(w, i + 1) }), (v) => ({ type: "TRANSFER", id: v.id, no: v.docNumber }));
  } }));
}

function resackSteps(w: Work): Step[] {
  const side = (s: "in" | "out") => perRice(w.lines.filter((l) => l.side === s)).map((l) => ({ productId: l.productId, quantity: stockQty(w.products.get(l.productId)!, l.got) }));
  const [first, ...more] = side("in");
  return [{ n: 1, run: async () => {
    const had = w.retry ? await prisma.resackJob.findFirst({ where: { storeId: w.storeId, note: { contains: tag(w, 1) } }, select: { id: true, docNumber: true } }) : null;
    if (had) return { ok: true as const, value: { type: "RESACK", id: had.id, no: had.docNumber } };
    return as(await resacks.resack(w.storeId, w.actor, {
      locationId: w.paper.locationId, inputProductId: first?.productId, inputQty: first?.quantity, moreInputs: more, outputs: side("out"), kargadorId: w.form.kargadorId ?? undefined, note: noteOf(w, 1),
      signatures: w.signatures.map((s) => ({ ...s, signerKind: "KARGADOR", kargadorId: w.form.kargadorId ?? undefined })),
    }), (v) => ({ type: "RESACK", id: v.id, no: v.docNumber }));
  } }];
}

function damageSteps(w: Work): Step[] {
  return perRice(w.lines).map((l, i) => ({ n: i + 1, run: async () => {
    const had = w.retry ? await prisma.stockWriteOff.findFirst({ where: { storeId: w.storeId, note: { contains: tag(w, i + 1) } }, select: { id: true, docNumber: true } }) : null;
    if (had) return { ok: true as const, value: { type: "WRITE_OFF", id: had.id, no: had.docNumber } };
    return as(await counts.writeOff(w.storeId, w.actor, { locationId: w.paper.locationId, productId: l.productId, quantity: stockQty(w.products.get(l.productId)!, l.got), reason: w.form.reason, note: noteOf(w, i + 1), signatures: w.signatures }), (v) => ({ type: "WRITE_OFF", id: v.id, no: v.docNumber }));
  } }));
}

/** Slip numbers are one list for the whole business, so the store's code goes in front: S1-0123. A notebook row: S1-N1225-1-03. */
async function slipNumbers(w: Work, live: PaperSaleForm[]): Promise<string[]> {
  const loc = await prisma.warehouse.findUnique({ where: { id: w.paper.locationId }, select: { code: true } });
  const code = (loc?.code || "S").replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 4);
  if (w.kind === "SLIP") { const no = w.form.paperNo.toUpperCase(); return [no.startsWith(`${code}-`) ? no : `${code}-${no}`.slice(0, 20)]; }
  // The sales themselves say which page numbers of that day are used. Once a sale of this page is saved the page keeps
  // its number, so a second try writes the same ones; until then it takes the next free one.
  const start = `${code}-N${w.form.date.slice(5, 7)}${w.form.date.slice(8, 10)}-`;
  const used = await prisma.order.findMany({ where: { storeId: w.storeId, paperSlipNo: { startsWith: start } }, select: { id: true, paperSlipNo: true } });
  const pageOf = (no: string | null) => Number(no?.slice(start.length).split("-")[0]) || 0;
  const mine = used.find((o) => (w.paper.docs as unknown as DocRef[]).some((d) => d.id === o.id));
  const page = mine ? pageOf(mine.paperSlipNo) : 1 + Math.max(0, ...used.map((o) => pageOf(o.paperSlipNo)));
  // The last part is the place of the sale on the page, skipped ones counted too, so it never moves between two tries.
  return live.map((s) => `${start}${page}-${String(w.form.sales.indexOf(s) + 1).padStart(2, "0")}`);
}

/** Credit is checked for the whole page before the first sale is saved, so a page is never left half saved over a limit. */
async function creditRefusal(w: Work, saved: ReadonlySet<number>): Promise<string | null> {
  if (w.kind !== "SLIP" && w.kind !== "NOTEBOOK") return null;
  const on = w.form.sales.filter((s) => !s.skip && s.method === "utang" && !saved.has(s.n + 1) && w.lines.some((l) => l.sale === s.n));
  const fix = "Nothing is saved yet. The owner sets the limit in Credit, or choose Cash or GCash.";
  const owed = new Map<string, number>();
  for (const s of on) {
    // A "new" name already on the list is that customer (the sale itself does the same).
    const same = s.customerId ? null : await prisma.storeCustomer.findFirst({ where: { storeId: w.storeId, customer: { name: { equals: (s.newName || s.written).trim().replace(/\s+/g, " "), mode: "insensitive" } } }, orderBy: { createdAt: "asc" }, select: { id: true } });
    const who = s.customerId ?? same?.id;
    if (!who) return `${s.newName || s.written} is new and has no credit limit yet. ${fix}`;
    const total = w.lines.filter((l) => l.sale === s.n).reduce((t, l) => t + Math.round(l.got * (l.priceMinor || w.products.get(l.productId)?.priceMinor || 0)), 0);
    owed.set(who, (owed.get(who) ?? 0) + total);
  }
  for (const [customerId, total] of owed) {
    const sc = await prisma.storeCustomer.findFirst({ where: { id: customerId, storeId: w.storeId }, include: { customer: { select: { name: true } } } });
    if (!sc) return "One of the customers on this page is no longer in the app. Choose the customer again.";
    const name = sc.customer.name ?? "This customer";
    if (!sc.creditApproved) return `${name} has no credit limit yet. ${fix}`;
    const limit = await credit.effectiveLimit(w.storeId, sc);
    if (limit !== null && total > 0 && !limitCheck(sc.creditBalanceMinor, total, limit).ok) {
      return `${name} owes ${peso(sc.creditBalanceMinor)} and this page adds ${peso(total)}, which passes the ${peso(limit)} limit. ${fix}`;
    }
  }
  return null;
}

async function saleSteps(w: Work): Promise<Step[]> {
  const live = w.form.sales.filter((s) => !s.skip && w.lines.some((l) => l.sale === s.n));
  const numbers = await slipNumbers(w, live);
  return live.map((s, i) => ({ n: s.n + 1, run: async () => {
    const input: BentaInput = {
      idempotencyKey: `paper-${w.paper.id}-${s.n}`, locationId: w.paper.locationId,
      lines: perRice(w.lines.filter((l) => l.sale === s.n)).map((l) => {
        const p = w.products.get(l.productId)!;
        // The price on the paper is what was really paid.
        const own = l.priceMinor !== null && l.priceMinor > 0 && l.priceMinor !== p.priceMinor ? { unitPriceMinorOverride: l.priceMinor, priceOverrideReason: "Price on the paper" } : {};
        return p.loose ? { productId: p.id, grams: stockQty(p, l.got), ...own } : { productId: p.id, quantity: l.got, ...own };
      }),
      payment: { method: s.method ?? "cash", ...(s.reference ? { reference: s.reference } : {}) },
      ...(s.customerId ? { customerId: s.customerId } : s.newName ? { newCustomerName: s.newName } : {}),
      paperSlip: { slipNo: numbers[i], occurredAt: w.at.toISOString() }, signatures: w.signatures,
    };
    return as(await benta.sell(w.storeId, w.actor, input, { photo: { paperId: w.paper.id, cash: w.form.cash ?? "drawer" } }), (v) => ({ type: "SALE", id: v.orderId, no: v.orderNumber }));
  } }));
}

function amountSteps(w: Work): Step[] {
  const { storeId, actor, form, kind, paper } = w, note = noteOf(w, 1), here = { contains: tag(w, 1) };
  return [{ n: 1, run: async () => {
    if (kind === "SUPPLIER_PAYMENT") {
      const had = w.retry ? await prisma.supplierPayment.findFirst({ where: { storeId, note: here }, select: { id: true, docNumber: true } }) : null;
      return as(had ? { ok: true as const, value: had } : await orders.pay(storeId, actor.userId, { supplierId: form.supplierId ?? undefined, amountMinor: form.amountMinor, note }), (v) => ({ type: "SUPPLIER_PAYMENT", id: v.id, no: v.docNumber }));
    }
    if (kind === "EXPENSE") {
      const had = w.retry ? await prisma.expense.findFirst({ where: { storeId, note: here }, select: { id: true, locationId: true } }) : null;
      const today = !form.date || form.date === manilaDate(new Date());
      // A closed day was counted without this expense, so its drawer never changes afterwards.
      if (!had && !today && form.cash === "drawer" && (await dayIsClosed(storeId, paper.locationId, form.date))) return conflict(`${day(form.date)} is already closed at this store, so its drawer stays as it was counted. Go back and choose No for the drawer. The expense is still recorded on that day.`);
      return as(had ? { ok: true as const, value: had } : await expenses.create(storeId, actor, {
        category: form.category, amountMinor: form.amountMinor ?? 0, note, locationId: paper.locationId, paidFromDrawer: form.cash === "drawer", ...(today ? {} : { spentAt: w.at.toISOString() }),
      }), (v) => ({ type: "EXPENSE", id: v.id, no: `Expense ${peso(form.amountMinor ?? 0)}` }));
    }
    // A credit payment has no note of its own: a second try finds the first by its own mark in the reference.
    const mark = `${form.reference || "Paper"} ${tag(w, 1)}`;
    const had = w.retry ? await prisma.payment.findFirst({ where: { storeId, reference: mark }, select: { id: true } }) : null;
    if (had) return { ok: true as const, value: { type: "PAYMENT", id: had.id, no: `Payment ${peso(form.amountMinor ?? 0)}` } };
    return as(await utang.collect(storeId, actor, { customerId: form.customerId ?? undefined, amountMinor: form.amountMinor, method: form.method ?? "cash", reference: mark, locationId: paper.locationId, signatures: w.signatures, madeAt: w.at.toISOString() }), (v) => ({ type: "PAYMENT", id: v.paymentId, no: `Payment ${peso(v.amountMinor)}` }));
  } }];
}

function orderSteps(w: Work): Step[] {
  return [{ n: 1, run: async () => {
    const lines = perRice(w.lines);
    const loose = lines.map((l) => w.products.get(l.productId)!).find((p) => p.loose);
    if (loose) return invalid(`${loose.name} is kilo rice. A pre-order takes sacks and packs only.`);
    return as(await pos.createPreOrder(w.storeId, w.actor, {
      ...(w.form.customerId ? { customerId: w.form.customerId } : { customerName: w.form.customerName }), items: lines.map((l) => ({ productId: l.productId, quantity: l.got })),
      startAt: w.at.toISOString(), idempotencyKey: `paper-${w.paper.id}-1`, locationId: w.paper.locationId,
    }), (v) => ({ type: "PRE_ORDER", id: v.orderId, no: v.orderNumber }));
  } }];
}

async function stepsFor(w: Work): Promise<Step[]> {
  switch (w.kind) {
    case "DELIVERY": return deliverySteps(w);
    case "COUNT": return countSteps(w);
    case "MOVE": return moveSteps(w);
    case "RESACK": return resackSteps(w);
    case "DAMAGE": return damageSteps(w);
    case "SLIP": case "NOTEBOOK": return saleSteps(w);
    case "ORDER": return orderSteps(w);
    default: return amountSteps(w);
  }
}

// ───────────────────────── after the save ─────────────────────────

/**
 * What only the owner can answer: a cost on the paper that is not the one used, and a receipt that nobody owes yet.
 * With a supplier order the order's agreed cost was used, also when the owner saved it, so the owner is asked too.
 */
async function asksFor(w: Work): Promise<PaperAsk[]> {
  const owner = isOwnerLogin(w.actor.role), order = w.form.purchaseOrderId;
  if (w.kind !== "DELIVERY" || (owner && !order)) return [];
  const agreed = new Map(order ? (await prisma.purchaseOrderLine.findMany({ where: { orderId: order, storeId: w.storeId }, select: { productId: true, unitCostMinor: true, order: { select: { docNumber: true } } } })).map((l) => [l.productId, l]) : []);
  const asks: PaperAsk[] = [];
  for (const l of perRice(w.lines)) {
    const p = w.products.get(l.productId)!, on = agreed.get(l.productId), used = on?.unitCostMinor ?? p.costMinor;
    if (!l.priceMinor || l.priceMinor === used) continue;
    const text = on ? `${p.name}: the paper says ${peso(l.priceMinor)}, the order ${on.order.docNumber} says ${peso(used)}. Use the paper's cost, also for what you owe?`
      : `${p.name}: the paper says ${peso(l.priceMinor)}, the app says ${used > 0 ? peso(used) : "no cost yet"}. Update the cost?`;
    asks.push({ id: `cost-${p.id}`, type: "COST", productId: p.id, name: p.name, paperMinor: l.priceMinor, appMinor: used, ...(on ? { orderId: order! } : {}), text, state: "open" });
  }
  if (!order && !w.form.makeOrder) {
    // What came, at the paper's prices, so the owner sees how much it is. Not when a price is missing.
    const came = w.lines.filter((l) => l.got > 0), sum = came.every((l) => l.priceMinor) ? came.reduce((t, l) => t + Math.round(l.got * (l.priceMinor ?? 0)), 0) : 0;
    asks.push({ id: "owe", type: "OWE", text: `Add this delivery${w.form.supplierName ? ` from ${w.form.supplierName}` : ""} to what you owe?${sum ? ` At the paper's prices it is ${peso(sum)}.` : ""}`, state: "open" });
  }
  return asks;
}

/** A name the person had to choose for: offered to the owner as a new "Also called" name (the owner says Yes or No). */
async function learnNames(w: Work): Promise<void> {
  const check = w.paper.check as unknown as PaperCheck | null;
  const said = `${KIND_LABEL[w.kind]}${w.form.paperNo ? ` ${w.form.paperNo}` : ""}`;
  for (const l of w.lines) {
    const line = check?.lines.find((c) => c.i === l.i);
    if (!line || (!line.why.includes("NAME") && !line.why.includes("NAME_OTHER"))) continue;
    const word = bare(line.text);
    if (word.length >= 3 && /[a-z]/.test(word)) await learnWord(w.storeId, { kind: "product", word, targetId: l.productId }, `${said}: ${line.text}`);
  }
  for (const s of w.form.sales) if (s.written && s.customerId && !s.skip) await learnWord(w.storeId, { kind: "customer", word: s.written, targetId: s.customerId }, `${said}: ${s.written}`);
}

const mainDoc = (docs: DocRef[]): DocRef | null => docs.find((d) => d.type !== "PURCHASE_ORDER") ?? docs[0] ?? null;

async function finish(w: Work, docs: DocRef[], settled: { different: boolean; wrongGreen: number }, practice: boolean): Promise<SaveAnswer> {
  const main = mainDoc(docs), asks = await asksFor(w);
  const kept = await prisma.paperScan.findUnique({ where: { id: w.paper.id }, select: { kept: true } });
  await prisma.$transaction(async (tx) => {
    await tx.paperScan.update({ where: { id: w.paper.id }, data: {
      status: "SAVED", savingAt: null, checkingById: null, savedById: w.actor.userId, savedAt: new Date(), docs: docs as unknown as Prisma.InputJsonValue, asks: asks as unknown as Prisma.InputJsonValue,
      kept: { ...(kept?.kept as object | null), ...w.form } as unknown as Prisma.InputJsonValue,
      documentType: main?.type ?? null, documentId: main?.id ?? null, documentNo: main?.no ?? null, different: settled.different, wrongGreen: settled.wrongGreen, practice,
      paperNo: w.form.paperNo || null, paperDate: w.form.date || null, partyName: w.form.supplierName || w.form.customerName || w.paper.partyName, supplierId: w.form.supplierId,
    } });
    await tx.paperPhoto.updateMany({ where: { paperId: w.paper.id }, data: { big: null } }); // the small grey copy stays 6 months
    // Sales written after that day was closed: one look by the owner for the whole page.
    if ((w.kind === "SLIP" || w.kind === "NOTEBOOK") && !isOwnerLogin(w.actor.role) && (await dayIsClosed(w.storeId, w.paper.locationId, w.form.date))) {
      await requestApproval(tx, {
        storeId: w.storeId, kind: "AFTER_CLOSE", documentType: "PAPER", documentId: w.paper.id, locationId: w.paper.locationId, approverRoles: DEFAULT_APPROVERS.AFTER_CLOSE,
        summary: `After close: ${docs.length} sale${docs.length === 1 ? "" : "s"} from a photo of ${w.kind === "SLIP" ? "a paper slip" : "a notebook page"} for ${day(w.form.date)}, which was already closed. Open the paper to compare. If it is wrong, decline and refund the sales in Orders.`,
        detail: { paperId: w.paper.id, orders: docs.map((d) => d.no), afterClose: true }, requestedById: w.actor.userId,
      });
    }
    await tx.auditLog.create({ data: { storeId: w.storeId, actorType: "USER", actorId: w.actor.userId, action: "paper.save", entityType: "PaperScan", entityId: w.paper.id, after: { kind: w.kind, docs: docs.map((d) => d.no), different: settled.different, practice } } });
  }, txOptions());
  await learnNames(w).catch(() => undefined); // a name not learned never fails a save
  return { saved: true, docs, no: main?.no ?? "", next: w.kind === "COUNT" ? "COUNT" : null, asked: asks.length };
}

async function dayIsClosed(storeId: string, locationId: string, date: string): Promise<boolean> {
  if (!date) return false;
  const [z, close] = await Promise.all([closedDay(prisma, storeId, locationId, date), prisma.dailyClose.findFirst({ where: { storeId, locationId, businessDate: date }, select: { id: true } })]);
  return !!z || !!close;
}

// ───────────────────────── save ─────────────────────────

const answerOf = (p: PaperScan): SaveAnswer => ({ saved: true, docs: p.docs as unknown as DocRef[], no: p.documentNo ?? "", next: p.kind === "COUNT" ? "COUNT" : null, asked: 0 });

/** Who holds it, is it settled, what is still missing. The same for a save and for Truck arrived. */
async function prepare(storeId: string, actor: Actor, id: string, input: unknown, signatures: SignatureInput[] | null): Promise<PaperResult<{ work: Work; settled: { different: boolean; wrongGreen: number }; practice: boolean }>> {
  const got = await paperFor(storeId, actor, id);
  if (!got.ok) return got;
  const p = got.value;
  if (!isPaperKind(p.kind)) return invalid("Choose what this paper is.");
  const no = kindRefusal(actor.role, p.kind);
  if (no) return forbidden(no);
  if (p.status === "KEPT_ONLY" || p.status === "CANCELLED") return conflict("This paper is no longer waiting.");
  if (p.status === "READING") return conflict("The app is still reading this paper.");
  const held = await heldRefusal(p, actor);
  if (held) return held;
  const place = await prisma.warehouse.findFirst({ where: { id: p.locationId, storeId, isActive: true }, select: { photoPaper: true } });
  if (!place) return invalid("This store is closed.");
  const practice = photoMode(place.photoPaper) === "practice";
  const form = trustForm(formFrom(input), p, actor.role);
  const products = new Map((await paperProducts(storeId, p.locationId)).map((x) => [x.id, x]));
  const check = p.check as unknown as PaperCheck | null;
  const amount = AMOUNT_KINDS.includes(p.kind);
  const kept = p.kind === "SLIP" || p.kind === "NOTEBOOK" ? form.lines.map((l) => (form.sales.find((s) => s.n === l.sale)?.skip ? { ...l, skip: true } : l)) : form.lines;
  const settled = amount ? { lines: [], different: false, wrongGreen: 0, errors: [] } : settle(check, kept, {
    practice, typedPacks: form.typedPacks, typedLines: form.typedLines, name: (x) => products.get(x)?.name ?? "Rice", loose: (x) => products.get(x)?.loose ?? false,
  });
  const gone = settled.lines.find((l) => !products.has(l.productId));
  if (gone) return invalid("One of the rice on this paper is no longer in the app. Choose it again.");
  const work: Work = { storeId, actor, paper: p, kind: p.kind, form, lines: settled.lines, products, signatures: signatures ?? [], at: paperTime(form), retry: p.status === "SAVING" || !!p.savingAt };
  const errors = [...settled.errors, ...needs(signatures ? work : { ...work, signatures: [{ signerKind: "STAFF", imagePng: "-" }] }, settled.lines)];
  if (errors.length) return invalid(errors);
  return { ok: true, value: { work, settled, practice } };
}

/** Only one save at a time. A save that was cut off (the server restarted) may be tried again after 2 minutes. */
async function claim(id: string, form: PaperForm, now = new Date()): Promise<boolean> {
  const c = await prisma.paperScan.updateMany({ where: { id, OR: [{ status: "WAITING" }, { status: "SAVING", savingAt: { lt: new Date(now.getTime() - WORKING_MS) } }] }, data: { status: "SAVING", savingAt: now } });
  if (c.count) {
    const had = await prisma.paperScan.findUnique({ where: { id }, select: { kept: true } });
    await prisma.paperScan.update({ where: { id }, data: { kept: { ...(had?.kept as object | null), ...form } as unknown as Prisma.InputJsonValue } });
  }
  return c.count === 1;
}

export async function savePaper(storeId: string, actor: Actor, id: string, input: { form?: unknown; signatures?: SignatureInput[]; accept?: unknown; /** What the person said the paper is, and its store. */ kind?: unknown; locationId?: unknown }): Promise<PaperResult<SaveAnswer>> {
  const now = await paperFor(storeId, actor, id);
  if (!now.ok) return now;
  if (now.value.status === "SAVED") return { ok: true, value: answerOf(now.value) }; // tapped twice, or the first answer was lost
  // Changed on another tablet meanwhile: what is saved is only ever what this person said "Yes" to.
  if ((input.kind !== undefined && input.kind !== now.value.kind) || (input.locationId !== undefined && input.locationId !== now.value.locationId)) return conflict("What this paper is, or its store, was changed on another tablet. Go back to Papers and open it again.");
  const ready = await prepare(storeId, actor, id, input.form, input.signatures ?? []);
  if (!ready.ok) return ready;
  const { work: w, settled, practice } = ready.value;
  const accepted = new Set(Array.isArray(input.accept) ? input.accept.filter((x): x is string => typeof x === "string") : []);
  const docs = [...(w.paper.docs as unknown as DocRef[])];
  if (!docs.length && !w.retry) {
    const warnings = (await warningsFor(w)).filter((x) => !accepted.has(x.code));
    if (warnings.length) return { ok: true, value: { saved: false, warnings } };
  }
  const noCredit = await creditRefusal(w, new Set(docs.map((d) => d.n)));
  if (noCredit) return conflict(docs.length ? noCredit.replace("Nothing is saved yet. ", "") : noCredit);
  if (!(await claim(id, w.form))) {
    const p = await prisma.paperScan.findUnique({ where: { id } });
    if (p?.status === "SAVED") return { ok: true, value: answerOf(p) };
    return conflict("This paper is being saved on another tablet. Wait a moment, then look at Papers.");
  }
  w.paper = (await prisma.paperScan.findUniqueOrThrow({ where: { id } }));
  const back = (error: PaperResult<never> & { ok: false }) => prisma.paperScan.update({ where: { id }, data: { status: "WAITING", savingAt: null, docs: docs as unknown as Prisma.InputJsonValue } }).then(() => error);
  try {
    const steps = await stepsFor(w);
    for (const step of steps) {
      if (docs.some((d) => d.n === step.n)) continue; // saved by an earlier try
      const r = await step.run();
      if (!r.ok) {
        if (!docs.length) return await back(r);
        return await back(conflict(`${docs.map((d) => d.no).join(", ")} ${docs.length === 1 ? "is" : "are"} saved. The next one is not: ${say(r)} Fix it and tap Save again. What is saved will not be saved twice.`));
      }
      docs.push({ n: step.n, ...r.value });
      await prisma.paperScan.update({ where: { id }, data: { docs: docs as unknown as Prisma.InputJsonValue, savingAt: new Date() } });
    }
  } catch (e) {
    await back(conflict("")).catch(() => undefined);
    throw e;
  }
  return { ok: true, value: await finish(w, docs, settled, practice) };
}

// ───────────────────────── Truck arrived ─────────────────────────

/** "This delivery goes to more than one store": the checked lines, for the Truck arrived screen. The paper stays waiting. */
export async function truckLines(storeId: string, actor: Actor, id: string, input: unknown): Promise<PaperResult<{ paperId: string; locationId: string; supplierName: string; note: string; purchaseOrderId: string | null; lines: { productId: string; name: string; good: number }[] }>> {
  if (!isOwnerOrManager(actor.role)) return forbidden("Truck arrived is for the owner and the managers.");
  const ready = await prepare(storeId, actor, id, input, null);
  if (!ready.ok) return ready;
  const { work: w } = ready.value;
  if (w.kind !== "DELIVERY") return invalid("Only a delivery receipt goes to Truck arrived.");
  if (w.form.makeOrder) return invalid("Truck arrived needs a supplier order that is already made. Turn off \"Make the order\" or make it on Supplier orders first.");
  await prisma.paperScan.updateMany({ where: { id, status: "WAITING" }, data: { kept: w.form as unknown as Prisma.InputJsonValue } });
  return { ok: true, value: {
    paperId: id, locationId: w.paper.locationId, supplierName: w.form.supplierName, note: noteOf(w, 1).slice(0, 200), purchaseOrderId: w.form.purchaseOrderId,
    lines: perRice(w.lines).map((l) => ({ productId: l.productId, name: w.products.get(l.productId)!.name, good: stockQty(w.products.get(l.productId)!, l.got) })),
  } };
}

/** Truck arrived was finished from this paper: the truck saves as always, and the paper is filed with its number. */
export async function saveWithTruck<T extends { id: string; docNumber: string }>(storeId: string, actor: Actor, id: string, run: () => Promise<PaperResult<T>>): Promise<PaperResult<T>> {
  const got = await paperFor(storeId, actor, id);
  if (!got.ok) return got;
  const p = got.value;
  if (p.status === "SAVED") return conflict(`This paper is already saved as ${p.documentNo}.`);
  const ready = await prepare(storeId, actor, id, p.kept, null);
  if (!ready.ok) return ready;
  const { work: w, settled, practice } = ready.value;
  if (!(await claim(id, w.form))) return conflict("This paper is being saved on another tablet.");
  try {
    const r = await run();
    if (!r.ok) { await prisma.paperScan.update({ where: { id }, data: { status: "WAITING", savingAt: null } }); return r; }
    await prisma.stockIn.updateMany({ where: { storeId, truckId: r.value.id }, data: { paperNo: w.form.paperNo || null, paperDate: w.form.date || null } });
    await finish(w, [{ n: 1, type: "TRUCK", id: r.value.id, no: r.value.docNumber }], settled, practice);
    return r;
  } catch (e) {
    await prisma.paperScan.updateMany({ where: { id, status: "SAVING" }, data: { status: "WAITING", savingAt: null } });
    throw e;
  }
}

// ───────────────────────── the owner's answers ─────────────────────────

export async function answerAsk(storeId: string, actor: Actor, id: string, askId: string, yes: boolean): Promise<PaperResult<{ asks: PaperAsk[]; docNumber: string | null }>> {
  if (!isOwnerLogin(actor.role)) return forbidden("Only the owner answers this.");
  const p = await prisma.paperScan.findFirst({ where: { id, storeId } });
  if (!p) return missing();
  if (p.undoneAt) return conflict("This paper was undone.");
  let docNumber: string | null = null;
  const r = await prisma.$transaction(async (tx): Promise<PaperResult<PaperAsk[]>> => {
    await tx.$queryRaw`SELECT id FROM "PaperScan" WHERE id = ${id} FOR UPDATE`; // two taps: the second sees the first's answer
    const now = (await tx.paperScan.findUniqueOrThrow({ where: { id }, select: { asks: true } })).asks as unknown as PaperAsk[];
    const ask = now.find((a) => a.id === askId);
    if (!ask) return missing("Question not found");
    if (ask.state !== "open") return { ok: true, value: now };
    if (yes && ask.type === "COST") {
      const product = await tx.product.findFirst({ where: { id: ask.productId, storeId }, select: { id: true, costMinor: true } });
      if (!product || !ask.paperMinor) return missing("This rice is no longer in the app.");
      if (ask.orderId) {
        const agreed = await orderCost(tx, p, ask.orderId, product.id, ask.paperMinor);
        if (!agreed.ok) return agreed;
      }
      if (product.costMinor !== ask.paperMinor) {
        await tx.priceHistory.create({ data: { storeId, productId: product.id, warehouseId: p.locationId, field: "COST", oldMinor: product.costMinor, newMinor: ask.paperMinor, source: "PURCHASE", reason: `${p.documentNo ?? "Paper"} (photo)`, changedById: actor.userId } });
        await tx.product.update({ where: { id: product.id }, data: { costMinor: ask.paperMinor } });
      }
    }
    if (yes && ask.type === "OWE") {
      const owed = await oweIt(tx, p, actor);
      if (!owed.ok) return owed;
      docNumber = owed.value;
    }
    const next = now.map((a) => (a.id === askId ? { ...a, state: yes ? "yes" as const : "no" as const } : a));
    await tx.paperScan.update({ where: { id }, data: { asks: next as unknown as Prisma.InputJsonValue } });
    await tx.auditLog.create({ data: { storeId, actorType: "USER", actorId: actor.userId, action: "paper.answer", entityType: "PaperScan", entityId: id, after: { ask: ask.id, yes, ...(docNumber ? { order: docNumber } : {}) } } });
    return { ok: true, value: next };
  }, txOptions());
  if (!r.ok) return r;
  await cacheBust(cacheKey("products", storeId));
  return { ok: true, value: { asks: r.value, docNumber } };
}

/** The paper's cost replaces the order's agreed one, so what is owed follows the receipt. Not when the order also came before at the old cost. */
async function orderCost(tx: Prisma.TransactionClient, p: PaperScan, orderId: string, productId: string, costMinor: number): Promise<PaperResult<null>> {
  const { storeId } = p, stockInIds = (p.docs as unknown as DocRef[]).filter((d) => d.type === "STOCK_IN").map((d) => d.id);
  const line = await tx.purchaseOrderLine.findFirst({ where: { orderId, storeId, productId }, select: { id: true, unitCostMinor: true, receivedQty: true, order: { select: { docNumber: true } } } });
  if (!line) return missing("This rice is no longer on that supplier order.");
  const here = await tx.stockInLine.aggregate({ where: { stockInId: { in: stockInIds }, poLineId: line.id }, _sum: { quantity: true } });
  if (line.receivedQty !== (here._sum.quantity ?? 0)) return conflict(`${line.order.docNumber} was also received another time at ${peso(line.unitCostMinor)}, so its cost stays. Tap No, and settle the difference with the supplier.`);
  await tx.purchaseOrderLine.update({ where: { id: line.id }, data: { unitCostMinor: costMinor } });
  await tx.stockInLine.updateMany({ where: { stockInId: { in: stockInIds }, poLineId: line.id }, data: { unitCostMinor: costMinor } });
  return { ok: true, value: null };
}

/** "Add this to what you owe": a supplier order for exactly what this paper's Stock in received, already complete. */
async function oweIt(tx: Prisma.TransactionClient, p: PaperScan, actor: Actor): Promise<PaperResult<string>> {
  const { storeId } = p, docs = p.docs as unknown as DocRef[], form = formFrom(p.kept);
  const truck = docs.find((d) => d.type === "TRUCK");
  const ins = await tx.stockIn.findMany({ where: { storeId, undoneAt: null, purchaseOrderId: null, ...(truck ? { truckId: truck.id } : { id: { in: docs.filter((d) => d.type === "STOCK_IN").map((d) => d.id) } }) }, select: { id: true, docNumber: true, locationId: true, lines: { select: { id: true, productId: true, quantity: true, unitCostMinor: true } } } });
  if (!ins.length) return conflict("This delivery is already on a supplier order.");
  const name = form.supplierName.trim() || p.partyName?.trim() || "";
  const supplier = form.supplierId ? await tx.supplier.findFirst({ where: { id: form.supplierId, storeId }, select: { id: true, name: true } })
    : name.length >= 2 ? (await tx.supplier.findFirst({ where: { storeId, name: { equals: name, mode: "insensitive" } }, select: { id: true, name: true } })) ?? (await tx.supplier.create({ data: { storeId, name }, select: { id: true, name: true } })) : null;
  if (!supplier) return invalid("This paper has no supplier name. Make the order on Supplier orders.");
  const price = new Map(perRice((form.lines as SettledLine[]).filter((l) => !l.skip && l.productId && l.got)).map((l) => [l.productId, l.priceMinor]));
  const lines = ins.flatMap((d) => d.lines.map((l) => ({ ...l, cost: price.get(l.productId) || l.unitCostMinor || 0 })));
  if (lines.some((l) => l.cost <= 0)) return invalid("A price is missing on this paper and in the app. Type the cost on Products first.");
  const docNumber = await nextDocNumber(tx, storeId, "PO");
  const by = new Map<string, { productId: string; quantity: number; unitCostMinor: number }>();
  for (const l of lines) { const x = by.get(l.productId); if (x) x.quantity += l.quantity; else by.set(l.productId, { productId: l.productId, quantity: l.quantity, unitCostMinor: l.cost }); }
  const order = await tx.purchaseOrder.create({
    data: { storeId, docNumber, supplierId: supplier.id, supplierName: supplier.name, locationId: ins[0]!.locationId, status: "OPEN", note: `From paper${form.paperNo ? ` ${form.paperNo}` : ""} (${paperRef(p.id)}), received as ${ins.map((d) => d.docNumber).join(", ")}`, createdById: actor.userId, lines: { create: [...by.values()].map((l) => ({ storeId, ...l })) } },
    select: { id: true, lines: { select: { id: true, productId: true, quantity: true } } },
  });
  await applyReceipt(tx, storeId, order.id, order.lines.map((l) => ({ poLineId: l.id, quantity: l.quantity })));
  await tx.stockIn.updateMany({ where: { id: { in: ins.map((d) => d.id) } }, data: { purchaseOrderId: order.id, supplierName: supplier.name } });
  for (const l of lines) await tx.stockInLine.update({ where: { id: l.id }, data: { poLineId: order.lines.find((o) => o.productId === l.productId)!.id } });
  return { ok: true, value: docNumber };
}

// ───────────────────────── Undo this paper ─────────────────────────

const FIX_IT: Partial<Record<PaperKind, string>> = {
  RESACK: "A resack cannot be undone. Record the opposite resack, or count the rice.", DAMAGE: "A write-off cannot be undone here. Count the rice to correct it.",
  SLIP: "Refund or cancel the sale in Orders.", NOTEBOOK: "Refund or cancel the wrong sale in Orders.", CREDIT_PAYMENT: "Ask the owner to correct the customer's credit.",
};

/** The same day, the owner or the store's manager, and only while the rice is still there. After that a count corrects it. */
export async function undoPaper(storeId: string, actor: Actor, id: string): Promise<PaperResult<{ id: string }>> {
  const got = await paperFor(storeId, actor, id);
  if (!got.ok) return got;
  const p = got.value, kind = p.kind as PaperKind;
  if (!isOwnerOrManager(actor.role)) return forbidden("Only the owner or the store's manager can undo a paper.");
  if (p.undoneAt) return { ok: true, value: { id } };
  if (p.status !== "SAVED") return conflict("This paper is not saved yet.");
  if (!UNDO_KINDS.includes(kind)) return conflict(FIX_IT[kind] ?? "This paper cannot be undone here.");
  if (!p.savedAt || manilaDate(p.savedAt) !== manilaDate(new Date())) return conflict("This paper was saved on another day. Correct it with a count.");
  const docs = p.docs as unknown as DocRef[];
  if (docs.some((d) => d.type === "TRUCK")) return conflict("This paper became a Truck arrived, which cannot be undone. Correct it with a count.");
  for (const d of [...docs].reverse()) {
    const r = d.type === "STOCK_IN" ? await benta.undoStockIn(storeId, actor, d.id)
      : d.type === "PURCHASE_ORDER" ? await orders.cancel(storeId, actor.userId, d.id)
        : d.type === "TRANSFER" ? await flow.undoMove(storeId, actor, d.id)
          : d.type === "COUNT" ? await counts.cancel(storeId, actor, d.id)
            : d.type === "SUPPLIER_PAYMENT" ? await orders.undoPayment(storeId, actor.userId, d.id)
              : d.type === "EXPENSE" ? await expenses.cancel(storeId, actor, d.id, "Wrong paper")
                : await pos.voidHold(storeId, actor, d.id, "Wrong paper");
    // Undone by hand already, or by a first try that was cut off: carry on with the rest.
    if (!r.ok && !/already undone|already cancelled|already closed|no longer open|can be undone$/i.test(say(r))) return r;
    if (!r.ok && d.type === "TRANSFER") {
      const t = await prisma.stockTransfer.findFirst({ where: { id: d.id, storeId }, select: { status: true } });
      if (t?.status !== "CANCELLED") return r;
    }
  }
  // The owner had added it to what is owed: that order was made for this delivery only.
  if ((p.asks as unknown as PaperAsk[]).some((x) => x.type === "OWE" && x.state === "yes")) {
    const made = await prisma.purchaseOrder.findFirst({ where: { storeId, status: "OPEN", note: { contains: `(${paperRef(id)}), received as` } }, select: { id: true } });
    if (made) await orders.cancel(storeId, actor.userId, made.id);
  }
  // The photo may be used again: the paper is right, only what was typed was wrong.
  await prisma.paperScan.update({ where: { id }, data: { undoneAt: new Date(), undoneById: actor.userId, photoHash: null, asks: [] } });
  await prisma.auditLog.create({ data: { storeId, actorType: "USER", actorId: actor.userId, action: "paper.undo", entityType: "PaperScan", entityId: id, after: { docs: docs.map((d) => d.no) } } });
  return { ok: true, value: { id } };
}

