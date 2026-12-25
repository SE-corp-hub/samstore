"use client";

// Voice ordering on the screens (2026-12-19): the Speak button, its states, the card, the Undo bar and the guide.
// The screen (POS, Pre-order) decides what a card does; this file only listens, asks the server and shows.
//
//   Speak (green) → beep → Listening (red, tap to stop) → Working (dark, tap to cancel) → card
//   Grey when it cannot listen: Needs internet · Daily limit reached · Open the day first · Not set up yet
// Words on screen are English only; only the voice is Taglish (the owner's rule).

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { answerWords, canReadAloud, readAloudOn, sayAloud, setReadAloud, stopAloud } from "../../lib/voice-aloud";
import { API_URL } from "../../config";
import { adminHeaders } from "../../lib/admin";
import { useOffline } from "../../lib/offlineCache";
import { barWidth, MAX_MS } from "../../lib/voice-record";
import { useVoiceRecorder, type Clip } from "../../lib/use-voice-recorder";
import { stillToChoose, type CardState, type Choice, type PosAnswer, type VoiceCard } from "../../lib/voice-card";
import { ReasonButtons, lastReason } from "./PriceReason";

export type VoiceScreen = "pos" | "preorder" | "products" | "inventory";

export interface VoiceStatus { canUse: boolean; why: string | null; practice: boolean; /** Stock screens: what a spoken "Yes, move" does. */ save?: "off" | "practice" | "on"; mode: string; usedToday: number; dailyLimit: number; ready: boolean }

/** May this login speak here? Asked again when the store changes; quiet on failure (no Speak then). */
export function useVoiceStatus(locationId: string, screen: VoiceScreen): [VoiceStatus | null, (s: Partial<VoiceStatus>) => void] {
  const [status, setStatus] = useState<VoiceStatus | null>(null);
  const offline = useOffline();
  useEffect(() => {
    if (!locationId || offline) return;
    let gone = false;
    void (async () => {
      try {
        const res = await fetch(`${API_URL}/admin/voice/status?locationId=${encodeURIComponent(locationId)}&screen=${screen}`, { headers: adminHeaders() });
        const d = res.ok ? ((await res.json()) as VoiceStatus) : null;
        if (!gone) setStatus(d);
      } catch { if (!gone) setStatus((s) => s); }
    })();
    return () => { gone = true; };
  }, [locationId, screen, offline]);
  const patch = useCallback((s: Partial<VoiceStatus>) => setStatus((x) => (x ? { ...x, ...s } : x)), []);
  return [status, patch];
}

export interface StepCart {
  customerId: string | null;
  newCustomerName?: string | null;
  focusKey?: string | null;
  lines: { key: string; productId: string; qty: number; sourceLocationId: string | null }[];
}

export interface StepAnswer { id: string; heard: string | null; answer: PosAnswer | null; error: string | null; usedToday: number; dailyLimit: number }

type Phase = "idle" | "starting" | "listening" | "working";

/** Listening and asking the server, for one screen. `onAnswer` gets the server's reply (or the words of a problem). */
export function useVoiceSession({ screen, locationId, form, cart, previous, onAnswer, onProblem }: {
  screen: VoiceScreen; locationId: string;
  /** Which stock form ("resack", "count" …), for screen "inventory". */
  form?: string;
  /** The cart as it is when the recording is sent. */
  cart: () => StepCart | null;
  previous: string;
  onAnswer: (a: StepAnswer) => void;
  onProblem: (words: string) => void;
}) {
  const [working, setWorking] = useState<{ since: number; stop: AbortController } | null>(null);
  const [slow, setSlow] = useState(false);
  const live = useRef({ screen, locationId, form, cart, previous, onAnswer, onProblem });
  live.current = { screen, locationId, form, cart, previous, onAnswer, onProblem };

  /** Ask the server about one clip, or about words already heard. Used alone by Hands-free, which shows no Working state. */
  const ask = useCallback(async (said: Clip | { typed: string }, signal?: AbortSignal): Promise<{ answer: StepAnswer } | { problem: string } | null> => {
    const { screen: s, locationId: loc, form: f, cart: getCart, previous: prev } = live.current;
    try {
      const res = await fetch(`${API_URL}/admin/voice/step`, {
        method: "POST", signal,
        headers: { "Content-Type": "application/json", ...adminHeaders() },
        body: JSON.stringify({ ...said, locationId: loc, screen: s, ...(f ? { form: f } : {}), cart: getCart(), previous: prev }),
      });
      const d = await res.json().catch(() => null);
      if (!res.ok) return { problem: d?.message ?? d?.errors?.[0] ?? "Voice did not work. Tap as usual." };
      return { answer: d as StepAnswer };
    } catch (e) {
      return (e as { name?: string })?.name === "AbortError" ? null : { problem: "No answer from the server. Check the internet, then say again or tap." };
    }
  }, []);

  const send = useCallback(async (clip: Clip | { typed: string }) => {
    const stop = new AbortController();
    setWorking({ since: Date.now(), stop }); setSlow(false);
    const slowTimer = window.setTimeout(() => setSlow(true), 8000);
    const r = await ask(clip, stop.signal);
    window.clearTimeout(slowTimer);
    setWorking(null); setSlow(false);
    if (!r) return;
    if ("problem" in r) live.current.onProblem(r.problem); else live.current.onAnswer(r.answer);
  }, [ask]);

  const rec = useVoiceRecorder({ onClip: (c) => void send(c), onProblem: (w) => live.current.onProblem(w), short: screen === "inventory" });
  const phase: Phase = working ? "working" : rec.phase;

  /** The one big button: speak, stop, or cancel (no small ✕ or ■). */
  const tap = useCallback(() => {
    if (working) { working.stop.abort(); return; }
    if (rec.phase === "listening") { void rec.stop("tap"); return; }
    if (rec.phase === "idle") void rec.start();
  }, [working, rec]);
  const cancel = useCallback(() => {
    if (working) working.stop.abort();
    else if (rec.phase === "listening") void rec.stop("cancel");
  }, [working, rec]);

  return { phase, slow, level: rec.level, elapsed: rec.elapsed, micLabel: rec.micLabel, micGone: rec.micGone, tap, cancel, ask, type: (words: string) => void send({ typed: words.slice(0, 300) }) };
}

