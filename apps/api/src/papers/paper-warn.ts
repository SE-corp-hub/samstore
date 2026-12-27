// Photo of paper: what the person should look at before a paper is saved. Was it already entered, by another paper or
// by hand? Is it the right store, supplier order, count? Nothing here refuses: the person goes back, or says "Save
// anyway" (the code comes back in `accept`). Only a sales slip number that is already used can never be saved again.

import { dayRange } from "../domain/reports.js";
import { prisma } from "../persistence/prisma-repositories.js";
import { isNew, perRice, peso, suppliersLike } from "./paper-asks.js";
import { formFrom, type PaperForm } from "./paper-form.js";
import { AMOUNT_KINDS, isOwnerLogin } from "./paper-kinds.js";
import { alike, matchPerson } from "./paper-names.js";
import { namesOf, walkInsCovered, type DocRef, type KeptReading } from "./paper.service.js";
import { day, dayOf, howMany, inPacks, liveSales, paperRef, slipNumbers, stockQty, type Work } from "./paper-work.js";

export interface PaperWarning {
  code: "DATE" | "DIRECTION" | "WAREHOUSE" | "NEW_SUPPLIER" | "NEW_CUSTOMER" | "OPEN_ORDER" | "OTHER_ORDER" | "EXTRA" | "MORE" | "SAME_NO" | "SAME_LINES" | "SAME_PAPER" | "SAME_SLIP" | "RECENT" | "MOVED" | "COUNTED" | "COUNT_AGAIN" | "COUNT_OPEN"
    | "SHORT" | "BELOW_COST" | "WALKINS" | "SAME_SALE" | "SAME_AMOUNT";
  text: string;
  doc?: DocRef;
}
/** "Save anyway" does not pass this one: the sale is in the app under that very number. */
export const NEVER: ReadonlySet<string> = new Set(["SAME_SLIP"]);

const ref = (type: string, d: { id: string; docNumber: string | null }): DocRef => ({ n: 1, type, id: d.id, no: d.docNumber ?? "" });
const and = (x: string[]): string => (x.length > 1 ? `${x.slice(0, -1).join(", ")} and ${x[x.length - 1]}` : x[0] ?? "");
/** At most three, so a long page stays readable. */
const some = (x: string[]): string => (x.length > 3 ? `${x.slice(0, 3).join(", ")} and ${x.length - 3} more` : and(x));

interface Look extends Work { rice: ReturnType<typeof perRice>; recent: Date; /** The mark in the note of everything this paper made. */ mine: string }
const nameOf = (w: Look, id: string) => w.products.get(id)?.name ?? "rice";
const stockOf = (w: Look, r: { productId: string; got: number }) => stockQty(w.products.get(r.productId)!, r.got);
/** The paper's rice with the same number, as the app's records have it. */
const sameRice = (w: Look) => w.rice.map((r) => ({ productId: r.productId, quantity: stockOf(w, r) }));

export async function warningsFor(work: Work): Promise<PaperWarning[]> {
  const w: Look = { ...work, rice: perRice(work.lines), recent: new Date(Date.now() - 3 * 86_400_000), mine: `(${paperRef(work.paper.id)}-` };
  const out: PaperWarning[] = [];
  if (w.form.date && Date.now() - w.at.getTime() > 31 * 86_400_000) out.push({ code: "DATE", text: `The date on this paper is ${day(w.form.date)}, more than 31 days ago. Is it right?` });
  if (w.kind === "DELIVERY") out.push(...(await delivery(w)));
  if (w.kind === "COUNT") out.push(...(await count(w)));
  if (w.kind === "MOVE") out.push(...(await move(w)));
  if (w.kind === "RESACK" || w.kind === "DAMAGE" || w.kind === "ORDER") out.push(...(await byHand(w)));
  if (w.kind === "SLIP" || w.kind === "NOTEBOOK") out.push(...(await sales(w)));
  if (w.kind === "SLIP" || w.kind === "NOTEBOOK" || w.kind === "ORDER") out.push(...(await newCustomers(w)));
  if (AMOUNT_KINDS.includes(w.kind)) out.push(...(await amount(w)));
  // The same paper photographed again later, when nothing above saw it. A sales slip has its own number, which is never saved twice.
  if (w.kind !== "SLIP" && !out.some((x) => x.code === "RECENT" || x.code.startsWith("SAME_"))) {
    const twin = await samePaper(w);
    if (twin) out.push(twin);
  }
  return out;
}

