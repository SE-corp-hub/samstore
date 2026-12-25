"use client";

// Hands-free (2026-12-25): one tap keeps the microphone going while counting or receiving. The rules are in
// hands-free.ts; this file runs the microphone, sends one line at a time (so lines fill in the order they were said,
// even when an answer is late), beeps, reads back at a pause and keeps the screen awake.

import { useCallback, useEffect, useRef, useState } from "react";
import { askWords, IDLE_MS, matchPick, newSegment, PAUSE_MS, segTick, type Pick, type Segment } from "./hands-free";
import type { Clip } from "./use-voice-recorder";
import { base64FromBytes, DEAD_LEVEL, micConstraints, micName, micProblem, pickMime, readMic, rms, TALK_LEVEL } from "./voice-record";
import { readBackOn, sayAndWait, sayName } from "./voice-yes";

export interface HandsAsk { key: string; what: string; choices: Pick[]; pick: (id: string) => Promise<string | null> }
export interface HandsResult {
  /** Filled lines, as shown big: "Alsa 8". */
  lines?: string[];
  asks?: HandsAsk[];
  /** Something that could not be done: two low beeps and these words. */
  bad?: string;
  /** Stop here ("tapos na", or a command that needs the screen). */
  stop?: boolean;
}
export interface HandsState { on: boolean; phase: "starting" | "listening" | "reading" | "asking"; last: string; bad: string | null; busy: number; level: number; asks: HandsAsk[]; mic: string }
const OFF: HandsState = { on: false, phase: "starting", last: "", bad: null, busy: 0, level: 0, asks: [], mic: "" };

interface Run {
  stream: MediaStream; ctx: AudioContext; analyser: AnalyserNode; mime: string; micLabel: string; timer: number;
  rec: { recorder: MediaRecorder; chunks: Blob[] } | null; seg: Segment; peak: number; startedAt: number;
  queue: Clip[]; working: boolean; lastAt: number; unread: string[]; asks: HandsAsk[]; asked: Map<string, number>; asking: HandsAsk | null;
  quiet: boolean; say: AbortController | null; over: boolean; lock: { release: () => Promise<void> } | null;
}

