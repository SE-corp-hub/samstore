"use client";

// Voice on Products and the stock screens (Stock in, Count, Move stock), 2026-12-19.
// Speak → card → OK. On Products OK saves the price or cost (the screen's own save, same rights as tapping).
// On the stock screens the voice only FILLS the form: when nothing needs a choice it fills at once with Undo;
// the screen's own button (signature, check, Move now) still does the saving.

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { API_URL } from "../../config";
import { adminHeaders } from "../../lib/admin";
import { cachedGet, useOffline } from "../../lib/offlineCache";
import type { VLoc } from "../../lib/voice-card";
import { emptyState, type CardState, type VoiceCard } from "../../lib/voice-card";
import { fillsAtOnce, formCard, formPlan, type FItem, type FormContext, type FormKind, type FormPlan } from "../../lib/voice-form";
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
}

export function useVoiceForm<Snap>(o: VoiceFormOptions<Snap>) {
  const screen = o.kind === "products" ? "products" : "inventory";
  const [status, patchStatus] = useVoiceStatus(o.hidden ? "" : o.locationId, screen);
  const offline = useOffline();
  const [open, setOpen] = useState<{ card: VoiceCard; st: CardState; heard: string; id: string } | null>(null);
  const [previous, setPrevious] = useState("");
  const [undo, setUndo] = useState<{ text: string; snap: Snap | null } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [guide, setGuide] = useState(false);
  const opts = useRef(o);
  opts.current = o;

  const tellServer = (id: string, body: unknown) => {
    void fetch(`${API_URL}/admin/voice/step/${encodeURIComponent(id)}/kept`, { method: "POST", headers: { "Content-Type": "application/json", ...adminHeaders() }, body: JSON.stringify(body) }).catch(() => undefined);
  };

  const run = async (card: VoiceCard, st: CardState, heard: string, id: string) => {
    const plan = formPlan(card, st);
    tellServer(id, { kept: plan.kept, learned: plan.learned });
    if (status?.practice) { setProblem("Practice: nothing changed. Turn practice off in Settings › Voice ordering."); return; }
    const snap = opts.current.snapshot ? opts.current.snapshot() : null;
    const text = await opts.current.apply(plan);
    if (text) setUndo({ text, snap });
    setPrevious(`${heard} → ${plan.summary || "nothing"}`.slice(0, 400));
  };

  const session = useVoiceSession({
    screen, locationId: o.locationId, previous,
    cart: () => null,
    onProblem: (w) => setProblem(w),
    onAnswer: (a) => {
      patchStatus({ usedToday: a.usedToday, dailyLimit: a.dailyLimit });
      if (!a.answer) { setProblem(a.error ?? "Could not read it. Say again, or tap."); return; }
      if (a.answer.intent === "cancel") { tellServer(a.id, { kept: { outcome: "cancel" } }); return; }
      const card = formCard(a.answer, opts.current.getCtx());
      setUndo(null);
      // A stock form with nothing to choose fills at once (Undo on the bar); everything else shows the card.
      if (opts.current.kind !== "products" && fillsAtOnce(card)) { void run(card, emptyState(), a.heard ?? "", a.id); return; }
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
    ? <SpeakButton session={session} grey={grey} place={place} label={label} onHelp={() => setGuide(true)} practice={status?.practice} />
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
      ? <UndoBar text={undo.text} onUndo={() => { o.restore!(undo.snap as Snap); setUndo(null); setPrevious((p) => `${p} → undone`); }} onDone={() => setUndo(null)} />
      : <VoiceProblem text={undo.text} onDone={() => setUndo(null)} />)
    : problem ? <VoiceProblem text={problem} onDone={() => setProblem(null)} /> : null;

  return { can, speak, overlays, floating, cardOpen: !!open, phase: session.phase };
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
