// Voice from any stock screen (2026-12-25): "dumating sampung sako Alsa" said on Home opens Stock in already filled.
// The screen that heard it works out where the words belong (placeOf), leaves the answer here, and asks the dashboard
// to open that screen; the screen's own form picks it up once it is ready. A screen behind the lock PIN still asks for
// the PIN first. Kept in memory only, and only for a few minutes.

import type { FormKind } from "./voice-form";
import type { PosAnswer, VoiceOp } from "./voice-card";

/** Where a sentence can take you. The same names as the server's list (voice-stock-answer.ts, STOCK_TARGETS). */
export type VoicePlace = "home" | "inventory" | "stockin" | "move" | "resack" | "count" | "writeoff" | "tofinish" | "pin" | "guide";
/** The dashboard screen of each place (Write-off is a tab of Count). */
export const PLACE_TAB: Record<VoicePlace, string> = {
  home: "home", inventory: "inventory", stockin: "pasok", move: "moves", resack: "resack", count: "bilangin", writeoff: "bilangin", tofinish: "drafts", pin: "mypin", guide: "whatican",
};
export const PLACE_NAME: Record<VoicePlace, string> = {
  home: "Home", inventory: "Inventory", stockin: "Stock in", move: "Move stock", resack: "Resack", count: "Count", writeoff: "Write-off", tofinish: "To finish", pin: "My PIN", guide: "What I can do",
};
export const isPlace = (v: string | null | undefined): v is VoicePlace => !!v && v in PLACE_TAB;

export interface Hand { to: VoicePlace; answer: PosAnswer | null; heard: string; id: string; locationId: string; at: number }

/** Long enough to type the lock PIN on the way. */
export const HAND_MS = 3 * 60_000;
export const VOICE_GO = "sam:voice-go";
let waiting: Hand | null = null;

/** Open a place, with what was said for it (answer null = only open it). */
export function handOver(h: Omit<Hand, "at">, now = Date.now()): void {
  waiting = { ...h, at: now };
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(VOICE_GO, { detail: h.to }));
}
/** What is waiting for this place, without taking it. */
export function peekHand(place: VoicePlace, now = Date.now()): Hand | null {
  return waiting && waiting.to === place && waiting.answer && now - waiting.at <= HAND_MS ? waiting : null;
}
export function takeHand(place: VoicePlace, now = Date.now()): Hand | null {
  const h = peekHand(place, now);
  if (h) waiting = null;
  return h;
}

/** The place a form belongs to; null for Products (not a stock screen). */
export const placeOfKind = (kind: FormKind): VoicePlace | null =>
  kind === "stockin" || kind === "move" || kind === "resack" || kind === "writeoff" || kind === "inventory" ? kind : kind === "products" ? null : "count";

const OP_PLACE: Partial<Record<VoiceOp, VoicePlace>> = { stock_in: "stockin", count: "count", move: "move", resack_in: "resack", resack_out: "resack", write_off: "writeoff" };
const INTENT_PLACE: Partial<Record<PosAnswer["intent"], VoicePlace>> = { stock_in: "stockin", count: "count", move: "move", resack: "resack", write_off: "writeoff" };
const FORMS: VoicePlace[] = ["stockin", "move", "resack", "count", "writeoff"];
/** Commands that belong to one screen. The rest work everywhere, or only on a form that is open. */
const COMMAND_PLACE: Record<string, VoicePlace> = { filter: "inventory", sort: "inventory", past: "move", last_report: "count", weight: "resack", photo: "writeoff" };

/** Where this answer should be done, when that is not here; null = here. */
export function placeOf(ans: PosAnswer, kind: FormKind, at: VoicePlace): VoicePlace | null {
  if (kind === "products") return null;
  const c = ans.stock?.command;
  const acts = ans.actions;
  if (c && !acts.length) {
    let to = COMMAND_PLACE[c.name] ?? null;
    // "Tapusin ang resack ni Jun", "cancel yung resack": the resack list is on Resack; the rest are on To finish.
    if ((c.name === "finish" || c.name === "cancel_saved") && !FORMS.includes(at)) to = c.target === "resack" ? "resack" : c.name === "cancel_saved" ? "tofinish" : c.target === "count" ? "count" : "tofinish";
    if ((c.name === "finish" || c.name === "cancel_saved") && c.target === "resack") to = "resack";
    return to && to !== at ? to : null;
  }
  if (acts.some((a) => a.op === "history")) return at === "inventory" ? null : "inventory";
  // While counting, "dumating"-like words are still a number on the sheet (the sheet is open, the truck is not).
  const places = acts.map((a) => (kind === "count" && a.op === "stock_in" ? "count" : OP_PLACE[a.op])).filter((p): p is VoicePlace => !!p);
  if (places.includes(at)) return null;
  if (places.length) return places[0]!;
  if (ans.stock?.start && at !== "count") return "count";
  // A screen with no form: a supplier, a porter or "dagdag tatlo" alone goes by what the sentence is about.
  if (!FORMS.includes(at)) return INTENT_PLACE[ans.intent] ?? null;
  return null;
}