// ───────────────────────── a delivery ─────────────────────────

async function delivery(w: Look): Promise<PaperWarning[]> {
  const { storeId, form, paper, products, rice, recent } = w, out: PaperWarning[] = [];
  const supplier = form.supplierName.trim(), ids = rice.map((r) => r.productId), kinds = new Set(ids);

  const like = isNew(form) ? await suppliersLike(storeId, supplier) : [];
  if (like.length) out.push({ code: "NEW_SUPPLIER", text: `“${supplier}” is not on the supplier list, but ${and(like.map((x) => x.name))} ${like.length === 1 ? "is" : "are"}. If it is the same supplier, go back and choose it. Save anyway makes a new one.` });

  // The supplier order: another supplier's, one that was not chosen, or more than it still waits for.
  if (w.order?.supplierId && paper.supplierId && paper.supplierId !== w.order.supplierId) {
    const says = (await prisma.supplier.findFirst({ where: { id: paper.supplierId, storeId }, select: { name: true } }))?.name;
    if (says) out.push({ code: "OTHER_ORDER", text: `The paper is from ${says}, but ${w.order.docNumber} is an order from ${w.order.supplierName}. Is it the right order?`, doc: ref("PURCHASE_ORDER", w.order) });
  }
  if (w.order?.extra.length) out.push({ code: "EXTRA", text: `${w.order.docNumber} does not wait for ${some(w.order.extra.map((r) => howMany(products.get(r.productId), stockOf(w, r))))}. Save anyway records ${w.order.extra.length === 1 ? "it" : "them"} as a Stock in of ${w.order.extra.length === 1 ? "its" : "their"} own, and the owner is asked if you owe it.`, doc: ref("PURCHASE_ORDER", w.order) });
  if (!w.order) {
    const open = await prisma.purchaseOrder.findMany({ where: { storeId, locationId: paper.locationId, status: { in: ["OPEN", "PARTLY"] }, lines: { some: { productId: { in: ids } } } }, orderBy: { createdAt: "asc" }, select: { id: true, docNumber: true, supplierId: true, supplierName: true, lines: { select: { productId: true, quantity: true, receivedQty: true } } } });
    const same = open.find((o) => (!supplier || (form.supplierId ? !o.supplierId || o.supplierId === form.supplierId : o.supplierName.trim().toLowerCase() === supplier.toLowerCase())) && o.lines.some((l) => kinds.has(l.productId) && l.quantity > l.receivedQty));
    if (same) out.push({ code: "OPEN_ORDER", text: `${same.docNumber} from ${same.supplierName} still waits for ${some(same.lines.filter((l) => kinds.has(l.productId) && l.quantity > l.receivedQty).map((l) => howMany(products.get(l.productId), l.quantity - l.receivedQty)))}. If this is that delivery, go back and choose the order, so what you owe stays right.`, doc: ref("PURCHASE_ORDER", same) });
  }
  const more = w.lines.filter((l) => l.got > l.paper);
  if (more.length) out.push({ code: "MORE", text: `More came than the paper says: ${some(more.map((l) => `${l.got} ${nameOf(w, l.productId)}, the paper says ${l.paper}`))}. Is the number right?` });

  // Already in the app? A Stock in made by hand has no paper key; SQL leaves empty ones out of a NOT, so they are named.
  const other = { storeId, undoneAt: null, OR: [{ paperKey: null }, { NOT: { paperKey: { startsWith: `${paper.id}:` } } }] };
  const bySupplier = supplier ? { supplierName: { equals: supplier, mode: "insensitive" as const } } : {};
  const select = { id: true, docNumber: true, createdAt: true, supplierName: true, paperNo: true, truckId: true, lines: { select: { productId: true, quantity: true } } } as const;
  const [sameNo, sameDay, lately, trucks, moved] = await Promise.all([
    // The first one may have been saved without a supplier, so an empty name is the same one too.
    form.paperNo ? prisma.stockIn.findFirst({ where: { AND: [other, supplier ? { OR: [bySupplier, { supplierName: null }, { supplierName: "" }] } : {}], paperNo: { equals: form.paperNo, mode: "insensitive" } }, select }) : null,
    form.date && supplier ? prisma.stockIn.findMany({ where: { ...other, ...bySupplier, paperDate: form.date }, select }) : [],
    prisma.stockIn.findMany({ where: { ...other, locationId: paper.locationId, createdAt: { gte: recent }, lines: { some: { productId: { in: ids } } } }, orderBy: { createdAt: "desc" }, take: 30, select }),
    prisma.stockIn.findMany({ where: { storeId, undoneAt: null, truckId: { not: null }, createdAt: { gte: recent }, lines: { some: { productId: { in: ids } } } }, orderBy: { createdAt: "desc" }, take: 60, select }),
    prisma.stockTransfer.findFirst({ where: { storeId, kind: "RESTOCK", status: { in: ["IN_TRANSIT", "COMPLETED"] }, toWarehouseId: paper.locationId, createdAt: { gte: recent }, OR: sameRice(w) }, orderBy: { createdAt: "desc" }, select: { id: true, docNumber: true, productId: true, quantity: true, createdAt: true, fromWarehouse: { select: { name: true } } } }),
  ]);
  const twin = sameDay.find((d) => d.lines.length === kinds.size && d.lines.every((l) => kinds.has(l.productId)));
  if (sameNo) out.push({ code: "SAME_NO", text: `This looks like ${sameNo.docNumber}: receipt number ${sameNo.paperNo}${sameNo.supplierName ? ` from ${sameNo.supplierName}` : ""} was saved on ${dayOf(sameNo.createdAt)}.`, doc: ref("STOCK_IN", sameNo) });
  else if (twin) out.push({ code: "SAME_LINES", text: `This looks like ${twin.docNumber}: the same supplier, date and rice.`, doc: ref("STOCK_IN", twin) });
  else {
    const hit = lately.flatMap((d) => d.lines.filter((l) => rice.some((r) => r.productId === l.productId && stockOf(w, r) === l.quantity)).map((l) => ({ d, l })))[0];
    if (hit) out.push({ code: "RECENT", text: `${howMany(products.get(hit.l.productId), hit.l.quantity)} already came in on ${dayOf(hit.d.createdAt)} (${hit.d.docNumber}). Is this another delivery?`, doc: ref("STOCK_IN", hit.d) });
    else {
      // A truck typed by hand gave its rice to several stores: only all of them together are the number on the receipt.
      const loads = new Map<string, { at: Date; by: Map<string, number> }>();
      for (const d of trucks) for (const l of d.lines) { const t = loads.get(d.truckId!) ?? { at: d.createdAt, by: new Map<string, number>() }; t.by.set(l.productId, (t.by.get(l.productId) ?? 0) + l.quantity); loads.set(d.truckId!, t); }
      const load = [...loads].flatMap(([id, t]) => rice.filter((r) => t.by.get(r.productId) === stockOf(w, r)).map((r) => ({ id, at: t.at, r })))[0];
      const truck = load && await prisma.truckDelivery.findFirst({ where: { id: load.id, storeId }, select: { id: true, docNumber: true } });
      if (truck) out.push({ code: "RECENT", text: `${howMany(products.get(load.r.productId), stockOf(w, load.r))} already came with a truck on ${dayOf(load.at)} (${truck.docNumber}). Is this another delivery?`, doc: ref("TRUCK", truck) });
    }
  }
  if (moved) out.push({ code: "MOVED", text: `${howMany(products.get(moved.productId), moved.quantity)} came here from ${moved.fromWarehouse.name} on ${dayOf(moved.createdAt)} (${moved.docNumber}). If this paper is about that rice, it is already in the stock.`, doc: ref("TRANSFER", moved) });

  // The count saw these sacks already. With no time on the paper, any count of that day may have.
  const arrived = !form.date ? new Date() : form.time ? w.at : dayRange(form.date).from;
  const counted = await countedSince(w, ids, arrived);
  if (counted) out.push({ code: "COUNTED", text: `${nameOf(w, counted.productId)} was counted on ${dayOf(counted.countedAt!)} (${counted.count.docNumber}). If these sacks were already there, the count has them.`, doc: ref("COUNT", counted.count) });
  if (isOwnerLogin(w.actor.role)) {
    const high = rice.filter((r) => r.priceMinor !== null && (products.get(r.productId)?.priceMinor ?? 0) > 0 && r.priceMinor >= products.get(r.productId)!.priceMinor);
    if (high.length) out.push({ code: "BELOW_COST", text: `The new cost is not below the selling price: ${high.map((r) => `${nameOf(w, r.productId)} costs ${peso(r.priceMinor!)}, sells at ${peso(products.get(r.productId)!.priceMinor)}`).join("; ")}.${!form.purchaseOrderId && high.some((r) => r.priceMinor !== products.get(r.productId)!.costMinor) ? " After you save, the app asks for the new selling price." : ""}` });
  }
  return out;
}

