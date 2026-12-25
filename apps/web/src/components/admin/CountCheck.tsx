"use client";

// Rice Ops — the check step of a count, before it is submitted: only the items that differ, each with
// the difference, "Count again" (once is enough; the first number is kept) and the reason why.
// Reasons are labels recorded by hand: they never create a sale, a write-off or a charge.

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { API_URL } from "../../config";
import { adminHeaders } from "../../lib/admin";
import { differenceText, pesoText as peso } from "../../lib/count-view";
import { kg } from "../../lib/number-format";
import { photoToJpeg } from "../../lib/photo";
import { toast } from "../../lib/toast";
import { usePosKeys } from "../../lib/pos-keys";
import SignaturePad from "./SignaturePad";
import { useVoiceForm } from "./VoiceForm";

type ApiBody = { message?: string; errors?: string[] } & Record<string, unknown>;
const errText = (d: ApiBody | null, f: string) => d?.errors?.join(", ") ?? d?.message ?? f;
const qty = (loose: boolean, n: number) => (loose ? kg(n) : `${n}`);
/** The reason that means "a customer took it and paid": these shortages can become walk-in sales. */
const SOLD = "UNRINGED";

async function call(method: "GET" | "POST", path: string, body?: unknown) {
  const res = await fetch(`${API_URL}${path}`, { method, headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...adminHeaders() }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { ok: res.ok, data: (await res.json().catch(() => null)) as ApiBody | null };
}

interface DiffLine {
  productId: string; name: string; loose: boolean; countedQty: number; expectedQty: number; varianceQty: number; varianceValueMinor?: number;
  firstCountedQty: number | null; reason: string | null; note: string | null; reasons: { code: string; label: string }[]; asksRecount: boolean;
}
interface OpenedSack { variety: string; sacks: number; kg: number; sackName: string; looseName: string; unexplainedKg: number }
interface Check {
  id: string; docNumber: string; counted: number; correct: number; notCounted: number; recountLimitMinor: number; lookLimitMinor: number; lines: DiffLine[];
  openedSacks: OpenedSack[]; openedAutomatic: boolean;
}

export default function CountCheck({ countId, docNumber, locationId, placeName, onBack, onSubmitted, closing = false, steps }: {
  countId: string; docNumber: string;
  /** The store being counted (for Speak). */
  locationId: string; placeName: string;
  onBack: () => void; onSubmitted: (data: ApiBody) => void;
  /** "Close the store": the one-tap "all short = sold to walk-ins" comes first. */
  closing?: boolean;
  /** The step bar of "Close the store", shown above the heading. */
  steps?: ReactNode;
}) {
  const [check, setCheck] = useState<Check | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [again, setAgain] = useState<{ productId: string; value: string } | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [sig, setSig] = useState<string | null>(null);
  const [photo, setPhoto] = useState<string | null>(null);
  const [resack, setResack] = useState<Record<string, boolean>>({});
  const [changing, setChanging] = useState<Record<string, boolean>>({}); // reason buttons shown again for a line that has one

  const load = useCallback(async () => {
    const r = await call("GET", `/admin/counts/${countId}/check`);
    if (!r.ok) { setError(errText(r.data, "Could not check the count")); return; }
    const c = r.data as unknown as Check;
    setCheck(c);
    setNotes((cur) => ({ ...Object.fromEntries(c.lines.map((l) => [l.productId, l.note ?? ""])), ...cur }));
  }, [countId]);
  useEffect(() => { void load(); }, [load]);

  const setReasons = async (list: { productId: string; reason: string; note?: string }[]): Promise<boolean> => {
    setError(null);
    const by = new Map(list.map((x) => [x.productId, x] as const));
    setCheck((c) => c && { ...c, lines: c.lines.map((x) => (by.has(x.productId) ? { ...x, reason: by.get(x.productId)!.reason, note: by.get(x.productId)!.note ?? x.note } : x)) });
    const r = await call("POST", `/admin/counts/${countId}/reasons`, { lines: list.map((x) => ({ productId: x.productId, reason: x.reason, note: x.note ?? (notes[x.productId] || undefined) })) });
    if (!r.ok) { setError(errText(r.data, list.length === 1 ? "Could not save the reason" : "Could not save the reasons")); await load(); }
    return r.ok;
  };
  const setReason = async (l: DiffLine, reason: string) => { await setReasons([{ productId: l.productId, reason }]); };
  /** One tap: every short item without a reason yet is "Sold but not rung up" (one call for all). */
  const allShort = async (code: string) => {
    if (!check) return;
    const todo = check.lines.filter((l) => l.varianceQty < 0 && !l.reason && l.reasons.some((r) => r.code === code));
    if (!todo.length) return;
    setBusy(true);
    const ok = await setReasons(todo.map((l) => ({ productId: l.productId, reason: code })));
    setBusy(false);
    if (ok) toast(`${todo.length} item${todo.length === 1 ? "" : "s"}: ${todo[0]!.reasons.find((r) => r.code === code)?.label ?? code}`);
  };
  const allShortSold = () => allShort(SOLD);
  const saveNote = async (l: DiffLine) => {
    if (!l.reason || (notes[l.productId] ?? "") === (l.note ?? "")) return;
    const r = await call("POST", `/admin/counts/${countId}/reasons`, { lines: [{ productId: l.productId, reason: l.reason, note: notes[l.productId] || undefined }] });
    if (!r.ok) setError(errText(r.data, "Could not save the note")); else await load();
  };
  const recount = async () => {
    if (!again) return;
    const l = check?.lines.find((x) => x.productId === again.productId);
    if (!l || again.value.trim() === "") return;
    setBusy(true); setError(null);
    const r = await call("POST", `/admin/counts/${countId}/lines`, { lines: [{ productId: l.productId, counted: l.loose ? again.value : Number(again.value) }] });
    setBusy(false);
    if (!r.ok) { setError(errText(r.data, "Could not save")); return; }
    setAgain(null);
    toast("Counted again");
    await load();
  };
  const takePhoto = async (file: File | undefined) => {
    if (!file) return;
    try { setPhoto(await photoToJpeg(file)); } catch (e) { setError(e instanceof Error ? e.message : "Could not read the photo"); }
  };
  const submit = async () => {
    setBusy(true); setError(null);
    const signatures: { signerKind: string; imagePng: string | null }[] = [{ signerKind: "STAFF", imagePng: sig }];
    if (photo) signatures.push({ signerKind: "SLIP_PHOTO", imagePng: photo });
    const recordResack = Object.keys(resack).filter((v) => resack[v]);
    const r = await call("POST", `/admin/counts/${countId}/submit`, { signatures, recordResack });
    setBusy(false);
    if (!r.ok) { setError(errText(r.data, "Could not submit")); return; }
    onSubmitted(r.data ?? {});
  };

  // Voice (2026-12-25): "Alsa natapon, Planters pinamigay", "lahat ng kulang nabenta". Reasons are saved, so the card
  // always shows first. A new number only opens "Count again" filled in. "Yes, submit" goes to the signature, which stays a tap.
  const posKeys = usePosKeys();
  const voice = useVoiceForm<null>({
    kind: "countcheck", locationId, placeName, keys: posKeys.on, hidden: !check || busy,
    getCtx: () => {
      const lines = check?.lines ?? [];
      return {
        kind: "countcheck", here: locationId, locations: [], only: lines.map((l) => l.productId),
        now: Object.fromEntries(lines.map((l) => [l.productId, l.loose ? l.countedQty / 1000 : l.countedQty])),
        differs: Object.fromEntries(lines.map((l) => [l.productId, { short: l.varianceQty < 0, reason: l.reason, whys: l.reasons }])),
        items: lines.map((l) => ({ id: l.productId, name: l.name, loose: l.loose, priceMinor: 0, costMinor: null, stock: {}, tracked: false })),
      };
    },
    save: () => {
      if (!check) return null;
      const open = check.lines.filter((l) => !l.reason).length;
      if (open) return `Choose a reason for ${open} item${open === 1 ? "" : "s"} first.`;
      return {
        action: "submit", title: "Submit the count?", say: `Submit the count. ${check.counted} counted, ${check.lines.length} differ.`, sign: "Submit the count", warn: null,
        lines: check.lines.map((l) => ({ name: l.name, qty: l.loose ? l.countedQty / 1000 : l.countedQty, loose: l.loose, sub: differenceText(l.loose, l.varianceQty) })),
        run: () => { document.getElementById("cc-sign")?.scrollIntoView({ block: "center" }); return "Now sign, then tap Submit the count."; },
      };
    },
    command: (c) => {
      if (c.name === "photo") { document.getElementById("count-photo")?.scrollIntoView({ block: "center" }); return "Tap the photo button here."; }
      if (c.name !== "opened_sack") return false;
      const todo = check?.openedAutomatic ? [] : check?.openedSacks ?? [];
      if (!todo.length) return "No opened sack is waiting for an answer.";
      setResack((cur) => ({ ...cur, ...Object.fromEntries(todo.map((x) => [x.variety, true])) }));
      return `Ticked: ${todo.map((x) => x.variety).join(", ")}, recorded as a resack when you submit.`;
    },
    lines: () => (check?.lines ?? []).map((l) => ({ key: l.productId, productId: l.productId, qty: l.loose ? l.countedQty / 1000 : l.countedQty })),
    apply: async (plan) => {
      if (plan.reasons.length) {
        const ok = await setReasons(plan.reasons.map((r) => ({ productId: r.productId, reason: r.why, ...(r.note ? { note: r.note } : {}) })));
        if (ok) { setNotes((cur) => ({ ...cur, ...Object.fromEntries(plan.reasons.filter((r) => r.note).map((r) => [r.productId, r.note!])) })); toast(plan.reasons.length === 1 ? "Reason saved" : `${plan.reasons.length} reasons saved`); }
      }
      if (plan.allShort) await allShort(plan.allShort);
      const redo = plan.fills.find((f) => f.qty !== null);
      if (redo) {
        setAgain({ productId: redo.productId, value: String(redo.qty) });
        return `${check?.lines.find((l) => l.productId === redo.productId)?.name ?? "Rice"}: tap Save on its line to count it again.`;
      }
      return null;
    },
  });

  if (!check) return <div style={{ maxWidth: 720 }}>{error ? <div className="alert alert-danger">{error}</div> : <p className="text-muted">Checking the count…</p>}<button type="button" className="btn btn-outline-secondary" onClick={onBack}>← Back to counting</button></div>;
  const noReason = check.lines.filter((l) => !l.reason).length;
  const needPhoto = check.lines.some((l) => Math.abs(l.varianceValueMinor ?? 0) >= check.lookLimitMinor && check.lookLimitMinor > 0);
  const shortOpen = check.lines.filter((l) => l.varianceQty < 0 && !l.reason && l.reasons.some((r) => r.code === SOLD)).length;
  const shortAll = check.lines.filter((l) => l.varianceQty < 0).length;
  return (
    <div style={{ maxWidth: 720 }}>
      <button type="button" className="btn btn-link px-0 mb-2" onClick={onBack}>← Back to counting</button>
      {steps}
      <div className="d-flex flex-wrap align-items-center gap-2 mb-2">
        <h2 className="h5 mb-0 me-auto">{docNumber} · Check the count</h2>
        {voice.speak("inline")}
      </div>
      {voice.overlays}
      {voice.floating}
      <p className="mb-2">
        {check.counted} item{check.counted === 1 ? "" : "s"} counted · <strong className="text-success">{check.correct} correct</strong> · <strong className={check.lines.length ? "text-danger" : ""}>{check.lines.length} differ{check.lines.length === 1 ? "s" : ""}</strong>
        {check.notCounted > 0 && <> · {check.notCounted} not counted (they stay as they are)</>}
      </p>
      {error && <div className="alert alert-danger py-2">{error}</div>}
      {check.lines.length === 0 && <div className="alert alert-success">Everything you counted matches the system.</div>}
      {shortOpen > 0 && (
        <div className={`card mb-3 ${closing ? "border-primary" : ""}`}>
          <div className="card-body py-2">
            <div className="fw-semibold">{shortAll} item{shortAll === 1 ? " is" : "s are"} short.</div>
            <p className="mb-2">{closing ? "At closing, rice that is missing was usually sold to walk-in customers without a receipt." : "Was the missing rice sold to customers without a receipt?"} Mark them all at once, then change any that were spilled, wet or given away.</p>
            <button type="button" className="btn btn-outline-primary btn-lg w-100" disabled={busy} onClick={() => void allShortSold()}>
              <i className="bi bi-check2-all me-1" aria-hidden="true"></i>All {shortOpen} short: Sold but not rung up
            </button>
          </div>
        </div>
      )}
      {check.lines.map((l) => (
        <div key={l.productId} className="card mb-3">
          <div className="card-body py-2">
            <div className="d-flex flex-wrap justify-content-between align-items-start gap-2">
              <div>
                <div className="fw-semibold">{l.name}</div>
                <div className="small text-muted">
                  You counted {qty(l.loose, l.countedQty)}; the system had {qty(l.loose, l.expectedQty)}.
                  {l.firstCountedQty !== null && <> First count: {qty(l.loose, l.firstCountedQty)}.</>}
                </div>
              </div>
              <div className="text-end">
                <span className={`badge ${l.varianceQty < 0 ? "text-bg-danger" : "text-bg-warning"}`}>{differenceText(l.loose, l.varianceQty)}</span>
                {typeof l.varianceValueMinor === "number" && <div className="small">{peso(l.varianceValueMinor)}</div>}
              </div>
            </div>
            {again?.productId === l.productId ? (
              <div className="d-flex flex-wrap align-items-center gap-2 mt-2">
                <div className="input-group" style={{ maxWidth: 200 }}>
                  <input className="form-control form-control-lg text-end" inputMode="decimal" aria-label={`Count ${l.name} again`} autoFocus value={again.value}
                    onChange={(e) => setAgain({ productId: l.productId, value: e.target.value.replace(l.loose ? /[^\d.]/g : /\D/g, "").slice(0, 10) })} />
                  <span className="input-group-text">{l.loose ? "kg" : "sacks"}</span>
                </div>
                <button type="button" className="btn btn-success" disabled={busy || again.value.trim() === ""} onClick={() => void recount()}>Save</button>
                <button type="button" className="btn btn-outline-secondary" disabled={busy} onClick={() => setAgain(null)}>Cancel</button>
              </div>
            ) : (
              <div className="mt-2 d-flex flex-wrap align-items-center gap-2">
                <button type="button" className={`btn btn-sm ${l.asksRecount ? "btn-warning" : "btn-outline-secondary"}`} onClick={() => setAgain({ productId: l.productId, value: "" })}>Count again</button>
                {l.asksRecount && <span className="small text-danger">Big difference. Count it again to be sure.</span>}
              </div>
            )}
            {l.reason && !changing[l.productId] ? (
              <div className="d-flex flex-wrap align-items-center gap-2 mt-2">
                <span className="fw-semibold">Why:</span>
                <span className="badge text-bg-light fs-6"><i className="bi bi-check-lg me-1" aria-hidden="true"></i>{l.reasons.find((r) => r.code === l.reason)?.label ?? l.reason}</span>
                <button type="button" className="btn btn-outline-dark btn-sm" onClick={() => setChanging({ ...changing, [l.productId]: true })} aria-label={`Change the reason for ${l.name}`}>Change</button>
              </div>
            ) : (
              <>
                <div className="d-flex align-items-center gap-2 mt-2 mb-1">
                  <span className="fw-semibold small">Why? {l.reason ? "" : <span className="text-danger">Choose one</span>}</span>
                  {l.reason && <button type="button" className="btn btn-outline-dark btn-sm ms-auto" onClick={() => { setChanging({ ...changing, [l.productId]: false }); void saveNote(l); }}>Done</button>}
                </div>
                <div className="d-flex flex-wrap gap-1" role="group" aria-label={`Why is ${l.name} ${l.varianceQty < 0 ? "short" : "over"}?`}>
                  {l.reasons.map((r) => (
                    <button key={r.code} type="button" aria-pressed={l.reason === r.code} className={`btn btn-sm ${l.reason === r.code ? "btn-dark" : "btn-outline-dark"}`} onClick={() => void setReason(l, r.code)}>{r.label}</button>
                  ))}
                </div>
              </>
            )}
            {l.reason && !changing[l.productId] && l.note && <div className="small text-muted mt-1">Note: {l.note}</div>}
            {l.reason && changing[l.productId] && (
              <input className="form-control form-control-sm mt-2" placeholder="Add a note (optional)" aria-label={`Note for ${l.name}`} maxLength={120}
                value={notes[l.productId] ?? ""} onChange={(e) => setNotes({ ...notes, [l.productId]: e.target.value })} onBlur={() => void saveNote(l)} />
            )}
          </div>
        </div>
      ))}
      {check.openedSacks.length > 0 && (
        <div className="card border-info mb-3">
          <div className="card-body py-2">
            <div className="fw-semibold mb-1">A sack may have been opened</div>
            {check.openedSacks.map((o) => (
              <div key={o.variety} className="mb-2">
                <div className="small">
                  {o.sacks} sack{o.sacks === 1 ? "" : "s"} of <strong>{o.variety}</strong> fewer, and {o.kg.toLocaleString("en-PH", { maximumFractionDigits: 3 })} kg more loose rice. It looks like {o.sacks === 1 ? "a sack was" : "sacks were"} opened.
                  {o.unexplainedKg > 0.0005 && <> About {o.unexplainedKg.toLocaleString("en-PH", { maximumFractionDigits: 3 })} kg of the loose rice is still extra.</>}
                </div>
                {check.openedAutomatic ? (
                  <div className="small text-muted">This store opens sacks without recording them, so it is recorded as a resack for you.</div>
                ) : (
                  <div className="form-check">
                    <input id={`resack-${o.variety}`} className="form-check-input" type="checkbox" checked={!!resack[o.variety]} onChange={(e) => setResack({ ...resack, [o.variety]: e.target.checked })} />
                    <label className="form-check-label small" htmlFor={`resack-${o.variety}`}>Yes, a sack was opened. Record it as a resack.</label>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
      {needPhoto && (
        <div className="mb-3">
          <label className="form-label fw-semibold" htmlFor="count-photo">A photo of the shelf (optional)</label>
          <input id="count-photo" className="form-control" type="file" accept="image/*" capture="environment" onChange={(e) => void takePhoto(e.target.files?.[0])} />
          {photo && <div className="small text-success mt-1">Photo added.</div>}
        </div>
      )}
      <div className="fw-semibold" id="cc-sign">Your signature (staff) — to submit</div>
      <SignaturePad onSignature={setSig} />
      <div className="d-flex justify-content-between align-items-center mt-3">
        <span className="small text-muted">{noReason > 0 ? `Choose a reason for ${noReason} item${noReason === 1 ? "" : "s"}.` : ""}</span>
        <button type="button" className="btn btn-success btn-lg" disabled={busy || !sig || noReason > 0} onClick={() => void submit()}>{busy ? "Please wait…" : "Submit the count"}</button>
      </div>
    </div>
  );
}
