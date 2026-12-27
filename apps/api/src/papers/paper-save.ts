// Photo of paper: saving a checked paper.
//
// Nothing here writes stock or money itself. Each kind of paper goes through the same service as its screen (Stock in,
// Count, Move stock, POS, …), with the same login, the same signature and the same refusals, so a photo never gives
// anyone more than tapping does. What this file adds is around that: is every line settled, was it already entered,
// one save only (two tablets, a double tap, a lost signal), and the record of which paper became what.

import type { PaperScan, Prisma } from "@prisma/client";
import { CreditService } from "../credit/credit.service.js";
import { DEFAULT_APPROVERS } from "../domain/people.js";
import { manilaDate } from "../domain/reports.js";
import { limitCheck } from "../domain/utang.js";
import { closedDay } from "../day/day-gate.js";
import { CountService } from "../counts/count.service.js";
import { ExpensesService } from "../expenses/expenses.service.js";
import { LoyaltyService } from "../loyalty/loyalty.service.js";
import { requestApproval, type Actor, type SignatureInput } from "../people/people.service.js";
import { prisma } from "../persistence/prisma-repositories.js";
import { txOptions } from "../persistence/tx-options.js";
import { PosService } from "../pos/pos.service.js";
import { PurchaseOrderService } from "../purchase-orders/purchase-order.service.js";
import { ResackService } from "../resack/resack.service.js";
import { BentaService, type BentaInput } from "../selling/benta.service.js";
import { lowestPriceRefusal } from "../selling/lowest-price.js";
import { TransferFlowService } from "../transfers/transfer-flow.service.js";
import { UtangService } from "../utang/utang.service.js";
import { learnWord } from "../voice/voice-pos.service.js";
import { addSupplier, asksFor, isNew, knownSupplier, perRice, peso, type RiceSum } from "./paper-asks.js";
import { settle, type PaperCheck, type SettledLine } from "./paper-check.js";
import { formFrom, type PaperForm } from "./paper-form.js";
import { AMOUNT_KINDS, isOwnerLogin, isOwnerOrManager, isPaperKind, KIND_LABEL, kindRefusal, photoMode, type PaperKind } from "./paper-kinds.js";
import { bare } from "./paper-names.js";
import { conflict, forbidden, heldRefusal, invalid, paperFor, paperProducts, trustForm, WORKING_MS, type DocRef, type PaperResult } from "./paper.service.js";
import { NEVER, warningsFor, type PaperWarning } from "./paper-warn.js";
import { day, isOld, liveSales, noteOf, paperTime, slipNumbers, stockQty, tag, type Work } from "./paper-work.js";

const credit = new CreditService(), benta = new BentaService(), counts = new CountService(), flow = new TransferFlowService(), resacks = new ResackService(), orders = new PurchaseOrderService();
export type SaveAnswer = { saved: true; docs: DocRef[]; no: string; next: string | null; asked: number } | { saved: false; warnings: PaperWarning[] };

const utang = new UtangService(), expenses = new ExpensesService(), pos = new PosService(new LoyaltyService());

// ───────────────────────── is it ready? ─────────────────────────

