"use client";

// Voice on Products and the stock screens (Stock in, Count, Move stock), 2026-12-19.
// Speak → card → OK. On Products OK saves the price or cost (the screen's own save, same rights as tapping).
// On the stock screens the voice only FILLS the form: when nothing needs a choice it fills at once with Undo;
// the screen's own button (signature, check, Move now) still does the saving.
// 2026-12-25: every stock form. The server is told which form it is and what is on it, "sako muna" is held here, and
// lines said are kept on the tablet until they are saved (lib/voice-draft.ts).

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { API_URL } from "../../config";
import { adminHeaders } from "../../lib/admin";
import { cachedGet, useOffline } from "../../lib/offlineCache";
import type { VLoc } from "../../lib/voice-card";
import { emptyState, type CardState, type VoiceCard } from "../../lib/voice-card";
import { fillsAtOnce, formCard, formPlan, type FItem, type FormContext, type FormKind, type FormPlan, type SizeFirst } from "../../lib/voice-form";
import { dropDraft, readDraft, saveDraft } from "../../lib/voice-draft";
import { SpeakButton, UndoBar, useSpeakKeys, useVoiceSession, useVoiceStatus, VoiceCardView, VoiceGuide, VoiceProblem, type Grey } from "./VoiceSpeak";

export interface VoiceFormOptions<Snap> {
  kind: FormKind;
  /** The store the screen is for (Products: the manager's store, else the main store). */
  locationId: string;
  placeName: string;
  /** Speak is not offered at all. */
  hidden?: boolean;
  keys?: boolean;
  getCtx: () => FormContext;
  /** OK: save (Products) or fill the form. Returns the words for the bar ("Filled: …"), or null. */
  apply: (plan: FormPlan) => Promise<string | null>;
  /** Stock forms: what Undo puts back. */
  snapshot?: () => Snap;
  restore?: (s: Snap) => void;
  /** Stock forms: what is on the form, for "dose pala" and "dagdag dalawa". Resack keys start with "in" or "out". */
  lines?: () => { key: string; productId: string; qty: number }[];
  /** Keep what was said on this tablet until it is saved: the name to keep it under ("" = not ready yet). */
  keepAs?: string;
  /** Lines put back on a form that has something already (a count sheet others also fill in). */
  merge?: (now: Snap, kept: Snap) => Snap;
  /** Nothing on the form: nothing to keep. */
  isEmpty?: (s: Snap) => boolean;
}

const timeText = (at: number) => new Date(at).toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit" });

