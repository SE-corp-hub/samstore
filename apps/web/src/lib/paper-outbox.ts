// Photos taken with no internet (step 5 of Photo of paper). They wait on this tablet, in the browser's own database
// (photos are too big for localStorage), and are sent when the internet is back. Nothing changes in the stock while
// they wait: a photo only ever becomes a paper to check. Sending the same photo twice makes one paper (the server knows
// its hash), so a send that was cut off is simply sent again.

import { getAdminStoreId, getAdminUserId } from "./admin";
import { NoAnswer, paperCall, PaperError, type PaperKind } from "./paper";

export interface WaitingPhoto {
  key: number; storeId: string; userId: string; locationId: string; kind: PaperKind | null; at: number;
  pages: { image: string; small: string; tiny?: string; hash?: string }[];
  /** Why the server did not take it, in its own words. */
  said?: string;
}
export const OUTBOX_EVENT = "samstore:paper-outbox";
const DB = "sam-papers", TABLE = "waiting";
export const MAX_WAITING = 40;

const changed = () => { try { window.dispatchEvent(new Event(OUTBOX_EVENT)); } catch { /* not in a browser */ } };

function db(): Promise<IDBDatabase> {
  return new Promise((ok, no) => {
    if (typeof indexedDB === "undefined") { no(new Error("no database")); return; }
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore(TABLE, { keyPath: "key" }); };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
}
async function run<T>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db();
  try {
    return await new Promise<T>((ok, no) => {
      const t = d.transaction(TABLE, mode), r = work(t.objectStore(TABLE));
      t.oncomplete = () => ok(r.result);
      t.onerror = () => no(t.error);
      t.onabort = () => no(t.error);
    });
  } finally { d.close(); }
}

export async function waitingPhotos(): Promise<WaitingPhoto[]> {
  try { return (await run<WaitingPhoto[]>("readonly", (s) => s.getAll() as IDBRequest<WaitingPhoto[]>)).filter((p) => p.storeId === getAdminStoreId()).sort((a, b) => a.at - b.at); }
  catch { return []; }
}

/** Keeps a paper on this tablet. False when the tablet has no room or no database: the person keeps the paper instead. */
export async function keepPhoto(p: Pick<WaitingPhoto, "locationId" | "kind" | "pages">): Promise<boolean> {
  const storeId = getAdminStoreId(), userId = getAdminUserId();
  if (!storeId || !userId || (await waitingPhotos()).length >= MAX_WAITING) return false;
  try {
    // Ask the browser not to clear them when the tablet is full.
    await navigator.storage?.persist?.().catch(() => false);
    const at = Date.now();
    await run("readwrite", (s) => s.put({ key: at + Math.random(), storeId, userId, at, ...p }));
    changed();
    return true;
  } catch { return false; }
}
export async function dropPhoto(key: number): Promise<void> {
  try { await run("readwrite", (s) => s.delete(key)); } catch { /* it stays and is offered again */ }
  changed();
}

let sending = false;
/** Sends what this login took, oldest first. Stops at the first sign of no internet. Gives the number sent. */
export async function sendPhotos(): Promise<number> {
  if (sending) return 0;
  sending = true;
  let sent = 0;
  try {
    const me = getAdminUserId();
    for (const p of (await waitingPhotos()).filter((x) => x.userId === me)) {
      try {
        const [first, ...more] = p.pages;
        if (first) {
          const made = await paperCall<{ id: string }>("", { method: "POST", body: { ...first, locationId: p.locationId, kind: p.kind ?? undefined }, waitMs: 90_000 });
          const read = [made.id];
          for (const page of more) await paperCall(`/${made.id}/pages`, { method: "POST", body: page, waitMs: 90_000 }).catch(async (e) => {
            if (e instanceof NoAnswer) throw e;
            // Someone opened the paper before this page came: the page is not lost, it waits as a paper of its own.
            read.push((await paperCall<{ id: string }>("", { method: "POST", body: { ...page, locationId: p.locationId, kind: p.kind ?? undefined }, waitMs: 90_000 })).id);
          });
          // Read now, not waited for: the paper is on the server and shows under Waiting either way.
          for (const id of read) void paperCall(`/${id}/read`, { method: "POST", waitMs: 120_000 }).then(changed).catch(() => undefined);
        }
        await dropPhoto(p.key);
        sent++;
      } catch (e) {
        if (e instanceof NoAnswer) break;
        // The server said no (the switch is off now, or not this store): it stays on the tablet, shown in Papers with the reason.
        if (e instanceof PaperError && e.status >= 400 && e.status < 500 && ![401, 408, 429].includes(e.status) && p.said !== e.message) {
          await run("readwrite", (s) => s.put({ ...p, said: e.message })).catch(() => undefined);
          changed();
        }
      }
    }
  } finally { sending = false; }
  return sent;
}

let started = false;
/** Once per app: send on opening, when the internet is back, and every few minutes while something waits. */
export function startPaperOutbox(onSent: (n: number) => void): void {
  if (started || typeof window === "undefined") return;
  started = true;
  const go = () => { void sendPhotos().then((n) => { if (n) onSent(n); }); };
  window.addEventListener("online", go);
  setInterval(go, 60_000);
  setTimeout(go, 5_000);
}
