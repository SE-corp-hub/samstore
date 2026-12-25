"use client";

// The read-back (2026-12-25): the app says what will be saved, then listens once for "Yes, move" or "Oo, ilipat".
//   read aloud → microphone opens by itself for 15 seconds → the exact words, checked here (lib/voice-yes.ts)
// Nothing is saved without them (or a tap on the green button). Other words close the card and are the next sentence.
// No voice on this device: a beep and the big words on the card do the reading.

import { useCallback, useEffect, useRef, useState } from "react";
import { API_URL } from "../../config";
import { adminHeaders } from "../../lib/admin";
import { useOffline } from "../../lib/offlineCache";
import { useVoiceRecorder, type Clip } from "../../lib/use-voice-recorder";
import { barWidth, MAX_MS } from "../../lib/voice-record";
import { parseYes, readBack, readBackOn, sayAndWait, setReadBack, YES_WORDS, type SaveStep, type YesAction } from "../../lib/voice-yes";

/** The words of a short clip (no Claude, not counted in the day's limit). */
export async function hearWords(clip: Clip, locationId: string, about: YesAction | "choice" | "photo" | "reason"): Promise<{ heard: string | null; error: string | null }> {
  try {
    const res = await fetch(`${API_URL}/admin/voice/yes`, { method: "POST", headers: { "Content-Type": "application/json", ...adminHeaders() }, body: JSON.stringify({ ...clip, locationId, about }) });
    const d = (await res.json().catch(() => null)) as { heard?: string | null; error?: string | null; message?: string } | null;
    if (!res.ok) return { heard: null, error: d?.message ?? "Voice did not work. Tap the button." };
    return { heard: d?.heard ?? null, error: d?.error ?? null };
  } catch { return { heard: null, error: "No answer from the server. Tap the button." }; }
}

type Phase = "reading" | "listening" | "checking" | "waiting" | "saving";

