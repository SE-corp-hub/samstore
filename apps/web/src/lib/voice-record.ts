// Voice ordering, Phase 0 (2026-12-19): the recording rules, kept apart from the screen so they can be tested.
//
// From the voice plan ("Plan check on 19 Dec" and "Outside microphones"):
// - tap Speak to start; it stops on a second tap, after 1.5 s of quiet once you have spoken, or at 15 s,
// - under 1 s, or no talking heard, is "Didn't hear anything" and is never sent (no cost, not counted),
// - a microphone that gives no sound at all for 2 s is "No sound from the microphone" (also not sent),
// - the microphone is chosen per device (like the printer); sound clean-up starts OFF (the listening
//   services do better with the plain sound), and Phase 0 also tries it ON.

export const MAX_MS = 15_000;
export const QUIET_STOP_MS = 1_500;
export const MIN_MS = 1_000;
/** Loudness (RMS, 0 to 1) from which we count it as talking. A quiet store sits around 0.005 to 0.02. */
export const TALK_LEVEL = 0.04;
/** At least this much talking before the quiet stop can end it (a cough or a tap on the table is shorter). */
export const TALK_MS = 250;
/** Stock screens: one short word is a whole answer there ("dose", "Alsa"), so shorter clips count (2026-12-25). */
export const SHORT_CLIP = { minMs: 400, talkMs: 120 };
/** Below this the microphone is giving nothing at all (unplugged, muted, or blocked), not a quiet room. */
export const DEAD_LEVEL = 0.0015;
export const DEAD_MS = 2_000;

export type AutoStop = "quiet" | "max" | "nosound";
export type StopWhy = AutoStop | "tap";

export interface Listen {
  startedAt: number;
  lastTick: number;
  /** How long it has been loud enough to be talking, in total. */
  talkMs: number;
  /** When it was last loud enough to be talking. */
  lastTalkAt: number | null;
  /** The loudest moment so far. */
  peak: number;
}

export function startListen(now: number): Listen {
  return { startedAt: now, lastTick: now, talkMs: 0, lastTalkAt: null, peak: 0 };
}

/** One look at the microphone (about every 100 ms): the new state, and whether to stop now. */
export function tick(l: Listen, now: number, level: number, talkMs = TALK_MS): { next: Listen; stop: AutoStop | null } {
  const step = Math.max(0, now - l.lastTick);
  const talking = level >= TALK_LEVEL;
  const next: Listen = {
    ...l,
    lastTick: now,
    talkMs: talking ? l.talkMs + step : l.talkMs,
    lastTalkAt: talking ? now : l.lastTalkAt,
    peak: Math.max(l.peak, level),
  };
  const elapsed = now - l.startedAt;
  if (elapsed >= MAX_MS) return { next, stop: "max" };
  if (elapsed >= DEAD_MS && next.peak < DEAD_LEVEL) return { next, stop: "nosound" };
  if (next.talkMs >= talkMs && next.lastTalkAt !== null && now - next.lastTalkAt >= QUIET_STOP_MS) return { next, stop: "quiet" };
  return { next, stop: null };
}

/** After it stops: send the clip, or say why not (nothing is sent, so nothing is paid or counted). */
export function afterStop(why: StopWhy, l: Listen, now: number, { minMs, talkMs } = { minMs: MIN_MS, talkMs: TALK_MS }): { send: true } | { send: false; words: string } {
  if (why === "nosound" || l.peak < DEAD_LEVEL) {
    return { send: false, words: "No sound from the microphone. Check it is plugged in and chosen under Microphone, then try again." };
  }
  if (now - l.startedAt < minMs || l.talkMs < talkMs) {
    return { send: false, words: "Didn't hear anything. Speak after the beep, close to the microphone." };
  }
  return { send: true };
}

/** How loud a slice of sound is (root mean square, 0 to 1). */
export function rms(samples: ArrayLike<number>): number {
  if (!samples.length) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) { const v = samples[i]!; sum += v * v; }
  return Math.sqrt(sum / samples.length);
}