const MIC = (
  <svg className="vk-mic" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><rect x="8" y="2.5" width="8" height="12" rx="4" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3.5" /></svg>
);

export type Grey = "offline" | "limit" | "closed" | "notset" | null;

/** The Speak button (and the ? beside it). `place`: inline (search row), title (cart title row), cart (phone, above Pay), start (owner's start card). */
export function SpeakButton({ session, grey, place, label = "Speak", onHelp, practice }: {
  session: ReturnType<typeof useVoiceSession>;
  grey: Grey;
  place: "inline" | "title" | "cart" | "start" | "row";
  label?: string;
  onHelp: () => void;
  practice?: boolean;
}) {
  const { phase, slow, level, elapsed, micLabel, tap } = session;
  const usb = micLabel && micLabel !== "Built-in microphone";
  const cls = place === "inline" ? " vk-inline" : place === "title" ? " vk-inline vk-in-title" : place === "cart" ? " vk-inline vk-in-cart" : place === "start" ? " vk-start" : "";
  let state = phase === "starting" ? "listening" : phase === "listening" ? (usb ? "listening-usb" : "listening") : phase;
  if (grey && phase === "idle") state = grey;
  const greyWords: Record<NonNullable<Grey>, [string, string]> = {
    offline: ["Needs internet", "tap items as usual"], limit: ["Daily limit reached", "tap as usual"], closed: ["Open the day first", ""], notset: ["Voice not set up", "tap as usual"],
  };
  const secs = Math.min(MAX_MS, elapsed) / 1000;
  return (
    <div className={`vk vk-speak-row${cls}`}>
      <button type="button" className="vk-speak" data-state={state} data-voice-speak aria-disabled={grey && phase === "idle" ? true : undefined}
        aria-label={phase === "listening" ? "Listening. Tap to stop" : phase === "working" ? "Working. Tap to cancel, nothing changes" : grey && phase === "idle" ? greyWords[grey].join(", ") : `${label}${practice ? " (practice)" : ""}`}
        onClick={() => { if (grey && phase === "idle") return; tap(); }}>
        {phase === "idle" && !grey && <>{MIC}<span>{label}</span>{practice && place !== "inline" && <span className="vk-sub">practice</span>}</>}
        {phase === "idle" && grey && <>{MIC}<span>{greyWords[grey][0]}</span>{greyWords[grey][1] && <span className="vk-sub">{greyWords[grey][1]}</span>}</>}
        {(phase === "starting" || phase === "listening") && <>
          <span className="vk-dot" aria-hidden="true"></span><span>Listening…<span className="vk-timer"> 0:{String(Math.floor(secs)).padStart(2, "0")}</span></span>
          <span className="vk-sub">{usb ? "USB mic · " : ""}tap to stop</span>
          <span className="vk-level" aria-hidden="true"><i style={{ width: `${barWidth(level) * 100}%` }}></i></span>
        </>}
        {phase === "working" && <><span className="vk-spin" aria-hidden="true"></span><span>{slow ? "Taking long…" : "Working…"}</span><span className="vk-sub">tap to cancel</span></>}
      </button>
      <button type="button" className="vk-side-btn" aria-label="How to speak an order" onClick={onHelp}>?</button>
      <span className="vk-sr" role="status" aria-live="polite">{phase === "listening" ? "Listening. Tap to stop, or stay quiet 1.5 seconds." : phase === "working" ? "Working" : ""}</span>
    </div>
  );
}

