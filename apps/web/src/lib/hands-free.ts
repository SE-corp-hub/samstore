// Counting without stopping (2026-12-25): the rules of Hands-free, kept apart from the microphone so they are tested.
//   one tap keeps the microphone going · 0.9 s of quiet ends a line · 3 s of quiet reads back what was filled
//   · an unclear rice is asked at the next pause · it stops on "tapos na", a tap, or 60 s of quiet.

import { SHORT_CLIP, TALK_LEVEL } from "./voice-record";

export const LINE_QUIET_MS = 900;
export const PAUSE_MS = 3_000;
export const IDLE_MS = 60_000;
export const LINE_MAX_MS = 12_000;
/** Silence is thrown away in pieces this long, so a line's recording never starts with a minute of nothing. */
export const EMPTY_MS = 6_000;

export interface Segment { startedAt: number; lastTick: number; talkMs: number; lastTalkAt: number | null }
export const newSegment = (now: number): Segment => ({ startedAt: now, lastTick: now, talkMs: 0, lastTalkAt: null });

/** One look at the microphone: keep on, a line has ended ("line"), or throw the silence away ("empty"). */
export function segTick(s: Segment, now: number, level: number): { next: Segment; cut: "line" | "empty" | null } {
  const talking = level >= TALK_LEVEL;
  const next: Segment = { ...s, lastTick: now, talkMs: s.talkMs + (talking ? Math.max(0, now - s.lastTick) : 0), lastTalkAt: talking ? now : s.lastTalkAt };
  const said = next.talkMs >= SHORT_CLIP.talkMs;
  if (said && (now - next.lastTalkAt! >= LINE_QUIET_MS || now - s.startedAt >= LINE_MAX_MS)) return { next, cut: "line" };
  if (!said && now - s.startedAt >= EMPTY_MS && (next.lastTalkAt === null || now - next.lastTalkAt >= LINE_QUIET_MS)) return { next, cut: "empty" };
  return { next, cut: null };
}

export interface Pick { id: string; label: string }
const words = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/(\d)\s*(kgs?|kilos?)\b/g, "$1").replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);
const SIZE: Record<string, string> = { sako: "25", sakong: "25", sack: "25", kaban: "25", five: "5", singko: "5", pack: "5", lima: "5" };
const PLACE: string[][] = [["una", "first", "one"], ["pangalawa", "ikalawa", "second", "two"], ["pangatlo", "ikatlo", "third", "three"]];

/** "Riz" for "Dinorado: Riz or Samrice?": the one choice the words fit, or null when none or two do. */
export function matchPick(heard: string, choices: Pick[]): string | null {
  const said = words(heard).filter((w) => !["po", "yung", "ang", "yong", "the", "na", "sa", "kg", "kilo", "kilong"].includes(w));
  if (!said.length || !choices.length) return null;
  if (said.length === 1 || (said.length === 2 && said[1] === "one")) {
    const n = PLACE.findIndex((p) => p.includes(said[0]!));
    if (n >= 0 && n < choices.length && !choices.some((c) => words(c.label).includes(said[0]!))) return choices[n]!.id;
  }
  const have = said.map((w) => SIZE[w] ?? w);
  const scored = choices.map((c) => {
    const label = words(c.label);
    // Only words that tell the choices apart count.
    const own = label.filter((w) => !choices.every((x) => words(x.label).includes(w)));
    return { id: c.id, n: have.filter((w) => own.includes(w)).length };
  });
  const best = Math.max(...scored.map((s) => s.n));
  const top = scored.filter((s) => s.n === best);
  return best > 0 && top.length === 1 ? top[0]!.id : null;
}

/** "Dinorado: Riz, or Samrice?" */
export const askWords = (what: string, choices: Pick[]) => `${what}: ${choices.map((c) => c.label.replace(/(\d)\s?kg\b/gi, "$1 kilos")).join(", or ")}?`;