export function useHandsFree(o: {
  onClip: (clip: Clip) => Promise<HandsResult>;
  onTyped: (words: string) => Promise<HandsResult>;
  /** The words of a clip only (an answer to a question). */
  hear: (clip: Clip) => Promise<string | null>;
  onStop: (why: "done" | "tap" | "quiet" | "problem", words?: string) => void;
}) {
  const [state, setState] = useState<HandsState>(OFF);
  const run = useRef<Run | null>(null);
  const cb = useRef(o);
  cb.current = o;
  const patch = (p: Partial<HandsState>) => setState((s) => ({ ...s, ...p }));

  const beep = (r: Run, hz: number, times = 1) => {
    try {
      for (let i = 0; i < times; i++) {
        const osc = r.ctx.createOscillator(); const g = r.ctx.createGain(); const at = r.ctx.currentTime + i * 0.2;
        osc.frequency.value = hz; g.gain.value = 0.15; osc.connect(g); g.connect(r.ctx.destination); osc.start(at); osc.stop(at + 0.12);
      }
    } catch { /* no sound output: the big words still show */ }
  };
  const good = (r: Run) => beep(r, 880);
  const low = (r: Run) => beep(r, 280, 2);

  const record = (r: Run) => {
    const chunks: Blob[] = [];
    const recorder = new MediaRecorder(r.stream, r.mime ? { mimeType: r.mime } : undefined);
    recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    recorder.start(250);
    r.rec = { recorder, chunks };
    r.seg = newSegment(performance.now());
  };
  /** Ends the recording going on; the clip when it is wanted. */
  const cut = async (r: Run, keep: boolean): Promise<Clip | null> => {
    const was = r.rec;
    r.rec = null;
    if (!was) return null;
    const secs = Math.round((performance.now() - r.seg.startedAt) / 100) / 10;
    const blob = await new Promise<Blob>((done) => {
      was.recorder.onstop = () => done(new Blob(was.chunks, { type: was.recorder.mimeType || r.mime || "audio/webm" }));
      try { was.recorder.stop(); } catch { done(new Blob(was.chunks, { type: r.mime || "audio/webm" })); }
    });
    return keep ? { audio: base64FromBytes(new Uint8Array(await blob.arrayBuffer())), mime: blob.type, seconds: secs, mic: r.micLabel } : null;
  };

  const stop = useCallback((why: "done" | "tap" | "quiet" | "problem", words?: string) => {
    const r = run.current;
    if (!r || r.over) return;
    r.over = true;
    run.current = null;
    window.clearInterval(r.timer);
    r.say?.abort();
    try { r.rec?.recorder.stop(); } catch { /* already stopped */ }
    r.stream.getTracks().forEach((t) => t.stop());
    void r.lock?.release().catch(() => undefined);
    window.setTimeout(() => void r.ctx.close().catch(() => undefined), 600);
    setState(OFF);
    cb.current.onStop(why, words);
  }, []);

  const take = (r: Run, x: HandsResult) => {
    if (r.over) return;
    if (x.lines?.length) { good(r); r.unread.push(...x.lines); patch({ last: x.lines.join(", "), bad: null }); }
    if (x.asks?.length) { low(r); r.asks.push(...x.asks); patch({ asks: [...r.asks], bad: null }); }
    else if (x.bad) { low(r); patch({ bad: x.bad }); }
    if (x.stop) stop("done");
  };

  const answered = async (r: Run, ask: HandsAsk, id: string) => {
    r.asks = r.asks.filter((a) => a !== ask);
    if (r.asking === ask) r.asking = null;
    patch({ asks: [...r.asks], phase: "listening" });
    const line = await ask.pick(id);
    if (line) take(r, { lines: [line] });
  };

  /** One clip at a time, in the order they were said. */
  const pump = async (r: Run) => {
    if (r.working) return;
    r.working = true;
    while (r.queue.length && !r.over) {
      const clip = r.queue.shift()!;
      patch({ busy: r.queue.length + 1 });
      const ask = r.asking;
      if (ask) {
        const heard = await cb.current.hear(clip);
        if (r.over) break;
        const id = heard ? matchPick(heard, ask.choices) : null;
        r.asking = null;
        if (id) await answered(r, ask, id);
        else if (heard) take(r, await cb.current.onTyped(heard)); // not an answer: the next line
        patch({ phase: "listening" });
      } else take(r, await cb.current.onClip(clip));
      r.lastAt = performance.now();
    }
    r.working = false;
    if (!r.over) patch({ busy: 0 });
  };

  /** A pause: read back what was filled since the last one, or ask what was not clear. The microphone is off meanwhile. */
  const pause = async (r: Run) => {
    r.quiet = true;
    await cut(r, false);
    const ask = r.asks.find((a) => (r.asked.get(a.key) ?? 0) < 2) ?? null;
    const words = ask ? askWords(ask.what, ask.choices) : r.unread.join(". ");
    if (!ask) r.unread = [];
    if (ask) r.asked.set(ask.key, (r.asked.get(ask.key) ?? 0) + 1);
    r.asking = ask;
    patch({ phase: ask ? "asking" : "reading" });
    r.say = new AbortController();
    if (readBackOn()) await sayAndWait(sayName(words), r.say.signal);
    r.say = null;
    if (r.over) return;
    r.quiet = false;
    r.lastAt = performance.now();
    record(r);
    if (!ask) patch({ phase: "listening" });
  };

  const look = (r: Run) => {
    const buf = new Float32Array(r.analyser.fftSize);
    r.analyser.getFloatTimeDomainData(buf);
    const level = rms(buf);
    const now = performance.now();
    if (r.quiet || !r.rec) return;
    r.peak = Math.max(r.peak, level);
    patch({ level });
    if (now - r.startedAt > 3000 && r.peak < DEAD_LEVEL) { stop("problem", "No sound from the microphone. Check it is plugged in and chosen in Settings, then try again."); return; }
    const t = segTick(r.seg, now, level);
    r.seg = t.next;
    if (level >= TALK_LEVEL && t.next.talkMs >= 120) r.lastAt = now;
    if (t.cut) {
      const keep = t.cut === "line";
      const ended = cut(r, keep);
      record(r); // the next line may start at once
      if (keep) void ended.then((clip) => { if (clip && !r.over) { r.queue.push(clip); void pump(r); } });
      return;
    }
    const still = now - r.lastAt;
    if (still >= IDLE_MS && !r.working) { stop("quiet"); return; }
    const toSay = r.unread.length > 0 && readBackOn();
    const toAsk = r.asks.some((a) => (r.asked.get(a.key) ?? 0) < 2) && !r.asking;
    if (still >= PAUSE_MS && !r.working && !r.queue.length && (toSay || toAsk)) void pause(r);
  };

  const start = useCallback(async () => {
    if (run.current) return;
    setState({ ...OFF, on: true });
    const fail = (words: string) => { setState(OFF); cb.current.onStop("problem", words); };
    const md = navigator.mediaDevices;
    if (!md?.getUserMedia || typeof MediaRecorder === "undefined") { fail(micProblem({ name: "NoMediaDevices" })); return; }
    let choice = readMic();
    let stream: MediaStream;
    try { stream = await md.getUserMedia({ audio: micConstraints(choice) }); }
    catch (e) {
      const name = (e as { name?: string } | null)?.name;
      if (!choice.deviceId || (name !== "OverconstrainedError" && name !== "NotFoundError")) { fail(micProblem(e)); return; }
      try { choice = { ...choice, deviceId: "", label: "" }; stream = await md.getUserMedia({ audio: micConstraints(choice) }); } catch (e2) { fail(micProblem(e2)); return; }
    }
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    try { await ctx.resume(); } catch { /* starts on the tap anyway */ }
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    ctx.createMediaStreamSource(stream).connect(analyser);
    const now = performance.now();
    const label = stream.getAudioTracks()[0]?.label ?? "";
    const r: Run = {
      stream, ctx, analyser, mime: pickMime((t) => MediaRecorder.isTypeSupported(t)), timer: 0, rec: null, seg: newSegment(now), peak: 0, startedAt: now, queue: [], working: false, lastAt: now,
      micLabel: `${choice.deviceId ? micName({ deviceId: choice.deviceId, label: label || choice.label }, 0) : "Built-in microphone"} · hands-free`.slice(0, 120),
      unread: [], asks: [], asked: new Map(), asking: null, quiet: false, say: null, over: false, lock: null,
    };
    run.current = r;
    good(r);
    try { record(r); } catch { stop("problem", "This browser cannot record sound. Use Chrome."); return; }
    r.timer = window.setInterval(() => look(r), 100);
    patch({ phase: "listening", mic: r.micLabel });
    // The screen stays on while counting (where the browser can).
    const wl = (navigator as unknown as { wakeLock?: { request: (t: "screen") => Promise<{ release: () => Promise<void> }> } }).wakeLock;
    if (wl) void wl.request("screen").then((l) => { if (r.over) void l.release(); else r.lock = l; }).catch(() => undefined);
  }, [stop]); // eslint-disable-line react-hooks/exhaustive-deps

  /** A tap during the read-back skips it. */
  const skip = useCallback(() => run.current?.say?.abort(), []);
  const pick = useCallback((ask: HandsAsk, id: string) => { const r = run.current; if (r) { r.say?.abort(); void answered(r, ask, id); } }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Leaving the screen, or the tablet hiding the app, stops it.
  useEffect(() => {
    const hide = () => { if (document.hidden) stop("tap"); };
    document.addEventListener("visibilitychange", hide);
    return () => { document.removeEventListener("visibilitychange", hide); stop("tap"); };
  }, [stop]);

  return { state, start, stop, skip, pick };
}
