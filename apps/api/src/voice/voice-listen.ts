// Voice ordering, Phase 0: turning the recorded clip into words ("listening").
//
// Claude reads only text, so a listening service goes in front of it. Phase 0 compares up to three on the same clip:
//   google      Gemini Transcribe (GEMINI_API_KEY; the plan's pick: Filipino, mixed languages, a word list)
//   groq        Whisper on Groq (GROQ_API_KEY; cheapest, the plan's backup)
//   elevenlabs  ElevenLabs Scribe (ELEVENLABS_API_KEY; best published Filipino score)
// Each one runs only when its key is set on the server. The clip is sent, the words come back; the clip itself is
// never stored (by us). Paid tiers are expected: Google's free tier may use the recordings to improve its products.

export type ListenerId = "google" | "groq" | "elevenlabs";
export const LISTENERS: { id: ListenerId; label: string; keyEnv: string }[] = [
  { id: "google", label: "Google Gemini", keyEnv: "GEMINI_API_KEY" },
  { id: "groq", label: "Groq Whisper", keyEnv: "GROQ_API_KEY" },
  { id: "elevenlabs", label: "ElevenLabs Scribe", keyEnv: "ELEVENLABS_API_KEY" },
];

export interface HeardResult {
  service: ListenerId;
  model: string;
  ms: number;
  text: string | null;
  error: string | null;
}

export interface Clip {
  audio: Buffer;
  /** As the browser gave it, e.g. "audio/webm;codecs=opus". */
  mime: string;
}

type Fetch = typeof fetch;
let fetchForTests: Fetch | null = null;
/** Tests (and only tests) swap fetch. */
export function setListenFetchForTests(f: Fetch | null): void {
  fetchForTests = f;
}
const doFetch: Fetch = (...a) => (fetchForTests ?? fetch)(...a);

const key = (env: NodeJS.ProcessEnv, name: string) => env[name]?.trim() || "";
export const listenerReady = (id: ListenerId, env: NodeJS.ProcessEnv = process.env): boolean => !!key(env, LISTENERS.find((l) => l.id === id)!.keyEnv);

/** "audio/webm;codecs=opus" → "audio/webm"; anything odd → "audio/webm" (what Chrome records). */
export function baseMime(mime: string): string {
  const m = /^(audio\/[a-z0-9.+-]+)/i.exec(mime.trim());
  return m?.[1] ? m[1].toLowerCase() : "audio/webm";
}
const extOf = (mime: string) => ({ "audio/webm": "webm", "audio/ogg": "ogg", "audio/mp4": "m4a", "audio/mpeg": "mp3", "audio/wav": "wav" } as Record<string, string>)[baseMime(mime)] ?? "webm";

/**
 * The word list sent with the clip so names are spelled right: rice, customers and stores, most useful first,
 * each at most 50 letters and 5 words, without the characters some services refuse, no repeats.
 */
export function hintWords(words: string[], max = 100): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of words) {
    const w = raw.replace(/[<>{}[\]\\]/g, " ").replace(/\s+/g, " ").trim().slice(0, 50);
    if (!w || w.split(" ").length > 5) continue;
    const k = w.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(w);
    if (out.length >= max) break;
  }
  return out;
}

async function timed<T>(ms: number, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await run(ctrl.signal);
  } finally {
    clearTimeout(timer);
  }
}

function errorWords(service: string, e: unknown): string {
  if (e instanceof Error && e.name === "AbortError") return `${service} took too long (over 20 seconds).`;
  if (e instanceof ListenError) return e.message;
  return `Could not reach ${service}. Check the server's internet.`;
}
class ListenError extends Error {}

function httpWords(service: string, status: number, keyEnv: string): string {
  if (status === 401 || status === 403) return `${service} did not accept the key. Check ${keyEnv} on Render.`;
  if (status === 404) return `${service} does not know this model name.`;
  if (status === 429) return `${service} is busy or its free limit is used up. Try again later.`;
  if (status === 413) return "The recording is too long for this service.";
  if (status === 400) return `${service} could not read the recording. Try again; if it keeps happening, try another microphone.`;
  return `${service} answered with error ${status}.`;
}