const countedSince = (w: Look, ids: string[], at: Date) => prisma.stockCountLine.findFirst({
  where: { storeId: w.storeId, productId: { in: ids }, countedAt: { gt: at }, count: { locationId: w.paper.locationId, status: "APPROVED" } }, orderBy: { countedAt: "desc" }, select: { productId: true, countedAt: true, count: { select: { id: true, docNumber: true } } },
});

// ───────────────────────── a count sheet ─────────────────────────

async function count(w: Look): Promise<PaperWarning[]> {
  const out: PaperWarning[] = [], ids = [...new Set(w.lines.map((l) => l.productId))]; // a 0 is a count too
  const later = await countedSince(w, ids, w.at);
  if (later) out.push({ code: "COUNTED", text: `${nameOf(w, later.productId)} was counted again after this sheet (${later.count.docNumber}). Is this sheet still the right one?`, doc: ref("COUNT", later.count) });
  // Counts that are still open and already have a number for this rice.
  const open = await prisma.stockCountLine.findMany({
    where: { storeId: w.storeId, productId: { in: ids }, countedQty: { not: null }, count: { locationId: w.paper.locationId, status: "OPEN" } }, orderBy: { count: { startedAt: "desc" } },
    select: { productId: true, countedQty: true, count: { select: { id: true, docNumber: true, startedById: true, kind: true } } },
  });
  // The sheet goes into this person's newest open count (countSteps in paper-save.ts), and its numbers take the place of the ones there.
  const mine = open.find((l) => l.count.startedById === w.actor.userId && l.count.kind !== "QUICK")?.count;
  const again = mine ? open.filter((l) => l.count.id === mine.id) : [];
  if (mine && again.length) out.push({ code: "COUNT_AGAIN", text: `Your open count ${mine.docNumber} already has a number for ${some(again.map((l) => `${nameOf(w, l.productId)} (${inPacks(w.products.get(l.productId), l.countedQty!)})`))}. This sheet takes its place. If this sheet is another pile of the same rice, go back and type both added up.`, doc: ref("COUNT", mine) });
  const theirs = open.find((l) => l.count.startedById !== w.actor.userId)?.count;
  if (theirs) out.push({ code: "COUNT_OPEN", text: `${(await namesOf([theirs.startedById])).get(theirs.startedById) ?? "Someone"} has an open count here with the same rice (${theirs.docNumber}). Finish only one of the two, or the same difference is taken twice.`, doc: ref("COUNT", theirs) });
  return out;
}