/** PC: F7 = Speak / stop, Esc = cancel while listening or working (the screen's own Esc keys wait). */
export function useSpeakKeys(session: ReturnType<typeof useVoiceSession>, on: boolean) {
  useEffect(() => {
    if (!on) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "F7") { e.preventDefault(); session.tap(); }
      else if (e.key === "Escape" && (session.phase === "listening" || session.phase === "working")) { e.preventDefault(); e.stopPropagation(); session.cancel(); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [session, on]);
}

function Opts({ choices, value, onPick, label }: { choices: Choice[]; value: string | undefined; onPick: (id: string) => void; label: string }) {
  return (
    <div className="vk-opts" role="group" aria-label={label}>
      {choices.map((c) => (
        <button key={c.id} type="button" className="vk-opt" aria-pressed={value === c.id} onClick={() => onPick(c.id)}>
          {c.label}{c.sub && <small>{c.sub}</small>}
        </button>
      ))}
    </div>
  );
}

const pesoText = (minor: number) => `₱${(minor / 100).toLocaleString("en-PH", { minimumFractionDigits: minor % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

/** The card: rows to check, choices to tap, then the main button (never greyed: it points to what is left). */
export function VoiceCardView({ card, st, setSt, heard, place, totalMinor, practice, customers, townHere, onOk, onCancel, onSayAgain }: {
  card: VoiceCard;
  st: CardState;
  setSt: (s: CardState) => void;
  heard: string;
  /** The store, shown beside the title. */
  place: string;
  totalMinor: number | null;
  practice: boolean;
  /** For "Who is buying?": the customer list (A to Z, with town). */
  customers: { id: string; name: string | null; town: string | null }[];
  /** The store's town: a new customer starts there. */
  townHere: "Lipa" | "Bauan";
  onOk: () => void;
  onCancel: () => void;
  onSayAgain: () => void;
}) {
  const [why, setWhy] = useState<string | null>(null);
  const [allWords, setAllWords] = useState(false);
  const mainRef = useRef<HTMLButtonElement | null>(null);
  const headRef = useRef<HTMLHeadingElement | null>(null);
  useEffect(() => { headRef.current?.focus(); }, []);
  // An answer ("5 here · Bodega 50") can be read aloud by the device, when this device has that turned on.
  const [aloud, setAloud] = useState(false);
  const speaks = card.kind === "answer" && canReadAloud();
  useEffect(() => {
    if (!speaks) return;
    const on = readAloudOn();
    setAloud(on);
    if (on) sayAloud(answerWords(card.rows));
    return stopAloud;
  }, [speaks, card]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); onCancel(); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);
  const pick = (rowId: string, id: string) => { setSt({ ...st, picks: { ...st.picks, [rowId]: id } }); setWhy(null); };
  const source = (rowId: string, id: string) => { setSt({ ...st, sources: { ...st.sources, [rowId]: id } }); setWhy(null); };
  const remove = (rowId: string) => setSt({ ...st, removed: [...st.removed, rowId] });
  const go = () => {
    const left = stillToChoose(card, st);
    if (left) {
      setWhy(left.words);
      document.getElementById(`vk-row-${left.rowId}`)?.scrollIntoView({ block: "center" });
      (document.querySelector(`#vk-row-${left.rowId} button`) as HTMLButtonElement | null)?.focus();
      return;
    }
    onOk();
  };
  const c = card.customer;
  const cust = st.customer;
  const long = heard.length > 70;
  const rows = card.rows.filter((r) => !st.removed.includes(r.id));
  return (
    <div className="vk vk-overlay">
      <div className={`vk-card${rows.length > 5 ? " vk-wide" : ""}`} role="dialog" aria-modal="true" aria-labelledby="vk-title">
        <div className="vk-head">
          <h2 id="vk-title" ref={headRef} tabIndex={-1}>{card.title}</h2>
          <span className="vk-tag">{place}{practice ? " · Practice: nothing changes" : ""}</span>
        </div>
        {heard && (
          <div className={`vk-heard${long ? (allWords ? " vk-open" : " vk-clamp") : ""}`}>
            <b>Heard:</b>{long && !allWords ? <span className="vk-heard-text"> “{heard}”</span> : <> “{heard}”</>}
            {long && <button type="button" className="vk-btn vk-more" aria-expanded={allWords} onClick={() => setAllWords(!allWords)}><span className="vk-more-txt">{allWords ? "Less" : "All words"}</span></button>}
          </div>
        )}
        <div className="vk-body">
          {card.kind === "unclear" && <p className="vk-p">The words did not match a rice, a customer or a command. Say again, or tap on the screen.</p>}
          {c && (
            <div id="vk-row-customer" className={`vk-row${c.tone === "choose" && !cust ? " vk-ask" : ""}`}>
              <span className="vk-ok" aria-hidden="true">{c.tone === "choose" && !cust ? "?" : "✓"}</span>
              <div className="vk-name"><b>{cust?.kind === "keep" ? "Customer: no change" : cust?.kind === "walkin" ? "Customer: Walk-in" : cust?.kind === "id" ? `Customer: ${customers.find((x) => x.id === (cust as { id: string }).id)?.name ?? "?"}` : cust?.kind === "new" && c.kind !== "new" ? "New customer" : c.title}</b>{c.sub && !cust && <small>{c.sub}</small>}</div>
              {c.tone === "sure" && c.kind !== "new" && cust?.kind !== "keep" && <button type="button" className="vk-btn vk-x" aria-label="Keep the customer as it was" onClick={() => setSt({ ...st, customer: { kind: "keep" } })}>✕</button>}
              {cust && c.tone === "choose" && <button type="button" className="vk-btn" onClick={() => setSt({ ...st, customer: null })}>Change</button>}
              {c.kind === "ask" && !cust && (
                <div className="vk-opts">
                  {!c.noWalkIn && <button type="button" className="vk-opt" aria-pressed={false} onClick={() => { setSt({ ...st, customer: { kind: "walkin" } }); setWhy(null); }}>Walk-in<small>No name needed · store prices</small></button>}
                  <select className="vk-input" aria-label="A customer from the list" value="" onChange={(e) => { if (e.target.value) { setSt({ ...st, customer: { kind: "id", id: e.target.value } }); setWhy(null); } }}>
                    <option value="">Choose a customer…</option>
                    {customers.map((x) => <option key={x.id} value={x.id}>{x.name ?? "?"}{x.town ? ` · ${x.town}` : ""}</option>)}
                  </select>
                  <button type="button" className="vk-btn vk-blue" onClick={() => { setSt({ ...st, customer: { kind: "new", name: "", phone: "", town: townHere } }); setWhy(null); }}>+ New customer</button>
                </div>
              )}
              {c.kind === "choose" && !cust && (
                <>
                  <Opts label={c.title} choices={c.choices ?? []} value={undefined} onPick={(id) => { setSt({ ...st, customer: { kind: "id", id } }); setWhy(null); }} />
                  {c.newName && <button type="button" className="vk-btn vk-blue" onClick={() => setSt({ ...st, customer: { kind: "new", name: c.newName!, phone: c.phone ?? "", town: c.town ?? "Bauan" } })}>+ New customer “{c.newName}”</button>}
                </>
              )}
              {(c.kind === "new" || cust?.kind === "new") && (cust?.kind === "new" || !cust) && (() => {
                const v = cust?.kind === "new" ? cust : { kind: "new" as const, name: c.newName ?? "", phone: c.phone ?? "", town: c.town ?? "Bauan" };
                return (
                  <>
                    {(c.choices?.length ?? 0) > 0 && !cust && <Opts label="Close names on the list" choices={c.choices!} value={undefined} onPick={(id) => setSt({ ...st, customer: { kind: "id", id } })} />}
                    <div className="vk-grid2" style={{ flex: "1 0 100%" }}>
                      <div className="vk-field"><label htmlFor="vk-nn">Name</label><input id="vk-nn" className={`vk-input${v.name ? " vk-filled" : ""}`} autoFocus={!v.name} value={v.name} onChange={(e) => setSt({ ...st, customer: { ...v, name: e.target.value } })} /></div>
                      <div className="vk-field"><label htmlFor="vk-np">Phone (optional)</label><input id="vk-np" className="vk-input" inputMode="tel" value={v.phone} onChange={(e) => setSt({ ...st, customer: { ...v, phone: e.target.value } })} /></div>
                    </div>
                    <div className="vk-label" id="vk-town">Town</div>
                    <div className="vk-seg" role="group" aria-labelledby="vk-town">
                      {(["Bauan", "Lipa"] as const).map((t) => <button key={t} type="button" className="vk-opt" aria-pressed={v.town === t} onClick={() => setSt({ ...st, customer: { ...v, town: t } })}>{t}</button>)}
                    </div>
                  </>
                );
              })()}
            </div>
          )}
          {rows.map((r) => {
            const picked = st.picks[r.id];
            const unsure = !!r.confirm && (r.tone === "sure" || r.tone === "choose") && !st.sure.includes(r.id);
            const ask = (r.tone === "choose" && ((r.choices?.length && !picked) || (r.sources?.length && !st.sources[r.id]))) || unsure;
            const tone = r.tone === "no" ? " vk-no" : r.tone === "info" ? " vk-info" : ask ? " vk-ask" : "";
            const mark = r.tone === "no" ? "!" : r.tone === "info" ? "i" : ask ? "?" : "✓";
            const pickedName = picked ? r.choices?.find((x) => x.id === picked)?.label : null;
            return (
              <div key={r.id} id={`vk-row-${r.id}`} className={`vk-row${tone}`}>
                <span className="vk-ok" aria-hidden="true">{mark}</span>
                <div className="vk-name"><b>{pickedName ? `${pickedName}${r.qty !== null && r.op === "add" ? ` ×\u00a0${r.qty}` : ""}` : r.title}</b>{r.sub && <small>{r.sub}</small>}</div>
                {r.amountMinor !== undefined && !r.choices?.length && !card.hidePrices && <b className="vk-amt">{pesoText(r.amountMinor)}</b>}
                {r.removable && r.tone !== "info" && <button type="button" className="vk-btn vk-x" aria-label={`Remove ${r.title}`} onClick={() => remove(r.id)}>✕</button>}
                {r.choices?.length ? <Opts label={r.title} choices={r.choices} value={picked} onPick={(id) => pick(r.id, id)} /> : null}
                {r.sources?.length ? <Opts label="Where it comes from" choices={r.sources} value={st.sources[r.id]} onPick={(id) => source(r.id, id)} /> : null}
                {r.confirm && (r.tone === "sure" || r.tone === "choose") && (
                  <div className="vk-sure" role="group" aria-label="Are you sure?">
                    <p className="vk-note mb-0">{r.confirm.words}</p>
                    <button type="button" className="vk-opt" aria-pressed={!unsure} onClick={() => { setSt({ ...st, sure: unsure ? [...st.sure, r.id] : st.sure.filter((x) => x !== r.id) }); setWhy(null); }}>{!unsure && <span aria-hidden="true">✓ </span>}{r.confirm.yes}</button>
                  </div>
                )}
                {r.priceMinor !== null && r.tone === "sure" && card.screen !== "form" && (
                  <div style={{ flex: "1 0 100%" }}><ReasonButtons value={st.reasons[r.id] ?? r.reason ?? lastReason()} onChange={(v) => setSt({ ...st, reasons: { ...st.reasons, [r.id]: v } })} /></div>
                )}
              </div>
            );
          })}
        </div>
        <div className="vk-foot">
          {totalMinor !== null && (card.kind === "order" || card.kind === "changes") && <div className="vk-total">{card.kind === "order" ? "" : card.screen === "preorder" ? "Order " : "Cart "}Total {pesoText(totalMinor)}</div>}
          {why && <div className="vk-why" role="status">{why}</div>}
          <div className="vk-btns">
            {card.main !== "OK" && <button type="button" className="vk-btn" onClick={onCancel}>Cancel</button>}
            {speaks && <button type="button" className="vk-btn" aria-pressed={aloud} onClick={() => { const on = !aloud; setAloud(on); setReadAloud(on); if (on) sayAloud(answerWords(card.rows)); }}>Read aloud: {aloud ? "On" : "Off"}</button>}
            <button type="button" className="vk-btn" onClick={onSayAgain}>Say again</button>
            {card.main && <button type="button" ref={mainRef} className="vk-btn vk-main" onClick={go}>{practice && card.main !== "OK" ? `${card.main} (practice)` : card.main}</button>}
          </div>
        </div>
      </div>
    </div>
  );
}

