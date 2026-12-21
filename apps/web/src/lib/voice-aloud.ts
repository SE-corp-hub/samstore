// Voice ordering (2026-12-21): a stock answer can be read aloud by the device itself (the browser's own speech,
// no internet and no cost). Off until someone turns it on, and kept per device like the microphone choice:
// a counter tablet may talk while the owner's phone stays quiet.

const KEY = "sam.voiceReadAloud";

export const canReadAloud = (): boolean => typeof window !== "undefined" && "speechSynthesis" in window && typeof SpeechSynthesisUtterance !== "undefined";

export function readAloudOn(): boolean {
  try { return localStorage.getItem(KEY) === "1"; } catch { return false; }
}

export function setReadAloud(on: boolean): void {
  try { localStorage.setItem(KEY, on ? "1" : "0"); } catch { /* private mode: on for this card only */ }
  if (!on) stopAloud();
}

/** An answer card's blue rows as one sentence a voice reads well: "Alsa 25 kilos: 5 here, Bahay Tindahan 20." */
export function answerWords(rows: { tone: string; title: string; sub?: string }[]): string {
  const said = rows.filter((r) => r.tone === "info").map((r) => (r.sub ? `${r.title}: ${r.sub}` : r.title));
  return said.join(". ")
    .replace(/₱\s?([\d,]+(?:\.\d+)?)/g, "$1 pesos")
    .replace(/(\d)\s?kg\b/gi, "$1 kilos")
    .replace(/\s*·\s*/g, ", ")
    .replace(/×\s*/g, "times ")
    .replace(/\s+/g, " ").trim().slice(0, 500);
}

export function stopAloud(): void {
  try { if (canReadAloud()) window.speechSynthesis.cancel(); } catch { /* nothing was being said */ }
}

/** Says the words (stopping anything still being said). Quiet when the device has no voice. */
export function sayAloud(text: string): void {
  if (!text || !canReadAloud()) return;
  try {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "en-PH";
    u.rate = 0.95;
    window.speechSynthesis.speak(u);
  } catch { /* no voice on this device */ }
}