// ───────────────────────── rice sent to another store ─────────────────────────

async function move(w: Look): Promise<PaperWarning[]> {
  const { storeId, form, paper, recent, mine } = w, out: PaperWarning[] = [];
  const read = paper.read as unknown as KeptReading | null, a = read?.first.answer;
  if (a && read.stores[a.to_store] === paper.locationId) out.push({ code: "DIRECTION", text: "The paper says this rice came to this store. Saving it here takes the rice out of this store. Is that right?" });
  const [moved, came] = await Promise.all([
    prisma.stockTransfer.findFirst({ where: { storeId, kind: "RESTOCK", status: "COMPLETED", fromWarehouseId: paper.locationId, toWarehouseId: form.toLocationId ?? "", createdAt: { gte: recent }, AND: [{ OR: [{ reason: null }, { NOT: { reason: { contains: mine } } }] }, { OR: sameRice(w) }] }, orderBy: { createdAt: "desc" }, select: { id: true, docNumber: true, productId: true, quantity: true, createdAt: true } }),
    prisma.stockIn.findFirst({ where: { storeId, undoneAt: null, truckId: null, locationId: form.toLocationId ?? "", createdAt: { gte: recent }, lines: { some: { OR: sameRice(w) } } }, orderBy: { createdAt: "desc" }, select: { id: true, docNumber: true, createdAt: true, location: { select: { name: true } } } }),
  ]);
  if (moved) out.push({ code: "RECENT", text: `${howMany(w.products.get(moved.productId), moved.quantity)} was already sent there on ${dayOf(moved.createdAt)} (${moved.docNumber}). Is this another one?`, doc: ref("TRANSFER", moved) });
  if (came) out.push({ code: "MOVED", text: `${came.location.name} already took in the same rice as a delivery on ${dayOf(came.createdAt)} (${came.docNumber}). If it is this rice, undo that Stock in first, or it is counted twice.`, doc: ref("STOCK_IN", came) });
  out.push(...(await short(w, w.rice)));
  return out;
}

