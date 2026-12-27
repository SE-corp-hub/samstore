"use client";

// One paper, from the reading to the number written on it: What is this paper, Check the lines beside the photo, Sign,
// Saved. The person's work is kept on the server every few seconds, so another tablet, or a dead battery, loses nothing.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { askConfirm } from "../../lib/ask";
import { cachedGet } from "../../lib/offlineCache";
import {
  DOC_TAB, GOT_WORD, dayWords, dotted, fixAt, hasNoNumber, headNeeds, isAmount, isSale, KIND_ICON, linesNeed, maybeThere, needsSignature, neverSaved, newCosts, newLine, NoAnswer, paperCall, PAY_WORD, PaperError, progressOf, saleTotal, saveDoes, totalNote, totalWords, wordsOf,
  type KeptLine, type LineView, type PaperDetail, type PaperForm, type PaperKind, type PaperSetup, type PaperWarning, type SaleForm, type SaveAnswer,
} from "../../lib/paper";
import { dropTyped, keepTyped, tidyTyped, typedHere } from "../../lib/paper-draft";
import { cutRow, openPage } from "../../lib/paper-image";
import { sendToCount, sendToTruck, type PaperTruck } from "../../lib/paper-go";
import { peso } from "../../lib/number-format";
import { toast } from "../../lib/toast";
import { LineCard, PaperSums, SaleHead } from "./PaperLines";
import PaperPhoto, { type PhotoFocus } from "./PaperPhoto";
import PaperSaved from "./PaperSaved";
import PaperWhat, { CashChoice } from "./PaperWhat";
import SignaturePad from "./SignaturePad";

interface Props { id: string; setup: PaperSetup; /** The day printed on our own sheet, when the photo had its code. */ sheetDate: string | null; waiting: number; onBack: () => void; onNext: () => void; onNavigate: (tab: string) => void; /** The rice or the suppliers changed: the next paper needs them too. */ onSetup: (s: PaperSetup) => void; /** An undone or filed paper waits again: open that one. */ onAgain: (id: string) => void }
type Step = "what" | "lines" | "sign";
const walkIn: SaleForm = { n: 0, written: "", customerId: null, newName: "", method: "cash", reference: "", skip: false };

