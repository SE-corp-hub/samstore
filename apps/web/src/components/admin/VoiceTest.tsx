"use client";

// Settings › Voice ordering (2026-12-19): Phase 0 of the voice plan, the owner's voice test.
//
// Before voice goes on POS, the owner says real orders here on the tablet, the phone and the PC microphone.
// Each recording goes to our server (keys stay there), every listening service that has a key writes down the
// words, and Claude (Haiku, and Sonnet to compare) reads them into an order with the plan's rules. The owner
// marks which one heard right and whether the order was read right; the score below is the go / no-go.
// "Run the test list" sends the plan's 257 typed sentences to the real Claude and grades them.
//
// Nothing here changes a sale, a price or stock. Recordings are not kept (only the words, for 30 days).
// Labels are English only (owner's rule); the spoken examples are Taglish because that is what is said.

import { useCallback, useEffect, useRef, useState } from "react";
import { API_URL } from "../../config";
import { adminHeaders } from "../../lib/admin";
import { rememberedStore } from "../../lib/owner-store";
import {
  afterStop, barWidth, base64FromBytes, MAX_MS, micConstraints, micName, micProblem, modelName, pickMime,
  readMic, rms, saveMic, seconds, startListen, tick, type Listen, type MicChoice, type StopWhy,
} from "../../lib/voice-record";

type ReaderKind = "fast" | "strong";
interface Setup {
  listeners: { id: string; label: string; ready: boolean; keyName: string }[];
  reader: { ready: boolean; fast: string; strong: string; keyName: string };
  usedToday: number;
  dailyLimit: number;
  rulesVersion: string;
  testListSize: number;
  stockListSize?: number;
  places: { id: string; name: string; code: string | null; sellPerKilo: boolean }[];
}
interface Heard { service: string; model: string; ms: number; text: string | null; error: string | null }
interface Readable { intent: string; customer: string | null; lines: string[]; notAllowed: string | null; unknownIds: string[] }
interface ReadOut { reader: ReaderKind; model: string; ms: number; error: string | null; readable: Readable | null }
interface Check { rightService?: string | null; said?: string | null; readers?: Partial<Record<ReaderKind, boolean | null>> }
interface TestRow {
  id: string; at: string; heard: Heard[]; read: ReadOut[];
  main?: { service: string; text: string } | null;
  check?: Check | null; mic?: string | null; typed?: string | null; seconds?: number | null;
}
interface History {
  tests: TestRow[]; total: number; spoken: number;
  services: { id: string; label: string; tests: number; heardSomething: number; right: number; marked: number; avgMs: number | null }[];
  readers: { reader: ReaderKind; model: string; tests: number; right: number; wrong: number; avgMs: number | null }[];
}
interface Run {
  reader: ReaderKind; model: string; startedAt: string; finishedAt: string | null; total: number; done: number; right: number;
  avgMs: number; wrong: { id: string; group: string; sentence: string; why: string[] }[]; stopped: string | null;
}

type Phase = "idle" | "starting" | "listening" | "working";
const GOAL_TESTS = 30;
const READER_WORD: Record<ReaderKind, string> = { fast: "quick", strong: "careful" };