/** The sound bar's width (0 to 1): talking fills most of it, a quiet room barely moves it. */
export function barWidth(level: number): number {
  return Math.max(0, Math.min(1, level / (TALK_LEVEL * 4)));
}

/** The best recording type this browser can make (Chrome on Android and PCs: WebM with Opus). */
export function pickMime(isSupported: (t: string) => boolean): string {
  for (const t of ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"]) {
    try { if (isSupported(t)) return t; } catch { /* old browser: try the next */ }
  }
  return "";
}

export interface MicChoice {
  /** "" = the built-in microphone (the browser's default). */
  deviceId: string;
  label: string;
  /** Noise reduction, echo cancel and automatic loudness. Off by default (see the top of this file). */
  cleanUp: boolean;
}

const MIC_KEY = "sam.voiceMic";
export const DEFAULT_MIC: MicChoice = { deviceId: "", label: "", cleanUp: false };

export function readMic(store: Pick<Storage, "getItem"> | null = safeStorage()): MicChoice {
  try {
    const raw = store?.getItem(MIC_KEY);
    if (!raw) return DEFAULT_MIC;
    const v = JSON.parse(raw) as Partial<MicChoice>;
    return {
      deviceId: typeof v.deviceId === "string" ? v.deviceId : "",
      label: typeof v.label === "string" ? v.label : "",
      cleanUp: v.cleanUp === true,
    };
  } catch { return DEFAULT_MIC; }
}

export function saveMic(choice: MicChoice, store: Pick<Storage, "setItem"> | null = safeStorage()): void {
  try { store?.setItem(MIC_KEY, JSON.stringify(choice)); } catch { /* private window: asked again next time */ }
}

function safeStorage(): Storage | null {
  try { return typeof localStorage === "undefined" ? null : localStorage; } catch { return null; }
}

/** What to ask the browser for. One channel; clean-up on or off as chosen. */
export function micConstraints(choice: MicChoice): MediaTrackConstraints {
  return {
    ...(choice.deviceId ? { deviceId: { exact: choice.deviceId } } : {}),
    channelCount: 1,
    noiseSuppression: choice.cleanUp,
    echoCancellation: choice.cleanUp,
    autoGainControl: choice.cleanUp,
  };
}

/** A clear name for a microphone in the list. Browsers give no names until the microphone was allowed once. */
export function micName(d: { deviceId: string; label: string }, i: number): string {
  if (d.deviceId === "default" || d.deviceId === "") return "Built-in microphone";
  const label = d.label.replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)\s*$/i, "").trim();
  return label || `Microphone ${i + 1}`;
}

/** Plain words for why the microphone did not open. */
export function micProblem(err: unknown): string {
  const name = err && typeof err === "object" && "name" in err ? String((err as { name: unknown }).name) : "";
  switch (name) {
    case "NotAllowedError":
    case "SecurityError":
      return "The microphone is blocked for this app. In Chrome, tap the lock next to the address, allow Microphone, then try again. On the tablet, GBox must also allow Chrome to use the microphone.";
    case "NotFoundError":
    case "OverconstrainedError":
      return "No microphone found. Plug it in, or choose Built-in microphone, then try again.";
    case "NotReadableError":
    case "AbortError":
      return "Another app is using the microphone. Close it, then try again.";
    case "NoMediaDevices":
      return "This browser cannot use a microphone here. Open the app at its https address in Chrome.";
    default:
      return "The microphone did not start. Try again.";
  }
}

/** The clip as base64 for the server (the API takes JSON only). */
export function base64FromBytes(bytes: Uint8Array): string {
  let out = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) out += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return btoa(out);
}

/** "claude-haiku-5-5" → "Haiku 5.5". */
export function modelName(model: string): string {
  const m = /claude-([a-z]+)-(\d+)(?:-(\d+))?/i.exec(model);
  if (!m) return model || "Claude";
  const fam = m[1]!.charAt(0).toUpperCase() + m[1]!.slice(1);
  return `${fam} ${m[2]}${m[3] ? `.${m[3]}` : ""}`;
}

/** "1.2 s" for the speed goal (under 4 s on average). */
export function seconds(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return "–";
  return `${(ms / 1000).toFixed(1)} s`;
}
