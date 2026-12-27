// Photo of paper: what only the owner decides after a paper is saved. A new supplier, a cost that differs, the selling
// price that goes with a new cost, and what is owed. Nothing here is done without the owner's Yes.

import type { PaperScan, Prisma } from "@prisma/client";
import { nextDocNumber, type Actor } from "../people/people.service.js";
import { cacheBust, cacheKey } from "../persistence/ttl-cache.js";
import { prisma } from "../persistence/prisma-repositories.js";
import { txOptions } from "../persistence/tx-options.js";
import { applyReceipt } from "../purchase-orders/receive.js";
import type { SettledLine } from "./paper-check.js";
import { formFrom, type PaperForm } from "./paper-form.js";
import { isOwnerLogin, type PaperKind } from "./paper-kinds.js";
import { kilosIn, matchPerson, type PaperProduct } from "./paper-names.js";
import { conflict, forbidden, invalid, missing, type DocRef, type PaperAsk, type PaperResult } from "./paper.service.js";
import { dayOf, paperRef } from "./paper-work.js";

/** One rice of a paper: how much came or went, and the price of one. */
export interface RiceSum { productId: string; got: number; priceMinor: number | null }
/** A paper as it was saved. `order`: the supplier order it was received on, and the rice that came on top of it. */
interface Saved { storeId: string; actor: Actor; kind: PaperKind; form: PaperForm; lines: SettledLine[]; products: Map<string, PaperProduct>; order: { extra: RiceSum[] } | null }
type Db = Prisma.TransactionClient | typeof prisma;

