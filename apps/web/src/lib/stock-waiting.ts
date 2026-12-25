// "Waiting for you" (Inventory manager's Home, and "ano ang kailangan kong gawin?" by voice, 2026-12-25): supplier
// orders due at a store, counts and resacks not finished, and today's count list.

import { cachedGet } from "./offlineCache";

export interface Waiting { key: string; text: string; go: string; tab: string; tone: "stock" | "careful" }
interface PoRow { id: string; docNumber: string; supplierName: string; expectedAt: string | null; overdue: boolean; lines: { quantity: number; receivedQty: number }[] }
interface CountRow { id: string; status: string; mine?: boolean; closing?: boolean; locationId: string }
interface ResackRow { id: string; status: string }
export interface WaitingData { orders?: PoRow[]; counts?: CountRow[]; resacks?: ResackRow[]; suggested?: number }

const dayText = (iso: string) => new Date(iso).toLocaleDateString("en-PH", { day: "numeric", month: "short" });

export function waitingList(d: WaitingData): Waiting[] {
  const list: Waiting[] = [];
  for (const o of d.orders ?? []) {
    const left = o.lines.reduce((s, l) => s + Math.max(0, l.quantity - l.receivedQty), 0);
    if (left <= 0) continue;
    const when = o.expectedAt ? (o.overdue ? `was due ${dayText(o.expectedAt)}` : `due ${dayText(o.expectedAt)}`) : "on the way";
    list.push({ key: `po-${o.id}`, text: `${o.supplierName}: ${left} to receive, ${when}`, go: "Stock in", tab: "pasok", tone: o.overdue ? "careful" : "stock" });
  }
  const open = (d.counts ?? []).filter((c) => c.status === "OPEN" && c.mine !== false && !c.closing);
  if (open.length) list.push({ key: "counts", text: open.length === 1 ? "1 count not finished" : `${open.length} counts not finished`, go: "Finish", tab: "bilangin", tone: "careful" });
  const started = (d.resacks ?? []).filter((j) => j.status === "STARTED").length;
  if (started) list.push({ key: "resacks", text: started === 1 ? "1 resack not finished" : `${started} resacks not finished`, go: "Finish", tab: "resack", tone: "careful" });
  const toCount = d.suggested ?? 0;
  if (toCount) list.push({ key: "suggest", text: toCount === 1 ? "1 rice to count today" : `${toCount} rice to count today`, go: "Count", tab: "bilangin", tone: "stock" });
  return list;
}

export async function loadWaiting(locationId: string): Promise<Waiting[]> {
  const at = encodeURIComponent(locationId);
  const [po, counts, resacks, suggest] = await Promise.all([
    cachedGet<{ orders?: PoRow[] }>(`/admin/purchase-orders?status=open&locationId=${at}`),
    cachedGet<{ counts?: CountRow[] }>(`/admin/counts?locationId=${at}&status=OPEN`),
    cachedGet<{ resacks?: ResackRow[] }>(`/admin/resacks?locationId=${at}`),
    cachedGet<{ items?: unknown[] }>(`/admin/counts/suggest?locationId=${at}`),
  ]);
  return waitingList({ orders: po?.orders, counts: counts?.counts, resacks: resacks?.resacks, suggested: suggest?.items?.length });
}