export function VoiceYesCard({ step, locationId, place, practice, onYes, onCancel, onOther }: {
  step: SaveStep;
  locationId: string;
  place: string;
  /** Saving by voice is still in practice: the yes is heard, nothing is saved. */
  practice: boolean;
  onYes: (byVoice: boolean) => Promise<void>;
  onCancel: () => void;
  /** Words that are not an answer: the next sentence. */
  onOther: (heard: string) => void;
}) {
  const offline = useOffline();
  const [phase, setPhase] = useState<Phase>("reading");
  const [note, setNote] = useState<string | null>(null);
  const [sure, setSure] = useState(false); // the second yes, for an unusual number
  const [aloud, setAloud] = useState(readBackOn());
  const done = useRef(false);
  const alive = useRef(true);
  const reading = useRef<AbortController | null>(null);
  const head = useRef<HTMLHeadingElement | null>(null);
  const w = YES_WORDS[step.action];
  const live = useRef({ step, sure, onYes, onCancel, onOther });
  live.current = { step, sure, onYes, onCancel, onOther };

  const rec = useVoiceRecorder({
    short: true,
    onProblem: (words) => { if (!alive.current || done.current) return; setPhase("waiting"); setNote(words.startsWith("Didn't") ? "No answer heard. Tap Listen again, or tap the green button." : words); },
    onClip: (clip) => { void check(clip); },
  });
  const recRef = useRef(rec);
  recRef.current = rec;

  /** One save per card: the first yes wins, by voice or by tap. */
  const yes = async (byVoice: boolean) => {
    if (done.current) return;
    if (live.current.step.warn && !live.current.sure) {
      setSure(true); live.current.sure = true;
      void readIt(`${live.current.step.warn} Are you sure? Say ${w.yes.toLowerCase()}.`);
      return;
    }
    done.current = true;
    reading.current?.abort();
    void recRef.current.stop("cancel");
    setPhase("saving");
    await live.current.onYes(byVoice);
  };
  const close = () => { if (done.current) return; done.current = true; reading.current?.abort(); void recRef.current.stop("cancel"); live.current.onCancel(); };

  const check = async (clip: Clip) => {
    if (done.current) return;
    setPhase("checking");
    const { heard, error } = await hearWords(clip, locationId, step.action);
    if (!alive.current || done.current) return;
    if (!heard) { setPhase("waiting"); setNote(error ?? "No answer heard. Tap the green button."); return; }
    const said = parseYes(heard, step.action);
    if (said === "yes") { setNote(null); await yes(true); return; }
    if (said === "cancel") { close(); return; }
    if (said === "again") { setNote(null); void readIt(); return; }
    if (said === "almost") { setPhase("waiting"); setNote(`Heard “${heard}”. Not saved. Say only “${w.yes}” or “${w.oo}”.`); return; }
    done.current = true;
    live.current.onOther(heard);
  };

  const listen = useCallback(() => { setPhase("listening"); void recRef.current.start(); }, []);
  const readIt = useCallback(async (words?: string) => {
    reading.current?.abort();
    await recRef.current.stop("cancel");
    const stop = new AbortController();
    reading.current = stop;
    setPhase("reading");
    if (readBackOn()) await sayAndWait(words ?? readBack(live.current.step), stop.signal);
    if (stop.signal.aborted || !alive.current || done.current) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) { setPhase("waiting"); setNote("No internet, so the yes cannot be heard. Tap the green button."); return; }
    listen();
  }, [listen]);

  useEffect(() => {
    alive.current = true;
    head.current?.focus();
    void readIt();
    return () => { alive.current = false; reading.current?.abort(); };
  }, [readIt]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); close(); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const left = Math.max(0, Math.ceil((MAX_MS - rec.elapsed) / 1000));
  return (
    <div className="vk vk-overlay">
      <div className="vk-card vk-narrow" role="dialog" aria-modal="true" aria-labelledby="vk-yes-title">
        <div className="vk-head">
          <h2 id="vk-yes-title" ref={head} tabIndex={-1}>{step.title}</h2>
          <span className="vk-tag">{place}{practice ? " · Practice: nothing is saved" : ""}</span>
        </div>
        <div className="vk-body">
          <ul className="vk-yes-lines">
            {step.lines.map((l, i) => (
              <li key={`${l.name}-${i}`}><span>{l.name}{l.sub && <small>{l.sub}</small>}</span><b>{l.qty.toLocaleString("en-PH")}{l.loose ? " kg" : ""}</b></li>
            ))}
          </ul>
          {step.warn && <div className={`vk-row ${sure ? "vk-ask" : "vk-plain"}`} role={sure ? "alert" : undefined}><div className="vk-name"><b>{step.warn}</b>{sure && <small>Are you sure? Say it once more, or tap it once more.</small>}</div></div>}
          {step.sign && <p className="vk-note">After your yes: sign, then tap {step.sign}.</p>}
          <div className={`vk-yes-mic${phase === "listening" ? " is-on" : ""}`} role="status">
            {phase === "reading" && <span>Reading it to you…</span>}
            {phase === "listening" && <><span className="vk-dot" aria-hidden="true"></span><span>Say “{w.yes}” or “{w.oo}”</span><b className="vk-yes-left" aria-hidden="true">{left}s</b><span className="vk-level" aria-hidden="true"><i style={{ width: `${barWidth(rec.level) * 100}%` }}></i></span></>}
            {phase === "checking" && <span>Checking your answer…</span>}
            {phase === "saving" && <span>Please wait…</span>}
            {phase === "waiting" && <span>{note ?? "Tap the green button, or Listen again."}</span>}
          </div>
        </div>
        <div className="vk-foot"><div className="vk-btns">
          <button type="button" className="vk-btn" disabled={phase === "saving"} onClick={close}>Cancel</button>
          <button type="button" className="vk-btn" aria-pressed={aloud} onClick={() => { const on = !aloud; setAloud(on); setReadBack(on); if (!on) reading.current?.abort(); if (!on && phase === "reading") listen(); }}>Read aloud: {aloud ? "On" : "Off"}</button>
          {phase === "waiting" && !offline && <button type="button" className="vk-btn vk-blue" onClick={() => { setNote(null); void readIt(); }}>Listen again</button>}
          <button type="button" className="vk-btn vk-main" disabled={phase === "saving"} onClick={() => void yes(false)}>{w.yes}</button>
        </div></div>
      </div>
    </div>
  );
}