export function useVoiceForm<Snap>(o: VoiceFormOptions<Snap>) {
  const screen = o.kind === "products" ? "products" : "inventory";
  const [status, patchStatus] = useVoiceStatus(o.hidden ? "" : o.locationId, screen);
  const offline = useOffline();
  const [open, setOpen] = useState<{ card: VoiceCard; st: CardState; heard: string; id: string } | null>(null);
  const [previous, setPrevious] = useState("");
  const [undo, setUndo] = useState<{ text: string; snap: Snap | null } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [guide, setGuide] = useState(false);
  const [sizeFirst, setSizeFirst] = useState<SizeFirst | null>(null);
  const opts = useRef(o);
  opts.current = o;
  /** The rice last filled by voice, and the form before it ("ibalik mo" also works after the bar is gone). */
  const last = useRef<{ productId: string | null; before: { snap: Snap } | null }>({ productId: null, before: null });

  // Lines said, kept on the tablet: written on every change once something was said, put back when the form opens again.
  const keepAs = o.keepAs ?? "";
  const keeping = useRef(false);
  const wasOn = useRef("");
  const keptOn = useRef("");
  const [back, setBack] = useState<{ at: number; empty: Snap } | null>(null);
  useEffect(() => {
    keeping.current = false;
    setBack(null);
    last.current = { productId: null, before: null };
    const { snapshot, restore, isEmpty, merge } = opts.current;
    if (!keepAs || !snapshot || !restore) return;
    const kept = readDraft<Snap>(keepAs);
    if (!kept || isEmpty?.(kept.form)) return;
    const empty = snapshot();
    wasOn.current = JSON.stringify(empty); // this render still shows the empty form: not a change to keep
    const form = merge ? merge(empty, kept.form) : kept.form;
    keptOn.current = JSON.stringify(form);
    restore(form);
    keeping.current = true;
    setBack({ at: kept.at, empty });
  }, [keepAs]);
  const nowOn = keepAs && o.snapshot ? JSON.stringify(o.snapshot()) : "";
  useEffect(() => {
    if (!keepAs || !keeping.current || nowOn === wasOn.current) return;
    wasOn.current = nowOn;
    if (nowOn === keptOn.current) return; // just put back: its age stays
    keptOn.current = "";
    const s = JSON.parse(nowOn) as Snap;
    if (opts.current.isEmpty?.(s)) { dropDraft(keepAs); setBack(null); } else saveDraft(keepAs, s);
  }, [keepAs, nowOn]);
  /** Saved (or thrown away): nothing said before belongs to the next form. `more` = said lines are still waiting. */
  const saved = useCallback((more = false) => {
    if (keepAs && !more) dropDraft(keepAs);
    keeping.current = more; wasOn.current = "";
    last.current = { productId: null, before: null };
    setBack(null); setUndo(null); setPrevious("");
  }, [keepAs]);

  const tellServer = (id: string, body: unknown) => {
    void fetch(`${API_URL}/admin/voice/step/${encodeURIComponent(id)}/kept`, { method: "POST", headers: { "Content-Type": "application/json", ...adminHeaders() }, body: JSON.stringify(body) }).catch(() => undefined);
  };

  const run = async (card: VoiceCard, st: CardState, heard: string, id: string) => {
    const plan = formPlan(card, st);
    tellServer(id, { kept: plan.kept, learned: plan.learned });
    if (plan.undo) { undoLast(); return; }
    if (status?.practice) { setProblem("Practice: nothing changed. Turn practice off in Settings › Voice ordering."); return; }
    const snap = opts.current.snapshot ? opts.current.snapshot() : null;
    if (opts.current.keepAs) keeping.current = true;
    const text = await opts.current.apply(plan);
    if (text) { setUndo({ text, snap }); setBack(null); }
    const filled = [...plan.fills, ...plan.moves, ...plan.ins, ...plan.outs, ...(plan.writeOff ? [plan.writeOff] : [])].pop();
    last.current = { productId: filled?.productId ?? last.current.productId, before: snap !== null ? { snap } : null };
    setPrevious(`${heard} → ${plan.summary || "nothing"}`.slice(0, 400));
  };

  const undoLast = () => {
    const b = last.current.before;
    if (!b || !opts.current.restore) { setProblem("Nothing to undo."); return; }
    opts.current.restore(b.snap);
    last.current = { productId: null, before: null };
    setUndo(null); setPrevious((p) => (p ? `${p} → undone` : p)); setProblem("Undone.");
  };

  const session = useVoiceSession({
    screen, locationId: o.locationId, previous,
    form: o.kind === "products" ? undefined : o.kind === "inventory" ? "home" : o.kind,
    cart: () => {
      const lines = opts.current.lines?.();
      if (!lines) return null;
      return {
        customerId: null, focusKey: lines.find((l) => l.productId === last.current.productId)?.key ?? null,
        lines: lines.filter((l) => l.productId).map((l) => ({ ...l, qty: Number.isFinite(l.qty) ? l.qty : 0, sourceLocationId: null })),
      };
    },
    onProblem: (w) => setProblem(w),
    onAnswer: (a) => {
      patchStatus({ usedToday: a.usedToday, dailyLimit: a.dailyLimit });
      if (!a.answer) { setProblem(a.error ?? "Could not read it. Say again, or tap."); return; }
      if (a.answer.intent === "cancel") { tellServer(a.id, { kept: { outcome: "cancel" } }); return; }
      // "Sako muna": held from here on, for this sentence too.
      const first = a.answer.stock?.sizeFirst ?? null;
      if (first) setSizeFirst(first);
      if (first && !a.answer.actions.length && !a.answer.notAllowed) { tellServer(a.id, { kept: { outcome: "ok", rows: [] } }); setProblem(first === "sack" ? "Sacks first: no size said means the sack." : "Packs first: no size said means the pack."); return; }
      const card = formCard(a.answer, { ...opts.current.getCtx(), sizeFirst: first ?? sizeFirst });
      setUndo(null);
      // A stock form with nothing to choose fills at once (Undo on the bar); everything else shows the card.
      if (fillsAtOnce(card, opts.current.kind)) { void run(card, emptyState(), a.heard ?? "", a.id); return; }
      setOpen({ card, st: emptyState(), heard: a.heard ?? "", id: a.id });
    },
  });
  useSpeakKeys(session, !!o.keys && !open && !guide && !!status?.canUse);

  const close = useCallback(() => {
    if (open) tellServer(open.id, { kept: { outcome: "cancel" } });
    setOpen(null);
    window.setTimeout(() => (document.querySelector("[data-voice-speak]") as HTMLButtonElement | null)?.focus(), 0);
  }, [open]);

  const grey: Grey = offline ? "offline" : status && !status.ready ? "notset" : status && status.usedToday >= status.dailyLimit ? "limit" : null;
  const can = !o.hidden && !!status?.canUse;
  const speak = (place: "inline" | "title" | "cart" | "start" | "row", label = "Speak"): ReactNode => (can
    ? <>
      <SpeakButton session={session} grey={grey} place={place} label={label} onHelp={() => setGuide(true)} practice={status?.practice} />
      {sizeFirst && <button type="button" className="vk-size-first" onClick={() => setSizeFirst(null)} aria-label={`${sizeFirst === "sack" ? "Sacks" : "Packs"} first. Tap to turn off`}>{sizeFirst === "sack" ? "Sacks first" : "Packs first"} <span aria-hidden="true">✕</span></button>}
    </>
    : null);

  const overlays = (
    <>
      {open && (
        <VoiceCardView card={open.card} st={open.st} setSt={(st) => setOpen({ ...open, st })} heard={open.heard} place={o.placeName}
          totalMinor={null} practice={!!status?.practice} customers={[]} townHere="Bauan"
          onOk={() => { const { card, st, heard, id } = open; setOpen(null); void run(card, st, heard, id); }} onCancel={close}
          onSayAgain={() => { close(); window.setTimeout(() => session.tap(), 50); }} />
      )}
      {guide && <VoiceGuide kind={o.kind} onClose={() => setGuide(false)} />}
    </>
  );
  const floating = undo
    ? (undo.snap !== null && o.restore
      ? <UndoBar text={undo.text} onUndo={() => { o.restore!(undo.snap as Snap); last.current = { productId: null, before: null }; setUndo(null); setPrevious((p) => `${p} → undone`); }} onDone={() => setUndo(null)} />
      : <VoiceProblem text={undo.text} onDone={() => setUndo(null)} />)
    : problem ? <VoiceProblem text={problem} onDone={() => setProblem(null)} /> : null;

  /** "Your spoken lines are still here", when the form was left before saving. */
  const kept = back ? (
    <div className="alert alert-info d-flex flex-wrap align-items-center gap-2 py-2" role="status">
      <span className="me-auto">Your lines from {timeText(back.at)} are still here. They are not saved yet.</span>
      <button type="button" className="btn btn-outline-secondary vk-tall" onClick={() => { o.restore?.(back.empty); saved(); }}>Clear them</button>
      <button type="button" className="btn btn-outline-primary vk-tall" onClick={() => setBack(null)}>OK</button>
    </div>
  ) : null;

  return { can, speak, overlays, floating, kept, saved, cardOpen: !!open, phase: session.phase };
}