async function call<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const res = await fetch(`${API_URL}/admin/voice/${path}`, {
    method: init?.method ?? "GET",
    headers: { ...(init?.body !== undefined ? { "Content-Type": "application/json" } : {}), ...adminHeaders() },
    ...(init?.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.message ?? body?.errors?.[0] ?? "Did not work. Try again.");
  return body as T;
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

interface Recording {
  stream: MediaStream; ctx: AudioContext; recorder: MediaRecorder; chunks: Blob[];
  timer: number; listen: Listen; mime: string; micLabel: string; stopping: boolean;
}

export default function VoiceTest() {
  const [setup, setSetup] = useState<Setup | null>(null);
  const [setupProblem, setSetupProblem] = useState<string | null>(null);
  const [place, setPlace] = useState<string>("");
  const [mic, setMic] = useState<MicChoice>(() => readMic());
  const [mics, setMics] = useState<{ deviceId: string; label: string }[]>([]);
  const [micGone, setMicGone] = useState(false);
  const [phase, setPhase] = useState<Phase>("idle");
  const [level, setLevel] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [usingMic, setUsingMic] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const [showType, setShowType] = useState(false);
  const [result, setResult] = useState<TestRow | null>(null);
  const [said, setSaid] = useState("");
  const [history, setHistory] = useState<History | null>(null);
  const rec = useRef<Recording | null>(null);
  const speakRef = useRef<HTMLButtonElement | null>(null);

  const loadHistory = useCallback(async () => {
    try { setHistory(await call<History>("tests")); } catch { /* the score waits for the next test */ }
  }, []);
  useEffect(() => {
    void (async () => {
      try {
        const s = await call<Setup>("setup");
        setSetup(s);
        const remembered = rememberedStore();
        setPlace((p) => p || (s.places.some((x) => x.id === remembered) ? remembered! : s.places.length === 1 ? s.places[0]!.id : ""));
      } catch (e) { setSetupProblem(e instanceof Error ? e.message : "Could not load the voice test."); }
    })();
    void loadHistory();
  }, [loadHistory]);

  // The microphone list. Names show only after the microphone was allowed once (the first Speak).
  const refreshMics = useCallback(async () => {
    try {
      const all = (await navigator.mediaDevices?.enumerateDevices?.()) ?? [];
      const inputs = all.filter((d) => d.kind === "audioinput" && !!d.deviceId && d.deviceId !== "default" && d.deviceId !== "communications");
      setMics(inputs.map((d) => ({ deviceId: d.deviceId, label: d.label })));
      setMicGone(!!mic.deviceId && inputs.length > 0 && !inputs.some((d) => d.deviceId === mic.deviceId));
    } catch { /* no list: this device's own microphone only */ }
  }, [mic.deviceId]);
  useEffect(() => {
    void refreshMics();
    const md = typeof navigator !== "undefined" ? navigator.mediaDevices : undefined;
    md?.addEventListener?.("devicechange", refreshMics);
    return () => md?.removeEventListener?.("devicechange", refreshMics);
  }, [refreshMics]);

  const chooseMic = (next: MicChoice) => { setMic(next); saveMic(next); setMicGone(false); };

  const send = async (body: { audio?: string; mime?: string; seconds?: number; mic?: string; typed?: string }) => {
    setPhase("working"); setProblem(null);
    try {
      const r = await call<TestRow & { usedToday: number; dailyLimit: number }>("test", { method: "POST", body: { ...body, locationId: place } });
      setResult({ ...r, check: null, mic: body.mic ?? null, typed: body.typed ?? null });
      setSaid(r.main?.text ?? body.typed ?? "");
      setSetup((s) => (s ? { ...s, usedToday: r.usedToday, dailyLimit: r.dailyLimit } : s));
      void loadHistory();
    } catch (e) {
      setProblem(e instanceof Error ? e.message : "Did not work. Try again.");
    } finally {
      setPhase("idle");
    }
  };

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
    if (why === "cancel") { setPhase("idle"); speakRef.current?.focus(); return; }
    const verdict = afterStop(why, r.listen, now);
    if (!verdict.send) { setProblem(verdict.words); setPhase("idle"); speakRef.current?.focus(); return; }
    const audio = base64FromBytes(new Uint8Array(await blob.arrayBuffer()));
    await send({ audio, mime: blob.type, seconds: Math.round((now - r.listen.startedAt) / 100) / 10, mic: r.micLabel });
    speakRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [place]);

  const start = async () => {
    if (phase !== "idle") return;
    if (!place) { setProblem("Choose the store you are selling at first."); return; }
    setProblem(null); setPhase("starting");
    const md = navigator.mediaDevices;
    if (!md?.getUserMedia || typeof MediaRecorder === "undefined") { setProblem(micProblem({ name: "NoMediaDevices" })); setPhase("idle"); return; }
    let stream: MediaStream;
    let choice = mic;
    try {
      stream = await md.getUserMedia({ audio: micConstraints(choice) });
    } catch (e) {
      // The chosen microphone was unplugged: use this device's own one, and say so.
      const name = e && typeof e === "object" && "name" in e ? String((e as { name: unknown }).name) : "";
      if (choice.deviceId && (name === "OverconstrainedError" || name === "NotFoundError")) {
        try { choice = { ...choice, deviceId: "", label: "" }; stream = await md.getUserMedia({ audio: micConstraints(choice) }); setMicGone(true); }
        catch (e2) { setProblem(micProblem(e2)); setPhase("idle"); return; }
      } else { setProblem(micProblem(e)); setPhase("idle"); return; }
    }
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
    catch { stream.getTracks().forEach((t) => t.stop()); void ctx.close(); setProblem("This browser cannot record sound. Use Chrome."); setPhase("idle"); return; }
    const chunks: Blob[] = [];
    recorder.ondataavailable = (ev) => { if (ev.data.size) chunks.push(ev.data); };
    recorder.start(250);
    const trackLabel = stream.getAudioTracks()[0]?.label ?? "";
    const buf = new Float32Array(analyser.fftSize);
    const r: Recording = {
      stream, ctx, recorder, chunks, mime, stopping: false,
      micLabel: `${choice.deviceId ? micName({ deviceId: choice.deviceId, label: trackLabel || choice.label }, 0) : "Built-in microphone"}${choice.cleanUp ? " · clean-up on" : ""}`.slice(0, 120),
      listen: startListen(performance.now()),
      timer: 0,
    };
    r.timer = window.setInterval(() => {
      analyser.getFloatTimeDomainData(buf);
      const lv = rms(buf);
      const now = performance.now();
      const t = tick(r.listen, now, lv);
      r.listen = t.next;
      setLevel(lv);
      setElapsed(now - r.listen.startedAt);
      if (t.stop) void stop(t.stop);
    }, 100);
    rec.current = r;
    setUsingMic(r.micLabel);
    setElapsed(0);
    setPhase("listening");
    void refreshMics();
  };

  // Stop everything if the screen closes while listening.
  useEffect(() => () => { const r = rec.current; if (r) { window.clearInterval(r.timer); try { r.recorder.stop(); } catch { /* done */ } r.stream.getTracks().forEach((t) => t.stop()); void r.ctx.close().catch(() => undefined); } }, []);

  // On a PC: F7 starts and stops (the plan's Speak key), Esc cancels.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "F7") { e.preventDefault(); if (phase === "listening") void stop("tap"); else if (phase === "idle") void start(); }
      else if (e.key === "Escape" && phase === "listening") { e.preventDefault(); void stop("cancel"); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const mark = async (patch: Check) => {
    if (!result) return;
    const before = result.check ?? {};
    const next: Check = { ...before, ...patch, readers: { ...(before.readers ?? {}), ...(patch.readers ?? {}) } };
    setResult({ ...result, check: next });
    try { await call(`test/${encodeURIComponent(result.id)}/check`, { method: "POST", body: patch }); void loadHistory(); }
    catch (e) { setResult({ ...result, check: before }); setProblem(e instanceof Error ? e.message : "The mark was not saved. Try again."); }
  };

  if (setupProblem) return <div className="alert alert-danger" role="alert">{setupProblem}</div>;
  if (!setup) return <p className="text-muted" role="status">Loading the voice test…</p>;

  const anyListener = setup.listeners.some((l) => l.ready);
  const limitHit = setup.usedToday >= setup.dailyLimit;
  // No store yet: Speak still works and asks for the store (amber), it is never greyed for that.
  const canSpeak = anyListener && setup.reader.ready && !limitHit;
  const placeName = setup.places.find((p) => p.id === place)?.name ?? "";
  const listening = phase === "listening";
  const secs = Math.min(MAX_MS, elapsed) / 1000;
  const serviceLabel = (id: string) => setup.listeners.find((l) => l.id === id)?.label ?? (id === "typed" ? "Typed" : id);
  const check = result?.check ?? {};
  const doneTests = history?.spoken ?? 0;
  // The saved microphone when it is plugged in, else the built-in one (what Speak will use).
  const chosenMic = mic.deviceId && mics.some((m) => m.deviceId === mic.deviceId) ? mic.deviceId : "";

  return (
    <div className="voice-test">
      <p className="mb-0">Say real orders here before voice goes on POS. Nothing here changes a sale, a price or stock. Recordings are not kept, only the words (30 days).</p>

      {/* 1. Is the server ready? */}
      <section className="vt-card" aria-labelledby="vt-ready">
        <h3 id="vt-ready" className="vt-title">Ready on the server</h3>
        <ul className="vt-ready-list">
          {setup.listeners.map((l) => (
            <li key={l.id} className={l.ready ? "is-ok" : "is-off"}>
              <i className={`bi ${l.ready ? "bi-check-circle-fill" : "bi-dash-circle"}`} aria-hidden="true"></i>
              <span><strong>Listening: {l.label}</strong> · {l.ready ? "Ready" : <>Not set up (add <code>{l.keyName}</code> on Render)</>}</span>
            </li>
          ))}
          <li className={setup.reader.ready ? "is-ok" : "is-off"}>
            <i className={`bi ${setup.reader.ready ? "bi-check-circle-fill" : "bi-dash-circle"}`} aria-hidden="true"></i>
            <span><strong>Reading the order: Claude {modelName(setup.reader.fast)} and {modelName(setup.reader.strong)}</strong> · {setup.reader.ready ? "Ready" : <>Not set up (add <code>{setup.reader.keyName}</code> on Render)</>}</span>
          </li>
        </ul>
        <p className="vt-note mb-0">Used today: <strong>{setup.usedToday} of {setup.dailyLimit}</strong> · Rules {setup.rulesVersion}</p>
        {!anyListener && <p className="vt-warn" role="note">Add at least the Google key (<code>GEMINI_API_KEY</code>) on Render to test speaking. Typed sentences need only the Claude key.</p>}
      </section>

      {/* 2. Where and with which microphone */}
      <section className="vt-card" aria-labelledby="vt-where">
        <h3 id="vt-where" className="vt-title">Selling at</h3>
        <div className="vt-places" role="radiogroup" aria-labelledby="vt-where">
          {setup.places.map((p) => (
            <button key={p.id} type="button" role="radio" aria-checked={place === p.id} className={`vt-place${place === p.id ? " is-on" : ""}`} onClick={() => setPlace(p.id)} disabled={phase !== "idle"}>
              {place === p.id && <i className="bi bi-check-lg" aria-hidden="true"></i>}{p.name}
            </button>
          ))}
        </div>
        {!place && <p className="vt-choose" role="note"><i className="bi bi-hand-index" aria-hidden="true"></i> Choose the store first. The rice and prices come from that store.</p>}

        <h4 id="vt-mic" className="vt-sub mt-3">Microphone</h4>
        <div className="vt-mics" role="radiogroup" aria-labelledby="vt-mic">
          {[{ deviceId: "", label: "" }, ...mics].map((m, i) => {
            const on = chosenMic === m.deviceId;
            const name = m.deviceId ? micName(m, i - 1) : "Built-in microphone";
            return (
              <button key={m.deviceId || "own"} type="button" role="radio" aria-checked={on} className={`vt-place${on ? " is-on" : ""}`} disabled={phase !== "idle"}
                onClick={() => chooseMic({ ...mic, deviceId: m.deviceId, label: m.label })}>
                {on && <i className="bi bi-check-lg" aria-hidden="true"></i>}{name}
              </button>
            );
          })}
        </div>
        <div className="small text-muted mt-1">Saved on this device. A USB-C or clip-on microphone works best; Bluetooth headsets sound like a phone call. Plugged-in microphones show here after the first Speak.</div>
        {micGone && <p className="vt-info" role="status"><i className="bi bi-info-circle" aria-hidden="true"></i> The chosen microphone is not plugged in. Using the built-in microphone.</p>}
        <div className="settings-switch form-check form-switch mt-3">
          <label className="form-check-label" htmlFor="vt-clean">
            <span className="d-block fw-semibold">Clean up the sound</span>
            <span className="d-block small text-muted">Noise and echo reduction. Off is usually better for listening; try a few orders both ways.</span>
          </label>
          <input className="form-check-input" type="checkbox" role="switch" id="vt-clean" checked={mic.cleanUp} disabled={phase !== "idle"} onChange={(e) => chooseMic({ ...mic, cleanUp: e.target.checked })} />
        </div>
      </section>

      {/* 3. Speak */}
      <section className="vt-card vt-speak-card" aria-labelledby="vt-say">
        <h3 id="vt-say" className="vt-title">Say an order</h3>
        <p className="vt-example">For example: <q>Kay Nena, dalawang Alsa twenty-five kilo at limang kilong 54</q></p>
        <button ref={speakRef} type="button" className="vt-speak" data-state={listening ? "listening" : phase === "idle" ? (canSpeak ? "ready" : "off") : "working"}
          onClick={() => (listening ? void stop("tap") : void start())}
          disabled={phase === "starting" || phase === "working" || (!listening && !canSpeak)}
          aria-describedby="vt-speak-help">
          {listening ? (
            <>
              <span className="vt-dot" aria-hidden="true"></span>
              <span className="vt-speak-main">Listening… tap to stop</span>
              <span className="vt-timer" aria-hidden="true">{secs.toFixed(0)} s</span>
              <span className="vt-level" aria-hidden="true"><i style={{ width: `${Math.round(barWidth(level) * 100)}%` }}></i></span>
            </>
          ) : phase === "working" || phase === "starting" ? (
            <><span className="vt-spin" aria-hidden="true"></span><span className="vt-speak-main">{phase === "starting" ? "Starting…" : "Working…"}</span></>
          ) : (
            <><i className="bi bi-mic-fill" aria-hidden="true"></i><span className="vt-speak-main">Speak</span></>
          )}
        </button>
        <p id="vt-speak-help" className="small text-muted mt-2 mb-0" aria-live="polite">
          {listening ? `Using ${usingMic}. Stops by itself after you finish talking, or at 15 s.${placeName ? ` Selling at ${placeName}.` : ""}`
            : limitHit ? "Daily limit reached. Tapping works as usual."
            : "Speak after the beep. On a computer, F7 starts and stops, Esc cancels."}
        </p>
        {listening && <div className="d-flex justify-content-end mt-2"><button type="button" className="btn btn-outline-dark btn-lg vt-btn" onClick={() => void stop("cancel")}>Cancel</button></div>}
        {problem && <div className="alert alert-warning mt-3 mb-0" role="alert">{problem}</div>}

        <button type="button" className="btn btn-link px-0 mt-2 vt-link" aria-expanded={showType} onClick={() => setShowType((v) => !v)}>
          {showType ? "Hide typing" : "Type instead"}
        </button>
        {showType && (
          <form className="vt-type" onSubmit={(e) => { e.preventDefault(); if (typed.trim() && place && setup.reader.ready) void send({ typed: typed.trim() }); }}>
            <label className="form-label mb-1" htmlFor="vt-typed">Type a sentence</label>
            <div className="vt-type-row">
              <input id="vt-typed" className="form-control form-control-lg" value={typed} maxLength={300} onChange={(e) => setTyped(e.target.value)} placeholder="Kay Pepe 2 Alsa kukunin sa Bahay Tindahan" />
              <button type="submit" className="btn btn-outline-primary btn-lg vt-btn" disabled={!typed.trim() || !place || !setup.reader.ready || phase !== "idle"}>Read this</button>
            </div>
          </form>
        )}
      </section>

      {/* 4. What came back, and the owner's marks */}
      {result && (
        <section className="vt-card" aria-labelledby="vt-result" aria-live="polite">
          <h3 id="vt-result" className="vt-title">{result.typed ? "Typed" : "Heard"}</h3>
          {!result.typed && (
            <>
              <ul className="vt-heard">
                {result.heard.map((h) => (
                  <li key={h.service} className={result.main?.service === h.service ? "is-main" : undefined}>
                    <div className="vt-heard-head">
                      <strong>{serviceLabel(h.service)}</strong>
                      <span className="text-muted">{seconds(h.ms)}{result.main?.service === h.service ? " · used" : ""}</span>
                    </div>
                    <div className="vt-words">{h.text ? `“${h.text}”` : <span className="text-danger">{h.error ?? "Heard nothing."}</span>}</div>
                  </li>
                ))}
              </ul>
              <fieldset className="vt-marks">
                <legend className="vt-ask">Which one heard you right?</legend>
                <div className="vt-choice-row">
                  {result.heard.filter((h) => h.text).map((h) => (
                    <button key={h.service} type="button" aria-pressed={check.rightService === h.service} className={`vt-choice${check.rightService === h.service ? " is-on" : ""}`} onClick={() => void mark({ rightService: h.service })}>
                      {check.rightService === h.service && <i className="bi bi-check-lg" aria-hidden="true"></i>}{serviceLabel(h.service)}
                    </button>
                  ))}
                  <button type="button" aria-pressed={check.rightService === "none"} className={`vt-choice${check.rightService === "none" ? " is-on" : ""}`} onClick={() => void mark({ rightService: "none" })}>
                    {check.rightService === "none" && <i className="bi bi-check-lg" aria-hidden="true"></i>}None
                  </button>
                </div>
              </fieldset>
              <label className="form-label mt-3 mb-1" htmlFor="vt-said">What I really said</label>
              <div className="vt-type-row">
                <textarea id="vt-said" className="form-control form-control-lg" rows={3} value={said} maxLength={300} onChange={(e) => setSaid(e.target.value)} />
                <button type="button" className="btn btn-outline-dark btn-lg vt-btn" onClick={() => void mark({ said })}>Save words</button>
              </div>
              <div className="small text-muted mt-1">Fix the words if no service got them right. They help the next rules.</div>
            </>
          )}
          {result.typed && <p className="vt-words">“{result.typed}”</p>}

          <h3 className="vt-title mt-3">Reads as</h3>
          {!result.main?.text && <p className="text-muted">Nothing to read: no service heard words.</p>}
          {result.read.map((r) => {
            const mine = check.readers?.[r.reader];
            return (
              <div key={r.reader} className="vt-read">
                <div className="vt-heard-head">
                  <strong>{modelName(r.model)} ({READER_WORD[r.reader]})</strong>
                  <span className="text-muted">{seconds(r.ms)}</span>
                </div>
                {r.error ? <p className="text-danger mb-2">{r.error}</p> : r.readable && (
                  <div className="vt-order">
                    <div><span className="text-muted">Customer:</span> <strong>{r.readable.customer ?? "none said"}</strong></div>
                    {r.readable.lines.length > 0 ? (
                      <ul className="vt-lines">{r.readable.lines.map((l, i) => <li key={i}>{l}</li>)}</ul>
                    ) : <div className="text-muted">No items ({r.readable.intent})</div>}
                    {r.readable.notAllowed && <div className="vt-refused"><i className="bi bi-hand-thumbs-down" aria-hidden="true"></i> Not by voice: {r.readable.notAllowed}</div>}
                    {r.readable.unknownIds.length > 0 && <div className="vt-refused"><i className="bi bi-exclamation-triangle" aria-hidden="true"></i> Not on the list (would be stopped): {r.readable.unknownIds.join(", ")}</div>}
                  </div>
                )}
                {!r.error && (
                  <div className="vt-choice-row" role="group" aria-label={`Is ${modelName(r.model)} right?`}>
                    <button type="button" aria-pressed={mine === true} className={`vt-choice${mine === true ? " is-on" : ""}`} onClick={() => void mark({ readers: { [r.reader]: true } })}>
                      {mine === true && <i className="bi bi-check-lg" aria-hidden="true"></i>}Right
                    </button>
                    <button type="button" aria-pressed={mine === false} className={`vt-choice is-no${mine === false ? " is-on" : ""}`} onClick={() => void mark({ readers: { [r.reader]: false } })}>
                      {mine === false && <i className="bi bi-x-lg" aria-hidden="true"></i>}Wrong
                    </button>
                  </div>
                )}
              </div>
            );
          })}
          {!result.typed && said.trim() && said.trim() !== result.main?.text && (
            <button type="button" className="btn btn-outline-primary btn-lg vt-btn mt-2" disabled={phase !== "idle"} onClick={() => void send({ typed: said.trim() })}>
              Read what I really said
            </button>
          )}
        </section>
      )}

      {/* 5. The score so far (the Phase 0 go / no-go) */}
      <section className="vt-card" aria-labelledby="vt-score">
        <h3 id="vt-score" className="vt-title">Score so far</h3>
        <p className="mb-2">Spoken tests: <strong>{doneTests}</strong> · goal {GOAL_TESTS} on each device (tablet, phone, computer)</p>
        <div className="vt-progress" role="progressbar" aria-label="Spoken tests" aria-valuemin={0} aria-valuemax={GOAL_TESTS} aria-valuenow={Math.min(doneTests, GOAL_TESTS)}>
          <i style={{ width: `${Math.min(100, Math.round((doneTests / GOAL_TESTS) * 100))}%` }}></i>
        </div>
        {history && history.total > 0 && (
          <>
            <div className="table-responsive mt-3">
              <table className="table align-middle mb-2 vt-table">
                <thead><tr><th scope="col">Listening</th><th scope="col">Heard right</th><th scope="col">Time</th></tr></thead>
                <tbody>
                  {history.services.filter((s) => s.tests > 0).map((s) => (
                    <tr key={s.id}><td>{s.label}</td><td>{s.right} of {s.marked}</td><td>{seconds(s.avgMs)}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="table-responsive">
              <table className="table align-middle mb-2 vt-table">
                <thead><tr><th scope="col">Reading</th><th scope="col">Read right</th><th scope="col">Time</th></tr></thead>
                <tbody>
                  {history.readers.filter((r) => r.tests > 0).map((r) => (
                    <tr key={r.reader}><td>{modelName(r.model)}</td><td>{r.right} of {r.right + r.wrong}</td><td>{seconds(r.avgMs)}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="small text-muted mb-0">Counts only the tests you marked. Speed goal: under 4 s from the end of talking to the order card.</p>
          </>
        )}
      </section>

      {/* 6. The typed sentences on the real Claude: the plan's 257 for selling, and the stock screens' own */}
      <TestList group="pos" title={`Test list (${setup.testListSize} typed sentences)`} reader={setup.reader} />
      {!!setup.stockListSize && <TestList group="stock" title={`Stock test list (${setup.stockListSize} typed sentences)`} reader={setup.reader} />}
    </div>
  );
}

/** One list of typed sentences on the real Claude, with the last run per reader. */
function TestList({ group, title, reader }: { group: "pos" | "stock"; title: string; reader: Setup["reader"] }) {
  const [runs, setRuns] = useState<Run[]>([]);
  const [listRunning, setListRunning] = useState(false);
  const [listProblem, setListProblem] = useState<string | null>(null);
  const loadRuns = useCallback(async () => {
    try { const r = await call<{ running: boolean; runs: Run[] }>(`test-list?group=${group}`); setRuns(r.runs); setListRunning(r.running); } catch { /* shown on the next try */ }
  }, [group]);
  useEffect(() => { void loadRuns(); }, [loadRuns]);
  // The test list runs on the server for a few minutes: ask how far it is every 3 s while it runs.
  useEffect(() => {
    if (!listRunning) return;
    const t = window.setInterval(() => void loadRuns(), 3000);
    return () => window.clearInterval(t);
  }, [listRunning, loadRuns]);
  const runList = async (kind: ReaderKind, only?: string[]) => {
    setListProblem(null);
    try { const r = await call<{ running: boolean; runs: Run[] }>("test-list", { method: "POST", body: { group, reader: kind, ...(only ? { only } : {}) } }); setRuns(r.runs); setListRunning(true); }
    catch (e) { setListProblem(e instanceof Error ? e.message : "Did not start. Try again."); }
  };
  return (
    <section className="vt-card" aria-labelledby={`vt-list-${group}`}>
      <h3 id={`vt-list-${group}`} className="vt-title">{title}</h3>
      <p className="mb-2">Checks Claude on the real service with these sentences and their answers. Takes a few minutes. Not counted in the daily limit.</p>
      <div className="vt-choice-row">
        {(["fast", "strong"] as const).map((k) => (
          <button key={k} type="button" className="btn btn-outline-primary btn-lg vt-btn" disabled={listRunning || !reader.ready} onClick={() => void runList(k)}>
            Run on {modelName(k === "fast" ? reader.fast : reader.strong)}
          </button>
        ))}
      </div>
      {listProblem && <div className="alert alert-warning mt-2 mb-0" role="alert">{listProblem}</div>}
      {runs.map((r) => (
        <div key={r.reader} className="vt-run" aria-live="polite">
          <div className="vt-heard-head">
            <strong>{modelName(r.model)}</strong>
            <span>{r.finishedAt ? `${r.right} of ${r.total} right` : `${r.done} of ${r.total} done · ${r.right} right`} · {seconds(r.avgMs)} each</span>
          </div>
          {!r.finishedAt && (
            <div className="vt-progress is-blue" role="progressbar" aria-label={`${modelName(r.model)} test list`} aria-valuemin={0} aria-valuemax={r.total} aria-valuenow={r.done}>
              <i style={{ width: `${r.total ? Math.round((r.done / r.total) * 100) : 0}%` }}></i>
            </div>
          )}
          {r.stopped && <p className="text-danger mb-1">Stopped: {r.stopped}</p>}
          {r.finishedAt && r.wrong.length > 0 && (
            <details className="vt-wrong">
              <summary>See the {r.wrong.length} wrong</summary>
              <ul>{r.wrong.map((w) => <li key={w.id}><strong>{w.id}</strong> “{w.sentence}” · {w.why.join("; ")}</li>)}</ul>
              <button type="button" className="btn btn-outline-primary btn-lg vt-btn mt-2" disabled={listRunning} onClick={() => void runList(r.reader, r.wrong.map((w) => w.id))}>Run the wrong ones again</button>
            </details>
          )}
          {r.finishedAt && !r.stopped && r.wrong.length === 0 && <p className="vt-ok mb-0"><i className="bi bi-check-circle-fill" aria-hidden="true"></i> All right</p>}
        </div>
      ))}
    </section>
  );
}