/** The app has less than the paper takes: a wrong number, a wrong store, or rice that was never stocked in. */
async function short(w: Look, rice: Look["rice"]): Promise<PaperWarning[]> {
  const levels = await prisma.stockLevel.findMany({ where: { storeId: w.storeId, warehouseId: w.paper.locationId, productId: { in: rice.map((r) => r.productId) } }, select: { productId: true, quantityOnHand: true } });
  const has = new Map(levels.map((l) => [l.productId, Math.max(0, l.quantityOnHand)]));
  const few = rice.filter((r) => (has.get(r.productId) ?? 0) < stockOf(w, r));
  return few.length ? [{ code: "SHORT", text: `${w.place.name} has less in the app than this paper takes: ${some(few.map((r) => { const p = w.products.get(r.productId); return `${howMany(p, stockOf(w, r))}, the app has ${inPacks(p, has.get(r.productId) ?? 0)}`; }))}. Is the number right, and the store?` }] : [];
}

// ───────────────────────── typed in by hand already? ─────────────────────────

async function byHand(w: Look): Promise<PaperWarning[]> {
  const { storeId, form, paper, recent, mine } = w, here = { storeId, locationId: paper.locationId };
  if (w.kind === "RESACK") {
    const went = perRice(w.lines.filter((l) => l.side === "in")).map((l) => ({ inputProductId: l.productId, inputQty: stockOf(w, l) }));
    const job = await prisma.resackJob.findFirst({ where: { ...here, status: { not: "CANCELLED" }, startedAt: { gte: recent }, OR: went }, orderBy: { startedAt: "desc" }, select: { id: true, docNumber: true, inputProductId: true, startedAt: true } });
    return job ? [{ code: "RECENT", text: `The same number of ${nameOf(w, job.inputProductId)} was already resacked on ${dayOf(job.startedAt)} (${job.docNumber}). Is this another one?`, doc: ref("RESACK", job) }] : [];
  }
  if (w.kind === "DAMAGE") {
    const wo = await prisma.stockWriteOff.findFirst({ where: { ...here, createdAt: { gte: recent }, AND: [{ OR: [{ note: null }, { NOT: { note: { contains: mine } } }] }, { OR: sameRice(w) }] }, select: { id: true, docNumber: true, productId: true, createdAt: true } });
    return wo ? [{ code: "RECENT", text: `The same ${nameOf(w, wo.productId)} was already written off on ${dayOf(wo.createdAt)} (${wo.docNumber}). Is this another one?`, doc: ref("WRITE_OFF", wo) }] : [];
  }
  const had = form.customerId ? await prisma.order.findFirst({ where: { storeId, source: "PRE_ORDER", storeCustomerId: form.customerId, status: { not: "CANCELLED" }, createdAt: { gte: recent }, items: { some: { OR: sameRice(w) } } }, orderBy: { createdAt: "desc" }, select: { id: true, orderNumber: true, createdAt: true } }) : null;
  return had ? [{ code: "RECENT", text: `This customer already has a pre-order with the same rice from ${dayOf(had.createdAt)} (${had.orderNumber}). Is this another one?`, doc: { n: 1, type: "PRE_ORDER", id: had.id, no: had.orderNumber } }] : [];
}

// ───────────────────────── sales ─────────────────────────

