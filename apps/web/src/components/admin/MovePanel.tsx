"use client";

// Move stock: one step — pick from, to, product and how many. Both counts change at once and a record is kept.
// Staff can move rice out of, or into, their own store.
// A receipt prints right after every move (also when it waits on the tablet for the server), and every
// move in the list has its own Receipt button. The list shows one day or a date range.

import { useCallback, useEffect, useState } from "react";
import { API_URL } from "../../config";
import { adminHeaders } from "../../lib/admin";
import { toast } from "../../lib/toast";
import { QUEUE_EVENT, queuedSteps, sendStep } from "../../lib/offlineQueue";
import { offlineRef } from "../../lib/offlineCache";
import { printSlip, type Slip } from "../../lib/slip-print";
import StoreBar from "./StoreBar";
import { peso } from "../../lib/number-format";
import PaperButton from "./PaperButton";
import { useVoiceData, useVoiceForm } from "./VoiceForm";
import { addMoves, type MoveLine } from "../../lib/voice-moves";
import { usePosKeys } from "../../lib/pos-keys";
import { manyWords, type SaveStep } from "../../lib/voice-yes";

interface Place { id: string; name: string; code: string | null; isActive: boolean }
interface ProductOption { id: string; name: string }
interface MoveRow { id: string; docNumber: string | null; productName: string; quantity: number; from: string; to: string; note: string | null; at: string; byVoice?: boolean; profitShareMinor?: number | null; undone?: boolean; canUndo?: boolean }
type Body = { message?: string; errors?: string[]; docNumber?: string; profitShareMinor?: number };

/** Owner/manager only (the server leaves it out for staff): the profit share this move booked for the store it came from. */
const shareLines = (share: number | null | undefined, from: string, to: string) =>
  !share ? [] : share > 0 ? [{ label: `Profit share ${to} owes ${from}`, value: peso(share) }] : [{ label: `Profit share taken back (rice back at ${to})`, value: peso(-share) }];
type Range = "today" | "yesterday" | "week" | "custom";

// Moves made while the server could not be reached wait on this tablet; each keeps its receipt (the queue "view") to reprint.
const waitingMoves = (): Slip[] => queuedSteps().filter((s) => s.path === "/admin/moves" && s.view).map((s) => s.view as Slip);
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const DAY = 86_400_000;
/** The from/to times (ISO) for the chosen day or dates; empty when a picked date is missing. */
function rangeOf(range: Range, customFrom: string, customTo: string): { from?: string; to?: string } {
  const today = startOfDay(new Date());
  if (range === "today") return { from: today.toISOString() };
  if (range === "yesterday") return { from: new Date(today.getTime() - DAY).toISOString(), to: new Date(today.getTime() - 1).toISOString() };
  if (range === "week") return { from: new Date(today.getTime() - 6 * DAY).toISOString() };
  const at = (v: string) => { const [y = 0, m = 1, d = 1] = v.split("-").map(Number); return new Date(y, m - 1, d); };
  return {
    ...(customFrom ? { from: at(customFrom).toISOString() } : {}),
    ...(customTo ? { to: new Date(at(customTo).getTime() + DAY - 1).toISOString() } : {}),
  };
}
const RANGES: [Range, string][] = [["today", "Today"], ["yesterday", "Yesterday"], ["week", "Last 7 days"], ["custom", "Pick dates"]];

