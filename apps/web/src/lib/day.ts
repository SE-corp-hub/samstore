// Open day + Close day (Z-read) on POS — what the tablet knows about a store's day, and the Z-read slip.
// The server decides (apps/api/src/reports/day-close.service.ts); this file only reads and prints.

import { useEffect, useState } from "react";
import { cachedGet, savedCopy } from "./offlineCache";
import { kg, peso } from "./number-format";
import type { Slip } from "./slip-print";

export interface DayStatus {
  on: boolean;
  /** The stores whose own Open day switch is on (an older server does not send it). */
  onAt?: { id: string; name: string }[];
  location: { id: string; name: string } | null;
  today: string;
  open: { id: string; businessDate: string; openedAt: string; openedBy: string; floatMinor: number; stale: boolean } | null;
  closedToday: { id: string; zNumber: number | null; closedAt: string | null } | null;
  suggestFloatMinor: number | null;
}

export interface DayFigures {
  location: { id: string; name: string };
  businessDate: string;
  zNumber: number | null;
  openedAt: string; openedBy: string;
  closedAt: string | null; closedBy: string | null;
  sales: { count: number; grossMinor: number; takenBackCount: number; takenBackMinor: number; netMinor: number; cashMinor: number; gcashMinor: number; creditMinor: number; otherMinor: number; encodedLater: number };
  receipts: { first: string | null; last: string | null; count?: number };
  /** Sales at this store on this day before its first Open day: in the sales, but their cash is not in "cash should be". */
  beforeOpen?: { count: number; totalMinor: number; cashMinor: number };
  creditCollectedMinor: number;
  /** Rice sold per kilo this day (already inside the sales). Missing on Z-reads made before sell per kilo. */
  perKilo?: { grams: number; totalMinor: number; lines: number };
  cash: { floatMinor: number; inMinor: number; givenBackMinor: number; paidOutMinor: number; handedOverMinor: number; shouldBeMinor: number; countedMinor: number | null; differenceMinor: number | null; ownerKeptMinor?: number; addedMinor?: number; handoverWaitingMinor?: number };
  /** Sales the owner rang at this store this day, and the cash the owner kept (missing on older Z-reads). */
  ownerSales?: { orderNumber: string; at: string; totalMinor: number; method: string; ownerKeptMinor: number; by: string }[];
  gcash: { inMinor: number; givenBackMinor: number; shouldBeMinor: number; countedMinor: number | null; differenceMinor: number | null };
  cashOut: { what: string; amountMinor: number; at: string }[];
  cashAdded?: { what: string; amountMinor: number; at: string }[];
  cashCounts: Record<string, number> | null;
  keepFloatMinor: number | null;
  varianceReason: string | null;
  note: string | null;
  reopened: { at: string; by: string; reason: string } | null;
}

/** Bills and coins for the count, in centavos (same list as the server). */
export const DENOMINATIONS: { minor: number; label: string; coin: boolean }[] = [
  { minor: 100_000, label: "₱1,000", coin: false }, { minor: 50_000, label: "₱500", coin: false }, { minor: 20_000, label: "₱200", coin: false },
  { minor: 10_000, label: "₱100", coin: false }, { minor: 5_000, label: "₱50", coin: false }, { minor: 2_000, label: "₱20", coin: false },
  { minor: 1_000, label: "₱10", coin: true }, { minor: 500, label: "₱5", coin: true }, { minor: 100, label: "₱1", coin: true }, { minor: 25, label: "25¢", coin: true },
];

export const VARIANCE_REASONS = ["Wrong change given", "Expense not written down", "Walk-in sale not rung up", "Cash handed over not written down", "Counting mistake", "Don't know"] as const;

export const zLabel = (n: number | null | undefined) => (n ? `Z-${String(n).padStart(4, "0")}` : "Z-read");
export const dayPath = (locationId: string) => `/admin/rice/day?locationId=${encodeURIComponent(locationId)}`;

/** "20 Nov 2026" */
export function dayText(date: string): string {
  const d = new Date(`${date}T00:00:00+08:00`);
  return Number.isNaN(d.getTime()) ? date : d.toLocaleDateString("en-PH", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Manila" });
}
/** "7:02 AM" */
export const timeText = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Manila" }) : "");

/** Today in Manila, as the tablet's clock sees it. */
export const manilaToday = () => new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10);