/** After OK: "Added to the cart · Undo" floats over the list for 10 seconds, so nothing moves. */
export function UndoBar({ text, onUndo, onDone }: { text: string; onUndo: () => void; onDone: () => void }) {
  useEffect(() => { const t = window.setTimeout(onDone, 10_000); return () => window.clearTimeout(t); }, [onDone]);
  return (
    <div className="vk vk-undo vk-float vk-top" role="status">
      <span>{text}</span>
      <button type="button" className="vk-btn" onClick={onUndo}>Undo</button>
    </div>
  );
}

/** A short problem under the Speak button ("Didn't hear anything…"), gone after 6 s. */
export function VoiceProblem({ text, onDone }: { text: string; onDone: () => void }) {
  useEffect(() => { const t = window.setTimeout(onDone, 6000); return () => window.clearTimeout(t); }, [text, onDone]);
  return <div className="vk vk-undo vk-float vk-top vk-info" role="alert"><span>{text}</span><button type="button" className="vk-btn" onClick={onDone}>OK</button></div>;
}

const GUIDE: { title: string; say: string[]; note?: string }[] = [
  { title: "Start a sale: customer, how many, rice, size", say: ["Kay Aling Nena, dalawang sako Alsa at isang five kilo Samrice", "Walk-in, tatlong kilo Sinandomeng", "Bagong customer Maria Santos taga Lipa, 0917 123 4567, isang Alsa"], note: "Say the count before the size: “limang five kilong Aroma” = Aroma 5kg × 5." },
  { title: "Sizes and kilos", say: ["isang sako / kaban / bente singko = 25 kg", "dalawang lima ng Samrice = 5 kg × 2", "limang kilong 54 = 5 kg of the ₱54 rice", "₱100 na Sinandomeng"], note: "No size said: the card shows every size, you tap one." },
  { title: "Change the cart", say: ["isa pa · dalawa pa · bawas isa", "gawing tatlo yung Dinorado", "tanggalin yung Alsa", "gawing five kilo ang Samrice"] },
  { title: "Price (with the reason)", say: ["presyo 1150 · palitan ang price 1200", "gawing 1150 ang Alsa, suki kasi", "10 percent discount sa Alsa · dalawang Alsa tig-1150"] },
  { title: "Where the rice comes from", say: ["kunin sa Bahay Tindahan", "lahat galing Bodega", "kung wala dito, kahit saan"] },
  { title: "Questions", say: ["may Alsa pa ba sa Bodega?", "saan may Princess Blue?", "magkano lahat?"] },
  { title: "Other", say: ["sa Lipa tayo magbebenta (empty cart)", "check na · ibalik mo (undo) · burahin lahat"] },
];