/**
 * Speak on a screen that only shows stock (Inventory, the Inventory manager's Home), 2026-12-21: "ilan pa ang Alsa?",
 * "saan may Princess Blue?", "ano ang paubos?". The answer is a blue card; nothing is saved. Stock in, counts,
 * moves and prices said here are pointed to their own screens.
 */
export function useStockQuestions(o: { locationId: string; placeName: string; here: string; hidden?: boolean; keys?: boolean; locations: VLoc[]; items: () => FItem[] }) {
  const live = useRef(o);
  live.current = o;
  return useVoiceForm<null>({
    kind: "inventory", locationId: o.locationId, placeName: o.placeName, hidden: o.hidden, keys: o.keys,
    getCtx: () => ({ kind: "inventory", here: live.current.here, locations: live.current.locations, items: live.current.items() }),
    apply: async () => null,
  });
}

/**
 * What the voice card needs besides the screen's own list: the places, every rice's stock per place (a store
 * login gets its own store only, as on Inventory) and, for the owner on Products, each store's own prices.
 * Loaded once Speak is on screen, again after a save.
 */
export function useVoiceData(on: boolean, storePrices = false) {
  const [locations, setLocations] = useState<VLoc[]>([]);
  const [stock, setStock] = useState<Map<string, Record<string, number>>>(new Map());
  const [own, setOwn] = useState<Map<string, Record<string, number>>>(new Map());
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!on) return;
    let live = true;
    void (async () => {
      const [w, inv] = await Promise.all([
        cachedGet<{ warehouses?: { id: string; name: string; code?: string | null; type?: string; isActive?: boolean }[] }>("/admin/warehouses"),
        cachedGet<{ items?: { id: string; stockLevels?: { warehouseId: string | null; quantityOnHand: number; quantityReserved: number }[] }[] }>("/admin/inventory"),
      ]);
      if (!live) return;
      const places = (w?.warehouses ?? []).filter((l) => l.isActive !== false && l.type !== "BUFFER").map((l) => ({ id: l.id, name: l.name, code: l.code ?? null, type: l.type ?? "STORE" }));
      setLocations(places);
      setStock(new Map((inv?.items ?? []).map((i) => [i.id, Object.fromEntries((i.stockLevels ?? []).filter((l) => l.warehouseId).map((l) => [l.warehouseId!, Math.max(0, l.quantityOnHand - l.quantityReserved)]))])));
      if (!storePrices) return;
      const lists = await Promise.all(places.filter((l) => l.type === "STORE").map(async (l) => {
        const d = await fetch(`${API_URL}/admin/warehouses/${encodeURIComponent(l.id)}/prices`, { headers: adminHeaders() }).then((r) => (r.ok ? r.json() : null)).catch(() => null) as { prices?: { productId: string; locationPriceMinor: number | null }[] } | null;
        return [l.id, d?.prices ?? []] as const;
      }));
      if (!live) return;
      const m = new Map<string, Record<string, number>>();
      for (const [loc, rows] of lists) for (const r of rows) if (typeof r.locationPriceMinor === "number") m.set(r.productId, { ...(m.get(r.productId) ?? {}), [loc]: r.locationPriceMinor });
      setOwn(m);
    })().catch(() => undefined);
    return () => { live = false; };
  }, [on, storePrices, tick]);
  return { locations, stock, storePrices: own, reload: () => setTick((t) => t + 1) };
}