// An Open day made with no signal waits on the tablet; until it reaches the server the tablet
// treats the day as open, so selling never stops for a bad signal.
const pendingKey = (locationId: string) => `sam.dayOpenPending:${locationId}`;
export function markPendingOpen(locationId: string, floatMinor: number) {
  try { window.localStorage.setItem(pendingKey(locationId), JSON.stringify({ date: manilaToday(), floatMinor, at: new Date().toISOString() })); } catch { /* convenience only */ }
}
function pendingOpen(locationId: string): { date: string; floatMinor: number; at: string } | null {
  try {
    const raw = window.localStorage.getItem(pendingKey(locationId));
    const v = raw ? (JSON.parse(raw) as { date: string; floatMinor: number; at: string }) : null;
    return v && v.date === manilaToday() ? v : null;
  } catch { return null; }
}
function clearPending(locationId: string) {
  try { window.localStorage.removeItem(pendingKey(locationId)); } catch { /* convenience only */ }
}

/** The day of a store: the server's answer (or the saved copy), with an Open day still waiting on this tablet. */
export async function loadDay(locationId: string, opts: { savedOnly?: boolean } = {}): Promise<DayStatus | null> {
  const s = opts.savedOnly ? savedCopy<DayStatus>(dayPath(locationId)) : await cachedGet<DayStatus>(dayPath(locationId));
  if (!s) return null;
  if (s.open || s.closedToday) { if (!opts.savedOnly) clearPending(locationId); return s; }
  const p = pendingOpen(locationId);
  if (p && s.on) return { ...s, open: { id: "pending", businessDate: p.date, openedAt: p.at, openedBy: "this tablet", floatMinor: p.floatMinor, stale: false } };
  return s;
}

/** Cash of the owner's own sales that the owner kept (it never went in the drawer). */
export const ownerKept = (z: DayFigures) => z.cash.ownerKeptMinor ?? 0;
/** Cash handed over to the owner from the drawer (the owner's kept sales left out). */
/** Handed to the owner but not marked Received yet: still part of "Cash should be". */
export const handoverWaiting = (z: DayFigures) => Math.max(0, z.cash.handoverWaitingMinor ?? 0);
export const handedOnly = (z: DayFigures) => Math.max(0, z.cash.handedOverMinor - ownerKept(z));
export const payWord = (m: string) => ({ cash: "Cash", gcash: "GCash", utang: "Credit", maya: "Maya", bank: "Bank", split: "Split" } as Record<string, string>)[m.toLowerCase()] ?? m;

/** The day's receipts of THIS store. Numbers are shared by all stores, so first to last can have other stores' numbers in between. */
export const receiptsText = (z: DayFigures): string => {
  const { first, last, count } = z.receipts;
  if (!first) return "";
  if (first === last) return first;
  return count ? `${count} of this store: first ${first}, last ${last}` : `${first} to ${last}`;
};
/** Why "cash should be" leaves that cash out. */
export const BEFORE_OPEN_WHY = "Cash taken before Open day is not added here. It was already in the drawer when the change fund was counted at Open day.";
/** How many sales were rung before the first Open day of the date (0 on older Z-reads). */
export const soldBeforeOpen = (z: DayFigures): number => z.beforeOpen?.count ?? 0;
/** Their cash: left out of "cash should be" (the change fund typed at Open day already counted it). */
export const cashBeforeOpen = (z: DayFigures): number => z.beforeOpen?.cashMinor ?? 0;