/** What to say on Products and the stock screens (the ? beside their Speak). */
type GuideKind = "products" | "stockin" | "counthome" | "count" | "countcheck" | "move" | "resack" | "writeoff" | "inventory";
const FORM_GUIDE: Record<GuideKind, { title: string; intro: string; say: { title: string; say: string[]; note?: string }[]; tap: string }> = {
  products: {
    title: "How to change a price by voice", intro: "Say the rice and the new price or cost. A card “Is this right?” shows the change: nothing is saved until you tap OK save.",
    say: [
      { title: "Selling price", say: ["presyo ng Alsa 1200", "change price Alsa 1200 sa lahat ng tindahan", "presyo ng Alsa sa Lipa 1220"], note: "No store said: the owner changes the main price; a store's login changes its own store's price." },
      { title: "Cost (owner only)", say: ["palitan puhunan Alsa 1100", "cost ng Planters 1050"] },
      { title: "Questions", say: ["magkano ang Alsa?", "may Alsa pa ba sa Bodega?", "ano ang paubos?"] },
    ],
    tap: "New rice, names, pictures, hiding at a store, delete.",
  },
  stockin: {
    title: "How to fill Stock in by voice", intro: "Say what arrived. The app fills the form and reads it back; you still sign and tap Receive.",
    say: [
      { title: "What arrived", say: ["dumating sampung sako Alsa at limang Planters", "labing-dalawang five kilo Samrice", "dalawampung kilo Sinandomeng"] },
      { title: "Supplier or order", say: ["galing kay Mang Tino", "ito yung order sa ABC Trading, kumpleto", "yung order ng ABC, kulang ng dalawa ang Alsa"] },
      { title: "Fix it", say: ["dose pala", "dagdag tatlo sa Alsa", "tanggalin ang Mango", "ibalik mo"] },
      { title: "Without stopping", say: ["hands-free", "Alsa sampu … Planters lima … mali, siyam … tapos na"], note: "Tap Hands-free once and keep talking. It beeps for each line and reads them back at a pause." },
      { title: "Receipt", say: ["i-print ulit ang huling resibo"] },
      { title: "Cost of this delivery (owner only)", say: ["sampung Alsa, puhunan 1100"] },
    ],
    tap: "The signature and Receive, a new rice.",
  },
  counthome: {
    title: "How to start a count by voice", intro: "Say what to count. A card shows it first: the count starts when you tap Start counting.",
    say: [
      { title: "A list", say: ["bilangin lahat", "bilangin ang mga Dinorado", "yung hindi nabilang ng dalawang linggo", "bilangin ang Alsa, Planters at Deliciozo"] },
      { title: "Ready lists", say: ["ano ang dapat bilangin ngayon", "limang pinakamabenta"] },
      { title: "Already counted", say: ["Alsa walo", "Alsa walo, Planters lima"], note: "One rice opens its count with the number filled. Several start a list with the numbers filled." },
    ],
    tap: "Close the store, the signature and Save.",
  },
  count: {
    title: "How to count by voice", intro: "Say the rice and what you counted on the shelf. The count stays blind: the app's own number is never said.",
    say: [
      { title: "What you counted", say: ["bilang Planters labindalawa", "Alsa walo, Planters lima", "Sinandomeng dalawampu't isa't kalahating kilo", "wala nang Alsa"] },
      { title: "Add to it", say: ["dagdag tatlo sa Alsa", "may dalawa pa", "bawas isa"], note: "“Alsa walo” puts 8. “Dagdag tatlo” makes it 11." },
      { title: "One size at a time", say: ["sako muna", "five kilo muna"], note: "Then “Mango walo” is the sack, with no question." },
      { title: "Without stopping", say: ["hands-free", "Alsa walo … Planters lima … mali, siyam … tapos na"], note: "Tap Hands-free once and keep counting. It beeps for each line, reads them back at a pause and asks when a rice is not clear." },
      { title: "The sheet", say: ["ano pa ang hindi nabilang?", "save for now", "check the count", "print the count sheet", "cancel the count"] },
    ],
    tap: "The signature.",
  },
  countcheck: {
    title: "How to say why a count differs", intro: "Say the rice and the reason. A card shows it: it is saved when you tap OK save.",
    say: [
      { title: "Reasons", say: ["Alsa, nabenta pero hindi na-punch", "yung Planters nabasa", "Alsa natapon, Planters pinamigay", "hindi ko alam ang sa Alsa"] },
      { title: "All at once", say: ["lahat ng kulang nabenta"] },
      { title: "Counted again", say: ["Alsa, dose pala"] },
      { title: "An opened sack", say: ["oo, may binuksang sako"] },
      { title: "Ready", say: ["i-submit na ang bilang"], note: "It is read back first, then you sign." },
    ],
    tap: "The signature and Submit the count, the photo.",
  },
  move: {
    title: "How to fill Move stock by voice", intro: "Say the rice, how many and where to. The app fills the form, reads it back and asks for your yes.",
    say: [
      { title: "One move", say: ["ilipat limang sako Alsa sa Lipa", "mula Bodega, sampung Planters papuntang Bogs and Lucy"] },
      { title: "Several moves", say: ["ilipat lima Alsa at tatlong Planters sa Lipa"], note: "They are read back together. One “Yes, move” moves them all." },
      { title: "Save it", say: ["Yes, move", "Oo, ilipat"], note: "Say only those words, after the read-back. Anything else does not save." },
      { title: "Note, receipt, past moves", say: ["note: sakay ng tricycle ni Jun", "i-print ulit ang huling lipat", "mga nilipat kahapon"] },
      { title: "Fix it", say: ["dose pala", "tanggalin ang Planters", "ibalik mo"] },
    ],
    tap: "Undoing a saved move (the owner or a manager).",
  },
  resack: {
    title: "How to fill Resack by voice", intro: "Say what went in, what came out and who did it. The app reads it back; the porter still signs.",
    say: [
      { title: "In and out", say: ["resack isang sako Mango, lumabas limang five kilo", "dalawang sako Samrice naging siyam na five kilo at limang kilo na tingi"] },
      { title: "The porter", say: ["si Boy ang kargador"] },
      { title: "Check and finish", say: ["tama ba ang timbang?", "tapusin ang resack ni Jun", "cancel yung resack"] },
      { title: "Fix it", say: ["apat pala", "tanggalin ang five kilo", "ibalik mo"] },
    ],
    tap: "The porter's signature, typing why a resack is cancelled.",
  },
  writeoff: {
    title: "How to fill a write-off by voice", intro: "Say the rice, how many and why. The app reads it back; you still sign and tap Write off.",
    say: [
      { title: "What and why", say: ["isang sako Planters, nabasa", "natapon ang tatlong kilo ng Mango", "dalawang Alsa, binukbok", "isang Mango five kilo, kinain ng daga"], note: "One write-off at a time: each has its own signature." },
      { title: "Photo", say: ["kunan ng litrato", "kuha"], note: "“Kunan ng litrato” opens the camera here. “Kuha” takes the photo." },
    ],
    tap: "The signature and Write off.",
  },
  inventory: {
    title: "What you can say here", intro: "Ask about a rice, or say the work: the right screen opens already filled.",
    say: [{ title: "Questions", say: ["ilan pa ang Alsa?", "may Alsa pa ba sa Bodega?", "saan may Princess Blue?", "ano ang paubos?"], note: "Tap “Read aloud” on the answer and this tablet reads it to you." },
      { title: "Do the work from here", say: ["dumating sampung sako Alsa", "ilipat lima Alsa sa Lipa", "isang sako Planters, nabasa", "bilangin lahat"] },
      { title: "The list", say: ["ipakita ang ubos na", "5 kilo lang", "unahin ang pinakakonti", "ano ang nangyari sa Planters?"] },
    ],
    tap: "Prices and costs (Products), Adjust, a new rice, undoing a saved move, Truck arrived, closing the store: the owner or a manager does these.",
  },
};