async function sales(w: Look): Promise<PaperWarning[]> {
  const { storeId, form, paper } = w, out: PaperWarning[] = [], live = liveSales(w);
  if (w.kind === "SLIP") {
    const [no] = await slipNumbers(w);
    const had = await prisma.order.findFirst({ where: { storeId, paperSlipNo: no }, select: { id: true, orderNumber: true, occurredAt: true, snapshot: true } });
    if (had && (had.snapshot as { paperId?: string } | null)?.paperId !== paper.id) return [{ code: "SAME_SLIP", text: `Slip ${no} is already in the app: ${had.orderNumber}${had.occurredAt ? ` on ${dayOf(had.occurredAt)}` : ""}. If this is another slip, go back and correct its number.`, doc: { n: 1, type: "SALE", id: had.id, no: had.orderNumber } }];
  }
  if (w.place.warehouse) out.push({ code: "WAREHOUSE", text: `${w.place.name} is the warehouse and does not sell. If another store sold this rice, go back and change the store.` });
  const nameless = live.filter((s) => !s.customerId && !s.newName);
  const covered = nameless.length > 0 && (await walkInsCovered(storeId, paper.locationId, form.date));
  if (covered) out.push({ code: "WALKINS", text: `Close the store already recorded the walk-in sales of ${day(form.date)}. Saving them here takes the same sacks out twice.` });
  const { from, to } = dayRange(form.date);
  const day_ = (await prisma.order.findMany({ where: { storeId, occurredAt: { gte: from, lt: to }, status: { not: "CANCELLED" }, OR: [{ storeCustomerId: { in: live.flatMap((s) => s.customerId ?? []) } }, { storeCustomerId: null, sellingLocationId: paper.locationId }] }, select: { id: true, orderNumber: true, storeCustomerId: true, snapshot: true, items: { select: { productId: true, quantity: true } } } }))
    .filter((o) => { const s = o.snapshot as { paperId?: string; fromCount?: unknown } | null; return s?.paperId !== paper.id && !s?.fromCount; });
  const sold = (n: number) => perRice(w.lines.filter((l) => l.sale === n)).map((m) => ({ productId: m.productId, quantity: stockOf(w, m) }));
  for (const s of live.filter((x) => x.customerId)) {
    const same = day_.find((o) => o.storeCustomerId === s.customerId && sold(s.n).some((m) => o.items.some((i) => i.productId === m.productId && i.quantity === m.quantity)));
    if (same) { out.push({ code: "SAME_SALE", text: `${s.written || "This customer"} already has the same rice on ${day(form.date)} (${same.orderNumber}). Is this another sale?`, doc: { n: 1, type: "SALE", id: same.id, no: same.orderNumber } }); break; }
  }
  // Walk-ins have no name to go by. One sack to a walk-in happens all day, but a whole page that is there sale by sale was typed in already.
  if (!covered && !out.some((x) => x.code === "SAME_SALE") && nameless.length && (nameless.length > 1 || sold(nameless[0]!.n).length > 1)) {
    const left = day_.filter((o) => !o.storeCustomerId), key = (x: { productId: string | null; quantity: number }[]) => x.map((i) => `${i.productId}:${i.quantity}`).sort().join("|");
    const found = nameless.map((s) => { const at = left.findIndex((o) => key(o.items) === key(sold(s.n))); return at < 0 ? null : left.splice(at, 1)[0]!; });
    if (found.every((o) => o)) out.push({ code: "SAME_SALE", text: `${found.length === 1 ? "The walk-in sale" : `All ${found.length} walk-in sales`} on this paper ${found.length === 1 ? "has" : "have"} the same rice as ${some(found.map((o) => o!.orderNumber))} of ${day(form.date)}. Was it already typed in?`, doc: { n: 1, type: "SALE", id: found[0]!.id, no: found[0]!.orderNumber } });
  }
  out.push(...(await short(w, w.rice)));
  return out;
}

/** "Aling Nen" is new, but Aling Nena is on the list: the credit and the history of one person would be cut in two. */
async function newCustomers(w: Look): Promise<PaperWarning[]> {
  const typed = w.kind === "ORDER" ? (w.form.customerId ? [] : [w.form.customerName]) : liveSales(w).filter((s) => !s.customerId && s.newName).map((s) => s.newName);
  if (!typed.length) return [];
  const list = (await prisma.storeCustomer.findMany({ where: { storeId: w.storeId }, select: { id: true, nicknames: true, customer: { select: { name: true } } } })).map((c) => ({ id: c.id, name: c.customer.name ?? "", alsoCalled: c.nicknames }));
  for (const name of typed) {
    if (list.some((c) => c.name.trim().toLowerCase() === name.trim().toLowerCase())) continue; // the very same name is that customer
    const m = matchPerson(name, list), near = (m.id ? [m.id] : m.options).map((id) => list.find((c) => c.id === id)!).filter((c) => m.id || [c.name, ...c.alsoCalled].some((x) => alike(name, x) >= 0.7)).slice(0, 3);
    if (near.length) return [{ code: "NEW_CUSTOMER", text: `“${name}” is not on the customer list, but ${and(near.map((c) => c.name))} ${near.length === 1 ? "is" : "are"}. If it is the same person, go back and choose the name. Save anyway makes a new customer.` }];
  }
  return [];
}

