"use client";

// Voice ordering (2026-12-19): the microphone for Speak on POS, Pre-order, Products and Inventory.
// Same rules as the owner's voice test (voice-record.ts): a beep, then it records until a second tap, 1.5 s of quiet or
// 15 s; under 1 s or no talk is not sent (no cost). The microphone saved for this device (Settings › Voice ordering)
// is used; when it is unplugged, this device's own microphone is used and the screen says so.

import { useCallback, useEffect, useRef, useState } from "react";
import { afterStop, base64FromBytes, micConstraints, micName, micProblem, MIN_MS, pickMime, readMic, rms, SHORT_CLIP, startListen, TALK_MS, tick, type Listen, type StopWhy } from "./voice-record";

export interface Clip { audio: string; mime: string; seconds: number; mic: string }

interface Recording {
  stream: MediaStream; ctx: AudioContext; recorder: MediaRecorder; chunks: Blob[];
  timer: number; listen: Listen; mime: string; micLabel: string; stopping: boolean;
}

/** A short beep before listening (the plan: beep only, no buzz). */
function beep(ctx: AudioContext): Promise<void> {
  return new Promise((done) => {
    try {
      const o = ctx.createOscillator(); const g = ctx.createGain();
      o.frequency.value = 880; g.gain.value = 0.15;
      o.connect(g); g.connect(ctx.destination);
      o.start(); o.stop(ctx.currentTime + 0.12);
      o.onended = () => done();
      window.setTimeout(done, 300);
    } catch { done(); }
  });
}

export type RecPhase = "idle" | "starting" | "listening";

export function useVoiceRecorder({ onClip, onProblem, short = false }: { onClip: (clip: Clip) => void; onProblem: (words: string) => void; /** A stock screen: one short word is enough. */ short?: boolean }) {
  const [phase, setPhase] = useState<RecPhase>("idle");
  const [level, setLevel] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [micLabel, setMicLabel] = useState("");
  const [micGone, setMicGone] = useState(false);
  const rec = useRef<Recording | null>(null);
  const least = short ? SHORT_CLIP : { minMs: MIN_MS, talkMs: TALK_MS };
  const cb = useRef({ onClip, onProblem, least });
  cb.current = { onClip, onProblem, least };

  const stop = useCallback(async (why: StopWhy | "cancel") => {
    const r = rec.current;
    if (!r || r.stopping) return;
    r.stopping = true;
    window.clearInterval(r.timer);
    const now = performance.now();
    const blob = await new Promise<Blob>((done) => {
      r.recorder.onstop = () => done(new Blob(r.chunks, { type: r.recorder.mimeType || r.mime || "audio/webm" }));
      try { r.recorder.stop(); } catch { done(new Blob(r.chunks, { type: r.mime || "audio/webm" })); }
    });
    r.stream.getTracks().forEach((t) => t.stop());
    void r.ctx.close().catch(() => undefined);
    rec.current = null;
    setLevel(0);
    setPhase("idle");
    if (why === "cancel") return;
    const verdict = afterStop(why, r.listen, now, cb.current.least);
    if (!verdict.send) { cb.current.onProblem(verdict.words); return; }
    const audio = base64FromBytes(new Uint8Array(await blob.arrayBuffer()));
    cb.current.onClip({ audio, mime: blob.type, seconds: Math.round((now - r.listen.startedAt) / 100) / 10, mic: r.micLabel });
  }, []);

  const start = useCallback(async () => {
    if (rec.current) return;
    setPhase("starting");
    const md = navigator.mediaDevices;
    if (!md?.getUserMedia || typeof MediaRecorder === "undefined") { setPhase("idle"); cb.current.onProblem(micProblem({ name: "NoMediaDevices" })); return; }
    let choice = readMic();
    let stream: MediaStream;
    let gone = false;
    try {
      stream = await md.getUserMedia({ audio: micConstraints(choice) });
    } catch (e) {
      const name = e && typeof e === "object" && "name" in e ? String((e as { name: unknown }).name) : "";
      if (choice.deviceId && (name === "OverconstrainedError" || name === "NotFoundError")) {
        try { choice = { ...choice, deviceId: "", label: "" }; stream = await md.getUserMedia({ audio: micConstraints(choice) }); gone = true; }
        catch (e2) { setPhase("idle"); cb.current.onProblem(micProblem(e2)); return; }
      } else { setPhase("idle"); cb.current.onProblem(micProblem(e)); return; }
    }
    setMicGone(gone);
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    try { await ctx.resume(); } catch { /* starts on the tap anyway */ }
    await beep(ctx);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    ctx.createMediaStreamSource(stream).connect(analyser);
    const mime = pickMime((t) => MediaRecorder.isTypeSupported(t));
    let recorder: MediaRecorder;
    try { recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined); }
    catch { stream.getTracks().forEach((t) => t.stop()); void ctx.close(); setPhase("idle"); cb.current.onProblem("This browser cannot record sound. Use Chrome."); return; }
    const chunks: Blob[] = [];
    recorder.ondataavailable = (ev) => { if (ev.data.size) chunks.push(ev.data); };
    recorder.start(250);
    const trackLabel = stream.getAudioTracks()[0]?.label ?? "";
    const buf = new Float32Array(analyser.fftSize);
    const r: Recording = {
      stream, ctx, recorder, chunks, mime, stopping: false,
      micLabel: `${choice.deviceId ? micName({ deviceId: choice.deviceId, label: trackLabel || choice.label }, 0) : "Built-in microphone"}${choice.cleanUp ? " · clean-up on" : ""}`.slice(0, 120),
      listen: startListen(performance.now()), timer: 0,
    };
    r.timer = window.setInterval(() => {
      analyser.getFloatTimeDomainData(buf);
      const lv = rms(buf);
      const now = performance.now();
      const t = tick(r.listen, now, lv, cb.current.least.talkMs);
      r.listen = t.next;
      setLevel(lv);
      setElapsed(now - r.listen.startedAt);
      if (t.stop) void stop(t.stop);
    }, 100);
    rec.current = r;
    setMicLabel(r.micLabel);
    setElapsed(0);
    setPhase("listening");
  }, [stop]);

  // Stop everything if the screen closes while listening.
  useEffect(() => () => {
    const r = rec.current;
    if (r) { window.clearInterval(r.timer); try { r.recorder.stop(); } catch { /* done */ } r.stream.getTracks().forEach((t) => t.stop()); void r.ctx.close().catch(() => undefined); }
  }, []);

  return { phase, level, elapsed, micLabel, micGone, start, stop };
}