/** Google Gemini Transcribe: generateContent with the clip inline and the transcription settings. */
async function google(clip: Clip, words: string[], env: NodeJS.ProcessEnv): Promise<{ model: string; text: string }> {
  const model = key(env, "GEMINI_TRANSCRIBE_MODEL") || "gemini-transcribe-1";
  const languages = (key(env, "GEMINI_LANGUAGES") || "fil-PH").split(",").map((s) => s.trim()).filter(Boolean);
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const audio = { inlineData: { mimeType: baseMime(clip.mime), data: clip.audio.toString("base64") } };
  const send = (body: unknown) =>
    timed(20_000, (signal) => doFetch(url, { method: "POST", signal, headers: { "Content-Type": "application/json", "x-goog-api-key": key(env, "GEMINI_API_KEY") }, body: JSON.stringify(body) }));
  // A transcribe model takes its settings in audioTranscriptionConfig. If the model refuses them (a general Gemini
  // model set in GEMINI_TRANSCRIBE_MODEL), ask again the plain way: the clip plus "write down exactly what is said".
  let res = await send({ contents: [{ role: "user", parts: [audio] }], generationConfig: { audioTranscriptionConfig: { languageCodes: languages, customVocabulary: words } } });
  if (res.status === 400) {
    res = await send({
      contents: [{ role: "user", parts: [audio, { text: `Write down exactly what is said, word for word, in the words used (Tagalog, English or both). Names that may be said: ${words.join(", ")}. Answer with the words only.` }] }],
    });
  }
  if (!res.ok) throw new ListenError(httpWords("Google", res.status, "GEMINI_API_KEY"));
  const data = (await res.json().catch(() => null)) as { candidates?: { content?: { parts?: { text?: string; audioTranscription?: { words?: { word?: string }[] } }[] } }[] } | null;
  const parts = data?.candidates?.[0]?.content?.parts ?? [];
  const text = parts.map((p) => p.text ?? (p.audioTranscription?.words ?? []).map((w) => w.word ?? "").join(" ")).join(" ");
  return { model, text };
}

/** Whisper on Groq (OpenAI-style form upload). */
async function groq(clip: Clip, words: string[], env: NodeJS.ProcessEnv): Promise<{ model: string; text: string }> {
  const model = key(env, "GROQ_STT_MODEL") || "whisper-large-v3-turbo";
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(clip.audio)], { type: baseMime(clip.mime) }), `clip.${extOf(clip.mime)}`);
  form.append("model", model);
  form.append("language", "tl");
  form.append("response_format", "json");
  form.append("temperature", "0");
  // Whisper reads the prompt as earlier words: names spelled here are spelled the same way in the answer.
  form.append("prompt", words.join(", ").slice(0, 600));
  const res = await timed(20_000, (signal) =>
    doFetch("https://api.groq.com/openai/v1/audio/transcriptions", { method: "POST", signal, headers: { Authorization: `Bearer ${key(env, "GROQ_API_KEY")}` }, body: form }),
  );
  if (!res.ok) throw new ListenError(httpWords("Groq", res.status, "GROQ_API_KEY"));
  const data = (await res.json().catch(() => null)) as { text?: string } | null;
  return { model, text: data?.text ?? "" };
}

/** ElevenLabs Scribe (form upload, key terms for the names). */
async function elevenlabs(clip: Clip, words: string[], env: NodeJS.ProcessEnv): Promise<{ model: string; text: string }> {
  const model = key(env, "ELEVENLABS_STT_MODEL") || "scribe_v2";
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(clip.audio)], { type: baseMime(clip.mime) }), `clip.${extOf(clip.mime)}`);
  form.append("model_id", model);
  form.append("tag_audio_events", "false");
  for (const w of words) form.append("keyterms", w);
  const res = await timed(20_000, (signal) =>
    doFetch("https://api.elevenlabs.io/v1/speech-to-text", { method: "POST", signal, headers: { "xi-api-key": key(env, "ELEVENLABS_API_KEY") }, body: form }),
  );
  if (!res.ok) throw new ListenError(httpWords("ElevenLabs", res.status, "ELEVENLABS_API_KEY"));
  const data = (await res.json().catch(() => null)) as { text?: string } | null;
  return { model, text: data?.text ?? "" };
}

const RUN: Record<ListenerId, (clip: Clip, words: string[], env: NodeJS.ProcessEnv) => Promise<{ model: string; text: string }>> = { google, groq, elevenlabs };

/** One listening service on one clip. Never throws: a problem comes back in `error`. */
export async function listenWith(id: ListenerId, clip: Clip, words: string[], env: NodeJS.ProcessEnv = process.env): Promise<HeardResult> {
  const label = LISTENERS.find((l) => l.id === id)!.label;
  const started = Date.now();
  if (!listenerReady(id, env)) return { service: id, model: "", ms: 0, text: null, error: `No ${label} key on the server.` };
  try {
    const { model, text } = await RUN[id](clip, hintWords(words), env);
    const clean = text.replace(/\s+/g, " ").trim();
    return { service: id, model, ms: Date.now() - started, text: clean, error: clean ? null : "Heard nothing." };
  } catch (e) {
    return { service: id, model: "", ms: Date.now() - started, text: null, error: errorWords(label, e) };
  }
}

/** Every service that has a key, on the same clip, at the same time. */
export async function listenAll(clip: Clip, words: string[], env: NodeJS.ProcessEnv = process.env): Promise<HeardResult[]> {
  return Promise.all(LISTENERS.filter((l) => listenerReady(l.id, env)).map((l) => listenWith(l.id, clip, words, env)));
}