/** What this kind of paper still needs, in plain words. `open`: some lines are not settled yet, so nothing is said about all of them together. */
function needs(w: Work, open: boolean): string[] {
  const { kind, form, actor, lines } = w, out: string[] = [], some = open || lines.some((l) => l.got > 0);
  const today = manilaDate(new Date());
  if (form.date && form.date > today) out.push(`The date ${day(form.date)} is in the future. Correct it.`);
  if (kind === "DELIVERY") {
    if (form.makeOrder && !isOwnerLogin(actor.role)) out.push("Only the owner makes a supplier order.");
    if (form.makeOrder && !form.supplierId && form.supplierName.length < 2) out.push("Choose or type the supplier.");
    // A free sack has the price 0: it is averaged with the paid ones of the same rice.
    if (form.makeOrder && perRice(lines).some((l) => !l.priceMinor)) out.push("Type the price of every rice, so what you owe is right.");
    if (!some) out.push("Nothing arrived on this paper.");
    else if (!open && w.order && !w.order.on.length) out.push(`${w.order.docNumber} does not wait for any rice on this paper. Choose another order, or No supplier order.`);
  }
  if (["MOVE", "RESACK", "DAMAGE", "SLIP", "NOTEBOOK", "ORDER"].includes(kind) && !some) out.push("Every number on this paper is 0, so there is nothing to save.");
  if (kind === "COUNT") {
    if (!form.date || !form.time) out.push("What time was this counted? Choose the date and the time.");
    else if (w.at.getTime() > Date.now() + 60_000) out.push("The time of the count is in the future. Correct it.");
  }
  if (kind === "MOVE") {
    if (!form.toLocationId) out.push("Choose where the rice went.");
    // Said for the whole paper at once: otherwise the rice above it is moved and this line is not.
    const loose = lines.map((l) => w.products.get(l.productId)!).find((p) => p.loose);
    if (loose) out.push(`${loose.name} is kilo rice and stays at its store. Leave this line out. Move whole sacks, and open them there.`);
  }
  if (kind === "ORDER" && w.place.warehouse) out.push(`${w.place.name} is the warehouse: it takes no orders. Go back and choose the store.`);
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
    const live = liveSales(w);
    if (!form.date) out.push("What date is on the paper?");
    if (kind === "SLIP" && !/^[A-Za-z0-9][A-Za-z0-9-]{0,15}$/.test(form.paperNo)) out.push("Type the number on the slip.");
    if (!open && some && !live.length) out.push("Every sale on this page is set to Skip.");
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
    // Cash of an earlier day was maybe counted that day already, so it never goes into today's drawer without asking.
    if (form.method === "cash" && isOld(form) && !form.cash) out.push("Where is this cash now?");
  }
  if (kind === "ORDER" && !form.customerId && form.customerName.length < 2) out.push("Choose or type the customer.");
  if (kind !== "COUNT" && !w.signatures.length) out.push("Sign in the box first.");
  return out;
}

// ───────────────────────── one save per kind ─────────────────────────

type Step = { n: number; run: () => Promise<PaperResult<Omit<DocRef, "n">>> };
const say = (r: { ok: false; error: { type: string } & Partial<{ message: string; errors: string[] }> }) => r.error.message ?? r.error.errors?.[0] ?? "It could not be saved.";
const as = <T>(r: { ok: true; value: T } | { ok: false; error: import("@sam-store/contracts").ApiError }, ref: (v: T) => Omit<DocRef, "n">): PaperResult<Omit<DocRef, "n">> => (r.ok ? { ok: true, value: ref(r.value) } : r);