export default function PaperWork({ id, setup: first, sheetDate, waiting, onBack, onNext, onNavigate, onSetup, onAgain }: Props) {
  const [detail, setDetail] = useState<PaperDetail | null>(null);
  const [setup, setSetup] = useState(first);
  const [form, setForm] = useState<PaperForm | null>(null);
  const [step, setStep] = useState<Step>("what");
  const [holder, setHolder] = useState<string | null>(null);
  const [photos, setPhotos] = useState<(string | null)[]>([]);
  const [photosOpen, setPhotosOpen] = useState(true); // still opening
  const [strips, setStrips] = useState<Record<number, string>>({});
  const [looking, setLooking] = useState<number[]>([]);
  const [focusAt, setFocusAt] = useState<number | null>(null);
  const [openAt, setOpenAt] = useState<number | null>(null); // the line in doubt that is open; none chosen yet: the first one
  const lineViews = useRef<LineView[]>([]); // as last drawn, for going on to the next line after a tap
  const [tried, setTried] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [warnings, setWarnings] = useState<PaperWarning[] | null>(null);
  const [warnedAt, setWarnedAt] = useState<"save" | "truck">("save"); // which button asked: "anyway" goes on with that one
  const [accept, setAccept] = useState<string[]>([]);
  const [signature, setSignature] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<(SaveAnswer & { saved: true }) | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  const touched = useRef(false), formNow = useRef<PaperForm | null>(null), live = useRef(true), mine = useRef(false), saved = useRef(false), stamp = useRef(""), told = useRef(false); // stamp: the form the server has
  const top = useRef<HTMLDivElement>(null), sharp = useRef<{ id: string; pages: Map<number, string> }>({ id: "", pages: new Map() });
  formNow.current = form;

  const take = useCallback((d: PaperDetail) => {
    setDetail(d); setHolder(d.checkingBy); stamp.current = d.stamp;
    // Typed here while there was no internet: it goes on, and is sent now.
    const here = d.status === "WAITING" && !d.checkingBy ? typedHere(d.id, d.stamp) : null;
    if (here) { if (!told.current) toast("What you typed before the internet stopped is back."); told.current = true; touched.current = true; setForm(here); return; }
    // Lines typed by hand as another kind of paper: a sales paper needs a sale to hold them.
    const f = isSale(d.kind) && d.form.lines.length && !d.form.sales.length ? { ...d.form, sales: [walkIn] } : d.form;
    // Our own sheet has its day printed in the code, so nobody types it.
    setForm(sheetDate && !f.date ? { ...f, date: sheetDate } : f);
  }, [sheetDate]);
  /** Sends what was typed. This tablet keeps a copy until the server has it. */
  const keep = useCallback(async (f: PaperForm, leave: boolean) => {
    keepTyped(id, f, stamp.current);
    const r = await paperCall<{ stamp: string }>(`/${id}/draft`, { method: "PUT", body: { form: f, leave } });
    stamp.current = r.stamp;
    if (leave || formNow.current === f) dropTyped(id); else if (formNow.current) keepTyped(id, formNow.current, r.stamp); // more was typed meanwhile
  }, [id]);
  const load = useCallback(async () => {
    try { const d = await paperCall<PaperDetail>(`/${id}`); if (live.current) { take(d); setFailed(null); } return d; }
    catch (e) { if (live.current) setFailed(wordsOf(e)); return null; }
  }, [id, take]);

  // Open it, say so every minute, and give it back when leaving.
  useEffect(() => {
    live.current = true; touched.current = false; saved.current = false; tidyTyped();
    const hold = async () => {
      try { const r = await paperCall<{ mine: boolean; checkingBy: string | null }>(`/${id}/open`, { method: "POST" }); mine.current = r.mine; if (live.current) setHolder(r.mine ? null : r.checkingBy); }
      catch { /* no internet: the next minute tries again */ }
    };
    void load().then((d) => {
      if (!d || !live.current) return;
      if (d.status === "WAITING" || d.status === "READING") void hold();
      setStep("what"); // always first: the person says the app has the right kind of paper and the right store
    });
    const beat = setInterval(() => { if (!saved.current) void hold(); }, 60_000);
    return () => {
      live.current = false; clearInterval(beat);
      if (mine.current && !saved.current && formNow.current) void keep(formNow.current, true).catch(() => undefined);
    };
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Still being read (another tablet sent it, or this one was closed): read it here, then show it.
  const status = detail?.status ?? null;
  useEffect(() => {
    if (status !== "READING") return;
    let on = true;
    void paperCall<{ refused: string | null }>(`/${id}/read`, { method: "POST", waitMs: 125_000 }).then(async (r) => {
      if (!on) return;
      if (r.refused) { toast(r.refused, "danger"); onBack(); } else await load();
    }).catch(() => undefined);
    const again = setInterval(() => { void load(); }, 6_000);
    return () => { on = false; clearInterval(again); };
  }, [status, id]); // eslint-disable-line react-hooks/exhaustive-deps

  // The rice, prices, suppliers and orders of the paper's own store.
  const at = detail?.locationId ?? null;
  useEffect(() => {
    if (!at || at === setup.locationId) return;
    let on = true;
    void cachedGet<PaperSetup>(`/admin/papers/setup?locationId=${encodeURIComponent(at)}`).then((s) => { if (on && s) setSetup(s); }).catch(() => undefined);
    return () => { on = false; };
  }, [at]); // eslint-disable-line react-hooks/exhaustive-deps

  const freshSetup = useCallback(async () => {
    const s = at ? await cachedGet<PaperSetup>(`/admin/papers/setup?locationId=${encodeURIComponent(at)}`).catch(() => null) : null;
    if (s) { if (live.current) setSetup(s); onSetup(s); }
    return s;
  }, [at, onSetup]);

  // The photo: the small copy at once, the sharp one after it (only while the paper is being checked).
  const pageList = detail?.photo ? detail.pages.join(",") : "";
  const working = status === "WAITING" || status === "SAVING";
  useEffect(() => {
    if (!detail) return;
    if (!pageList) { setPhotosOpen(false); return; }
    let on = true;
    const pages = pageList.split(",").map(Number);
    // Another kind or store cuts its own rows again, from the sharp photos that are already here.
    if (sharp.current.id !== id) sharp.current = { id, pages: new Map() };
    const have = sharp.current.pages;
    setPhotos(pages.map((p) => have.get(p) ?? null)); setPhotosOpen(true);
    const get = (p: number, big: boolean) => paperCall<{ dataUrl: string }>(`/${id}/photo/${p}${big ? "?big=1" : ""}`, { waitMs: 60_000 }).then((r) => { if (on) setPhotos((x) => x.map((v, i) => (pages[i] === p ? r.dataUrl : v))); return r.dataUrl; }).catch(() => null);
    void (async () => {
      await Promise.all(pages.filter((p) => !have.has(p)).map((p) => get(p, false)));
      if (on) setPhotosOpen(false);
      if (!working || !on) return;
      const asks = (detail.check?.lines ?? []).filter((l) => l.state === "yellow");
      const want = new Set(detail.zoom), cut: { i: number; image: string }[] = [];
      for (const [n, p] of pages.entries()) {
        if (!on) return;
        const big = have.get(p) ?? await get(p, true);
        if (big) have.set(p, big);
        const rows = asks.filter((l) => l.page === n + 1 && l.bottom > l.top);
        if (!big || !rows.length || !on) continue;
        const img = await openPage(big).catch(() => null);
        if (!img) continue;
        for (const l of rows) {
          const image = await cutRow(img, l).catch(() => null);
          if (!on || !image) continue;
          setStrips((s) => ({ ...s, [l.i]: image }));
          if (want.has(l.i)) cut.push({ i: l.i, image });
        }
      }
      // Both readers look once more at the rows in doubt, much bigger. A line the person already settled stays theirs.
      if (!on || !cut.length || !setup.readers || touched.current) return;
      setLooking(cut.map((c) => c.i));
      try {
        const r = await paperCall<{ looked: number }>(`/${id}/zoom`, { method: "POST", body: { strips: cut }, waitMs: 90_000 });
        if (on && r.looked && !touched.current) { const d = await paperCall<PaperDetail>(`/${id}`); if (on && !touched.current) take(d); }
      } catch { /* the lines simply stay for the person */ }
      if (on) setLooking([]);
    })();
    return () => { on = false; };
  }, [id, pageList, working, detail?.kind, at]); // eslint-disable-line react-hooks/exhaustive-deps

  // Kept on the server a moment after the last change.
  useEffect(() => {
    if (!form || !touched.current || !working || holder) return;
    const t = setTimeout(() => { if (!saved.current) void keep(form, false).catch(() => undefined); }, 2_500);
    return () => clearTimeout(t);
  }, [form, id, working, holder, keep]);

  const change = useCallback((p: Partial<PaperForm>) => { touched.current = true; setErrors([]); setWarnings(null); setAccept([]); setForm((f) => (f ? { ...f, ...p } : f)); }, []);
  const changeLine = useCallback((n: number, p: Partial<KeptLine>) => { touched.current = true; setErrors([]); setWarnings(null); setAccept([]); setForm((f) => (f ? { ...f, lines: f.lines.map((l, i) => (i === n ? { ...l, ...p } : l)) } : f)); }, []);
  const changeSale = (n: number, p: Partial<SaleForm>) => change({ sales: (formNow.current?.sales ?? []).map((s) => (s.n === n ? { ...s, ...p } : s)) });

  const loose = useMemo(() => { const m = new Map(setup.products.map((p) => [p.id, p.loose])); return (x: string) => m.get(x) ?? false; }, [setup]);
  const prog = useMemo(() => (form ? progressOf(detail?.check ?? null, form, { practice: !!detail?.practice, loose }) : null), [detail, form, loose]);

  const go = (s: Step) => { setStep(s); setOpenAt(null); setFocusAt(null); setTried(false); setErrors([]); setWarnings(null); setSignature(null); /* the box is empty again: nobody's name stays under other numbers */ requestAnimationFrame(() => top.current?.scrollIntoView({ block: "start" })); };

  if (failed && !detail) return <section className="pp-card"><p className="mb-2">{failed}</p><div className="d-flex flex-wrap gap-2"><button type="button" className="btn btn-success btn-lg" onClick={() => void load()}>Try again</button><button type="button" className="btn btn-outline-dark btn-lg" onClick={onBack}>Back to Papers</button></div></section>;
  if (!detail || !form || !prog) return <p className="pp-card" role="status"><i className="bi bi-arrow-repeat pp-spin me-2" aria-hidden="true"></i>Opening the paper…</p>;
  if (status === "READING") return (
    <section className="pp-card" role="status">
      <h2><i className="bi bi-arrow-repeat pp-spin me-2" aria-hidden="true"></i>The app is reading this paper…</h2>
      <p>It opens by itself when it is ready. Taken by {detail.takenBy}.</p>
      <button type="button" className="btn btn-outline-dark btn-lg" onClick={onBack}>Back to Papers</button>
    </section>
  );

  const counted = prog.views.filter((v) => v.state === "done" && (detail.kind === "COUNT" || (v.kept.got ?? 0) > 0)); // a count of 0 is a count
  const packs = totalWords(counted.map((v) => v.kept), setup.products);
  const toName = setup.stores.find((s) => s.id === form.toLocationId)?.name ?? "another store";
  const savedWords = detail.kind === "DELIVERY" ? `${packs || "Nothing"} added to the stock of ${detail.locationName}.` : detail.kind === "MOVE" ? `${packs} moved from ${detail.locationName} to ${toName}.` : detail.kind === "COUNT" ? `The numbers are in the count of ${detail.locationName}. The stock changes when you finish the count.` : isSale(detail.kind) && done ? `${done.docs.length === 1 ? "1 sale" : `${done.docs.length} sales`} saved for ${detail.locationName}.` : `${detail.kindLabel}, ${detail.locationName}.`;
  const asks = !!done && done.asked > 0 && setup.owner, seeIt = () => { setDone(null); void load(); };
  if (done) return (
    <section className="pp-card pp-done" aria-live="polite">
      <i className="bi bi-check-circle-fill" aria-hidden="true"></i>
      <h2>Saved</h2>
      <p>{savedWords}</p>
      <div className="pp-done-write">
      <p className="mb-0"><i className="bi bi-pencil me-2" aria-hidden="true"></i>{hasNoNumber(done.no) ? "Write “Saved” on the paper, then file the paper." : "Write this number on the paper, then file the paper."}</p>
      <p className="pp-done-no">{done.no}</p>
      </div>
      {done.docs.length > 1 && <p>From this paper: {done.docs.map((d) => d.no).join(", ")}</p>}
      {done.asked > 0 && <p>{setup.owner ? (done.asked === 1 ? "One question is waiting for you on this paper." : `${done.asked} questions are waiting for you on this paper.`) : done.asked === 1 ? "The owner gets one question about this paper." : `The owner gets ${done.asked} questions about this paper.`}</p>}
      <div className="pp-done-btns">
        {done.next === "COUNT" ? <button type="button" className="btn btn-success btn-lg" onClick={() => { const c = done.docs.find((d) => d.type === "COUNT"); if (c) sendToCount({ locationId: detail.locationId, id: c.id }); onNavigate("bilangin"); }}>Finish the count</button>
          : asks ? <button type="button" className="btn btn-success btn-lg" onClick={seeIt}>{done.asked === 1 ? "Answer it now" : "Answer them now"}</button>
          : waiting > 1 ? <button type="button" className="btn btn-success btn-lg" onClick={onNext}>Next paper ({waiting - 1} waiting)</button>
            : <button type="button" className="btn btn-success btn-lg" onClick={onBack}>Done</button>}
        {asks ? waiting > 1 && <button type="button" className="btn btn-outline-dark btn-lg" onClick={onNext}>Next paper ({waiting - 1} waiting)</button> : <button type="button" className="btn btn-outline-dark btn-lg" onClick={seeIt}>See this paper</button>}
        {(done.next === "COUNT" || waiting > 1 || asks) && <button type="button" className="btn btn-outline-dark btn-lg" onClick={onBack}>Back to Papers</button>}
      </div>
    </section>
  );

  const kind = detail.kind;
  if (status !== "WAITING" && status !== "SAVING") return <PaperSaved detail={detail} setup={setup} photos={photos} opening={photosOpen} onBack={onBack} onNavigate={onNavigate} onChanged={() => void load()} onAgain={onAgain} />;

  // ───────── the work ─────────
  const amount = isAmount(kind), selling = isSale(kind);
  const heads = headNeeds(kind, form, { owner: setup.owner }), lineNeeds = linesNeed(kind, form, prog, setup.customers);
  const steps: { id: Step; label: string }[] = [{ id: "what", label: "What it is" }, ...(amount ? [] : [{ id: "lines" as const, label: "Check" }]), { id: "sign", label: needsSignature(kind) ? "Sign" : "Save" }];
  const nowAt = steps.findIndex((s) => s.id === step);
  const readOnly = !!holder;
  // The wrong store would put the rice in the wrong place, so this stays in sight on every step.
  const otherStore = detail.written?.store && detail.written.store !== detail.locationName ? detail.written.store : null;
  const otherId = otherStore && !detail.docs.length ? setup.stores.find((s) => s.name === otherStore && s.mine && s.mode !== "off")?.id ?? null : null;
  const toHere = kind === "MOVE" && !!detail.written?.toHere;
  const noted = detail.written?.note && !["DAMAGE", "SUPPLIER_PAYMENT", "EXPENSE"].includes(kind) ? detail.written.note : null; // those have a box for it
  const sums = totalNote(kind, detail.check, form, setup.products);
  const costs = setup.cost ? newCosts(kind, form, setup.products) : [];
  const cost = detail.check?.lines.some((l) => typeof l.amountMinor === "number") ?? false;

  // The two totals turn most lines green at once, so they are asked before any line.
  const askTotals = prog.totals === "type" && openAt === null;
  const openLine = openAt ?? (askTotals ? null : prog.views.find((v) => v.state === "open")?.at ?? null);
  const toLine = (v: LineView | undefined) => {
    if (!v) return;
    setFocusAt(v.at); setOpenAt(v.at);
    setTimeout(() => {
      const el = document.getElementById(`line-${v.at}`);
      el?.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      // With a mouse the box is ready to type in. On a tablet that would open the keyboard over the photo, so the line itself is chosen.
      const box = window.matchMedia("(pointer: fine)").matches ? el?.querySelector<HTMLElement>(".pp-ask, input, select, button") : null;
      (box ?? el)?.focus({ preventScroll: true });
    }, 60);
  };
  lineViews.current = prog.views;
  /** "This is right" goes on to the next line by itself, after a moment to see this one turn green. */
  const onward = (at: number) => setTimeout(() => {
    const views = lineViews.current, open = views.filter((v) => v.state === "open");
    if (views[at] && views[at].state !== "open") toLine(open.find((v) => v.at > at) ?? open[0]);
  }, 450);
  const next = () => {
    setTried(true);
    if (step === "what") { if (!heads.length) go(amount ? "sign" : "lines"); return; }
    if (prog.open && askTotals) { const box = document.getElementById(form.typedPacks === null ? "pp-t-packs" : "pp-t-lines"); box?.scrollIntoView({ block: "center" }); box?.focus({ preventScroll: true }); return; }
    if (prog.open) { const open = prog.views.filter((v) => v.state === "open"); toLine(focusAt === null ? open[0] : open.find((v) => v.at > focusAt) ?? open[0]); return; }
    if (!lineNeeds.length) go("sign");
  };
  const reKind = async (body: { kind?: PaperKind; locationId?: string }) => {
    if (form.lines.some((l) => l.ok || l.skip) && !(await askConfirm("Change it? The app checks the lines again, and what you checked on them starts over.", { ok: "Yes, change it", cancel: "No, go back" }))) return;
    setBusy(true); setErrors([]);
    try {
      if (touched.current) await keep(form, false); // what was typed by hand goes along
      await paperCall(`/${id}/kind`, { method: "POST", body: { kind: body.kind ?? (kind === "UNKNOWN" ? undefined : kind), locationId: body.locationId ?? detail.locationId } });
      touched.current = false; setStrips({}); await load();
    } catch (e) { setErrors([wordsOf(e)]); } finally { setBusy(false); }
  };
  const warn = (w: PaperWarning[], from: "save" | "truck") => { setWarnedAt(from); setWarnings(w); setTimeout(() => { const el = document.getElementById("pp-warn"); el?.scrollIntoView({ block: "center" }); el?.focus({ preventScroll: true }); }, 60); };
  const save = async (also: string[] = []) => {
    const yes = [...accept, ...also];
    setBusy(true); setErrors([]);
    try {
      const r = await paperCall<SaveAnswer>(`/${id}/save`, { method: "POST", waitMs: 100_000, body: { form, kind, locationId: detail.locationId, accept: yes, signatures: signature ? [{ signerKind: "STAFF", imagePng: signature }] : [] } });
      if (r.saved) { saved.current = true; dropTyped(id); setDone(r); setWarnings(null); if (kind === "DELIVERY") void freshSetup(); top.current?.scrollIntoView({ block: "start" }); } else { setAccept(yes); warn(r.warnings, "save"); }
    } catch (e) {
      setWarnings(null);
      setErrors(e instanceof NoAnswer ? ["There was no answer from the server. Wait for the internet, then tap Save again. The same paper is never saved twice."] : e instanceof PaperError && e.list.length ? e.list : [wordsOf(e)]);
    } finally { setBusy(false); }
  };
  const keepOnly = async () => {
    if (!(await askConfirm("Keep the paper only? The photo is filed and the stock stays the same.", { ok: "Yes, keep the paper only", cancel: "No, go back" }))) return;
    setBusy(true);
    try { await paperCall(`/${id}/keep`, { method: "POST" }); saved.current = true; dropTyped(id); toast("Paper kept. No stock changed."); onBack(); } catch (e) { setErrors([wordsOf(e)]); } finally { setBusy(false); }
  };
  const throwAway = async () => {
    if (!(await askConfirm("Throw this paper away? Its photo is deleted. No stock or money has changed.", { ok: "Throw it away", cancel: "Keep it", danger: true }))) return;
    setBusy(true);
    try { await paperCall(`/${id}/cancel`, { method: "POST" }); saved.current = true; dropTyped(id); toast("Paper thrown away."); onBack(); } catch (e) { setErrors([wordsOf(e)]); } finally { setBusy(false); }
  };
  const toTruck = async (also: string[] = []) => {
    const yes = [...accept, ...also];
    setBusy(true); setErrors([]);
    try {
      const t = await paperCall<PaperTruck | { warnings: PaperWarning[] }>(`/${id}/truck`, { method: "POST", body: { form, accept: yes } });
      if ("warnings" in t) { setAccept(yes); warn(t.warnings, "truck"); } else { setWarnings(null); dropTyped(id); sendToTruck(t); onNavigate("truck"); }
    }
    catch (e) { setErrors(e instanceof PaperError && e.list.length ? e.list : [wordsOf(e)]); } finally { setBusy(false); }
  };
  const addLine = (sale = 0) => {
    const n = form.lines.length;
    change({ lines: [...form.lines, newLine(kind, sale)], ...(selling && !form.sales.length ? { sales: [walkIn] } : {}) });
    setFocusAt(n); setOpenAt(n);
    setTimeout(() => document.getElementById(`line-${n}`)?.scrollIntoView({ block: "start" }), 60);
  };
  /** A rice was just added to the app for this line: every line with the same name gets it. */
  const riceAdded = async (n: number, productId: string) => {
    await freshSetup();
    const text = (i: number | null) => (detail.check?.lines.find((l) => l.i === i)?.text ?? "").trim().toLowerCase(), said = text(form.lines[n]?.i ?? null);
    change({ lines: (formNow.current ?? form).lines.map((l, i) => (i === n || (!l.productId && !!said && text(l.i) === said) ? { ...l, productId, ok: false } : l)) });
  };
  const newSale = (line: number) => {
    const n = Math.max(-1, ...form.sales.map((s) => s.n)) + 1;
    change({ sales: [...form.sales, { n, written: "", customerId: null, newName: "", method: null, reference: "", skip: false }], lines: form.lines.map((l, i) => (i === line ? { ...l, sale: n } : l)) });
  };

  const marked = focusAt ?? openLine, focusLine = marked === null ? null : prog.views[marked] ?? null;
  const focus: PhotoFocus | null = focusLine?.line && focusLine.line.bottom > focusLine.line.top ? { page: focusLine.line.page, top: focusLine.line.top, bottom: focusLine.line.bottom, tone: focusLine.state === "open" ? "ask" : "ok" } : null;
  const card = (v: LineView) => (
    <LineCard key={v.at} view={v} of={prog.views.length} kind={kind as PaperKind} setup={setup} form={form} practice={detail.practice} strip={v.line ? strips[v.line.i] ?? null : null} looking={!!v.line && looking.includes(v.line.i)}
      focused={marked === v.at} current={openLine === v.at} onFocus={() => setFocusAt(v.at)} onOpen={() => toLine(v)}
      onChange={(p) => { changeLine(v.at, p); if (p.ok || p.skip) { setOpenAt(v.at); onward(v.at); } else if (p.skip === false) { setFocusAt(v.at); setOpenAt(v.at); } }} onRemove={() => change({ lines: form.lines.filter((_, i) => i !== v.at) })} onNewSale={() => newSale(v.at)} locationId={detail.locationId} onNewRice={(x) => riceAdded(v.at, x)} />
  );
  const checked = prog.views.length - prog.open;
  const needList = step === "what" ? heads : step === "lines" && !prog.open ? lineNeeds : [];

  return (
    <div ref={top} className="pp-work">
      <div className="pp-head">
        <button type="button" className="btn btn-link px-0" onClick={onBack}><i className="bi bi-chevron-left me-1" aria-hidden="true"></i>Papers</button>
        <ol className="close-steps" aria-label="Steps">
          {steps.map((s, i) => <li key={s.id} className={i < nowAt ? "done" : ""} aria-current={i === nowAt ? "step" : undefined}><span className="n" aria-hidden="true">{i < nowAt ? <i className="bi bi-check-lg"></i> : i + 1}</span><span className="t">{s.label}</span></li>)}
        </ol>
      </div>
      {holder && <div className="pp-say is-info" role="status"><i className="bi bi-person-fill" aria-hidden="true"></i><div><strong>{holder} is checking this paper.</strong><div>You can look. It opens for you when they are done.</div></div></div>}
      {status === "SAVING" && <div className="pp-say is-ask" role="status"><i className="bi bi-exclamation-triangle-fill" aria-hidden="true"></i><div><strong>The last save was cut off.</strong><div>Tap Save again. What is already saved is not saved twice.</div></div></div>}
      {detail.docs.length > 0 && <div className="pp-say is-info"><i className="bi bi-info-circle-fill" aria-hidden="true"></i><div>Already saved from this paper: {detail.docs.map((d) => d.no).join(", ")}.</div></div>}
      {(otherStore || toHere) && (
        <div className="pp-say is-ask" role="status"><i className="bi bi-exclamation-triangle-fill" aria-hidden="true"></i><div className="flex-grow-1">{toHere
          ? <><strong>The paper says this rice came to {detail.locationName}.</strong><div>The store that sent the rice saves this paper. The stock of both stores changes then.{otherId ? "" : " Give the paper to that store."}</div></>
          : <><strong>The paper says {otherStore}, but this is for {detail.locationName}.</strong><div>{kind === "DELIVERY" ? "The rice goes to" : ["COUNT", "MOVE", "RESACK", "DAMAGE"].includes(kind) ? "The stock changes at" : "It is saved at"} the store chosen here.</div></>}
          {!readOnly && otherId && <button type="button" className="btn btn-outline-dark mt-2" disabled={busy} onClick={() => void reKind({ locationId: otherId })}>Change to {otherStore}</button>}</div></div>
      )}
      {step !== "sign" && noted && <div className="pp-say is-info"><i className="bi bi-chat-left-text-fill" aria-hidden="true"></i><div>Also written on the paper: “{noted}”</div></div>}
      {step !== "sign" && detail.notes.map((n) => <div key={n} className="pp-say is-info"><i className="bi bi-info-circle-fill" aria-hidden="true"></i><div>{n}</div></div>)}

      <div className={`pp-side ${step === "sign" ? "is-sign" : ""}`}>
        <PaperPhoto pages={photos} focus={step === "lines" ? focus : null} loading={photosOpen} />
        <fieldset className="pp-main" disabled={readOnly || busy}>
          {step === "what" && <PaperWhat detail={detail} setup={setup} form={form} busy={busy} onChange={change} onKind={(k) => void reKind({ kind: k })} onStore={(locationId) => void reKind({ locationId })} onKeep={() => void keepOnly()} />}

          {step === "lines" && (
            <>
              <h2 className="mb-1">Check the lines</h2>
              <p className="pp-soft mb-2">{detail.kindLabel}, {detail.locationName}. {detail.practice ? "This store is in Practice: tap “This is right” on every line." : !prog.open ? "" : askTotals ? "Type the two totals first." : checked ? "Green lines are right. Check the yellow ones." : "Check each yellow line with the photo."}</p>
              {prog.views.length === 0 && <p className="mb-2">{detail.check ? "No rice was found on this paper." : "Fill in the lines from the photo."} Add each rice below.</p>}
              <PaperSums check={detail.check ?? { kind: kind as PaperKind, lines: [], sumsMatch: null, countNeeded: false, twoReaders: false }} prog={prog} money={cost} form={form} onTotals={change} />
              {selling && form.sales.length > 0 ? form.sales.map((s) => {
                const rows = prog.views.filter((v) => v.kept.sale === s.n);
                if (!rows.length) return null;
                return (
                  <section key={s.n} className={`pp-sale ${s.skip ? "is-skip" : ""}`}>
                    <SaleHead sale={s} setup={setup} kind={kind as PaperKind} totalMinor={saleTotal(form, s.n, setup.products)} onChange={(p) => changeSale(s.n, p)} />
                    {!s.skip && <ul className="pp-lines">{rows.map(card)}</ul>}
                  </section>
                );
              }) : <ul className="pp-lines">{prog.views.map(card)}</ul>}
              <button type="button" className="btn btn-outline-dark btn-lg w-100" onClick={() => addLine(form.sales[form.sales.length - 1]?.n ?? 0)}><i className="bi bi-plus-lg me-2" aria-hidden="true"></i>Add a line the app missed</button>
              {selling && form.sales.some((s) => !s.skip && s.method === "cash") && <CashChoice value={form.cash} onPick={(cash) => change({ cash })} />}
              {sums && !prog.open && detail.check?.sumsMatch !== false && <div className="pp-say is-ask mt-2"><i className="bi bi-exclamation-triangle-fill" aria-hidden="true"></i><div>{sums}</div></div>}
              {kind === "DELIVERY" && setup.ownerOrManager && <button type="button" className="btn btn-outline-dark btn-lg w-100 mt-2" onClick={() => void toTruck()}><i className="bi bi-truck me-2" aria-hidden="true"></i>This delivery goes to more than one store</button>}
            </>
          )}

          {step === "sign" && (
            <>
              <h2>{kind === "COUNT" ? "Save the count" : "Sign and save"}</h2>
              <div className="pp-sign-cols">
              <div className="pp-recap">
                <div className="pp-recap-head">
                  {photos[0] && <img src={photos[0]} alt="" />}
                  <div><strong>{kind === "MOVE" ? `From ${detail.locationName} to ${toName}` : `${detail.kindLabel}, ${detail.locationName}`}</strong>
                    <span className="pp-soft">{dotted([amount ? "" : form.supplierName || form.customerName, form.paperNo ? `No. ${form.paperNo}` : "", form.date ? dayWords(form.date) : ""])}</span></div>
                </div>
                {amount ? <p className="pp-recap-amt">{peso(form.amountMinor ?? 0)}{form.supplierName || form.customerName ? `, ${form.supplierName || form.customerName}` : ""}</p>
                  : selling ? <ul>{form.sales.filter((s) => !s.skip && counted.some((v) => v.kept.sale === s.n)).map((s) => <li key={s.n}><span>{setup.customers.find((c) => c.id === s.customerId)?.name ?? (s.newName || s.written || "Walk-in")}{s.method ? `, ${PAY_WORD[s.method]}` : ""}</span><b>{peso(saleTotal(form, s.n, setup.products))}</b></li>)}</ul>
                    : <ul>{counted.map((v) => <li key={v.at}><span>{setup.products.find((p) => p.id === v.kept.productId)?.name ?? "Rice"}{kind === "RESACK" ? (v.kept.side === "in" ? " (went in)" : " (came out)") : ""}</span><b>{(v.kept.got ?? 0).toLocaleString("en-PH")}{loose(v.kept.productId ?? "") ? " kg" : ""}{v.kept.got !== v.kept.paper ? <small> (paper {v.kept.paper})</small> : null}</b></li>)}</ul>}
                {!amount && kind !== "RESACK" && <p className="pp-recap-total"><span>Total{!selling && <small>{counted.length === 1 ? "1 rice" : `${counted.length} kinds of rice`}</small>}</span><b>{selling ? peso(form.sales.filter((s) => !s.skip).reduce((t, s) => t + saleTotal(form, s.n, setup.products), 0)) : packs || "0"}</b></p>}
              </div>
              <div>
              <div className="pp-say is-info"><i className="bi bi-info-circle-fill" aria-hidden="true"></i><div>{saveDoes(kind, form, { store: detail.locationName, to: toName, owner: setup.owner, suppliers: setup.suppliers })}</div></div>
              {costs.length > 0 && <div className="pp-say is-ask"><i className="bi bi-tag-fill" aria-hidden="true"></i><div><strong>{costs.length === 1 ? "The cost changes" : `The cost of ${costs.length} rice changes`}</strong>
                <ul className="pp-costs">{costs.map((c) => <li key={c.id}><span>{c.name}</span><b>{c.was > 0 ? peso(c.was) : "No cost yet"} <i className="bi bi-arrow-right" role="img" aria-label="to"></i> {peso(c.now)}</b></li>)}</ul>
                <div>{setup.owner ? "After you save, the app asks about the selling price." : "The owner is asked first. Until then the app keeps the old cost."}</div></div></div>}
              {sums && <div className="pp-say is-ask"><i className="bi bi-exclamation-triangle-fill" aria-hidden="true"></i><div>{sums}</div></div>}
              {needsSignature(kind) && (
                <div className="pp-sign">
                  <div className="form-label"><i className="bi bi-pen me-2" aria-hidden="true"></i>{kind === "RESACK" ? `${setup.porters.find((p) => p.id === form.kargadorId)?.name ?? "The porter"} signs here` : "Sign here with your finger"}</div>
                  <SignaturePad onSignature={setSignature} />
                </div>
              )}
              </div>
              </div>
            </>
          )}

          {errors.length > 0 && <div className="alert alert-danger" role="alert">{errors.length === 1 ? errors[0] : <ul className="mb-0 ps-3">{errors.map((e) => <li key={e}>{e}</li>)}</ul>}</div>}
          {warnings && (
            <div id="pp-warn" className="pp-warn" role="alertdialog" aria-label="Look at this first" tabIndex={-1}>
              <h3 className="h5"><i className="bi bi-exclamation-triangle-fill me-2" aria-hidden="true"></i>Look at this first</h3>
              <ul>{warnings.map((w) => <li key={w.code}>{warnedAt === "truck" ? w.text.replaceAll("Save anyway", "Go on anyway") : w.text}{w.doc && DOC_TAB[w.doc.type] && <button type="button" className="btn btn-outline-dark" onClick={() => onNavigate(DOC_TAB[w.doc!.type]!)}>See {w.doc.no}</button>}</li>)}</ul>
              <div className="pp-warn-btns">
                <button type="button" className="btn btn-outline-dark btn-lg" onClick={() => { const at = fixAt(warnings, kind); setWarnings(null); if (at && at !== step) go(at); }}>Go back{neverSaved(warnings) ? " and correct the number" : ""}</button>
                {maybeThere(warnings) && !detail.docs.length && <button type="button" className="btn btn-outline-dark btn-lg" onClick={() => void keepOnly()}>{warnings.some((w) => w.code === "COUNTED") && kind === "DELIVERY" ? "Already counted, keep the paper only" : "Already in the app, keep the paper only"}</button>}
                {!neverSaved(warnings) && <button type="button" className="btn btn-warning btn-lg" onClick={() => void (warnedAt === "truck" ? toTruck : save)(warnings.map((w) => w.code))}>{warnedAt === "truck" ? "Go on anyway" : "Save anyway"}</button>}
              </div>
            </div>
          )}
        </fieldset>
      </div>

      {!readOnly && !warnings && kind !== "UNKNOWN" && (
        <div className="count-bar sticky-above-bar pp-bar">
          <div className="progress-text" aria-live="polite">
            {step === "what" ? (heads.length ? <span className="pp-left"><i className="bi bi-pencil-square me-1" aria-hidden="true"></i>{heads.length === 1 ? "1 thing to fill in" : `${heads.length} things to fill in`}</span> : <span><i className={`bi ${KIND_ICON[kind] ?? "bi-file-text"} me-2`} aria-hidden="true"></i>{detail.kindLabel}, {detail.locationName}</span>) : step === "lines" && !amount ? (
              <>
                {prog.open ? <span className="pp-left"><i className="bi bi-pencil-square me-1" aria-hidden="true"></i>{prog.open === 1 ? "1 line needs you" : `${prog.open} lines need you`}</span> : prog.views.length ? <span className="pp-ok"><i className="bi bi-check-circle-fill me-1" aria-hidden="true"></i>All lines checked</span> : <span>No lines yet</span>}
                {prog.views.length > 0 && <span className="progress" role="progressbar" aria-label="Lines checked" aria-valuemin={0} aria-valuemax={prog.views.length} aria-valuenow={checked}><span className="progress-bar" style={{ width: `${(checked / prog.views.length) * 100}%` }}></span></span>}
                <span className="pp-proven">{prog.views.length > 0 ? `${checked} of ${prog.views.length} ${prog.views.length === 1 ? "line" : "lines"}` : ""}{cost && typeof prog.totalMinor === "number" ? <span className="pp-wide"> · {peso(prog.provenMinor)} of {peso(prog.totalMinor)}</span> : null}</span>
              </>
            ) : step === "sign" ? (needsSignature(kind) && !signature ? "Sign in the box, then save." : "Ready to save.") : null}
            {tried && needList.length > 0 && <ul className="pp-need" role="alert">{needList.map((n) => <li key={n}>{n}</li>)}</ul>}
          </div>
          {nowAt > 0 && <button type="button" className="btn btn-outline-dark btn-lg" disabled={busy} onClick={() => go(steps[nowAt - 1]!.id)}>Back</button>}
          {step === "sign"
            ? <button type="button" className="btn btn-success btn-lg" disabled={busy || (needsSignature(kind) && !signature)} onClick={() => void save()}>{busy ? "Saving…" : kind === "COUNT" ? "Save the count" : "Save"}</button>
            : <button type="button" className={`btn btn-lg ${step === "lines" && prog.open ? "btn-outline-primary" : "btn-success"}`} disabled={busy} onClick={next}>{step === "what" ? amount ? "Yes, next: sign" : "Yes, check the lines" : step === "lines" && prog.open ? askTotals ? "Type the totals" : <>Next line<span className="pp-wide"> to check</span><i className="bi bi-arrow-down ms-2" aria-hidden="true"></i></> : needsSignature(kind) ? "Next: sign" : "Next: save"}</button>}
        </div>
      )}
      {!readOnly && (
        <div className="pp-end">
          <button type="button" className="btn btn-outline-dark" disabled={busy} onClick={onBack}>Finish later</button>
          {step === "what" && !detail.docs.length && <button type="button" className="btn btn-outline-danger" disabled={busy} onClick={() => void throwAway()}>Throw away</button>}
          {!detail.docs.length && (kind === "DELIVERY" || toHere) && step === "what" && <button type="button" className="btn btn-outline-dark" disabled={busy} onClick={() => void keepOnly()}>Keep the paper only</button>}
          <span className="pp-soft">{detail.takenBy} took this photo. {GOT_WORD[kind as PaperKind] ? "The app keeps your work as you go." : ""}</span>
        </div>
      )}
    </div>
  );
}
