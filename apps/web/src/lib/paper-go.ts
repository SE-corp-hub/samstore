// Going to Photo of paper from another screen (Home, Stock in, Count, Move stock): the photo is taken right there, and
// the paper screen opens with it. Also whether the feature is on here at all, so its buttons do not show when it is off.

import { useEffect, useState } from "react";
import { cachedGet } from "./offlineCache";
import type { PaperKind } from "./paper";

export const PAPER_GO = "samstore:paper-go";
export interface PaperStart { file: File | null; kind: PaperKind | null; locationId: string | null; open?: string }
let next: PaperStart | null = null;

/** Opens the paper screen (AdminDashboard listens), with the photo just taken. */
export function goPaper(start: PaperStart): void {
  next = start;
  window.dispatchEvent(new Event(PAPER_GO));
}
export function takeStart(): PaperStart | null { const s = next; next = null; return s; }

export interface PaperWaiting { on: boolean; waiting: number; asks: number }
/** Papers waiting at a store (the owner: at every store), and is the feature on there. Null while loading or when it cannot be known. */
export function usePapers(locationId?: string | null, refresh = 0): PaperWaiting | null {
  const [w, setW] = useState<PaperWaiting | null>(null);
  useEffect(() => {
    let live = true;
    void cachedGet<PaperWaiting>(`/admin/papers/waiting${locationId ? `?locationId=${encodeURIComponent(locationId)}` : ""}`).then((x) => { if (live) setW(x); }).catch(() => undefined);
    return () => { live = false; };
  }, [locationId, refresh]);
  return w;
}

export const papersWaitingWords = (n: number): string => (n === 1 ? "1 paper is waiting to be checked" : `${n} papers are waiting to be checked`);
export const asksWords = (n: number): string => (n === 1 ? "1 question about a paper" : `${n} questions about papers`);

/** "Finish the count": the Count screen opens the count the paper made, at its own store. */
let count: { locationId: string; id: string } | null = null;
export function sendToCount(c: { locationId: string; id: string }): void { count = c; }
export function takePaperCount(): { locationId: string; id: string } | null { const c = count; count = null; return c; }

/** "This delivery goes to more than one store": the checked lines wait here for the Truck arrived screen. */
export interface PaperTruck { paperId: string; locationId: string; supplierName: string; note: string; purchaseOrderId: string | null; lines: { productId: string; name: string; good: number }[] }
const TRUCK_KEY = "sam.paperTruck.v1";
export function sendToTruck(t: PaperTruck): void { try { sessionStorage.setItem(TRUCK_KEY, JSON.stringify(t)); } catch { /* storage blocked: the paper stays waiting */ } }
export function takePaperTruck(): PaperTruck | null {
  try { const raw = sessionStorage.getItem(TRUCK_KEY); sessionStorage.removeItem(TRUCK_KEY); return raw ? (JSON.parse(raw) as PaperTruck) : null; } catch { return null; }
}