/** One row per rice: a rice written on two lines is added up (its price then is the average, so the amount stays the same). */
export function perRice(lines: readonly SettledLine[]): RiceSum[] {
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

export const peso = (minor: number) => `₱${(minor / 100).toLocaleString("en-PH", { minimumFractionDigits: minor % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

/** The price history says which paper changed a cost or a price, so an undo finds it again. */
const byPhoto = (p: Pick<PaperScan, "documentNo">) => `${p.documentNo ?? "Paper"} (photo)`;

// ───────────────────────── the supplier ─────────────────────────

/** A supplier that is typed, not chosen from the list. A supplier order says who its supplier is. */
export const isNew = (f: Pick<PaperForm, "supplierId" | "supplierName" | "purchaseOrderId">): boolean => !f.supplierId && !f.purchaseOrderId && f.supplierName.trim().length >= 2;

/** The supplier with this very name, large and small letters alike. */
export const knownSupplier = (db: Db, storeId: string, name: string): Promise<{ id: string; name: string } | null> =>
  name.trim().length < 2 ? Promise.resolve(null) : db.supplier.findFirst({ where: { storeId, name: { equals: name.trim(), mode: "insensitive" } }, select: { id: true, name: true } });

/** Puts a supplier on the list, once. */
export async function addSupplier(db: Db, storeId: string, name: string): Promise<{ id: string; name: string } | null> {
  const clean = name.trim().slice(0, 80);
  return clean.length < 2 ? null : (await knownSupplier(db, storeId, clean)) ?? db.supplier.create({ data: { storeId, name: clean }, select: { id: true, name: true } });
}

/** Undo this paper: a supplier that only this paper put on the list leaves it again, unless something else uses it by now. Gives what the paper's form keeps. */
export async function undoSupplier(p: PaperScan): Promise<Prisma.InputJsonObject> {
  const { storeId } = p, { addedSupplier: id, ...kept } = (p.kept ?? {}) as Prisma.JsonObject;
  const s = typeof id === "string" ? await prisma.supplier.findFirst({ where: { id, storeId }, select: { id: true, name: true, phone: true, email: true, contactPerson: true } }) : null;
  if (!s || s.phone || s.email || s.contactPerson) return kept as Prisma.InputJsonObject;
  const supplierId = s.id, used = await Promise.all([
    prisma.purchaseOrder.count({ where: { storeId, supplierId, status: { not: "CANCELLED" } } }), prisma.supplierPayment.count({ where: { storeId, supplierId } }), prisma.purchase.count({ where: { storeId, vendorId: s.id } }),
    prisma.stockIn.count({ where: { storeId, supplierName: s.name, undoneAt: null } }), prisma.paperScan.count({ where: { storeId, supplierId, id: { not: p.id }, status: { not: "CANCELLED" }, undoneAt: null } }),
  ]);
  if (used.some((n) => n > 0)) return kept as Prisma.InputJsonObject;
  await prisma.supplier.deleteMany({ where: { id: s.id, storeId } });
  return { ...kept, supplierId: null } as Prisma.InputJsonObject; // the name stays, so the paper asks about it once more
}

/** Suppliers on the list with a name like this one: maybe the same, written another way. */
export async function suppliersLike(storeId: string, name: string): Promise<{ id: string; name: string }[]> {
  const list = await prisma.supplier.findMany({ where: { storeId }, orderBy: { name: "asc" }, select: { id: true, name: true } });
  const like = matchPerson(name, list.map((x) => ({ ...x, alsoCalled: [] })));
  return (like.id ? [like.id] : like.options).slice(0, 3).map((id) => list.find((x) => x.id === id)!);
}

// ───────────────────────── the selling price ─────────────────────────

/**
 * The selling price to offer for a new cost: the same profit as before. With no profit to keep it is the owner's usual
 * one (2026-11-05): ₱50 on a 25 kg sack, ₱10 on a 5 kg pack. Null: the owner types it. Always whole pesos.
 */
export function offerPrice(kg: number | null, was: number, now: number, price: number): number | null {
  const profit = was > 0 && price > was ? price - was : kg === 25 ? 5_000 : kg === 5 ? 1_000 : null;
  return profit === null ? null : Math.ceil((now + profit) / 100) * 100;
}

/** "It costs more now. Change the selling price?" Empty when the cost is the same or the price already fits. */
async function priceAsk(db: Db, storeId: string, productId: string, was: number): Promise<PaperAsk[]> {
  const p = await db.product.findFirst({ where: { id: productId, storeId, isActive: true }, select: { id: true, name: true, costMinor: true, priceMinor: true, stockBaseUnit: true, stockBaseQuantity: true } });
  if (!p || p.costMinor <= 0 || p.costMinor === was || (was <= 0 && p.priceMinor > p.costMinor)) return [];
  const grams = p.stockBaseUnit === "g" ? p.stockBaseQuantity ?? 0 : 0, offer = offerPrice(grams > 1 ? grams / 1000 : grams === 1 ? null : kilosIn(p.name), was, p.costMinor, p.priceMinor);
  if (offer === p.priceMinor) return [];
  const own = await db.locationPrice.findMany({ where: { storeId, productId }, select: { warehouse: { select: { name: true } } } });
  const stores = own.map((x) => x.warehouse.name).join(", ");
  return [{ id: `price-${p.id}`, type: "PRICE", productId: p.id, name: p.name, appMinor: p.priceMinor, costMinor: p.costMinor, ...(offer ? { offerMinor: offer } : {}), state: "open",
    text: `${p.name} now costs ${peso(p.costMinor)}${was > 0 ? ` (before: ${peso(was)})` : ""}. It sells at ${peso(p.priceMinor)}${p.priceMinor <= p.costMinor ? ", so there is no profit" : ""}. Change the selling price?${stores ? ` ${stores} ${own.length === 1 ? "has its" : "have their"} own price, which stays the same.` : ""}` }];
}

/** The cost of each rice before this paper's Stock in changed it. */
async function costsBefore(storeId: string, docs: readonly DocRef[]): Promise<Map<string, number>> {
  const truck = docs.find((d) => d.type === "TRUCK"), made = docs.filter((d) => d.type === "STOCK_IN").map((d) => d.no);
  const nos = truck ? (await prisma.stockIn.findMany({ where: { storeId, truckId: truck.id }, select: { docNumber: true } })).map((d) => d.docNumber) : made;
  const rows = nos.length ? await prisma.priceHistory.findMany({ where: { storeId, field: "COST", source: "PURCHASE", reason: { in: nos } }, orderBy: { createdAt: "asc" }, select: { productId: true, oldMinor: true } }) : [];
  const out = new Map<string, number>();
  for (const r of rows) if (!out.has(r.productId)) out.set(r.productId, r.oldMinor);
  return out;
}

/** Undo this paper: the costs and prices the owner said Yes to go back too, unless someone changed them or the same rice came in at that cost since. */
export async function undoPrices(storeId: string, actor: Actor, p: PaperScan): Promise<void> {
  const nos = (p.docs as unknown as DocRef[]).filter((d) => d.type === "STOCK_IN").map((d) => d.no);
  if (!nos.length) return;
  const rows = await prisma.priceHistory.findMany({ where: { storeId, reason: { in: [...nos, byPhoto(p)] } }, orderBy: { createdAt: "asc" }, select: { productId: true, field: true, oldMinor: true, newMinor: true, createdAt: true } });
  const later = rows.length ? await prisma.stockInLine.findMany({
    where: { storeId, productId: { in: rows.map((r) => r.productId) }, stockIn: { undoneAt: null, docNumber: { notIn: nos }, createdAt: { gt: rows[0]!.createdAt } } }, select: { productId: true, unitCostMinor: true },
  }) : [];
  const first = new Map<string, (typeof rows)[number]>(), last = new Map<string, (typeof rows)[number]>();
  for (const r of rows) { const key = `${r.field}:${r.productId}`; if (!first.has(key)) first.set(key, r); last.set(key, r); }
  for (const [key, a] of first) {
    if (later.some((l) => l.productId === a.productId && l.unitCostMinor === last.get(`COST:${a.productId}`)?.newMinor)) continue; // another delivery stands at this cost
    const field = a.field === "COST" ? "costMinor" as const : "priceMinor" as const, now = last.get(key)!.newMinor;
    if (now === a.oldMinor) continue;
    const back = await prisma.product.updateMany({ where: { id: a.productId, storeId, [field]: now }, data: { [field]: a.oldMinor } });
    if (back.count) await prisma.priceHistory.create({ data: { storeId, productId: a.productId, field: a.field, oldMinor: now, newMinor: a.oldMinor, source: "MANUAL", reason: `${p.documentNo ?? "Paper"} undone`, changedById: actor.userId } });
  }
  await Promise.all([cacheBust(cacheKey("products", storeId)), cacheBust(cacheKey("inventory", storeId))]);
}

// ───────────────────────── the questions ─────────────────────────

/** "Add this delivery to what you owe?" What came, at the paper's prices, so the owner sees how much it is. Not when a price is missing. */
const oweText = (from: string, fresh: boolean, sum: number | undefined, extra: string): string =>
  `Add ${extra ? `the extra ${extra}` : "this delivery"}${from ? ` from ${from}` : ""} to what you owe?${sum ? ` At the paper's prices it is ${peso(sum)}.` : ""}${fresh ? ` Yes also puts ${from} on your supplier list.` : ""}`;

/**
 * What only the owner can answer: a cost on the paper that is not the one used, and a receipt that nobody owes yet.
 * With a supplier order the order's agreed cost was used, also when the owner saved it, so the owner is asked too.
 * And after every new cost: does the selling price change as well? The cost alone never moves it.
 */
export async function asksFor(w: Saved, docs: readonly DocRef[]): Promise<PaperAsk[]> {
  const owner = isOwnerLogin(w.actor.role), order = w.form.purchaseOrderId, asks: PaperAsk[] = [];
  if (w.kind !== "DELIVERY") return [];
  const before = await costsBefore(w.storeId, docs), fresh = !owner && isNew(w.form);
  if (fresh) {
    const like = await suppliersLike(w.storeId, w.form.supplierName);
    asks.push({ id: "supplier", type: "SUPPLIER", name: w.form.supplierName, ...(like.length ? { like } : {}), text: `“${w.form.supplierName}” is a new supplier. Add it to your supplier list?`, state: "open" });
  }
  const agreed = new Map(order ? (await prisma.purchaseOrderLine.findMany({ where: { orderId: order, storeId: w.storeId }, select: { productId: true, unitCostMinor: true, order: { select: { docNumber: true } } } })).map((l) => [l.productId, l]) : []);
  for (const l of perRice(w.lines)) {
    const p = w.products.get(l.productId)!, on = agreed.get(l.productId), used = on?.unitCostMinor ?? p.costMinor;
    if (owner && !on) continue; // the owner's own number was used
    if (!l.priceMinor || l.priceMinor === used) continue;
    const text = on ? `${p.name}: the paper says ${peso(l.priceMinor)}, the order ${on.order.docNumber} says ${peso(used)}. Use the paper's cost, also for what you owe?`
      : `${p.name}: the paper says ${peso(l.priceMinor)}, the app says ${used > 0 ? peso(used) : "no cost yet"}. Update the cost?`;
    asks.push({ id: `cost-${p.id}`, type: "COST", productId: p.id, name: p.name, paperMinor: l.priceMinor, appMinor: used, wasMinor: before.get(p.id) ?? p.costMinor, ...(on ? { orderId: order! } : {}), text, state: "open" });
  }
  // A cost that is still asked about brings its price question along when it is answered.
  for (const [productId, was] of before) if (!asks.some((a) => a.type === "COST" && a.productId === productId)) asks.push(...(await priceAsk(prisma, w.storeId, productId, was)));
  // On an order only the rice on top of it is still owed by nobody (a Stock in of its own); the owner is asked too, who had no other place to say so.
  const extra = w.order && docs.filter((d) => d.type === "STOCK_IN").length > 1 ? w.order.extra : [];
  if (extra.length || (!owner && !order && !w.form.makeOrder)) {
    const came: { got: number; priceMinor: number | null }[] = extra.length ? extra : w.lines.filter((l) => l.got > 0), sum = came.every((l) => l.priceMinor !== null) ? came.reduce((t, l) => t + Math.round(l.got * l.priceMinor!), 0) : 0;
    const words = extra.map((r) => `${r.got}${w.products.get(r.productId)?.loose ? " kg" : ""} ${w.products.get(r.productId)?.name ?? "rice"}`).join(", ");
    asks.push({ id: "owe", type: "OWE", ...(words ? { name: words } : {}), ...(sum ? { paperMinor: sum } : {}), text: oweText(w.form.supplierName, fresh, sum, words), state: "open" });
  }
  return asks;
}

