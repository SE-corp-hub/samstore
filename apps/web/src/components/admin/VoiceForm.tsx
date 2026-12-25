"use client";

// Voice on Products and the stock screens (Stock in, Count, Move stock), 2026-12-19.
// Speak → card → OK. On Products OK saves the price or cost (the screen's own save, same rights as tapping).
// On the stock screens the voice only FILLS the form: when nothing needs a choice it fills at once with Undo;
// the screen's own button (signature, check, Move now) still does the saving.
// 2026-12-25: every stock form. The server is told which form it is and what is on it, "sako muna" is held here, and
// lines said are kept on the tablet until they are saved (lib/voice-draft.ts).
// 2026-12-25: said from any stock screen (what belongs to another screen opens it, already filled), commands ("buksan
// ang Resack", "test print"), saving by a spoken "Yes, move" (VoiceYes.tsx) and Hands-free (lib/use-hands-free.ts).

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { API_URL } from "../../config";
import { adminHeaders } from "../../lib/admin";
import { cachedGet, useOffline } from "../../lib/offlineCache";
import type { VLoc } from "../../lib/voice-card";
import { emptyState, type CardState, type VoiceCard } from "../../lib/voice-card";
import { fillsAtOnce, formCard, formPlan, type FItem, type FormContext, type FormKind, type FormPlan, type SizeFirst } from "../../lib/voice-form";
import { dropDraft, readDraft, saveDraft } from "../../lib/voice-draft";
import { askConfirm } from "../../lib/ask";
import { failedSteps, heldSteps, queuedSteps } from "../../lib/offlineQueue";
import { printSlip, registeredStoreName } from "../../lib/slip-print";
import { loadWaiting } from "../../lib/stock-waiting";
import { handOver, isPlace, peekHand, PLACE_NAME, placeOf, placeOfKind, takeHand, VOICE_GO, type VoicePlace } from "../../lib/voice-hand";
import { readBack, sayAndWait, type SaveStep } from "../../lib/voice-yes";
import { useHandsFree, type HandsAsk, type HandsResult } from "../../lib/use-hands-free";
import type { CardRow, Choice, StockCommand } from "../../lib/voice-card";
import { hearWords, VoiceYesCard } from "./VoiceYes";
import { SpeakButton, UndoBar, useSpeakKeys, useVoiceSession, useVoiceStatus, VoiceCardView, VoiceGuide, VoiceProblem, type Grey, type StepAnswer } from "./VoiceSpeak";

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
  /** Where this screen is, when its kind does not say (Home and To finish are "inventory" too). */
  at?: VoicePlace;
  /** What this screen does with a command: true = done, words = shown on the bar, false = not here. */
  command?: (c: StockCommand, tools: VoiceTools) => boolean | string | Promise<boolean | string>;
  /** "Ano ang nangyari sa Planters?" on the screen that has the history. */
  history?: (productId: string) => void;
  /** What a spoken yes would save now; words = why it cannot be saved yet; null = nothing on the form. */
  save?: () => SaveStep | string | null;
  /** Read back by itself once the form is complete (Stock in, Move, Resack, Write-off). */
  autoSave?: boolean;
  /** Something the form still loads that an answer from another screen needs. */
  settled?: () => boolean;
  /** An answer for another store than the one shown (owner logins). */
  pickPlace?: (locationId: string) => void;
  /** Offer Hands-free here (Count and Stock in). */
  handsFree?: boolean;
}

export interface VoiceTools {
  /** One of several ("Tapusin ang resack ni Jun" when Jun has two): the id tapped, or null. */
  pickOne: (title: string, choices: Choice[]) => Promise<string | null>;
  /** Read something back and wait for the yes. */
  confirm: (step: SaveStep) => void;
  /** False = "Yes, cancel" cannot be spoken here (saving by voice is off): use the screen's own question. */
  canSay: boolean;
  /** The porter said in the sentence ("ang resack ni Jun"). */
  porterId: string | null;
  /** A blue card of answers. */
  tell: (title: string, rows: { title: string; sub?: string }[]) => void;
}

