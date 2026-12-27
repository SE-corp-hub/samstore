// What the person typed on a paper, kept on this tablet too until the server has it: with no internet, a dead battery or
// a closed browser nothing has to be typed twice. It only goes back on the form when the server still has the form it was
// typed on (its stamp), so the work of another tablet is never written over.

import { getAdminUserId } from "./admin";
import type { PaperForm } from "./paper";

interface Kept { form: PaperForm; stamp: string; userId: string | null; at: number }
const PREFIX = "sam.paper.draft.", KEEP_MS = 14 * 86_400_000;
const keyOf = (id: string) => `${PREFIX}${id}`;

export function keepTyped(id: string, form: PaperForm, stamp: string): void {
  try { localStorage.setItem(keyOf(id), JSON.stringify({ form, stamp, userId: getAdminUserId(), at: Date.now() } satisfies Kept)); } catch { /* no room: the server copy is all there is */ }
}
export function dropTyped(id: string): void { try { localStorage.removeItem(keyOf(id)); } catch { /* nothing was kept */ } }

/** The form this login typed here and the server never got, or null. */
export function typedHere(id: string, stamp: string): PaperForm | null {
  try {
    const raw = localStorage.getItem(keyOf(id));
    if (!raw) return null;
    const k = JSON.parse(raw) as Kept;
    if (k.stamp === stamp && k.userId === getAdminUserId()) return k.form;
    dropTyped(id);
  } catch { dropTyped(id); }
  return null;
}

/** Old copies of papers that were finished on another tablet. */
export function tidyTyped(now = Date.now()): void {
  try {
    for (const key of Object.keys(localStorage).filter((k) => k.startsWith(PREFIX))) {
      const at = (JSON.parse(localStorage.getItem(key) ?? "{}") as Partial<Kept>).at ?? 0;
      if (now - at > KEEP_MS) localStorage.removeItem(key);
    }
  } catch { /* storage is blocked */ }
}