function deliverySteps(w: Work): Step[] {
  const { storeId, actor, form, paper, products } = w;
  const rice = perRice(w.lines);
  const owner = isOwnerLogin(actor.role);
  let orderId = form.purchaseOrderId;
  const steps: Step[] = [];
  if (form.makeOrder && !orderId) {
    // "50 on the paper, 48 came": the order is made for the 48, so the stock and what you owe say the same.
    steps.push({ n: 1, run: async () => {
      const had = await prisma.purchaseOrder.findFirst({ where: { storeId, note: { contains: tag(w.paper.id, 1) }, status: { not: "CANCELLED" } }, select: { id: true, docNumber: true } });
      const r = had ? { ok: true as const, value: had } : await orders.create(storeId, actor.userId, {
        ...(form.supplierId ? { supplierId: form.supplierId } : { supplierName: form.supplierName }), locationId: paper.locationId, note: noteOf(w, 1),
        lines: rice.map((l) => ({ productId: l.productId, quantity: stockQty(products.get(l.productId)!, l.got), unitCostMinor: l.priceMinor })),
      });
      if (r.ok) orderId = r.value.id;
      return as(r, (v) => ({ type: "PURCHASE_ORDER", id: v.id, no: v.docNumber }));
    } });
  }
  const stockIn = (n: number, key: number, lines: RiceSum[], on: () => Promise<string | null>): Step => ({ n, run: async () => {
    const order = await on();
    return as(await benta.stockIn(storeId, actor, {
      locationId: paper.locationId, supplierName: form.supplierName, note: form.note, ...(order ? { purchaseOrderId: order } : {}), signatures: w.signatures,
      // Only the owner sets a cost; the service uses the app's own cost for everyone else.
      lines: lines.map((l) => ({ productId: l.productId, quantity: stockQty(products.get(l.productId)!, l.got), ...(owner && l.priceMinor ? { unitCostMinor: l.priceMinor } : {}) })),
    }, { no: form.paperNo || null, date: form.date || null, key: `${paper.id}:${key}` }), (v) => ({ type: "STOCK_IN", id: v.id, no: v.docNumber }));
  } });
  steps.push(stockIn(2, 1, w.order?.on ?? rice, async () => {
    if (form.makeOrder && !orderId) orderId = (await prisma.purchaseOrder.findFirst({ where: { storeId, note: { contains: tag(paper.id, 1) } }, select: { id: true } }))?.id ?? null;
    return orderId;
  }));
  // More than was ordered, or a rice that is not on the order: it came too, so it is stocked in on its own.
  if (w.order?.extra.length) steps.push(stockIn(3, 2, w.order.extra, async () => null));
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
    const had = w.retry ? await prisma.stockTransfer.findFirst({ where: { storeId: w.storeId, reason: { contains: tag(w.paper.id, i + 1) }, status: "COMPLETED" }, select: { id: true, docNumber: true } }) : null;
    if (had) return { ok: true as const, value: { type: "TRANSFER", id: had.id, no: had.docNumber ?? "" } };
    return as(await flow.moveNow(w.storeId, w.actor, { fromLocationId: w.paper.locationId, toLocationId: w.form.toLocationId ?? undefined, productId: l.productId, quantity: l.got, note: noteOf(w, i + 1) }), (v) => ({ type: "TRANSFER", id: v.id, no: v.docNumber }));
  } }));
}

function resackSteps(w: Work): Step[] {
  const side = (s: "in" | "out") => perRice(w.lines.filter((l) => l.side === s)).map((l) => ({ productId: l.productId, quantity: stockQty(w.products.get(l.productId)!, l.got) }));
  const [first, ...more] = side("in");
  return [{ n: 1, run: async () => {
    const had = w.retry ? await prisma.resackJob.findFirst({ where: { storeId: w.storeId, note: { contains: tag(w.paper.id, 1) } }, select: { id: true, docNumber: true } }) : null;
    if (had) return { ok: true as const, value: { type: "RESACK", id: had.id, no: had.docNumber } };
    return as(await resacks.resack(w.storeId, w.actor, {
      locationId: w.paper.locationId, inputProductId: first?.productId, inputQty: first?.quantity, moreInputs: more, outputs: side("out"), kargadorId: w.form.kargadorId ?? undefined, note: noteOf(w, 1),
      signatures: w.signatures.map((s) => ({ ...s, signerKind: "KARGADOR", kargadorId: w.form.kargadorId ?? undefined })),
    }), (v) => ({ type: "RESACK", id: v.id, no: v.docNumber }));
  } }];
}

function damageSteps(w: Work): Step[] {
  return perRice(w.lines).map((l, i) => ({ n: i + 1, run: async () => {
    const had = w.retry ? await prisma.stockWriteOff.findFirst({ where: { storeId: w.storeId, note: { contains: tag(w.paper.id, i + 1) } }, select: { id: true, docNumber: true } }) : null;
    if (had) return { ok: true as const, value: { type: "WRITE_OFF", id: had.id, no: had.docNumber } };
    return as(await counts.writeOff(w.storeId, w.actor, { locationId: w.paper.locationId, productId: l.productId, quantity: stockQty(w.products.get(l.productId)!, l.got), reason: w.form.reason, note: noteOf(w, i + 1), signatures: w.signatures }), (v) => ({ type: "WRITE_OFF", id: v.id, no: v.docNumber }));
  } }));
}

