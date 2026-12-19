"use client";

// Voice ordering on a selling screen (POS, Pre-order), 2026-12-19: Speak → card → OK, with Undo.
// The screen gives what is on it (getCtx) and how to put a plan in its cart (apply); everything else is here, so POS
// and Pre-order work the same way. Nothing changes until the seller taps the card's green button.

import { useCallback, useRef, useState, type ReactNode } from "react";
import { API_URL } from "../../config";
import { adminHeaders } from "../../lib/admin";
import { useOffline } from "../../lib/offlineCache";
import { buildCard, cardTotal, emptyState, planOf, type CardContext, type CardState, type VoiceCard, type VoicePlan } from "../../lib/voice-card";
import { SpeakButton, UndoBar, useSpeakKeys, useVoiceSession, useVoiceStatus, VoiceCardView, VoiceGuide, VoiceProblem, type Grey, type StepCart } from "./VoiceSpeak";

let keySeq = 0;
/** A key for a new cart line (kept on the line so a follow-up can name it). */
export const newLineKey = () => `v${Date.now().toString(36)}${(++keySeq).toString(36)}`;

export interface VoiceOrderOptions<Snap> {
  screen: "pos" | "preorder";
  locationId: string;
  /** The store's name, shown on the card. */
  placeName: string;
  /** Speak is not offered at all (not on for this store or this login, or no store yet). */
  hidden?: boolean;
  /** Grey for a reason of the screen (the day is not open). */
  closed?: boolean;
  /** What is on the screen now. */
  getCtx: () => CardContext;
  /** The customer as the cart has it, for the server. */
  getCustomer: () => { customerId: string | null; newCustomerName: string | null };
  /** OK on the card: put the plan in the cart. Returns the Undo words, or null when nothing changed. */
  apply: (plan: VoicePlan) => Promise<string | null>;
  /** Before a change: what Undo puts back. */
  snapshot: () => Snap;
  restore: (s: Snap) => void;
  /** PC keys (F7, Esc) on. */
  keys?: boolean;
  /** Customers for the owner's "Who is buying?" on the card. */
  customers: { id: string; name: string | null; town: string | null }[];
}

export function useVoiceOrder<Snap>(o: VoiceOrderOptions<Snap>) {
  const [status, patchStatus] = useVoiceStatus(o.hidden ? "" : o.locationId, o.screen);
  const offline = useOffline();
  const [open, setOpen] = useState<{ card: VoiceCard; st: CardState; heard: string; id: string; ctx: CardContext } | null>(null);
  const [previous, setPrevious] = useState("");
  const focus = useRef<string | null>(null);
  const [undo, setUndo] = useState<{ text: string; snap: Snap } | null>(null);
  const lastSnap = useRef<Snap | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [guide, setGuide] = useState(false);
  const opts = useRef(o);
  opts.current = o;

  const tellServer = (id: string, body: unknown) => {
    void fetch(`${API_URL}/admin/voice/step/${encodeURIComponent(id)}/kept`, { method: "POST", headers: { "Content-Type": "application/json", ...adminHeaders() }, body: JSON.stringify(body) }).catch(() => undefined);
  };

  const session = useVoiceSession({
    screen: o.screen,
    locationId: o.locationId,
    previous,
    cart: (): StepCart => {
      const ctx = opts.current.getCtx();
      const who = opts.current.getCustomer();
      const keys = new Set(ctx.lines.map((l) => l.key));
      return {
        ...who,
        focusKey: focus.current && keys.has(focus.current) ? focus.current : null,
        lines: ctx.lines.map((l) => ({ key: l.key, productId: l.productId, qty: Number(l.value) || 0, sourceLocationId: l.sourceLocationId })),
      };
    },
    onProblem: (w) => setProblem(w),
    onAnswer: (a) => {
      patchStatus({ usedToday: a.usedToday, dailyLimit: a.dailyLimit });
      if (!a.answer) { setProblem(a.error ?? "Could not read it. Say again, or tap."); return; }
      if (a.answer.intent === "cancel") { tellServer(a.id, { kept: { outcome: "cancel" } }); return; }
      const ctx = opts.current.getCtx();
      setUndo(null);
      setOpen({ card: buildCard(a.answer, ctx), st: emptyState(), heard: a.heard ?? "", id: a.id, ctx });
    },
  });
  useSpeakKeys(session, !!o.keys && !open && !guide && !!status?.canUse);

  const close = useCallback((outcome: "cancel") => {
    if (open) tellServer(open.id, { kept: { outcome } });
    setOpen(null);
    window.setTimeout(() => (document.querySelector("[data-voice-speak]") as HTMLButtonElement | null)?.focus(), 0);
  }, [open]);

  const ok = async () => {
    if (!open) return;
    const plan = planOf(open.card, open.st, opts.current.getCtx(), newLineKey);
    tellServer(open.id, { kept: plan.kept, learned: plan.learned });
    setOpen(null);
    if (status?.practice) { setProblem("Practice: nothing changed. Turn practice off in Settings › Voice ordering."); return; }
    if (plan.undo) {
      if (lastSnap.current) { opts.current.restore(lastSnap.current); lastSnap.current = null; setPrevious(`${open.heard} → undo`); }
      else setProblem("Nothing to undo.");
      return;
    }
    const snap = opts.current.snapshot();
    const text = await opts.current.apply(plan);
    if (text) {
      lastSnap.current = snap;
      setUndo({ text, snap });
      focus.current = plan.focusKey;
    }
    setPrevious(`${open.heard} → ${plan.summary || "nothing"}`.slice(0, 400));
  };

  const grey: Grey = offline ? "offline" : o.closed ? "closed" : status && !status.ready ? "notset" : status && status.usedToday >= status.dailyLimit ? "limit" : null;
  const can = !o.hidden && !!status?.canUse;

  const speak = (place: "inline" | "title" | "cart" | "start" | "row", label = "Speak"): ReactNode => (can
    ? <SpeakButton session={session} grey={grey} place={place} label={label} onHelp={() => setGuide(true)} practice={status?.practice} />
    : null);

  const overlays = (
    <>
      {open && (
        <VoiceCardView card={open.card} st={open.st} setSt={(st) => setOpen({ ...open, st })} heard={open.heard} place={o.placeName}
          totalMinor={open.card.kind === "order" || open.card.kind === "changes" ? cardTotal(open.card, open.st, open.ctx) : null}
          practice={!!status?.practice} customers={o.customers} townHere={open.ctx.townHere}
          onOk={() => void ok()} onCancel={() => close("cancel")}
          onSayAgain={() => { close("cancel"); window.setTimeout(() => session.tap(), 50); }} />
      )}
      {guide && <VoiceGuide onClose={() => setGuide(false)} />}
    </>
  );
  // Floats over the bottom of the price list (the screen gives it a positioned box).
  const floating = undo
    ? <UndoBar text={undo.text} onUndo={() => { opts.current.restore(undo.snap); lastSnap.current = null; setUndo(null); setPrevious((p) => `${p} → undone`); }} onDone={() => setUndo(null)} />
    : problem ? <VoiceProblem text={problem} onDone={() => setProblem(null)} /> : null;

  return { can, speak, overlays, floating, cardOpen: !!open, phase: session.phase, noteFocus: (key: string | null) => { focus.current = key; } };
}
