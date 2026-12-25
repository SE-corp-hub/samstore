// "Yes, move" (2026-12-25): the app reads back what will be saved, then listens once. This file decides whether the
// words heard are that yes. Exact on purpose: anything extra is not a yes, a stray "oo" does nothing, and Claude is
// never asked. Pure, so every word is tested.

import { canReadAloud } from "./voice-aloud";

export type YesAction = "move" | "receive" | "submit" | "resack" | "writeoff" | "cancel";

/** What to say, as shown on the card. */
export const YES_WORDS: Record<YesAction, { yes: string; oo: string }> = {
  move: { yes: "Yes, move", oo: "Oo, ilipat" }, receive: { yes: "Yes, receive", oo: "Oo, tanggapin" }, submit: { yes: "Yes, submit", oo: "Oo, i-submit" },
  resack: { yes: "Yes, resack", oo: "Oo, i-resack" }, writeoff: { yes: "Yes, write off", oo: "Oo, i-write off" }, cancel: { yes: "Yes, cancel", oo: "Oo, i-cancel" },
};
const ACTION: Record<YesAction, string[]> = {
  move: ["move", "ilipat", "imove"], receive: ["receive", "tanggapin", "ireceive"], submit: ["submit", "isubmit", "ipasa"],
  resack: ["resack", "iresack"], writeoff: ["writeoff", "iwriteoff"], cancel: ["cancel", "icancel", "kanselahin"],
};
const YES = new Set(["yes", "oo", "opo"]);
/** Politeness only: never changes what was meant. */
const POLITE = new Set(["po", "na", "ho"]);
const NO = new Set(["no", "hindi", "cancel", "wag", "huwag", "balik", "stop"]);
const AGAIN = new Set(["ulit", "ulitin", "ulitinmo", "again", "sayagain", "repeat", "anoulit"]);

const plain = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);

/** yes = do it · cancel = close the card · again = read it again · almost = a yes without the exact words (nothing is saved) · other = the next sentence. */
export type YesHeard = "yes" | "cancel" | "again" | "almost" | "other";

export function parseYes(heard: string, action: YesAction): YesHeard {
  const all = plain(heard);
  const w = all.filter((x) => !POLITE.has(x));
  if (!w.length) return "almost";
  const rest = w.slice(1).join("");
  if (YES.has(w[0]!)) return ACTION[action].includes(rest) ? "yes" : "almost";
  const whole = w.join("");
  if (NO.has(whole)) return "cancel";
  if (AGAIN.has(whole)) return "again";
  return "other";
}

const DIGIT = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
/** 15 and 50 sound alike, so those are read twice: "15, one five". */
export function sayNumber(n: number): string {
  const alike = Number.isInteger(n) && ((n >= 13 && n <= 19) || (n >= 30 && n <= 90 && n % 10 === 0));
  return alike ? `${n}, ${DIGIT[Math.floor(n / 10)]} ${DIGIT[n % 10]}` : String(n);
}

/** More than this on one line is asked twice. */
export const MANY = 50;

export interface SaveLine { name: string; qty: number; loose?: boolean; sub?: string }
export interface SaveStep {
  action: YesAction;
  /** The card's title: "Move to Lipa?" */
  title: string;
  /** Said before the lines: "Move from Bodega to Lipa." */
  say: string;
  lines: SaveLine[];
  /** Something unusual (over 50 sacks, more than the store has): a second yes is asked. */
  warn?: string | null;
  /** After the yes: sign, then tap this button ("Receive"). Without it the yes itself saves. */
  sign?: string;
  /** The yes was given (by voice or by a tap on the card). The words to show, or null. */
  run: (byVoice: boolean) => Promise<string | null> | string | null;
}

/** "Alsa 25kg" as it is said: "Alsa 25 kilos". */
export const sayName = (name: string) => name.replace(/(\d)\s?kgs?\b/gi, "$1 kilos").replace(/[·|]/g, ", ");
export const lineWords = (l: SaveLine) => `${sayName(l.name)}: ${sayNumber(l.qty)}${l.loose ? " kilos" : ""}`;
export const readBack = (s: SaveStep) => `${s.say} ${s.lines.map(lineWords).join(". ")}. Say ${YES_WORDS[s.action].yes.toLowerCase()}.`.replace(/\s+/g, " ").trim();
/** Lines over 50 sacks (kilos: over 50 kg), for the second yes. */
export const manyWords = (lines: SaveLine[]): string | null => {
  const big = lines.filter((l) => l.qty > MANY);
  return big.length ? `${big.map((l) => `${l.name} ${l.qty}${l.loose ? " kg" : ""}`).join(", ")}: that is a lot.` : null;
};

// ─────────────────────────────── reading back, per device ───────────────────────────────

const KEY = "sam.voiceReadBack";
/** On until turned off on this device. */
export function readBackOn(): boolean {
  try { return localStorage.getItem(KEY) !== "0"; } catch { return true; }
}
export function setReadBack(on: boolean): void {
  try { localStorage.setItem(KEY, on ? "1" : "0"); } catch { /* private mode: for this card only */ }
}

/**
 * Says the words and waits until they are finished, so the microphone never hears the app itself.
 * False when this device has no voice (the caller beeps and the big words on the card do the work).
 */
export function sayAndWait(text: string, stop?: AbortSignal): Promise<boolean> {
  if (!text || !canReadAloud() || stop?.aborted) return Promise.resolve(false);
  return new Promise((done) => {
    let started = false;
    let over = false;
    const end = (ok: boolean) => { if (over) return; over = true; window.clearTimeout(noStart); window.clearTimeout(tooLong); done(ok); };
    // A tablet with no voice installed never says it started.
    const noStart = window.setTimeout(() => { if (!started) { try { window.speechSynthesis.cancel(); } catch { /* none */ } end(false); } }, 1800);
    const tooLong = window.setTimeout(() => { try { window.speechSynthesis.cancel(); } catch { /* none */ } end(true); }, Math.min(40_000, 4000 + text.length * 110));
    stop?.addEventListener("abort", () => { try { window.speechSynthesis.cancel(); } catch { /* none */ } end(started); }, { once: true });
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = "en-PH";
      u.rate = 0.95;
      u.onstart = () => { started = true; };
      u.onend = () => end(true);
      u.onerror = () => end(started);
      window.speechSynthesis.speak(u);
    } catch { end(false); }
  });
}