/** A blue card made by the app itself (no rice line). */
const cardRow = (title: string, sub: string | undefined, i: number, over: Partial<CardRow> = {}): CardRow => ({
  id: `a${i}`, tone: "info", op: "ask_stock", title, sub, productId: null, lineKey: null, qty: null, pesoAmount: null, priceMinor: null, reason: null, sourceId: null, saidSource: null, heard: "", removable: false, ...over,
});
const answerCard = (title: string, rows: { title: string; sub?: string }[]): VoiceCard => ({ kind: "answer", title, main: "OK", customer: null, rows: rows.map((r, i) => cardRow(r.title, r.sub, i)), ignored: [], screen: "form" });
/** Lets React put the last fill on the form before it is read again. */
const settle = () => new Promise<void>((done) => window.setTimeout(done, 60));
const TAP_NAME: Partial<Record<FormKind, string>> = { move: "Move now", stockin: "Receive", resack: "Next", writeoff: "Write off", count: "Check the count", countcheck: "Submit the count" };

const timeText = (at: number) => new Date(at).toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit" });

export function useVoiceForm<Snap>(o: VoiceFormOptions<Snap>) {
  const screen = o.kind === "products" ? "products" : "inventory";
  const [status, patchStatus] = useVoiceStatus(o.hidden ? "" : o.locationId, screen);
  const offline = useOffline();
  const [open, setOpen] = useState<{ card: VoiceCard; st: CardState; heard: string; id: string; save?: boolean } | null>(null);
  const [previous, setPrevious] = useState("");
  const [undo, setUndo] = useState<{ text: string; snap: Snap | null } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [guide, setGuide] = useState(false);
  const [sizeFirst, setSizeFirst] = useState<SizeFirst | null>(null);
  const [step, setStep] = useState<SaveStep | null>(null);
  const [choose, setChoose] = useState<{ card: VoiceCard; st: CardState; done: (id: string | null) => void } | null>(null);
  const at: VoicePlace | null = o.at ?? placeOfKind(o.kind);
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

  /** Fill (or save, on Products). True when something was put on the form. `quiet` = Hands-free shows its own words. */
  const run = async (card: VoiceCard, st: CardState, heard: string, id: string, quiet = false): Promise<boolean> => {
    const plan = formPlan(card, st);
    tellServer(id, { kept: plan.kept, learned: plan.learned });
    if (plan.undo) { undoLast(); return false; }
    if (status?.practice) { if (!quiet) setProblem("Practice: nothing changed. Turn practice off in Settings › Voice ordering."); return false; }
    const snap = opts.current.snapshot ? opts.current.snapshot() : null;
    if (opts.current.keepAs) keeping.current = true;
    const text = await opts.current.apply(plan);
    if (text) { if (!quiet) setUndo({ text, snap }); setBack(null); }
    const filled = [...plan.fills, ...plan.moves, ...plan.ins, ...plan.outs, ...(plan.writeOff ? [plan.writeOff] : [])].pop();
    last.current = { productId: filled?.productId ?? last.current.productId, before: snap !== null ? { snap } : null };
    setPrevious(`${heard} → ${plan.summary || "nothing"}`.slice(0, 400));
    return true;
  };

  // ───── saving by a spoken yes ─────
  const saveMode = status?.save ?? "off";
  /** The read-back card for what is on the form now. `asked` = "i-save mo na" was said, so say why when it cannot. */
  const openSave = async (asked: boolean) => {
    await settle();
    const s = opts.current.save?.() ?? null;
    if (!s) { if (asked) setProblem("Nothing to save here yet."); return; }
    if (typeof s === "string") { if (asked) setProblem(s); return; }
    if (saveMode === "off") { if (asked) setProblem(`Saving by voice is off. Tap ${s.sign ?? TAP_NAME[opts.current.kind] ?? "the green button"}.`); return; }
    setUndo(null); setProblem(null);
    setStep(s);
  };
  const answerYes = async (byVoice: boolean) => {
    const s = step;
    if (!s) return;
    if (saveMode !== "on" && !s.sign) { setStep(null); setProblem(`Practice: your yes was ${byVoice ? "heard" : "tapped"}, and nothing was saved. ${s.action === "cancel" ? "Tap Cancel on it to do it." : `Tap ${TAP_NAME[opts.current.kind] ?? "the green button"} to save it.`}`); return; }
    const words = await s.run(byVoice);
    setStep(null);
    if (words) setProblem(words);
  };

  // ───── commands ─────
  const pickOne = (title: string, choices: Choice[]) => new Promise<string | null>((done) => {
    if (choices.length < 2) { done(choices[0]?.id ?? null); return; }
    setChoose({ card: { kind: "changes", title, main: "OK", customer: null, rows: [cardRow("Choose one", undefined, 0, { tone: "choose", choices })], ignored: [], screen: "form" }, st: emptyState(), done });
  });
  const tell = (title: string, rows: { title: string; sub?: string }[]) => setOpen({ card: answerCard(title, rows), st: emptyState(), heard: "", id: "" });
  const tools = (porterId: string | null): VoiceTools => ({ pickOne, confirm: setStep, canSay: saveMode !== "off", porterId, tell });

  const testPrint = () => printSlip({ storeName: registeredStoreName() ?? "SAM STORE", title: "TEST SLIP", reference: "TEST-0001", when: new Date().toLocaleString("en-PH"), rows: [{ name: "Sinandomeng 25 kg", qty: "2 sacks" }], footer: "Printer works." });

  const command = async (c: StockCommand, porterId: string | null = null): Promise<void> => {
    const own = await opts.current.command?.(c, tools(porterId));
    if (typeof own === "string") { setProblem(own); return; }
    if (own) return;
    switch (c.name) {
      case "open": {
        if (!isPlace(c.target)) { setProblem("Say which screen, for example “buksan ang Resack”."); return; }
        if (c.target === at) { setProblem(`You are on ${PLACE_NAME[c.target]}.`); return; }
        await go(c.target, null); return;
      }
      case "todo": {
        const list = await loadWaiting(opts.current.locationId).catch(() => null);
        if (!list) { setProblem("Could not load it. Check the internet."); return; }
        tell("Waiting for you", list.length ? list.map((w) => ({ title: w.text })) : [{ title: "Nothing is waiting." }]); return;
      }
      case "uploads": {
        const q = queuedSteps().length, f = failedSteps().filter((x) => x.path).length, h = heldSteps().length;
        const rows = [...(q ? [{ title: `${q} waiting to upload`, sub: "They go by themselves when there is internet." }] : []), ...(f ? [{ title: `${f} refused by the server`, sub: "Open the red bar at the top to see why." }] : []), ...(h ? [{ title: `${h} from another login`, sub: "They go when that login signs in here." }] : [])];
        tell("Not uploaded yet", rows.length ? rows : [{ title: "Everything is uploaded." }]); return;
      }
      case "help": setGuide(true); return;
      case "again": {
        const s = opts.current.save?.();
        const words = s && typeof s !== "string" ? readBack(s).replace(/ Say [^.]*\.$/, "") : previous.split(" → ").pop();
        if (!words) { setProblem("Nothing to read yet."); return; }
        setProblem(words.slice(0, 220)); await sayAndWait(words); return;
      }
      case "test_print": testPrint(); setProblem("Test print sent to the printer."); return;
      case "save": case "done": await openSave(true); return;
      case "hands_free": if (opts.current.handsFree) { void hands.start(); return; } setProblem("Hands-free is on Count and Stock in."); return;
      case "print_last": setProblem("Open Stock in, Move stock or Resack first, then say it again."); return;
      case "uncounted": case "save_later": case "check_count": case "print_sheet": setProblem("Open a count first, then say it again."); return;
      default: setProblem(`Not on ${at ? PLACE_NAME[at] : "this screen"}. Tap ? to see what you can say.`);
    }
  };

  /** Open another screen, with what was said for it. Lines on this form stay on the tablet. */
  const go = async (to: VoicePlace, a: StepAnswer | null) => {
    const { snapshot, isEmpty } = opts.current;
    const snap = snapshot?.();
    if (keepAs && snap !== undefined && !isEmpty?.(snap)) {
      if (!(await askConfirm(`Open ${PLACE_NAME[to]}? What is on ${at ? PLACE_NAME[at] : "this screen"} is not saved yet. It stays on this tablet.`, { ok: `Open ${PLACE_NAME[to]}`, cancel: "Stay here" }))) { if (a) tellServer(a.id, { kept: { outcome: "cancel" } }); return; }
      keeping.current = true; saveDraft(keepAs, snap);
    }
    handOver({ to, answer: a?.answer ?? null, heard: a?.heard ?? "", id: a?.id ?? "", locationId: opts.current.locationId });
  };

  const showHistory = async (ids: string[], id: string) => {
    tellServer(id, { kept: { outcome: "ok", rows: [] } });
    const items = opts.current.getCtx().items;
    const one = ids.length === 1 ? ids[0]! : await pickOne("Which rice?", ids.map((x) => ({ id: x, label: items.find((i) => i.id === x)?.name ?? "Rice" })));
    if (one) opts.current.history?.(one);
  };

  /** What to do with an answer. `handed` = it came from another screen, so it is done here. */
  const process = async (a: StepAnswer, handed = false): Promise<void> => {
    const ans = a.answer;
    if (!ans) { setProblem(a.error ?? "Could not read it. Say again, or tap."); return; }
    if (ans.intent === "cancel") { tellServer(a.id, { kept: { outcome: "cancel" } }); return; }
    const to = handed || !at ? null : placeOf(ans, opts.current.kind, at);
    if (to) { await go(to, a); return; }
    const c = ans.stock?.command ?? null;
    const past = ans.actions.find((x) => x.op === "history");
    if (past && opts.current.history) { await showHistory(past.productId ? [past.productId] : past.options, a.id); return; }
    if (c && !ans.actions.length) { tellServer(a.id, { kept: { outcome: "ok", rows: [] } }); await command(c, ans.stock?.porterId ?? null); return; }
    // "Sako muna": held from here on, for this sentence too.
    const first = ans.stock?.sizeFirst ?? null;
    if (first) setSizeFirst(first);
    if (first && !ans.actions.length && !ans.notAllowed) { tellServer(a.id, { kept: { outcome: "ok", rows: [] } }); setProblem(first === "sack" ? "Sacks first: no size said means the sack." : "Packs first: no size said means the pack."); return; }
    const card = formCard(ans, { ...opts.current.getCtx(), sizeFirst: first ?? sizeFirst });
    setUndo(null);
    // A stock form with nothing to choose fills at once (Undo on the bar); everything else shows the card.
    if (fillsAtOnce(card, opts.current.kind)) { await fill(card, emptyState(), a.heard ?? "", a.id, c?.name === "save"); return; }
    setOpen({ card, st: emptyState(), heard: a.heard ?? "", id: a.id, save: c?.name === "save" });
  };
  /** Fill, then read it back when the form is complete (or when saving was asked for). */
  const fill = async (card: VoiceCard, st: CardState, heard: string, id: string, save: boolean) => {
    if (await run(card, st, heard, id) && (save || opts.current.autoSave)) await openSave(save);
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
    onAnswer: (a) => { patchStatus({ usedToday: a.usedToday, dailyLimit: a.dailyLimit }); void process(a); },
  });

  // ───── said on another screen, done here ─────
  const ready = !o.hidden && !!status?.canUse && (o.keepAs === undefined || keepAs !== "");
  const processRef = useRef(process);
  processRef.current = process;
  useEffect(() => {
    if (!at || !ready) return;
    let t = 0;
    const until = Date.now() + 5000;
    const take = () => {
      const h = peekHand(at);
      if (!h) return;
      // Stock still loading (Move checks it): a moment more, never longer than 5 seconds.
      if (opts.current.settled?.() === false && Date.now() < until) { window.clearTimeout(t); t = window.setTimeout(take, 200); return; }
      if (h.locationId && h.locationId !== opts.current.locationId && opts.current.pickPlace) { opts.current.pickPlace(h.locationId); return; }
      takeHand(at);
      void processRef.current({ id: h.id, heard: h.heard, answer: h.answer, error: null, usedToday: 0, dailyLimit: 0 }, true);
    };
    t = window.setTimeout(take, 80); // after kept lines are back on the form
    window.addEventListener(VOICE_GO, take);
    return () => { window.clearTimeout(t); window.removeEventListener(VOICE_GO, take); };
  }, [at, ready, o.locationId]);

  // ───── Hands-free ─────
  const handsStep = async (said: Parameters<typeof session.ask>[0]): Promise<HandsResult> => {
    const r = await session.ask(said);
    if (!r) return {};
    if ("problem" in r) return { bad: r.problem, stop: /limit|internet/i.test(r.problem) && !/say again/i.test(r.problem) };
    const a = r.answer;
    patchStatus({ usedToday: a.usedToday, dailyLimit: a.dailyLimit });
    const ans = a.answer;
    if (!ans || ans.intent === "unclear") return { bad: a.heard ? `Not clear: “${a.heard}”. Say it again.` : "Say it again." };
    if (ans.intent === "cancel") { tellServer(a.id, { kept: { outcome: "cancel" } }); return { bad: "Nothing changed. Say “ibalik mo” to undo the last line." }; }
    const c = ans.stock?.command;
    if (c && !ans.actions.length) {
      if (c.name === "done") { tellServer(a.id, { kept: { outcome: "ok", rows: [] } }); return { stop: true }; }
      after.current = a; // needs the whole screen: Hands-free ends first
      return { stop: true };
    }
    const first = ans.stock?.sizeFirst ?? null;
    if (first) setSizeFirst(first);
    const card = formCard(ans, { ...opts.current.getCtx(), sizeFirst: first ?? sizeFirst });
    if (card.rows.some((x) => x.op === "undo")) { undoLast(); return { lines: ["Undone"] }; }
    const sure = card.rows.filter((x) => x.tone === "sure");
    const asks = card.rows.filter((x) => x.tone === "choose");
    const no = card.rows.find((x) => x.tone === "no");
    if (status?.practice) return { lines: sure.map((x) => `${x.title} (practice)`), bad: no?.title };
    if (sure.length) { await run({ ...card, rows: sure }, emptyState(), a.heard ?? "", a.id, true); await settle(); }
    return {
      lines: sure.map((x) => x.title), bad: no ? `${no.title}${no.sub ? `. ${no.sub}` : ""}` : first && !card.rows.length ? undefined : card.rows.length ? undefined : "Say the rice and the number.",
      ...(first && !card.rows.length ? { lines: [first === "sack" ? "Sacks first" : "Packs first"] } : {}),
      asks: asks.map((x): HandsAsk => ({
        key: x.id, what: `${x.heard || "Which rice"}${x.qty !== null ? ` ${x.qty}` : ""}`, choices: (x.choices ?? []).map((k) => ({ id: k.id, label: k.label })),
        pick: async (id) => {
          await run({ ...card, rows: [x] }, { ...emptyState(), picks: { [x.id]: id } }, a.heard ?? "", a.id, true); await settle();
          return `${x.choices?.find((k) => k.id === id)?.label ?? ""} ${x.total ?? x.qty ?? ""}`.trim();
        },
      })),
    };
  };
  const after = useRef<StepAnswer | null>(null);
  const hands = useHandsFree({
    onClip: handsStep,
    onTyped: (words) => handsStep({ typed: words }),
    hear: async (clip) => (await hearWords(clip, opts.current.locationId, "choice")).heard,
    onStop: (why, words) => {
      const next = after.current;
      after.current = null;
      if (words) { setProblem(words); return; }
      if (next) { void process(next); return; }
      if (why === "quiet") { setProblem("Hands-free stopped after a minute of quiet. Your numbers are kept."); return; }
      if (why === "done") { if (opts.current.autoSave) void openSave(true); else setProblem("Hands-free is off. Say or tap “Check the count” when you are ready."); }
    },
  });
  useSpeakKeys(session, !!o.keys && !open && !guide && !step && !choose && !hands.state.on && !!status?.canUse);

  const close = useCallback(() => {
    if (open?.id) tellServer(open.id, { kept: { outcome: "cancel" } });
    setOpen(null);
    window.setTimeout(() => (document.querySelector("[data-voice-speak]") as HTMLButtonElement | null)?.focus(), 0);
  }, [open]);

  const grey: Grey = offline ? "offline" : status && !status.ready ? "notset" : status && status.usedToday >= status.dailyLimit ? "limit" : null;
  const can = !o.hidden && !!status?.canUse;
  const speak = (place: "inline" | "title" | "cart" | "start" | "row", label = "Speak"): ReactNode => (can && !hands.state.on
    ? <div className="vk-speak-set">
      <SpeakButton session={session} grey={grey} place={place} label={label} onHelp={() => setGuide(true)} practice={status?.practice} />
      {o.handsFree && !grey && session.phase === "idle" && <button type="button" className="vk-size-first vk-hands-start" onClick={() => { setProblem(null); setUndo(null); void hands.start(); }}>Hands-free</button>}
      {sizeFirst && <button type="button" className="vk-size-first" onClick={() => setSizeFirst(null)} aria-label={`${sizeFirst === "sack" ? "Sacks" : "Packs"} first. Tap to turn off`}>{sizeFirst === "sack" ? "Sacks first" : "Packs first"} <span aria-hidden="true">✕</span></button>}
    </div>
    : null);

  const overlays = (
    <>
      {open && (
        <VoiceCardView card={open.card} st={open.st} setSt={(st) => setOpen({ ...open, st })} heard={open.heard} place={o.placeName}
          totalMinor={null} practice={!!status?.practice} customers={[]} townHere="Bauan"
          onOk={() => { const { card, st, heard, id, save } = open; setOpen(null); if (card.kind === "changes") void fill(card, st, heard, id, !!save); else if (id) void run(card, st, heard, id); }} onCancel={close}
          onSayAgain={() => { close(); window.setTimeout(() => session.tap(), 50); }} />
      )}
      {choose && (
        <VoiceCardView card={choose.card} st={choose.st} setSt={(st) => setChoose({ ...choose, st })} heard="" place={o.placeName} totalMinor={null} practice={false} customers={[]} townHere="Bauan"
          onOk={() => { const id = Object.values(choose.st.picks)[0] ?? null; setChoose(null); choose.done(id); }} onCancel={() => { setChoose(null); choose.done(null); }}
          onSayAgain={() => { setChoose(null); choose.done(null); window.setTimeout(() => session.tap(), 50); }} />
      )}
      {step && (
        <VoiceYesCard step={step} locationId={o.locationId} place={o.placeName} practice={saveMode !== "on" && !step.sign} onYes={answerYes} onCancel={() => setStep(null)}
          onOther={(words) => { setStep(null); session.type(words); }} />
      )}
      {guide && <VoiceGuide kind={o.kind} onClose={() => setGuide(false)} />}
    </>
  );
  const hs = hands.state;
  const handsBar = hs.on ? (
    <section className="vk vk-hands" aria-label="Hands-free">
      <div className="vk-hands-top">
        <span className="vk-dot" aria-hidden="true"></span>
        <span className="vk-hands-state" role="status">{hs.phase === "starting" ? "Starting…" : hs.phase === "reading" ? "Reading back…" : hs.phase === "asking" ? "Say which one" : hs.busy ? `Listening · ${hs.busy} being read` : "Listening…"}</span>
        {(hs.phase === "reading" || hs.phase === "asking") && <button type="button" className="vk-btn" onClick={hands.skip}>Skip</button>}
        <button type="button" className="vk-btn vk-hands-stop" data-voice-speak onClick={() => hands.stop("tap")}>Stop</button>
      </div>
      <div className="vk-hands-last" aria-live="polite">{hs.last || "Say the rice and the number: “Alsa walo”"}</div>
      {hs.bad && <div className="vk-hands-bad" role="alert">{hs.bad}</div>}
      {hs.asks.slice(0, 1).map((q) => (
        <div key={q.key} className="vk-hands-ask">
          <b>{q.what}: which one?{hs.asks.length > 1 ? ` (${hs.asks.length} to answer)` : ""}</b>
          <div className="vk-opts">{q.choices.map((k) => <button key={k.id} type="button" className="vk-opt" onClick={() => hands.pick(q, k.id)}>{k.label}</button>)}</div>
        </div>
      ))}
      <p className="vk-hands-hint">“Mali, siyam” fixes the last one. “Tapos na” or Stop ends it.</p>
    </section>
  ) : null;
  const bar = undo
    ? (undo.snap !== null && o.restore
      ? <UndoBar text={undo.text} onUndo={() => { o.restore!(undo.snap as Snap); last.current = { productId: null, before: null }; setUndo(null); setPrevious((p) => `${p} → undone`); }} onDone={() => setUndo(null)} />
      : <VoiceProblem text={undo.text} onDone={() => setUndo(null)} />)
    : problem ? <VoiceProblem text={problem} onDone={() => setProblem(null)} /> : null;
  const floating = <>{handsBar}{bar}</>;

  /** "Your spoken lines are still here", when the form was left before saving. */
  const kept = back ? (
    <div className="alert alert-info d-flex flex-wrap align-items-center gap-2 py-2" role="status">
      <span className="me-auto">Your lines from {timeText(back.at)} are still here. They are not saved yet.</span>
      <button type="button" className="btn btn-outline-secondary vk-tall" onClick={() => { o.restore?.(back.empty); saved(); }}>Clear them</button>
      <button type="button" className="btn btn-outline-primary vk-tall" onClick={() => setBack(null)}>OK</button>
    </div>
  ) : null;

  return { can, speak, overlays, floating, kept, saved, cardOpen: !!open || !!step || !!choose, phase: session.phase };
}

/**
 * Speak on a screen that only shows stock (Inventory, the Inventory manager's Home), 2026-12-21: "ilan pa ang Alsa?",
 * "saan may Princess Blue?", "ano ang paubos?". The answer is a blue card; nothing is saved. Stock in, counts,
 * moves and prices said here are pointed to their own screens.
 */
export function useStockQuestions(o: { locationId: string; placeName: string; here: string; hidden?: boolean; keys?: boolean; locations: VLoc[]; items: () => FItem[] } & Pick<VoiceFormOptions<null>, "at" | "command" | "history" | "settled">) {
  const live = useRef(o);
  live.current = o;
  return useVoiceForm<null>({
    kind: "inventory", locationId: o.locationId, placeName: o.placeName, hidden: o.hidden, keys: o.keys, at: o.at, command: o.command, history: o.history, settled: o.settled,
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