export default function MovePanel() {
  const [places, setPlaces] = useState<Place[]>([]);
  const [products, setProducts] = useState<ProductOption[]>([]);
  // Kilo rice is not moved; kept only so the voice card can say so.
  const [kiloRice, setKiloRice] = useState<ProductOption[]>([]);
  const [home, setHome] = useState<string | null>(null);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [productId, setProductId] = useState("");
  const [qty, setQty] = useState("1");
  const [note, setNote] = useState("");
  const [next, setNext] = useState<MoveLine[]>([]); // said by voice, waiting for their turn on the form
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rows, setRows] = useState<MoveRow[]>([]);
  const [storeName, setStoreName] = useState("");
  const [receipt, setReceipt] = useState<Slip | null>(null);
  const [undoing, setUndoing] = useState<string | null>(null);
  useEffect(() => { void fetch(`${API_URL}/admin/settings`, { headers: adminHeaders() }).then((r) => (r.ok ? r.json() : null)).then((d) => setStoreName(d?.name ?? "")).catch(() => {}); }, []);
  // Every move prints its receipt right away. If the printer is not connected, the
  // "Printer not connected" box keeps it and offers Connect printer — no error.
  useEffect(() => { if (receipt) printSlip(receipt); }, [receipt]);
  const [waiting, setWaiting] = useState<Slip[]>([]);
  const [range, setRange] = useState<Range>("today");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [loading, setLoading] = useState(false);
  const slip = (m: { docNumber: string | null; at: Date | string; from: string; to: string; productName: string; quantity: number; note?: string | null; profitShareMinor?: number | null }): Slip => ({
    storeName: storeName || "SAM STORE", title: "MOVE STOCK RECEIPT", reference: m.docNumber, when: new Date(m.at).toLocaleString("en-PH"),
    lines: [{ label: "From", value: m.from }, { label: "To", value: m.to }, ...shareLines(m.profitShareMinor, m.from, m.to), ...(m.note && m.note !== "Moved" ? [{ label: "Note", value: m.note }] : [])],
    rows: [{ name: m.productName, qty: String(m.quantity) }],
    signatures: [{ role: "Moved by", name: "" }, { role: "Received by", name: "" }], widthMm: 58,
  });

  const loadRows = useCallback(async () => {
    const q = new URLSearchParams(rangeOf(range, customFrom, customTo));
    setLoading(true);
    try {
      const r = await fetch(`${API_URL}/admin/moves${q.toString() ? `?${q}` : ""}`, { headers: adminHeaders() });
      if (r.ok) setRows(((await r.json()).moves ?? []) as MoveRow[]);
    } finally {
      setLoading(false);
    }
  }, [range, customFrom, customTo]);
  useEffect(() => { void loadRows().catch(() => {}); }, [loadRows]);
  useEffect(() => {
    let count = waitingMoves().length;
    const refresh = () => {
      const now = waitingMoves();
      setWaiting(now);
      if (now.length < count) void loadRows().catch(() => {}); // one was uploaded: it now shows in the list
      count = now.length;
    };
    refresh();
    window.addEventListener(QUEUE_EVENT, refresh);
    return () => window.removeEventListener(QUEUE_EVENT, refresh);
  }, [loadRows]);

  const undo = async (m: MoveRow) => {
    setBusy(true); setError(null);
    try {
      const r = await fetch(`${API_URL}/admin/moves/${m.id}/undo`, { method: "POST", headers: adminHeaders() });
      const d = (await r.json().catch(() => null)) as Body | null;
      if (!r.ok) { setError(d?.errors?.join(", ") ?? d?.message ?? "Could not undo the move"); return; }
      toast(`${m.docNumber ?? "Move"} undone: ${m.quantity} × ${m.productName} back at ${m.from}`);
      setUndoing(null);
      await loadRows();
    } catch {
      setError("No internet. Undo needs the internet.");
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    (async () => {
      const [me, locs, ps] = await Promise.all([
        fetch(`${API_URL}/admin/me/rice`, { headers: adminHeaders() }).then((r) => (r.ok ? r.json() : null)),
        fetch(`${API_URL}/admin/warehouses`, { headers: adminHeaders() }).then((r) => (r.ok ? r.json() : null)),
        fetch(`${API_URL}/admin/products`, { headers: adminHeaders() }).then((r) => (r.ok ? r.json() : null)),
      ]);
      const active = ((locs?.warehouses ?? []) as Place[]).filter((l) => l.isActive);
      setPlaces(active);
      // 2026-11-22: a store login SENDS from its own store (the server refuses taking another store's rice).
      setHome(me?.homeLocationId ?? null);
      setFrom(me?.homeLocationId ?? active[0]?.id ?? "");
      setTo(active.find((l) => l.id !== (me?.homeLocationId ?? active[0]?.id))?.id ?? "");
      // Kilo rice stays at its store (kept in grams; "1" would be 1 gram): move whole sacks and open them there.
      const all = ((ps?.products ?? ps?.items ?? []) as (ProductOption & { stockBaseUnit?: string | null; stockBaseQuantity?: number | null; isActive?: boolean })[]).filter((p) => p.isActive !== false);
      const loose = (p: { stockBaseUnit?: string | null; stockBaseQuantity?: number | null }) => p.stockBaseUnit === "g" && p.stockBaseQuantity === 1;
      setProducts(all.filter((p) => !loose(p)).map((p) => ({ id: p.id, name: p.name })));
      setKiloRice(all.filter(loose).map((p) => ({ id: p.id, name: p.name })));
    })().catch(() => setError("Could not load the stores"));
  }, []);

  const n = Number(qty || "0");
  const fromName = places.find((p) => p.id === from)?.name;
  const toName = places.find((p) => p.id === to)?.name;
  const ready = !!from && !!to && from !== to && !!productId && n >= 1;

  // Voice (2026-12-19): "ilipat limang sako Alsa sa Lipa" fills from, to, rice and how many. "Move now" stays the tap.
  // 2026-12-25: several moves in one go wait under "Next moves" and fill the form one by one. A spoken "Yes, move" (after
  // the read-back) moves them all: the only stock change a voice saves by itself, as a move needs no signature.
  const nameOf = (id: string) => products.find((p) => p.id === id)?.name ?? "Rice";
  const placeOf = (id: string) => places.find((p) => p.id === id)?.name ?? "";
  const fillForm = (m: MoveLine) => { setFrom(m.from); setTo(m.to); setProductId(m.productId); setQty(String(m.qty)); };
  const posKeys = usePosKeys();
  const voice = useVoiceForm<{ from: string; to: string; productId: string; qty: string; next: MoveLine[]; note?: string }>({
    kind: "move", locationId: from, placeName: fromName ?? "", keys: posKeys.on,
    hidden: !from || busy,
    getCtx: () => ({
      kind: "move", here: from, locations: vdata.locations.length ? vdata.locations : places.map((p) => ({ id: p.id, name: p.name, code: p.code, type: "STORE" })),
      moveFrom: home ? [home] : places.map((p) => p.id), moveTo: places.map((p) => p.id),
      now: Object.fromEntries([...next].reverse().map((m) => [m.productId, m.qty] as const).concat(productId ? [[productId, n] as const] : [])),
      items: [...products.map((p) => ({ ...p, loose: false })), ...kiloRice.map((p) => ({ ...p, loose: true }))].map((p) => ({ id: p.id, name: p.name, loose: p.loose, priceMinor: 0, costMinor: null, stock: vdata.stock.get(p.id) ?? {}, tracked: !p.loose })),
    }),
    autoSave: true, settled: () => vdata.locations.length > 0, pickPlace: home ? undefined : (id) => { setFrom(id); if (id === to) setTo(""); },
    save: () => {
      const all: MoveLine[] = [...(productId ? [{ productId, qty: n, from, to }] : []), ...next];
      if (!all.length) return null;
      const open = all.find((m) => !m.to || m.to === m.from);
      if (open) return `${nameOf(open.productId)}: choose where to first.`;
      if (all.some((m) => m.qty < 1)) return "Type how many first.";
      const one = all.every((m) => m.from === all[0]!.from && m.to === all[0]!.to);
      const lines = all.map((m) => ({ name: nameOf(m.productId), qty: m.qty, sub: one ? undefined : `${placeOf(m.from)} → ${placeOf(m.to)}` }));
      // More than the store has, all the moves of one rice together.
      const over = all.filter((m, i) => all.findIndex((x) => x.productId === m.productId && x.from === m.from) === i)
        .map((m) => ({ m, want: all.filter((x) => x.productId === m.productId && x.from === m.from).reduce((t, x) => t + x.qty, 0), left: vdata.stock.get(m.productId)?.[m.from] }))
        .filter((x) => x.left !== undefined && x.want > x.left);
      const warn = [manyWords(lines), ...over.map((x) => `${placeOf(x.m.from)} has only ${x.left} ${nameOf(x.m.productId)}.`)].filter(Boolean).join(" ");
      const step: SaveStep = {
        action: "move", lines, warn: warn || null,
        title: one ? `Move to ${placeOf(all[0]!.to)}?` : `Move ${all.length} lines?`,
        say: one ? `Move from ${placeOf(all[0]!.from)} to ${placeOf(all[0]!.to)}.` : `Move ${all.map((m) => `${nameOf(m.productId)} to ${placeOf(m.to)}`).join(", ")}.`,
        run: (byVoice) => moveAll(all, byVoice),
      };
      return step;
    },
    command: (c) => {
      if (c.name === "past") { const d = c.target === "yesterday" || c.target === "week" ? c.target : "today"; setRange(d); window.setTimeout(() => document.getElementById("mv-list")?.scrollIntoView({ block: "start" }), 50); return true; }
      if (c.name === "print_last") {
        const last = receipt ?? waiting[waiting.length - 1] ?? (rows.find((m) => !m.undone) ? slip(rows.find((m) => !m.undone)!) : null);
        if (!last) return "No move on these days to print.";
        printSlip(last); return "The last move is printing.";
      }
      return false;
    },
    snapshot: () => ({ from, to, productId, qty, next, note }),
    restore: (v) => { setFrom(v.from); setTo(v.to); setProductId(v.productId); setQty(v.qty); setNext(v.next ?? []); setNote(v.note ?? ""); },
    isEmpty: (v) => !v.productId && !v.next?.length,
    keepAs: products.length && places.length ? `move:${home ?? "all"}` : "",
    lines: () => [...(productId ? [{ key: "form", productId, qty: n }] : []), ...next.map((m, i) => ({ key: `next-${i}`, productId: m.productId, qty: m.qty }))],
    apply: async (plan) => {
      const r = addMoves({ productId, qty: n || 1, from, to }, next, plan);
      if (plan.note) setNote(plan.note.slice(0, 200)); else if (plan.clear) setNote("");
      fillForm(r.form); setNext(r.next); setReceipt(null);
      if (!r.form.productId) return plan.note ? `Note: ${plan.note}` : "Form cleared.";
      return `Filled: ${r.form.qty} × ${nameOf(r.form.productId)}${r.form.to ? ` to ${placeOf(r.form.to)}` : ", choose where to"}${r.next.length ? `, and ${r.next.length} more waiting` : ""}. Tap Move now.`;
    },
  });
  const vdata = useVoiceData(voice.can);

  /** After a move: the next one said by voice fills the form, else it is empty again. */
  const nextUp = () => {
    voice.saved(next.length > 0);
    setNote("");
    if (next.length) { fillForm(next[0]!); setNext(next.slice(1)); } else { setQty("1"); setProductId(""); }
  };

  /** Send one move; its receipt prints either way. null = moved (or waiting on this tablet), else the server's reason. */
  const sendMove = async (m: MoveLine, byVoice: boolean): Promise<string | null> => {
    const productName = products.find((p) => p.id === m.productId)?.name ?? "";
    const [a, b] = [placeOf(m.from), placeOf(m.to)];
    const made = slip({ docNumber: null, at: new Date(), from: a, to: b, productName, quantity: m.qty, note: note.trim() });
    const offline: Slip = { ...made, reference: offlineRef(String(Date.now())), footer: "Saved on this tablet · uploads when online." };
    const r = await sendStep("/admin/moves", { fromLocationId: m.from, toLocationId: m.to, productId: m.productId, quantity: m.qty, note, ...(byVoice ? { byVoice: true } : {}) }, `Move ${productName}`.trim(), offline);
    // The server could not be reached: the move waits on the tablet, and its receipt still prints now.
    if (r.status === "queued") { setReceipt(offline); return null; }
    const d = r.data as Body | null;
    if (!r.ok) return d?.errors?.join(", ") ?? d?.message ?? "The move did not go through";
    toast(`Moved ${m.qty} — ${d?.docNumber ?? "done"}`);
    setReceipt({ ...made, reference: d?.docNumber ?? null, lines: [{ label: "From", value: a }, { label: "To", value: b }, ...shareLines(d?.profitShareMinor, a, b), ...(made.lines ?? []).filter((l) => l.label === "Note")] });
    return null;
  };
  const submit = async () => {
    setBusy(true); setError(null);
    const why = await sendMove({ productId, qty: n, from, to }, false);
    setBusy(false);
    if (why) { setError(why); return; }
    nextUp();
    void loadRows().catch(() => {});
  };
  /** After "Yes, move": every line in turn. What was moved stays moved; a refused one stays on the form with the reason. */
  const moveAll = async (all: MoveLine[], byVoice: boolean): Promise<string | null> => {
    const waitingBefore = waitingMoves().length;
    setError(null);
    const left: { m: MoveLine; why: string }[] = [];
    for (const m of all) { const why = await sendMove(m, byVoice); if (why) left.push({ m, why }); }
    voice.saved(left.length > 0);
    vdata.reload();
    void loadRows().catch(() => {});
    if (left.length) {
      fillForm(left[0]!.m); setNext(left.slice(1).map((x) => x.m));
      setError(left.map((x) => `${nameOf(x.m.productId)} not moved: ${x.why}`).join(" · "));
      return all.length > left.length ? `${all.length - left.length} moved, ${left.length} not. The one left is on the form with the reason.` : "Not moved. The reason is on the form.";
    }
    setNote(""); setQty("1"); setProductId(""); setNext([]);
    const what = all.map((m) => `${m.qty} × ${nameOf(m.productId)}`).join(", ");
    return waitingMoves().length > waitingBefore ? `Saved on this tablet, uploads when online: ${what}.` : `Moved: ${what}.`;
  };

  return (
    <div className="container py-3" style={{ maxWidth: 640 }}>
      <div className="d-flex flex-wrap align-items-center gap-2 mb-3">
        <h5 className="mb-0 me-auto">Move stock</h5>
        <PaperButton kind="MOVE" locationId={from || null} />
        {voice.speak("inline")}
      </div>
      {voice.overlays}
      {voice.floating}
      {voice.kept}
      {error && !undoing && <div className="alert alert-danger py-2">{error}</div>}
      <StoreBar label="Sending from" locations={places} value={from} homeLocationId={home} includeBuffer onPick={(id) => { setFrom(id); if (id === to) setTo(""); }} />
      <div className="mb-3">
        <div className="small text-muted mb-1">Sending to</div>
        <div className="d-flex flex-wrap gap-2">
          {places.filter((p) => p.id !== from).map((p) => (
            <button key={p.id} type="button" className={`btn btn-lg ${p.id === to ? "btn-dark" : "btn-outline-dark"}`} onClick={() => setTo(p.id)}>{p.name}</button>
          ))}
        </div>
        {home && <div className="small text-muted mt-1">You send rice from your own store. To get rice from another store, ask that store to send it.</div>}
      </div>
      <label className="form-label small text-muted" htmlFor="mv-product">Product</label>
      <select id="mv-product" className="form-select form-select-lg mb-3" value={productId} onChange={(e) => setProductId(e.target.value)}>
        <option value="">Choose the product…</option>
        {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
      <label className="form-label small text-muted" htmlFor="mv-qty">How many</label>
      <div className="input-group input-group-lg mb-3" style={{ maxWidth: 280 }}>
        <button type="button" className="btn btn-outline-dark" style={{ minWidth: 64, fontSize: 28 }} aria-label="One less" disabled={n <= 1} onClick={() => setQty(String(Math.max(1, n - 1)))}>−</button>
        <input id="mv-qty" className="form-control text-center" style={{ fontSize: 28 }} inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value.replace(/\D/g, "").slice(0, 5))} />
        <button type="button" className="btn btn-outline-dark" style={{ minWidth: 64, fontSize: 28 }} aria-label="One more" onClick={() => setQty(String(n + 1))}>+</button>
      </div>
      <input className="form-control mb-3" placeholder="Note (optional)" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
      {ready && <div className="alert alert-light border py-2">Move {n} × {products.find((p) => p.id === productId)?.name} from <b>{fromName}</b> to <b>{toName}</b>. Both counts change now.</div>}
      <button type="button" className="btn btn-success btn-lg w-100 mb-4" disabled={!ready || busy} onClick={() => void submit()}>{busy ? "Moving…" : "Move now"}</button>
      {next.length > 0 && (
        <section className="card mb-4" aria-labelledby="mv-next">
          <div className="card-body py-2">
            <h2 id="mv-next" className="h6 mb-1">Next moves ({next.length})</h2>
            <p className="text-muted mb-1">Each one fills the form after you tap Move now.</p>
            <ul className="list-unstyled mb-0">
              {next.map((m, i) => (
                <li key={`${m.productId}-${m.from}-${m.to}`} className="d-flex align-items-center gap-2 border-top py-1">
                  <span className="me-auto" style={{ minWidth: 0, overflowWrap: "anywhere" }}><b>{m.qty} × {nameOf(m.productId)}</b> {placeOf(m.from)} → {m.to ? placeOf(m.to) : "choose where to"}</span>
                  <button type="button" className="btn btn-outline-danger flex-shrink-0" style={{ minWidth: 48, minHeight: 48 }} aria-label={`Remove ${nameOf(m.productId)} from the next moves`} onClick={() => setNext(next.filter((_, j) => j !== i))}><i className="bi bi-trash" aria-hidden="true"></i></button>
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}

      {receipt && (
        <div className="alert alert-success d-flex flex-wrap align-items-center gap-2" role="status">
          <span className="me-auto fw-semibold">{receipt.reference?.startsWith("OFFLINE-") ? "Saved on this tablet — uploads when online" : "Moved"}{receipt.reference ? ` — ${receipt.reference}` : ""}</span>
          <button type="button" className="btn btn-dark" onClick={() => printSlip(receipt)}><i className="bi bi-printer me-1" aria-hidden="true"></i>Print again</button>
          <button type="button" className="btn btn-outline-secondary" onClick={() => setReceipt(null)}>Close</button>
        </div>
      )}
      <h6 className="mb-2" id="mv-list">Moves</h6>
      <div className="d-flex flex-wrap gap-2 mb-2" role="group" aria-label="Day">
        {RANGES.map(([id, label]) => (
          <button key={id} type="button" className={`btn rounded-pill ${range === id ? "btn-dark" : "btn-outline-dark"}`} aria-pressed={range === id} onClick={() => setRange(id)}>{label}</button>
        ))}
      </div>
      {range === "custom" && (
        <div className="d-flex flex-wrap gap-2 align-items-end mb-2">
          <div><label className="form-label small mb-0" htmlFor="mv-from">From</label><input id="mv-from" className="form-control" type="date" value={customFrom} max={customTo || undefined} onChange={(e) => setCustomFrom(e.target.value)} /></div>
          <div><label className="form-label small mb-0" htmlFor="mv-to">To</label><input id="mv-to" className="form-control" type="date" value={customTo} min={customFrom || undefined} onChange={(e) => setCustomTo(e.target.value)} /></div>
        </div>
      )}
      {waiting.length > 0 && (
        <ul className="list-group mb-2">
          {waiting.map((w) => (
            <li key={w.reference} className="list-group-item small d-flex align-items-center gap-2">
              <div className="me-auto">
                <b>{w.rows?.[0]?.qty} × {w.rows?.[0]?.name}</b> · {w.lines?.find((l) => l.label === "From")?.value} → {w.lines?.find((l) => l.label === "To")?.value}
                <div className="text-muted">{w.reference} · {w.when} · <span className="badge text-bg-warning">Waiting to upload</span></div>
              </div>
              <button type="button" className="btn btn-outline-dark text-nowrap" onClick={() => printSlip(w)}><i className="bi bi-receipt me-1" aria-hidden="true"></i>Receipt</button>
            </li>
          ))}
        </ul>
      )}
      <p className="small text-muted mb-2" aria-live="polite">
        {loading ? "Loading…" : `${rows.length} move${rows.length === 1 ? "" : "s"} · ${rows.reduce((t, m) => t + m.quantity, 0)} moved`}
      </p>
      {rows.length === 0 ? <p className="text-muted small">{range === "custom" && !customFrom && !customTo ? "Pick the dates." : "No moves on these days."}</p> : (
        <ul className="list-group">
          {rows.map((m) => (
            <li key={m.id} className={`list-group-item small${m.undone ? " text-muted" : ""}`}>
              <div className="d-flex flex-wrap align-items-center gap-2">
                <div className="me-auto" style={{ flex: "1 1 12rem", minWidth: 0, overflowWrap: "anywhere" }}>
                  <b className={m.undone ? "text-decoration-line-through" : ""}>{m.quantity} × {m.productName}</b> · {m.from} → {m.to}
                  {m.undone && <span className="badge text-bg-secondary ms-2">Undone</span>}
                  {m.byVoice && <span className="badge text-bg-light border ms-2"><i className="bi bi-mic me-1" aria-hidden="true"></i>by voice</span>}
                  {!!m.profitShareMinor && !m.undone && <div className="text-info-emphasis">{m.profitShareMinor > 0 ? `Profit share ${m.to} owes ${m.from}: ${peso(m.profitShareMinor)}` : `Profit share taken back: ${peso(-m.profitShareMinor)}`}</div>}
                  <div className="text-muted">{m.docNumber} · {new Date(m.at).toLocaleString("en-PH")}{m.note && m.note !== "Moved" ? ` · ${m.note}` : ""}</div>
                </div>
                {m.canUndo && undoing !== m.id && <button type="button" className="btn btn-outline-danger text-nowrap" disabled={busy} onClick={() => { setError(null); setUndoing(m.id); }}><i className="bi bi-arrow-counterclockwise me-1" aria-hidden="true"></i>Undo</button>}
                {!m.undone && <button type="button" className="btn btn-outline-dark text-nowrap" aria-label={`Receipt ${m.docNumber ?? ""}`.trim()} onClick={() => printSlip(slip(m))}><i className="bi bi-receipt me-1" aria-hidden="true"></i>Receipt</button>}
              </div>
              {undoing === m.id && (
                <div className="border border-danger-subtle rounded p-2 mt-2 bg-danger-subtle bg-opacity-25" role="group" aria-label={`Undo ${m.docNumber ?? "move"}`}>
                  {error && <div className="alert alert-danger py-2 mb-2" role="alert">{error}</div>}
                  <div className="mb-2">Send {m.quantity} × {m.productName} back from {m.to} to {m.from}?{m.profitShareMinor ? " The profit share comes off too." : ""}</div>
                  <div className="d-flex flex-wrap gap-2">
                    <button type="button" className="btn btn-danger flex-grow-1 text-nowrap" style={{ minHeight: 44 }} disabled={busy} aria-busy={busy} onClick={() => void undo(m)}>{busy ? "Undoing…" : "Yes, undo the move"}</button>
                    <button type="button" className="btn btn-outline-secondary text-nowrap" style={{ minHeight: 44 }} disabled={busy} onClick={() => setUndoing(null)}>Keep it</button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