// ───────────────────────── one amount ─────────────────────────

async function amount(w: Look): Promise<PaperWarning[]> {
  const { storeId, form, recent } = w, amountMinor = form.amountMinor ?? 0;
  const hit = w.kind === "SUPPLIER_PAYMENT" ? await paidBefore(w, amountMinor)
    : w.kind === "EXPENSE" ? await prisma.expense.findFirst({ where: { storeId, locationId: w.paper.locationId, amountMinor, category: form.category, voidedAt: null, spentAt: { gte: new Date(w.at.getTime() - 86_400_000), lte: new Date(w.at.getTime() + 86_400_000) } }, select: { id: true, createdAt: true } })
      : await prisma.creditEntry.findFirst({ where: { storeId, storeCustomerId: form.customerId ?? "", type: "payment", amountMinor: -amountMinor, createdAt: { gte: recent } }, select: { id: true, createdAt: true } });
  return hit ? [{ code: "SAME_AMOUNT", text: `${peso(amountMinor)} was already recorded for this on ${dayOf(hit.createdAt)}. Is this another one?` }] : [];
}

/** A payment that was undone does not count: its matching entry names it. */
async function paidBefore(w: Look, amountMinor: number): Promise<{ id: string; createdAt: Date } | null> {
  const rows = await prisma.supplierPayment.findMany({ where: { storeId: w.storeId, supplierId: w.form.supplierId ?? "", createdAt: { gte: w.recent }, OR: [{ amountMinor }, { reversesId: { not: null } }] }, orderBy: { createdAt: "desc" }, select: { id: true, createdAt: true, amountMinor: true, reversesId: true } });
  return rows.find((r) => r.amountMinor === amountMinor && !rows.some((x) => x.reversesId === r.id)) ?? null;
}

// ───────────────────────── the same paper, photographed twice ─────────────────────────

/** What a paper says, to find the same one photographed twice. */
const saysOf = (kind: string, f: PaperForm): string => ((AMOUNT_KINDS as readonly string[]).includes(kind) ? [f.amountMinor, f.supplierId ?? f.customerId ?? f.category].join(":")
  : f.lines.filter((l) => !l.skip && l.productId && l.got !== null).map((l) => [l.productId, l.got, l.side].join(":")).sort().join("|"));

/** Another photo of a paper that is already saved or filed: the same kind, store and day, with the same rice and numbers. */
async function samePaper(w: Look): Promise<PaperWarning | null> {
  const says = saysOf(w.kind, w.form), amounts = AMOUNT_KINDS.includes(w.kind);
  if (!says) return null;
  const done = await prisma.paperScan.findMany({
    where: { storeId: w.storeId, locationId: w.paper.locationId, kind: w.kind, status: { in: ["SAVED", "KEPT_ONLY"] }, undoneAt: null, id: { not: w.paper.id }, savedAt: { gte: new Date(Date.now() - 31 * 86_400_000) } },
    orderBy: { savedAt: "desc" }, take: 200, select: { status: true, documentNo: true, documentType: true, documentId: true, savedAt: true, paperNo: true, paperDate: true, kept: true },
  });
  const hit = done.find((p) => (w.form.date && p.paperDate ? p.paperDate === w.form.date : p.savedAt! >= w.recent) && !(w.form.paperNo && p.paperNo && p.paperNo !== w.form.paperNo) && saysOf(w.kind, formFrom(p.kept)) === says);
  if (!hit) return null;
  const same = `with the same ${amounts ? "amount" : "rice and numbers"}. Is this another one?`;
  if (hit.status === "KEPT_ONLY") return { code: "SAME_PAPER", text: `This looks like a paper that was filed without saving on ${dayOf(hit.savedAt!)}, because its rice or money was already in the app, ${same}` };
  return { code: "SAME_PAPER", text: `This looks like a paper that was already saved on ${dayOf(hit.savedAt!)} (${hit.documentNo}), ${same}`, ...(hit.documentId ? { doc: { n: 1, type: hit.documentType!, id: hit.documentId, no: hit.documentNo ?? "" } } : {}) };
}