// ───────────────────────── the owner's answers ─────────────────────────

export async function answerAsk(storeId: string, actor: Actor, id: string, askId: string, yes: boolean, /** The selling price the owner typed, or the supplier on the list that a new name really is. */ more: { priceMinor?: unknown; supplierId?: unknown } = {}): Promise<PaperResult<{ asks: PaperAsk[]; docNumber: string | null }>> {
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
    // Set again since, by a newer paper or by hand: an old answer never puts an old cost back. An order still follows its own paper.
    const newer = ask.type === "COST" ? await newerCost(tx, p, ask.productId ?? "") : null;
    if (yes && ask.type === "COST") {
      const product = await tx.product.findFirst({ where: { id: ask.productId, storeId }, select: { id: true, costMinor: true } });
      if (!product || !ask.paperMinor) return missing("This rice is no longer in the app.");
      if (ask.orderId) {
        const agreed = await orderCost(tx, p, ask.orderId, product.id, ask.paperMinor);
        if (!agreed.ok) return agreed;
      }
      if (newer && !ask.orderId) return conflict(`${ask.name}: the cost was changed to ${peso(newer.newMinor)} on ${dayOf(newer.createdAt)}, after this paper. Tap No to keep it.`);
      if (!newer && product.costMinor !== ask.paperMinor) {
        await tx.priceHistory.create({ data: { storeId, productId: product.id, warehouseId: p.locationId, field: "COST", oldMinor: product.costMinor, newMinor: ask.paperMinor, source: "PURCHASE", reason: byPhoto(p), changedById: actor.userId } });
        await tx.product.update({ where: { id: product.id }, data: { costMinor: ask.paperMinor } });
      }
    }
    if (yes && ask.type === "OWE") {
      const owed = await oweIt(tx, p, actor);
      if (!owed.ok) return owed;
      docNumber = owed.value;
    }
    let supplier: { id: string; name: string } | null = null;
    if (yes && ask.type === "SUPPLIER") {
      const was = more.supplierId ? true : await knownSupplier(tx, storeId, ask.name ?? "");
      supplier = typeof more.supplierId === "string" ? await tx.supplier.findFirst({ where: { id: more.supplierId, storeId }, select: { id: true, name: true } }) : await addSupplier(tx, storeId, ask.name ?? "");
      if (!supplier) return invalid(more.supplierId ? "That supplier is no longer on your list." : "This paper has no supplier name.");
      await tx.paperScan.update({ where: { id }, data: { supplierId: supplier.id, kept: { ...(p.kept as object | null), supplierId: supplier.id, supplierName: supplier.name, ...(was ? {} : { addedSupplier: supplier.id }) } as Prisma.InputJsonValue } });
      // Its Stock in says the same name, so the next receipt of this supplier finds it.
      const docs = p.docs as unknown as DocRef[], truck = docs.find((d) => d.type === "TRUCK");
      await tx.stockIn.updateMany({ where: { storeId, purchaseOrderId: null, ...(truck ? { truckId: truck.id } : { id: { in: docs.filter((d) => d.type === "STOCK_IN").map((d) => d.id) } }) }, data: { supplierName: supplier.name } });
    }
    let chosen: number | undefined;
    if (yes && ask.type === "PRICE") {
      const to = more.priceMinor ?? ask.offerMinor, product = await tx.product.findFirst({ where: { id: ask.productId, storeId }, select: { id: true, priceMinor: true, costMinor: true } });
      if (typeof to !== "number" || !Number.isInteger(to) || to <= 0 || to > 100_000_000) return invalid("Type the new selling price.");
      if (!product) return missing("This rice is no longer in the app.");
      // The question was asked for other numbers: an answer to it now would undo what was decided since.
      if (product.priceMinor !== ask.appMinor || product.costMinor !== ask.costMinor) return conflict(`${ask.name} changed after this question. It now costs ${peso(product.costMinor)} and sells at ${peso(product.priceMinor)}. Tap Keep here, and change the price on Products if you want to.`);
      if (product.priceMinor !== to) {
        await tx.priceHistory.create({ data: { storeId, productId: product.id, field: "PRICE", oldMinor: product.priceMinor, newMinor: to, source: "MANUAL", reason: byPhoto(p), changedById: actor.userId } });
        await tx.product.update({ where: { id: product.id }, data: { priceMinor: to } });
      }
      chosen = to;
    }
    const next = now.map((a) => (a.id === askId ? { ...a, state: yes ? "yes" as const : "no" as const, ...(chosen ? { chosenMinor: chosen } : {}), ...(supplier && supplier.name !== a.name ? { chosenName: supplier.name } : {}) }
      : a.type === "OWE" && a.state === "open" && supplier ? { ...a, text: oweText(supplier.name, false, a.paperMinor, a.name ?? "") }
      : a.type === "SUPPLIER" && a.state === "open" && yes && ask.type === "OWE" ? { ...a, state: "yes" as const } : a)); // what is owed is owed to a supplier on the list
    if (ask.type === "COST" && !newer && !now.some((a) => a.type === "PRICE" && a.productId === ask.productId)) next.push(...(await priceAsk(tx, storeId, ask.productId ?? "", ask.wasMinor ?? ask.appMinor ?? 0)));
    await tx.paperScan.update({ where: { id }, data: { asks: next as unknown as Prisma.InputJsonValue } });
    await tx.auditLog.create({ data: { storeId, actorType: "USER", actorId: actor.userId, action: "paper.answer", entityType: "PaperScan", entityId: id, after: { ask: ask.id, yes, ...(chosen ? { priceMinor: chosen } : {}), ...(docNumber ? { order: docNumber } : {}) } } });
    return { ok: true, value: next };
  }, txOptions());
  if (!r.ok) return r;
  await Promise.all([cacheBust(cacheKey("products", storeId)), cacheBust(cacheKey("inventory", storeId))]);
  return { ok: true, value: { asks: r.value, docNumber } };
}

