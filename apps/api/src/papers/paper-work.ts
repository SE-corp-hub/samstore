// Photo of paper: one paper on its way to being saved, and the small things that the warnings (paper-warn.ts), the save
// (paper-save.ts) and the undo (paper-undo.ts) all use.

import type { PaperScan } from "@prisma/client";
import { manilaDate } from "../domain/reports.js";
import type { Actor, SignatureInput } from "../people/people.service.js";
import { prisma } from "../persistence/prisma-repositories.js";
import type { RiceSum } from "./paper-asks.js";
import type { SettledLine } from "./paper-check.js";
import type { PaperForm, PaperSaleForm } from "./paper-form.js";
import type { PaperKind } from "./paper-kinds.js";
import type { PaperProduct } from "./paper-names.js";
import type { DocRef } from "./paper.service.js";

export interface Work {
  storeId: string; actor: Actor; paper: PaperScan; kind: PaperKind; form: PaperForm; lines: SettledLine[]; products: Map<string, PaperProduct>;
  signatures: SignatureInput[]; at: Date;
  /** The first try was cut off half-way: look for records it already made. */
  retry: boolean;
  place: { name: string; warehouse: boolean };
  /** A delivery on a supplier order: what the order still waits for, and what came on top of it. */
  order: { id: string; docNumber: string; supplierId: string | null; supplierName: string; on: RiceSum[]; extra: RiceSum[] } | null;
}

export const day = (ymd: string) => new Date(`${ymd}T12:00:00+08:00`).toLocaleDateString("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric", year: "numeric" });
export const dayOf = (d: Date) => day(manilaDate(d));
/** What the services count in: packs, or grams for kilo rice. */
export const stockQty = (p: PaperProduct, n: number) => (p.loose ? Math.round(n * 1000) : n);
/** "10" or "12.5 kg", and "10 Mango 25kg", from what the services count in. */
export const inPacks = (p: PaperProduct | undefined, stock: number) => (p?.loose ? `${stock / 1000} kg` : `${stock}`);
export const howMany = (p: PaperProduct | undefined, stock: number) => `${inPacks(p, stock)} ${p?.name ?? "rice"}`;

/** When the paper happened. No time written: noon, but never later than now. */
export function paperTime(form: Pick<PaperForm, "date" | "time">, now = new Date()): Date {
  if (!form.date) return now;
  const at = new Date(`${form.date}T${form.time || "12:00"}:00+08:00`);
  return at.getTime() > now.getTime() && (!form.time || form.date === manilaDate(now)) && form.date <= manilaDate(now) ? now : at;
}
/** Written on an earlier day than today. */
export const isOld = (form: Pick<PaperForm, "date">): boolean => !!form.date && form.date < manilaDate(new Date());

/** The paper's own short mark in a note, to find its records again. */
export const paperRef = (id: string) => id.slice(-6).toUpperCase();
export const tag = (paperId: string, n: number) => `(${paperRef(paperId)}-${n})`;
/** The person's note, then the paper's number, its day when that is not today, and the mark. Only the person's words are ever cut: a second try finds its record by the mark. */
export const noteOf = (w: Work, n: number) => {
  const { note, paperNo, date } = w.form, end = `From paper${paperNo ? ` ${paperNo}` : ""}${date && date !== manilaDate(new Date()) ? `, ${day(date)}` : ""} ${tag(w.paper.id, n)}`;
  return `${note.slice(0, 199 - end.length)} ${end}`.trim();
};

/** The sales of the page that are saved: not skipped, and with rice (a 0 is no sale). */
export const liveSales = (w: Pick<Work, "form" | "lines">): PaperSaleForm[] => w.form.sales.filter((s) => !s.skip && w.lines.some((l) => l.sale === s.n && l.got > 0));

/** Slip numbers are one list for the whole business, so the store's code goes in front: S1-0123. A notebook row: S1-N1225-1-03. */
export async function slipNumbers(w: Work): Promise<string[]> {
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
  return liveSales(w).map((s) => `${start}${page}-${String(w.form.sales.indexOf(s) + 1).padStart(2, "0")}`);
}
