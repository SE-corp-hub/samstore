// Lines said on a stock form are kept on this tablet until they are saved (2026-12-25): leaving the screen, a reload or
// a flat battery does not lose them. Per form and place; gone after 12 hours, when saved or cleared, and at log out
// (the key starts like the app's other saved copies, which log out removes). Never a signature or a photo.

import { SAVED_COPY_PREFIX } from "./admin";

export const DRAFT_HOURS = 12;
const PREFIX = `${SAVED_COPY_PREFIX}voice-lines:`;
/** The numbers of one count sheet. */
export const countDraft = (countId: string) => `count:${countId}`;
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function device(): Store | null {
  try { return typeof localStorage === "undefined" ? null : localStorage; } catch { return null; }
}

export function saveDraft(key: string, form: unknown, store: Store | null = device(), now = Date.now()): void {
  try { store?.setItem(PREFIX + key, JSON.stringify({ at: now, form })); } catch { /* full or private: the lines stay on screen only */ }
}

export function dropDraft(key: string, store: Store | null = device()): void {
  try { store?.removeItem(PREFIX + key); } catch { /* nothing to drop */ }
}

/** The kept lines and when they were last changed; null when there are none or they are too old. */
export function readDraft<T>(key: string, store: Store | null = device(), now = Date.now()): { at: number; form: T } | null {
  try {
    const raw = store?.getItem(PREFIX + key);
    if (!raw) return null;
    const d = JSON.parse(raw) as { at?: unknown; form?: T } | null;
    if (!d || typeof d.at !== "number" || d.form === undefined || d.form === null || now - d.at > DRAFT_HOURS * 3_600_000) { dropDraft(key, store); return null; }
    return { at: d.at, form: d.form };
  } catch { return null; }
}