/** The cost of this rice was set after this paper was saved, by a newer paper, another Stock in or by hand. Null: this paper is the newest word. */
async function newerCost(tx: Prisma.TransactionClient, p: PaperScan, productId: string): Promise<{ newMinor: number; createdAt: Date } | null> {
  const rows = await tx.priceHistory.findMany({ where: { storeId: p.storeId, productId, field: "COST", createdAt: { gt: p.savedAt ?? new Date() } }, orderBy: { createdAt: "desc" }, select: { reason: true, newMinor: true, createdAt: true } });
  for (const r of rows) {
    const by = r.reason ?? "";
    if (by === byPhoto(p) || by.endsWith(" undone") || rows.some((x) => x.reason === `${by.replace(/ \(photo\)$/, "")} undone`)) continue; // taken back since
    // Another question like this one, answered later: what counts is when its paper came, not when the owner tapped.
    const other = by.endsWith(" (photo)") ? await tx.paperScan.findFirst({ where: { storeId: p.storeId, documentNo: by.slice(0, -8), status: "SAVED" }, select: { savedAt: true } }) : null;
    if (other?.savedAt && p.savedAt && other.savedAt <= p.savedAt) continue;
    return r;
  }
  return null;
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
  const was = form.supplierId ? null : await knownSupplier(tx, storeId, name);
  const supplier = form.supplierId ? await tx.supplier.findFirst({ where: { id: form.supplierId, storeId }, select: { id: true, name: true } })
    : await addSupplier(tx, storeId, name);
  if (!supplier) return invalid("This paper has no supplier name. Make the order on Supplier orders.");
  if (!form.supplierId) await tx.paperScan.update({ where: { id: p.id }, data: { supplierId: supplier.id, kept: { ...(p.kept as object | null), supplierId: supplier.id, supplierName: supplier.name, ...(was ? {} : { addedSupplier: supplier.id }) } as Prisma.InputJsonValue } });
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