/** On every stock screen. */
const ANYWHERE: { title: string; say: string[]; note?: string } = {
  title: "On any stock screen", say: ["buksan ang Resack", "ano ang kailangan kong gawin?", "may hindi pa ba na-upload?", "ulitin mo", "test print"],
  note: "Work for another screen opens that screen, already filled. A screen with a lock PIN still asks for it.",
};
const PRIVACY = "Your recording goes to Google to be turned into words, and the words go to Claude to be read. The app keeps the words for 30 days, never the recording. Nobody has to use voice: tapping always works.";
const NOT_BY_VOICE = "Pay, payment method, credit (utang), print, hold, cash in, expense, open sacks, open or close the day, void, refund, return.";
const PRINT_ORDER: GuideKind[] = ["products", "stockin", "move", "resack", "counthome", "count", "countcheck", "writeoff", "inventory"];

/** The whole speaking guide on paper (POS, then Products and each stock screen): only this prints. */
function GuideSheet() {
  if (typeof document === "undefined") return null;
  const block = (g: { title: string; say: string[]; note?: string }) => (
    <section key={g.title}>
      <h3>{g.title}</h3>
      {g.say.map((s) => <div key={s} className="vk-ps-say">“{s}”</div>)}
      {g.note && <p className="vk-ps-note">{g.note}</p>}
    </section>
  );
  return createPortal(
    <div className="vk-print-sheet">
      <h1>How to speak to the app</h1>
      <p>Tap Speak, wait for the beep, speak close to the microphone, then tap again or stay quiet. A card shows what was heard: nothing changes until you tap its green button. Say it in Tagalog, English or Taglish.</p>
      <h2>POS and Pre-order</h2>
      <div className="vk-ps-cols">
        {GUIDE.map(block)}
        <section><h3>Not by voice (tap these)</h3><p className="vk-ps-note">{NOT_BY_VOICE}</p></section>
      </div>
      <p>{PRIVACY}</p>
      {PRINT_ORDER.map((k) => (
        <div key={k} className="vk-ps-part">
          <h2>{FORM_GUIDE[k].title.replace(/^How to /, "").replace(/^\w/, (c) => c.toUpperCase())}</h2>
          <p>{FORM_GUIDE[k].intro}</p>
          <div className="vk-ps-cols">
            {FORM_GUIDE[k].say.map(block)}
            <section><h3>Not by voice (tap these)</h3><p className="vk-ps-note">{FORM_GUIDE[k].tap}</p></section>
          </div>
        </div>
      ))}
      <div className="vk-ps-part"><h2>{ANYWHERE.title}</h2><div className="vk-ps-cols">{block({ ...ANYWHERE, title: "Say" })}</div></div>
    </div>,
    document.body,
  );
}