/** Credit is checked for the whole page before the first sale is saved, so a page is never left half saved over a limit. */
async function creditRefusal(w: Work, saved: ReadonlySet<number>): Promise<string | null> {
  if (w.kind !== "SLIP" && w.kind !== "NOTEBOOK") return null;
  const on = liveSales(w).filter((s) => s.method === "utang" && !saved.has(s.n + 1));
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

/** The same for a price under the lowest one the owner allows this login: seen for the whole page before its first sale is saved. */
async function priceRefusal(w: Work): Promise<string | null> {
  if (w.kind !== "SLIP" && w.kind !== "NOTEBOOK") return null;
  const live = new Set(liveSales(w).map((s) => s.n)), priced = w.lines.filter((l) => live.has(l.sale) && l.got > 0 && l.priceMinor);
  const no = await lowestPriceRefusal(prisma, { storeId: w.storeId, role: w.actor.role, locationId: w.paper.locationId, lines: priced.map((l) => { const p = w.products.get(l.productId)!; return { productId: p.id, name: p.name, unitPriceMinor: l.priceMinor!, overridden: l.priceMinor !== p.priceMinor }; }) });
  return no && `${no} Nothing is saved yet. If this price was really paid, the owner or a manager saves this paper.`;
}

async function saleSteps(w: Work): Promise<Step[]> {
  const live = liveSales(w), numbers = await slipNumbers(w);
  return live.map((s, i) => ({ n: s.n + 1, run: async () => {
    const input: BentaInput = {
      idempotencyKey: `paper-${w.paper.id}-${s.n}`, locationId: w.paper.locationId,
      lines: perRice(w.lines.filter((l) => l.sale === s.n)).map((l) => {
        const p = w.products.get(l.productId)!;
        // The price on the paper is what was really paid.
        const own = l.priceMinor !== null && l.priceMinor > 0 && l.priceMinor !== p.priceMinor ? { unitPriceMinorOverride: l.priceMinor, priceOverrideReason: "Price on the paper" } : {};
        return p.loose ? { productId: p.id, grams: stockQty(p, l.got), ...own } : { productId: p.id, quantity: l.got, ...own };
      }),
      // GCash, Maya and bank need a reference. Few papers have one, so the paper's own number stands for it.
      payment: { method: s.method ?? "cash", ...(s.reference ? { reference: s.reference } : s.method === "cash" || s.method === "utang" ? {} : { reference: `Paper ${numbers[i]}` }) },
      ...(s.customerId ? { customerId: s.customerId } : s.newName ? { newCustomerName: s.newName } : {}),
      paperSlip: { slipNo: numbers[i], occurredAt: w.at.toISOString() }, signatures: w.signatures,
    };
    return as(await benta.sell(w.storeId, w.actor, input, { photo: { paperId: w.paper.id, cash: w.form.cash ?? "drawer" } }), (v) => ({ type: "SALE", id: v.orderId, no: v.orderNumber }));
  } }));
}

function amountSteps(w: Work): Step[] {
  const { storeId, actor, form, kind, paper } = w, note = noteOf(w, 1), here = { contains: tag(w.paper.id, 1) };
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
    const mark = `${form.reference || "Paper"} ${tag(w.paper.id, 1)}`;
    const had = w.retry ? await prisma.payment.findFirst({ where: { storeId, reference: mark }, select: { id: true } }) : null;
    if (had) return { ok: true as const, value: { type: "PAYMENT", id: had.id, no: `Payment ${peso(form.amountMinor ?? 0)}` } };
    return as(await utang.collect(storeId, actor, { customerId: form.customerId ?? undefined, amountMinor: form.amountMinor, method: form.method ?? "cash", reference: mark, locationId: paper.locationId, signatures: w.signatures, madeAt: w.at.toISOString() }, isOld(form) && form.cash && form.cash !== "drawer" ? { cash: form.cash, at: w.at } : undefined), (v) => ({ type: "PAYMENT", id: v.paymentId, no: `Payment ${peso(v.amountMinor)}` }));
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
  // The owner typed a new supplier: it goes on the list. From anyone else the owner is asked first.
  let addedSupplier: string | null = null;
  if (w.kind === "DELIVERY" && isOwnerLogin(w.actor.role) && isNew(w.form)) {
    const supplier = await addSupplier(prisma, w.storeId, w.form.supplierName);
    addedSupplier = supplier?.id ?? null; // an undo takes it off the list again
    if (supplier) w.form = { ...w.form, supplierId: supplier.id, supplierName: supplier.name };
  }
  const main = mainDoc(docs), asks = await asksFor(w, docs);
  const kept = await prisma.paperScan.findUnique({ where: { id: w.paper.id }, select: { kept: true } });
  await prisma.$transaction(async (tx) => {
    await tx.paperScan.update({ where: { id: w.paper.id }, data: {
      status: "SAVED", savingAt: null, checkingById: null, savedById: w.actor.userId, savedAt: new Date(), docs: docs as unknown as Prisma.InputJsonValue, asks: asks as unknown as Prisma.InputJsonValue,
      kept: { ...(kept?.kept as object | null), ...w.form, ...(addedSupplier ? { addedSupplier } : {}) } as unknown as Prisma.InputJsonValue,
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
  const place = await prisma.warehouse.findFirst({ where: { id: p.locationId, storeId, isActive: true }, select: { photoPaper: true, name: true, type: true } });
  if (!place) return invalid("This store is closed.");
  const practice = photoMode(place.photoPaper) === "practice";
  let form = trustForm(formFrom(input), p, actor.role);
  const known = p.kind === "DELIVERY" && isNew(form) ? await knownSupplier(prisma, storeId, form.supplierName) : null; // typed, but it is on the list
  if (known) form = { ...form, supplierId: known.id, supplierName: known.name };
  const products = new Map((await paperProducts(storeId, p.locationId)).map((x) => [x.id, x]));
  const check = p.check as unknown as PaperCheck | null;
  const amount = AMOUNT_KINDS.includes(p.kind);
  const kept = p.kind === "SLIP" || p.kind === "NOTEBOOK" ? form.lines.map((l) => (form.sales.find((s) => s.n === l.sale)?.skip ? { ...l, skip: true } : l)) : form.lines;
  const settled = amount ? { lines: [], different: false, wrongGreen: 0, errors: [] } : settle(check, kept, {
    practice, typedPacks: form.typedPacks, typedLines: form.typedLines, name: (x) => products.get(x)?.name ?? "Rice", loose: (x) => products.get(x)?.loose ?? false,
  });
  const gone = settled.lines.find((l) => !products.has(l.productId));
  if (gone) return invalid("One of the rice on this paper is no longer in the app. Choose it again.");
  const order = p.kind === "DELIVERY" && form.purchaseOrderId ? await orderFor(p, form.purchaseOrderId, settled.lines, products) : null;
  if (order && !order.ok) return order;
  if (order) form = { ...form, supplierId: order.value.supplierId, supplierName: order.value.supplierName, makeOrder: false }; // the order says who it is from
  const work: Work = {
    storeId, actor, paper: p, kind: p.kind, form, lines: settled.lines, products, signatures: signatures ?? [], at: paperTime(form), retry: p.status === "SAVING" || !!p.savingAt,
    place: { name: place.name, warehouse: place.type === "WAREHOUSE" }, order: order?.value ?? null,
  };
  const errors = [...settled.errors, ...needs(signatures ? work : { ...work, signatures: [{ signerKind: "STAFF", imagePng: "-" }] }, settled.errors.length > 0)];
  if (errors.length) return invalid(errors);
  return { ok: true, value: { work, settled, practice } };
}

/** The chosen supplier order: who it is from, which rice of this paper it waits for, and what came on top of that. */
async function orderFor(p: PaperScan, orderId: string, lines: readonly SettledLine[], products: Work["products"]): Promise<PaperResult<NonNullable<Work["order"]>>> {
  const { storeId } = p;
  const o = await prisma.purchaseOrder.findFirst({ where: { id: orderId, storeId }, select: { id: true, docNumber: true, status: true, supplierId: true, supplierName: true, lines: { select: { productId: true, quantity: true, receivedQty: true } } } });
  if (!o || o.status === "CANCELLED") return conflict(`${o?.docNumber ?? "That supplier order"} was cancelled. Choose another order, or No supplier order.`);
  // What this very paper received in a save that was cut off is still its own.
  const own = await prisma.stockInLine.findMany({ where: { storeId, stockIn: { paperKey: `${p.id}:1`, purchaseOrderId: orderId, undoneAt: null } }, select: { productId: true, quantity: true } });
  const on: RiceSum[] = [], extra: RiceSum[] = [];
  for (const r of perRice(lines)) {
    const l = o.lines.find((x) => x.productId === r.productId), mine = own.find((x) => x.productId === r.productId)?.quantity ?? 0;
    const left = Math.max(0, l ? l.quantity - l.receivedQty + mine : 0) / (products.get(r.productId)?.loose ? 1000 : 1), take = Math.min(r.got, left), rest = Math.round((r.got - take) * 1000) / 1000;
    if (take > 0) on.push({ ...r, got: take });
    if (rest > 0) extra.push({ ...r, got: rest });
  }
  return { ok: true, value: { id: o.id, docNumber: o.docNumber, supplierId: o.supplierId, supplierName: o.supplierName, on, extra } };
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

/** The warnings the person said "Save anyway" to. */
const acceptedOf = (v: unknown): ReadonlySet<string> => new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

export async function savePaper(storeId: string, actor: Actor, id: string, input: { form?: unknown; signatures?: SignatureInput[]; accept?: unknown; /** What the person said the paper is, and its store. */ kind?: unknown; locationId?: unknown }): Promise<PaperResult<SaveAnswer>> {
  const now = await paperFor(storeId, actor, id);
  if (!now.ok) return now;
  if (now.value.status === "SAVED") return { ok: true, value: answerOf(now.value) }; // tapped twice, or the first answer was lost
  // Changed on another tablet meanwhile: what is saved is only ever what this person said "Yes" to.
  if ((input.kind !== undefined && input.kind !== now.value.kind) || (input.locationId !== undefined && input.locationId !== now.value.locationId)) return conflict("What this paper is, or its store, was changed on another tablet. Go back to Papers and open it again.");
  const ready = await prepare(storeId, actor, id, input.form, input.signatures ?? []);
  if (!ready.ok) return ready;
  const { work: w, settled, practice } = ready.value;
  const accepted = acceptedOf(input.accept);
  const docs = [...(w.paper.docs as unknown as DocRef[])];
  if (!docs.length && !w.retry) {
    const warnings = (await warningsFor(w)).filter((x) => !accepted.has(x.code) || NEVER.has(x.code));
    if (warnings.length) return { ok: true, value: { saved: false, warnings } };
  }
  const noCredit = await creditRefusal(w, new Set(docs.map((d) => d.n)));
  const no = noCredit ?? (await priceRefusal(w));
  if (no) return conflict(docs.length ? no.replace("Nothing is saved yet. ", "") : no);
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

export interface TruckPaper { paperId: string; locationId: string; supplierName: string; note: string; purchaseOrderId: string | null; lines: { productId: string; name: string; good: number }[] }

/** "This delivery goes to more than one store": the checked lines, for the Truck arrived screen. The paper stays waiting. Was it entered already? Asked here, because that screen does not know the paper. */
export async function truckLines(storeId: string, actor: Actor, id: string, input: unknown, accept?: unknown): Promise<PaperResult<TruckPaper | { warnings: PaperWarning[] }>> {
  if (!isOwnerOrManager(actor.role)) return forbidden("Truck arrived is for the owner and the managers.");
  const ready = await prepare(storeId, actor, id, input, null);
  if (!ready.ok) return ready;
  const { work: w } = ready.value;
  if (w.kind !== "DELIVERY") return invalid("Only a delivery receipt goes to Truck arrived.");
  if (w.form.makeOrder) return invalid("Truck arrived needs a supplier order that is already made. Turn off \"Make the order\" or make it on Supplier orders first.");
  const accepted = acceptedOf(accept), warnings = (await warningsFor(w)).filter((x) => !accepted.has(x.code) && x.code !== "EXTRA"); // that screen has its own words for the rice that is not on the order
  if (warnings.length) return { ok: true, value: { warnings } };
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