/** The Z-read (or X-read) on the receipt printer. */
export function zSlip(z: DayFigures, storeName: string, kind: "Z" | "X"): Slip {
  const diff = (m: number | null) => (m === null ? "" : m === 0 ? "Correct" : m < 0 ? `Short ${peso(-m)}` : `Over ${peso(m)}`);
  const lines = [
    { label: "Store", value: z.location.name },
    { label: "Day", value: dayText(z.businessDate) },
    { label: "Opened", value: `${timeText(z.openedAt)} ${z.openedBy}` },
    ...(z.closedAt ? [{ label: "Closed", value: `${timeText(z.closedAt)} ${z.closedBy ?? ""}` }] : [{ label: "Printed", value: new Date().toLocaleString("en-PH", { timeZone: "Asia/Manila" }) }]),
    ...(z.receipts.first ? [{ label: "Receipts", value: receiptsText(z) }] : []),
  ];
  const rows = [
    { name: `Sales (${z.sales.count})`, qty: peso(z.sales.grossMinor) },
    ...(z.sales.takenBackCount ? [{ name: `Taken back (${z.sales.takenBackCount})`, qty: `-${peso(z.sales.takenBackMinor)}` }] : []),
    { name: "NET SALES", qty: peso(z.sales.netMinor) },
    { name: "  Cash", qty: peso(z.sales.cashMinor) },
    { name: "  GCash", qty: peso(z.sales.gcashMinor) },
    { name: "  Credit", qty: peso(z.sales.creditMinor) },
    ...(z.sales.otherMinor ? [{ name: "  Other", qty: peso(z.sales.otherMinor) }] : []),
    { name: "Credit collected", qty: peso(z.creditCollectedMinor) },
    ...(z.perKilo && z.perKilo.grams > 0 ? [{ name: `Per kilo sold (${kg(z.perKilo.grams)})`, qty: peso(z.perKilo.totalMinor) }] : []),
    ...(soldBeforeOpen(z) ? [{ name: `Of these, before Open day (${z.beforeOpen!.count})`, qty: peso(z.beforeOpen!.totalMinor) }] : []),
    { name: "— CASH DRAWER —", qty: "" },
    { name: "Change fund", qty: peso(z.cash.floatMinor) },
    { name: "Cash from customers", qty: peso(z.cash.inMinor) },
    ...(cashBeforeOpen(z) ? [{ name: "Cash before Open day", qty: `-${peso(cashBeforeOpen(z))}` }] : []),
    ...(z.cash.addedMinor ? [{ name: "Cash in (added)", qty: peso(z.cash.addedMinor) }] : []),
    ...(z.cash.givenBackMinor ? [{ name: "Given back", qty: `-${peso(z.cash.givenBackMinor)}` }] : []),
    ...(z.cash.paidOutMinor ? [{ name: "Expenses", qty: `-${peso(z.cash.paidOutMinor)}` }] : []),
    ...(ownerKept(z) ? [{ name: "Owner kept (own sales)", qty: `-${peso(ownerKept(z))}` }] : []),
    ...(handedOnly(z) ? [{ name: "To the owner", qty: `-${peso(handedOnly(z))}` }] : []),
    { name: "Cash should be", qty: peso(z.cash.shouldBeMinor) },
    ...(handoverWaiting(z) ? [{ name: "(incl. handed over, not yet Received)", qty: peso(handoverWaiting(z)) }] : []),
    ...(z.cash.countedMinor !== null ? [{ name: "Cash counted", qty: peso(z.cash.countedMinor) }, { name: "Cash", qty: diff(z.cash.differenceMinor) }] : []),
    { name: "— GCASH —", qty: "" },
    { name: "GCash should be", qty: peso(z.gcash.shouldBeMinor) },
    ...(z.gcash.countedMinor !== null ? [{ name: "GCash counted", qty: peso(z.gcash.countedMinor) }, { name: "GCash", qty: diff(z.gcash.differenceMinor) }] : []),
    ...(z.varianceReason ? [{ name: "Reason", qty: z.varianceReason }] : []),
    ...(z.keepFloatMinor !== null ? [{ name: "Change fund kept", qty: peso(z.keepFloatMinor) }] : []),
    ...(z.ownerSales?.length ? [
      { name: `— OWNER'S SALES (${z.ownerSales.length}) —`, qty: "" },
      ...z.ownerSales.map((o) => ({ name: `${o.orderNumber} ${payWord(o.method)}${o.ownerKeptMinor ? " (owner kept)" : ""}`, qty: peso(o.totalMinor) })),
    ] : []),
  ];
  return {
    storeName, locationId: z.location.id, title: kind === "Z" ? `Z-READ ${zLabel(z.zNumber)}` : "X-READ (day still open)",
    when: null, lines, rows,
    footer: z.reopened ? `REOPENED ${timeText(z.reopened.at)} by ${z.reopened.by}: ${z.reopened.reason}` : kind === "X" ? "Not a closing. The day is still open." : "End of day",
  };
}

/** Is Open day + Close day turned on (Settings)? null while not known yet. */
/** Is Open day on at this store? Each store has its own switch. `store`: a location id or name; none = at any store. */
export function dayOnAt(d: DayStatus | null | undefined, store?: string | null): boolean | null {
  if (!d) return null;
  if (!store || !d.onAt) return d.on;
  return d.onAt.some((p) => p.id === store || p.name === store);
}

/** Open day on? For one store (id or name), or with none given, at any store. */
export function useDayOn(store?: string | null): boolean | null {
  const status = useDayStatus();
  return dayOnAt(status, store);
}

/** The business-wide day answer (which stores have Open day on); saved copy first, so it works offline. */
export function useDayStatus(): DayStatus | null {
  const [d, setD] = useState<DayStatus | null>(() => savedCopy<DayStatus>("/admin/rice/day"));
  useEffect(() => { void cachedGet<DayStatus>("/admin/rice/day").then((x) => { if (x) setD(x); }); }, []);
  return d;
}