/** Prints the guide sheet alone: the screen behind it is left out, and comes back when the print window closes. */
function printGuide() {
  const root = document.documentElement;
  const done = () => { root.classList.remove("vk-print"); window.removeEventListener("afterprint", done); };
  root.classList.add("vk-print");
  window.addEventListener("afterprint", done);
  window.setTimeout(done, 120_000); // a browser that never says the print is over
  window.print();
}

/** The speaking guide (the ? beside Speak). */
export function VoiceGuide({ onClose, extra, kind }: { onClose: () => void; extra?: ReactNode; kind?: GuideKind }) {
  const form = kind ? FORM_GUIDE[kind] : null;
  const head = useRef<HTMLHeadingElement | null>(null);
  useEffect(() => { head.current?.focus(); const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);
  return (
    <div className="vk vk-overlay">
      <div className="vk-card vk-wide" role="dialog" aria-modal="true" aria-labelledby="vk-guide">
        <div className="vk-head"><h2 id="vk-guide" ref={head} tabIndex={-1}>{form?.title ?? "How to speak an order"}</h2><span className="vk-tag">Tagalog, English or Taglish</span></div>
        <div className="vk-body">
          <p className="vk-p">Tap Speak, wait for the beep, speak close to the microphone, then tap again or stay quiet. {form?.intro ?? "A card shows what was heard: nothing changes until you tap its green button."}</p>
          {(form ? (kind === "products" ? form.say : [...form.say, ANYWHERE]) : GUIDE).map((g) => (
            <section key={g.title} className="vk-guide-sec">
              <h3>{g.title}</h3>
              {g.say.map((s) => <div key={s} className="vk-say">“{s}”</div>)}
              {g.note && <p className="vk-note">{g.note}</p>}
            </section>
          ))}
          <section className="vk-guide-sec">
            <h3>Not by voice (tap these)</h3>
            <p className="vk-note">{form?.tap ?? NOT_BY_VOICE}</p>
          </section>
          <p className="vk-note">{PRIVACY}</p>
          {extra}
        </div>
        <div className="vk-foot"><div className="vk-btns">
          <button type="button" className="vk-btn" onClick={printGuide}>Print the guide</button>
          <button type="button" className="vk-btn vk-main" onClick={onClose}>OK</button>
        </div></div>
      </div>
      <GuideSheet />
    </div>
  );
}
