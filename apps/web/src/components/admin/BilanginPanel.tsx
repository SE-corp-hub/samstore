"use client";

// Rice Ops M8 — Bilangin (counts), Manual na bawas (write-offs) and the Balance.
//   Bilangin:  anyone searches for an item and counts it, or starts a list count (everything,
//              one kind of rice, not counted lately, or picked items). They count WITHOUT seeing
//              the system's numbers, then sign; the differences post at once (no owner approval).
//              Closing: a quick count of the top 5 (posts at once).
//   Bawas:     spilled, wet, bukbok, sample, giveaway… with a photo; over 1% → the owner.
//   Balance:   per item — last count + what came in/out since = expected; Kulang in red.

import { useCallback, useEffect, useState } from "react";
import { CLOSE_STORE_KEY, CLOSE_STORE_NOTE, formatKg, groupKg, sheetGroups, titleCase } from "../../lib/count-view";
import CountCheck from "./CountCheck";
import CountHome from "./CountHome";
import CountOverview from "./CountOverview";
import NeedsLook from "./NeedsLook";
import CountReport from "./CountReport";
import CountReportList from "./CountReportList";
import CloseStoreAfter, { CloseSteps } from "./CloseStore";
import { API_URL } from "../../config";
import { adminHeaders, isOwnerRole } from "../../lib/admin";
import { toast } from "../../lib/toast";
import { sendStep } from "../../lib/offlineQueue";
import { photoToJpeg } from "../../lib/photo";
import SignaturePad from "./SignaturePad";
import { askConfirm } from "../../lib/ask";
import { printSlip } from "../../lib/slip-print";
import { getPrinterSettings } from "../../lib/printer-settings";
import { peso, kg } from "../../lib/number-format";
import { countDraft } from "../../lib/voice-draft";
import PaperButton from "./PaperButton";
import PaperWaitingCard from "./PaperWaitingCard";
import { useVoiceForm } from "./VoiceForm";
import { usePosKeys } from "../../lib/pos-keys";
import { manyWords } from "../../lib/voice-yes";
import { peekHand, takeHand, VOICE_GO } from "../../lib/voice-hand";
import VoiceAnywhere from "./VoiceAnywhere";
import VoiceCamera from "./VoiceCamera";
import { takePaperCount } from "../../lib/paper-go";

interface Loc { id: string; name: string; code: string | null; isActive: boolean }
export interface CountRow { id: string; docNumber: string; kind: string; status: string; location: string; locationId: string; lines: number; startedAt: string; kulangValueMinor: number; sobraValueMinor: number; mine?: boolean; closing?: boolean }
interface CountLine { productId: string; name: string; loose: boolean; variety?: string; unitGrams?: number | null; systemQty?: number; reasonLabel?: string | null; note?: string | null; firstCountedQty?: number | null; countedQty: number | null; expectedQty?: number | null; varianceQty?: number | null; varianceValueMinor?: number | null; verdict?: string | null }
export interface CountDetail { id: string; docNumber: string; kind: string; status: string; location: string; locationId: string; blindHidden: boolean; mine?: boolean; closing?: boolean; kulangValueMinor: number; sobraValueMinor: number; lines: CountLine[] }

interface Product { id: string; name: string; stockBaseUnit: string | null; stockBaseQuantity: number | null; isActive?: boolean }
interface BalanceItem { productId: string; name: string; loose: boolean; lastCount: { docNumber: string; countedQty: number; countedAt: string } | null; buckets: Record<string, number>; expected: number; onHand: number; reserved: number; matches: boolean; valueMinor?: number }
type ApiBody = { message?: string; errors?: string[] } & Record<string, unknown>;

const errText = (d: ApiBody | null, f: string) => d?.errors?.join(", ") ?? d?.message ?? f;
const qty = (loose: boolean, n: number) => (loose ? kg(n) : `${n}`);
/** 25 kg and bigger are sacks; 5 kg, 10 kg… are packs. */
const unitWord = (l: { unitGrams?: number | null }, n?: number) => (l.unitGrams && l.unitGrams < 25_000 ? (n === 1 ? "pack" : "packs") : (n === 1 ? "sack" : "sacks"));
const isLoose = (p?: Product) => !!p && p.stockBaseUnit === "g" && p.stockBaseQuantity === 1;
const VERDICT: Record<string, { label: string; cls: string }> = { KULANG: { label: "Short", cls: "text-bg-danger" }, SOBRA: { label: "Over", cls: "text-bg-warning" }, TAMA: { label: "Correct", cls: "text-bg-success" } };
const REASONS: [string, string][] = [["TAPON", "Spilled"], ["BASA", "Got wet"], ["BUKBOK", "Weevils"], ["SAMPLE", "Sample"], ["BIGAY", "Given away"], ["IBA", "Other"]];
const BUCKET_LABEL: Record<string, string> = { pumasok: "Stock in", lipat_papasok: "Transfer in", ibinalik: "Returned", resack_lumabas: "Resack (out)", nabenta: "Sold", lipat_palabas: "Transfer out", resack_pumasok: "Resack (in)", bawas: "Write-off", bilang: "Count", iba: "Other" };

async function post(path: string, body: unknown) {
  const res = await fetch(`${API_URL}${path}`, { method: "POST", headers: { "Content-Type": "application/json", ...adminHeaders() }, body: JSON.stringify(body) });
  return { ok: res.ok, data: (await res.json().catch(() => null)) as ApiBody | null };
}

export default function BilanginPanel({ role, onNavigate }: { role?: string; onNavigate?: (tab: string) => void }) {
  const owner = !!role && (isOwnerRole(role) || role === "MANAGER");
  const [tab, setTab] = useState<"counts" | "report" | "stores" | "look" | "bawas" | "balance">("counts");
  const [lookCount, setLookCount] = useState(0); // counts that need the owner's look
  const [locations, setLocations] = useState<Loc[]>([]);
  const [homeLocationId, setHomeLocationId] = useState<string | null>(null);
  const [locationId, setLocationId] = useState("");
  const [products, setProducts] = useState<Product[]>([]);
  const [counts, setCounts] = useState<CountRow[]>([]);
  const [open, setOpen] = useState<CountDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [chosen, setChosen] = useState(false); // store picked first

  const [pendingClose, setPendingClose] = useState<string | null>(null); // a store the Home reminder asked to close
  useEffect(() => {
    try { const id = sessionStorage.getItem(CLOSE_STORE_KEY); if (id) { sessionStorage.removeItem(CLOSE_STORE_KEY); setPendingClose(id); } } catch { /* private mode */ }
  }, []);
  useEffect(() => {
    (async () => {
      const [me, locs, ps] = await Promise.all([
        fetch(`${API_URL}/admin/me/rice`, { headers: adminHeaders() }).then((r) => (r.ok ? r.json() : null)),
        fetch(`${API_URL}/admin/warehouses`, { headers: adminHeaders() }).then((r) => (r.ok ? r.json() : null)),
        fetch(`${API_URL}/admin/products`, { headers: adminHeaders() }).then((r) => (r.ok ? r.json() : null)),
      ]);
      const active = ((locs?.warehouses ?? []) as Loc[]).filter((l) => l.isActive);
      setLocations(active);
      setHomeLocationId(me?.homeLocationId ?? null);
      setLocationId((x) => x || (me?.homeLocationId ?? "")); // a paper may have opened its count already
      setChosen((x) => x || !!me?.homeLocationId);
      setProducts(((ps?.products ?? []) as Product[]).filter((p) => p.isActive !== false));
    })().catch(() => setError("Could not load"));
  }, []);

  const loadCounts = useCallback(async (): Promise<CountRow[]> => {
    if (!locationId) return [];
    const res = await fetch(`${API_URL}/admin/counts?locationId=${encodeURIComponent(locationId)}`, { headers: adminHeaders() });
    if (!res.ok) return [];
    const rows = (await res.json()).counts as CountRow[];
    setCounts(rows);
    return rows;
  }, [locationId]);
  useEffect(() => { void loadCounts(); }, [loadCounts]);

  const loadLooks = useCallback(async () => {
    if (!owner) return;
    const res = await fetch(`${API_URL}/admin/counts/looks`, { headers: adminHeaders() });
    if (res.ok) setLookCount(((await res.json()).items as unknown[] | undefined)?.length ?? 0);
  }, [owner]);
  useEffect(() => { void loadLooks(); }, [loadLooks]);

  const openCount = async (id: string) => {
    const res = await fetch(`${API_URL}/admin/counts/${id}`, { headers: adminHeaders() });
    const d = (await res.json().catch(() => null)) as ApiBody | null;
    if (!res.ok) { setError(errText(d, "Could not open")); return; }
    setOpen(d as unknown as CountDetail);
  };
  /** "Cancel yung unang count", after its "Yes, cancel". */
  const cancelCount = async (c: CountRow): Promise<string | null> => {
    const r = await post(`/admin/counts/${c.id}/cancel`, {});
    if (!r.ok) { setError(errText(r.data, "Could not cancel")); return null; }
    await loadCounts();
    return `${c.docNumber} is cancelled.`;
  };
  const startClosing = async () => {
    const r = await post("/admin/counts/closing", { locationId });
    if (!r.ok) { setError(errText(r.data, "Could not start")); return; }
    await loadCounts();
    await openCount(String(r.data?.id));
  };

  /** "Close the store": continue an unfinished one here, or start counting everything here. */
  const closeStore = async (rows: CountRow[] = counts) => {
    setError(null);
    const open = rows.find((c) => c.closing && c.status === "OPEN" && c.locationId === locationId);
    if (open) { await openCount(open.id); return; }
    const r = await post("/admin/counts", { locationId, note: CLOSE_STORE_NOTE });
    if (!r.ok) { setError(errText(r.data, "Could not start closing")); return; }
    await loadCounts();
    await openCount(String(r.data?.id));
  };
  // The Home reminder's "Close Store 2": pick that store, then start or continue closing it.
  useEffect(() => {
    if (!pendingClose || !locations.length) return;
    if (!locations.some((l) => l.id === pendingClose)) { setPendingClose(null); return; }
    if (locationId !== pendingClose) { setLocationId(pendingClose); setChosen(true); return; }
    setPendingClose(null);
    setTab("counts");
    void loadCounts().then((rows) => closeStore(rows));
  }, [pendingClose, locations, locationId]); // eslint-disable-line react-hooks/exhaustive-deps
  // "Finish the count" on a paper: straight to that count.
  useEffect(() => {
    if (!locations.length) return;
    const c = takePaperCount();
    if (!c || !locations.some((l) => l.id === c.locationId)) return;
    setLocationId(c.locationId); setChosen(true); setTab("counts");
    void openCount(c.id);
  }, [locations]); // eslint-disable-line react-hooks/exhaustive-deps
  // Said on another screen (2026-12-25): "isang sako Planters, nabasa" opens Write-off, a count opens Counts.
  useEffect(() => {
    const go = () => {
      const h = peekHand("writeoff") ?? peekHand("count");
      if (!h || !locations.length) return;
      if (!locationId && h.locationId) { setLocationId(h.locationId); setChosen(true); }
      if (h.answer?.stock?.command?.name === "last_report") { setOpen(null); setTab("report"); takeHand("count"); return; }
      setTab(h.to === "writeoff" ? "bawas" : "counts");
    };
    go();
    window.addEventListener(VOICE_GO, go);
    return () => window.removeEventListener(VOICE_GO, go);
  }, [locations, locationId]);
  const openClosing = counts.find((c) => c.closing && c.status === "OPEN");

  const here = locations.find((l) => l.id === locationId);
  return (
    <div style={{ fontSize: 18 }}>
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-2">
        <h1 className="h4 mb-0">Count</h1>
        {chosen && here && (homeLocationId ? <span className="badge text-bg-light border fs-6">{here.name}</span> : (
          <button type="button" className="btn btn-outline-secondary" onClick={() => { setChosen(false); setLocationId(""); setOpen(null); setCounts([]); }}>Store: {here.name} · change</button>
        ))}
      </div>
      {!chosen && (
        <>
          <h2 className="h5">Which store?</h2>
          <div className="d-grid gap-2 mb-4" style={{ maxWidth: 420 }}>
            {locations.map((l) => <button key={l.id} type="button" className="btn btn-outline-success btn-lg" onClick={() => { setLocationId(l.id); setChosen(true); }}>{l.code ? `${l.code} · ` : ""}{l.name}</button>)}
          </div>
        </>
      )}
      {chosen && !(tab === "counts" && open) && <ul className="nav nav-tabs mb-3">
        <li className="nav-item"><button className={`nav-link ${tab === "counts" ? "active" : ""}`} onClick={() => setTab("counts")}>Counts</button></li>
        <li className="nav-item"><button className={`nav-link ${tab === "report" ? "active" : ""}`} onClick={() => { setOpen(null); setTab("report"); }}>Report</button></li>
        {owner && !homeLocationId && <li className="nav-item"><button className={`nav-link ${tab === "stores" ? "active" : ""}`} onClick={() => { setOpen(null); setTab("stores"); }}>All stores</button></li>}
        {owner && <li className="nav-item"><button className={`nav-link ${tab === "look" ? "active" : ""}`} onClick={() => { setOpen(null); setTab("look"); }}>Needs a look{lookCount > 0 && <span className="badge text-bg-danger ms-1">{lookCount}</span>}</button></li>}
        <li className="nav-item"><button className={`nav-link ${tab === "bawas" ? "active" : ""}`} onClick={() => setTab("bawas")}>Write-off</button></li>
        {owner && <li className="nav-item"><button className={`nav-link ${tab === "balance" ? "active" : ""}`} onClick={() => setTab("balance")}>Balance</button></li>}
      </ul>}
      {error && <div className="alert alert-danger py-2" role="alert">{error}</div>}

      {chosen && tab === "counts" && !open && (
        <CountHome locationId={locationId} owner={owner} onOpen={openCount} onChanged={async () => { await loadCounts(); }} onError={setError} onClosing={() => void startClosing()} onReport={() => setTab("report")}
          openCounts={counts.filter((c) => c.status === "OPEN")} onCancelCount={cancelCount}
          // 2026-12-13: closing the store makes the walk-in sale and counts the cash: not for the stock-only login.
          storeName={here?.name ?? ""} onCloseStore={role === "INVENTORY" ? undefined : () => void closeStore()} closingOpen={openClosing ? { lines: openClosing.lines } : null}>
          <h2 className="h6">Counts here</h2>
          <div className="list-group">
            {counts.map((c) => (
              <button key={c.id} type="button" className="list-group-item list-group-item-action d-flex justify-content-between" onClick={() => void openCount(c.id)}>
                <span><span className="fw-semibold">{c.docNumber}</span> · {c.closing ? "Close the store" : c.kind === "FULL" ? "Full" : c.kind === "PARTIAL" ? "List" : c.kind === "CLOSING" ? "Closing" : "Quick"} · {c.lines} items{c.mine && c.status === "OPEN" && <span className="badge text-bg-light border ms-2">Yours</span>}<span className="d-block small text-muted">{new Date(c.startedAt).toLocaleString("en-PH")}</span></span>
                <span className="text-end">
                  <span className={`badge ${c.status === "OPEN" ? "text-bg-primary" : c.status === "SUBMITTED" ? "text-bg-warning" : c.status === "APPROVED" ? "text-bg-success" : "text-bg-secondary"}`}>{c.status === "OPEN" ? "Open" : c.status === "SUBMITTED" ? "With the owner" : c.status === "APPROVED" ? "Posted" : "Cancelled"}</span>
                  {c.status !== "OPEN" && c.kulangValueMinor > 0 && <span className="d-block small text-danger">Short {peso(c.kulangValueMinor)}</span>}
                </span>
              </button>
            ))}
            {counts.length === 0 && <p className="text-muted">No counts here yet.</p>}
          </div>
        </CountHome>
      )}

      {chosen && tab === "counts" && open && <CountSheet onNavigate={onNavigate} count={open} owner={owner} onClose={async () => { setOpen(null); await loadCounts(); }} onReload={() => void openCount(open.id)} />}
      {chosen && tab === "report" && <VoiceAnywhere at="count" command={(c) => (c.name === "last_report" ? "The newest count is the first on this list." : false)} />}
      {chosen && tab === "report" && <CountReportList locations={locations} locationId={locationId} owner={owner && !homeLocationId} />}
      {chosen && tab === "stores" && owner && <CountOverview />}
      {chosen && tab === "look" && owner && !open && <NeedsLook onOpenCount={(id) => void openCount(id)} onNavigate={onNavigate} onChanged={() => void loadLooks()} />}
      {chosen && tab === "look" && owner && open && <CountSheet count={open} owner={owner} onClose={() => setOpen(null)} onReload={() => void openCount(open.id)} />}
      {chosen && tab === "bawas" && <WriteOffForm locationId={locationId} placeName={here?.name ?? ""} products={products} />}
      {chosen && tab === "balance" && owner && <BalanceView locationId={locationId} />}
    </div>
  );
}

export function CountSheet({ count, owner, onClose, onReload, onNavigate }: { count: CountDetail; owner: boolean; onClose: () => void; onReload: () => void; onNavigate?: (tab: string) => void }) {
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(count.lines.filter((l) => l.countedQty !== null).map((l) => [l.productId, l.loose ? String((l.countedQty ?? 0) / 1000) : String(l.countedQty)])));
  const [checking, setChecking] = useState(false); // the check step: differences, count again, reasons, signature
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const editable = count.status === "OPEN";
  const done = count.lines.filter((l) => (values[l.productId] ?? "") !== "").length;
  const [find, setFind] = useState("");
  const [onlyLeft, setOnlyLeft] = useState(false);
  const [result, setResult] = useState<string | null>(null); // shown after submitting
  const [storeName, setStoreName] = useState("");
  const [printNow, setPrintNow] = useState(false);
  // A list count may leave items uncounted; the quick and closing counts must be counted in full.
  const wholeListOnly = count.kind === "QUICK" || count.kind === "CLOSING";
  const canCancel = owner || !!count.mine;
  useEffect(() => { void fetch(`${API_URL}/admin/settings`, { headers: adminHeaders() }).then((r) => (r.ok ? r.json() : null)).then((d) => setStoreName(d?.name ?? "")).catch(() => {}); }, []);
  const shown = count.lines.filter((l) => (!find.trim() || l.name.toLowerCase().includes(find.trim().toLowerCase())) && (!onlyLeft || (values[l.productId] ?? "") === ""));
  const printSheet = () => printSlip({
    storeName: storeName || "SAM STORE", title: result ? "COUNT SUBMITTED" : editable ? "COUNT SHEET" : "COUNT RESULT", reference: count.docNumber, when: new Date().toLocaleString("en-PH"),
    lines: [{ label: "Store", value: count.location }],
    rows: count.lines.map((l) => ({
      name: l.name,
      qty: editable ? (values[l.productId] ? `${values[l.productId]} ${l.loose ? "kg" : ""}`.trim() : "______") : (l.countedQty !== null ? qty(l.loose, l.countedQty) : "—"),
      note: !editable && l.verdict ? `${VERDICT[l.verdict]?.label ?? ""}${l.varianceQty ? ` ${l.varianceQty > 0 ? "+" : ""}${qty(l.loose, l.varianceQty)}` : ""}${l.reasonLabel ? ` - ${l.reasonLabel}` : ""}${l.note ? ` (${l.note})` : ""}` : undefined,
    })),
    // 2026-12-13: the stock-only login gets no peso amounts from the server, so its slip has no money lines.
    totals: editable || typeof count.kulangValueMinor !== "number" ? [] : [{ label: "Short", value: peso(count.kulangValueMinor) }, { label: "Over", value: peso(count.sobraValueMinor ?? 0) }],
    signatures: [{ role: "Counted by", name: "" }], widthMm: 58,
  });

  useEffect(() => { if (printNow && result) { setPrintNow(false); if (getPrinterSettings().autoPrint) printSheet(); } }); // eslint-disable-line react-hooks/exhaustive-deps

  /** Save what is typed, 40 lines at a time (a long sheet stays quick on a slow connection). */
  const saveLines = async (): Promise<boolean> => {
    const lines = count.lines.filter((l) => (values[l.productId] ?? "") !== "").map((l) => ({ productId: l.productId, counted: l.loose ? values[l.productId] : Number(values[l.productId]) }));
    for (let i = 0; i < lines.length; i += 40) {
      const r = await post(`/admin/counts/${count.id}/lines`, { lines: lines.slice(i, i + 40) });
      if (!r.ok) { setError(errText(r.data, "Could not save")); return false; }
    }
    voice.saved(); // the server has them now
    return true;
  };
  /** Save what is typed. "Check the count" saves, then shows the differences before anything is submitted. */
  const save = async (andCheck: boolean) => {
    setError(null);
    setBusy(true);
    if (!(await saveLines())) { setBusy(false); return; }
    setBusy(false);
    if (andCheck) { setChecking(true); return; }
    toast("Saved");
    onReload();
  };
  const submitted = (data: ApiBody) => {
    toast(data.status === "APPROVED" ? "Count posted" : "Submitted — waiting for the owner");
    const skipped = Number(data.skipped ?? 0);
    setChecking(false);
    setResult(data.status === "APPROVED" ? `Count posted. The stock now matches what you counted.${skipped ? ` ${skipped} item${skipped === 1 ? " was" : "s were"} not counted and stay${skipped === 1 ? "s" : ""} as ${skipped === 1 ? "it is" : "they are"}.` : ""}` : "Submitted. The owner will check it, then the differences are posted.");
    setPrintNow(true);
  };
  const cancel = async (asked = false): Promise<string | null> => {
    if (!asked && !(await askConfirm(`Cancel ${count.docNumber}?`, { ok: `Cancel ${count.docNumber}`, danger: true }))) return null;
    const r = await post(`/admin/counts/${count.id}/cancel`, {});
    if (!r.ok) { setError(errText(r.data, "Could not cancel")); return null; }
    voice.saved();
    onClose();
    return null;
  };

  // Voice (2026-12-19): "bilang Planters labindalawa" types 12 on this sheet; "dagdag tatlo" adds to it (2026-12-25). The count stays blind (no stock
  // answers while it is open); the signature stays a tap.
  const posKeys = usePosKeys();
  const voice = useVoiceForm<Record<string, string>>({
    kind: "count", locationId: count.locationId, placeName: count.location, keys: posKeys.on,
    hidden: !editable || checking || !!result,
    getCtx: () => ({
      kind: "count", here: count.locationId, only: count.lines.map((l) => l.productId),
      locations: [{ id: count.locationId, name: count.location, code: null, type: "STORE" }],
      now: Object.fromEntries(Object.entries(values).filter(([, v]) => v !== "").map(([id, v]) => [id, Number(v) || 0])),
      items: count.lines.map((l) => ({ id: l.productId, name: l.name, loose: l.loose, priceMinor: 0, costMinor: null, stock: {}, tracked: false })),
    }),
    handsFree: true,
    command: async (c, tools) => {
      const notCounted = count.lines.filter((l) => (values[l.productId] ?? "") === "");
      const check = () => {
        if (done === 0) return "Count something first.";
        if (wholeListOnly && done < count.lines.length) return `${count.lines.length - done} more to count first.`;
        void save(true); return true;
      };
      switch (c.name) {
        // Names only: the count stays blind.
        case "uncounted": tools.tell(notCounted.length ? `Not counted yet: ${notCounted.length}` : "Everything is counted", notCounted.length ? [...notCounted.slice(0, 12).map((l) => ({ title: l.name })), ...(notCounted.length > 12 ? [{ title: `and ${notCounted.length - 12} more` }] : [])] : [{ title: "Say “check the count”." }]); return true;
        case "save_later": void save(false); return true;
        case "check_count": case "save": return check();
        case "done": return "Say or tap “Check the count” when you are ready.";
        case "print_sheet": case "print_last": printSheet(); return "The count sheet is printing.";
        case "last_report": return "Finish this count first, then ask on Count.";
        case "cancel_saved": {
          if (!canCancel) return "Only the owner, or who started it, can cancel this count.";
          if (!tools.canSay) { void cancel(); return true; }
          tools.confirm({ action: "cancel", title: `Cancel ${count.docNumber}?`, say: `Cancel this count. ${done} counted lines are thrown away.`, lines: [], run: () => cancel(true) });
          return true;
        }
        default: return false;
      }
    },
    snapshot: () => values,
    restore: (v) => setValues(v),
    merge: (now, kept) => ({ ...now, ...kept }),
    isEmpty: (v) => Object.values(v).every((x) => x === ""),
    keepAs: editable ? countDraft(count.id) : "",
    lines: () => Object.entries(values).filter(([, v]) => v !== "").map(([id, v]) => ({ key: id, productId: id, qty: Number(v) || 0 })),
    apply: async (plan) => {
      const filled = plan.fills.filter((f) => f.qty !== null);
      const gone = plan.removes.map((id) => [id, ""] as const);
      if (!filled.length && !gone.length && !plan.clear) return null;
      setValues((cur) => ({ ...(plan.clear ? {} : cur), ...Object.fromEntries(gone), ...Object.fromEntries(filled.map((f) => [f.productId, String(f.qty)])) }));
      if (!filled.length) return plan.clear ? "Every number is cleared." : `Taken off: ${plan.removes.map((id) => count.lines.find((x) => x.productId === id)?.name ?? "rice").join(", ")}`;
      const names = filled.map((f) => { const l = count.lines.find((x) => x.productId === f.productId); return `${l?.name ?? "Rice"} ${l?.loose ? kg(f.qty! * 1000) : f.qty}`; });
      return `Counted: ${names.join(", ")}`;
    },
  });

  if (result && count.closing) return <CloseStoreAfter countId={count.id} onClose={onClose} />;
  if (result) {
    return (
      <div style={{ maxWidth: 720 }}>
        <div className="alert alert-success"><strong>{count.docNumber}</strong> — {result}<div className="mt-1">You counted {done} of {count.lines.length} items.</div></div>
        <div className="d-flex gap-2 mb-3">
          <button type="button" className="btn btn-dark btn-lg" onClick={printSheet}><i className="bi bi-printer me-1"></i>Print count slip</button>
          <button type="button" className="btn btn-outline-secondary btn-lg" onClick={onClose}>← Counts</button>
        </div>
        <CountReport countId={count.id} embedded />
      </div>
    );
  }
  if (count.status === "APPROVED" && count.closing) return <CloseStoreAfter countId={count.id} onClose={onClose} />;
  if (count.status === "APPROVED") return <CountReport countId={count.id} onBack={onClose} />;
  if (checking) return <CountCheck countId={count.id} docNumber={count.docNumber} locationId={count.locationId} placeName={count.location} onBack={() => setChecking(false)} onSubmitted={submitted} closing={!!count.closing} steps={count.closing ? <CloseSteps step="Check" /> : undefined} />;
  const groups = sheetGroups(shown);
  // Kind-of-rice headings help only when a kind has several items; one heading per item is just noise.
  const showHeadings = groups.length > 1 ? shown.length / groups.length >= 2 : (groups[0]?.variety ?? "") !== "";
  const setLine = (id: string, v: string) => setValues((cur) => ({ ...cur, [id]: v }));
  const step = (l: CountLine, by: number) => {
    const now = values[l.productId] ?? "";
    const n = now === "" ? (by > 0 ? 0 : 1) : Number(now);
    setLine(l.productId, String(Math.max(0, n + by)));
  };
  const left = count.lines.length - done;
  return (
    <div className={editable ? "count-sheet" : undefined} style={editable ? undefined : { maxWidth: 760 }}>
      <button type="button" className="btn btn-link px-0 mb-2" onClick={onClose}>← Counts</button>
      {count.closing && editable && <CloseSteps step="Count" />}
      {count.closing && editable && onNavigate && <PaperWaitingCard onNavigate={onNavigate} locationId={count.locationId} note="Check them before you count, or the count will not match." />}
      <h2 className="h5">{count.closing ? `Close the store · ${count.location}` : `${count.docNumber} · ${count.location}`}</h2>
      {editable && (
        <>
          <p className="mb-2">Count <strong>what is on the shelf</strong>{count.lines.some((l) => !l.loose) ? <>: tap <strong>+</strong> for each sack, or type the number</> : ""}. {count.blindHidden ? "The system's numbers are hidden." : ""}{!wholeListOnly && (count.closing ? " None left? Tap − once to put 0." : " You can leave items you did not count.")}</p>
          <div className="d-flex flex-wrap gap-2 mb-2">
            <input className="form-control form-control-lg" style={{ maxWidth: 280 }} placeholder="Find an item…" aria-label="Find an item" value={find} onChange={(e) => setFind(e.target.value.slice(0, 40))} />
            <div className="form-check form-switch align-self-center mb-0">
              <input className="form-check-input" type="checkbox" role="switch" id="ct-left" checked={onlyLeft} onChange={(e) => setOnlyLeft(e.target.checked)} />
              <label className="form-check-label" htmlFor="ct-left">Only not counted yet</label>
            </div>
            {voice.speak("inline")}
            <PaperButton kind="COUNT" locationId={count.locationId} label="Photo of count sheet" />
            <button type="button" className="btn btn-outline-primary ms-auto" onClick={printSheet}><i className="bi bi-printer me-1" aria-hidden="true"></i>Print count sheet</button>
          </div>
          {voice.overlays}
          {voice.floating}
          {voice.kept}
        </>
      )}
      {!editable && count.status !== "CANCELLED" && typeof count.kulangValueMinor === "number" && <p>Short <strong className="text-danger">{peso(count.kulangValueMinor)}</strong> · Over <strong>{peso(count.sobraValueMinor)}</strong></p>}
      {error && <div className="alert alert-danger py-2" role="alert">{error}</div>}
      {shown.length === 0 && <p className="text-muted">{onlyLeft && !find.trim() ? "Everything is counted." : "No item matches."}</p>}
      {groups.map((g) => {
        const kgNow = editable ? groupKg(g.lines, values) : null;
        return (
          <div key={g.variety || "other"} className={showHeadings ? "mb-3" : "mb-0"}>
            {showHeadings && (
              <div className="d-flex justify-content-between align-items-baseline px-1 mb-1">
                <h3 className="h6 mb-0">{g.variety ? titleCase(g.variety) : "Other items"}</h3>
                {kgNow !== null && <span className="small text-muted">Counted so far: {formatKg(kgNow)}</span>}
              </div>
            )}
            <ul className={`list-group ${showHeadings ? "" : "rounded-0"}`} style={{ fontVariantNumeric: "tabular-nums" }}>
              {g.lines.map((l) => {
                const v = values[l.productId] ?? "";
                return (
                  <li key={l.productId} className={`list-group-item ${editable ? `count-line${v !== "" ? " counted" : ""}` : "d-flex flex-wrap justify-content-between align-items-center gap-2"}`}>
                    <span className="name">{l.name}{editable && l.systemQty !== undefined && <span className="text-muted small fw-normal"> (system {qty(l.loose, l.systemQty)})</span>}</span>
                    {editable ? (
                      l.loose ? (
                        <span className="stepper kilo">
                          <input className="form-control" inputMode="decimal" aria-label={`Kilos of ${l.name}`} value={v}
                            onChange={(e) => setLine(l.productId, e.target.value.replace(/[^\d.]/g, "").slice(0, 10))} />
                          <span className="unit">kg</span>
                        </span>
                      ) : (
                        <span className="stepper" role="group" aria-label={`Count of ${l.name}`}>
                          <button type="button" className="btn btn-outline-dark qty-btn" aria-label={`One ${unitWord(l, 1)} less of ${l.name}`} onClick={() => step(l, -1)}>−</button>
                          <input className="form-control" inputMode="numeric" aria-label={`${unitWord(l)} of ${l.name}`} value={v}
                            onChange={(e) => setLine(l.productId, e.target.value.replace(/\D/g, "").slice(0, 6))} />
                          <button type="button" className="btn btn-outline-dark qty-btn" aria-label={`One ${unitWord(l, 1)} more of ${l.name}`} onClick={() => step(l, 1)}>+</button>
                          <span className="unit">{unitWord(l, v === "" ? undefined : Number(v))}</span>
                        </span>
                      )
                    ) : (
                      <span>
                        {l.countedQty !== null && qty(l.loose, l.countedQty)}
                        {l.expectedQty !== undefined && l.expectedQty !== null && <span className="text-muted small"> (system {qty(l.loose, l.expectedQty)})</span>}
                        {l.verdict && <span className={`badge ms-2 ${VERDICT[l.verdict]?.cls}`}>{VERDICT[l.verdict]?.label}{l.varianceQty ? ` ${l.varianceQty > 0 ? "+" : ""}${qty(l.loose, l.varianceQty)}` : ""}</span>}
                        {!!l.varianceValueMinor && <span className="small ms-1">{peso(l.varianceValueMinor)}</span>}
                        {l.reasonLabel && <span className="d-block small text-muted">{l.reasonLabel}{l.note ? ` · ${l.note}` : ""}</span>}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
      {editable && canCancel && <div className="mt-3"><button type="button" className="btn btn-link text-secondary px-0" disabled={busy} onClick={() => void cancel()}>Cancel {count.closing ? "closing" : count.docNumber}</button></div>}
      {editable && (
        <div className="count-bar sticky-above-bar">
          <div className="progress-text">
            {done} of {count.lines.length} counted{left > 0 && !wholeListOnly && done > 0 ? <span className="fw-normal"> · {left} not counted stay as they are</span> : ""}
            <div className="progress" role="progressbar" aria-label="Counted so far" aria-valuenow={done} aria-valuemin={0} aria-valuemax={count.lines.length}>
              <div className="progress-bar bg-success" style={{ width: `${count.lines.length ? (done * 100) / count.lines.length : 0}%` }} />
            </div>
          </div>
          <button type="button" className="btn btn-outline-dark btn-lg" disabled={busy} onClick={() => void save(false)}>Save for now</button>
          <button type="button" className="btn btn-success btn-lg" disabled={busy || done === 0 || (wholeListOnly && done < count.lines.length)} onClick={() => void save(true)}>{busy ? "Please wait…" : "Check the count →"}</button>
        </div>
      )}
    </div>
  );
}

function WriteOffForm({ locationId, placeName, products }: { locationId: string; placeName: string; products: Product[] }) {
  const [productId, setProductId] = useState("");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [photo, setPhoto] = useState<string | null>(null);
  const [sig, setSig] = useState<string | null>(null);
  const [sigKey, setSigKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const p = products.find((x) => x.id === productId);
  const ready = !!p && Number(amount) > 0 && !!reason && (reason !== "IBA" || note.trim().length >= 3) && !!sig && !busy;
  const save = async () => {
    setBusy(true); setError(null);
    const signatures = [{ signerKind: "STAFF", imagePng: sig }, ...(photo ? [{ signerKind: "SLIP_PHOTO", imagePng: photo }] : [])];
    const sent = await sendStep("/admin/write-offs", { locationId, productId, ...(isLoose(p) ? { kilos: amount } : { quantity: Number(amount) }), reason, note: note.trim() || undefined, signatures }, `Write-off: ${p?.name ?? ""}`);
    setBusy(false);
    if (sent.status === "queued") { voice.saved(); setProductId(""); setAmount(""); setReason(""); setNote(""); setPhoto(null); setSig(null); setSigKey((k) => k + 1); return; }
    const r = { ok: sent.ok, data: sent.data as ApiBody | null };
    if (!r.ok) { setError(errText(r.data, "Could not write off")); return; }
    toast(r.data?.needsApproval ? `Written off (${String(r.data?.docNumber)}) — over 1%, the owner was told` : `Written off: ${String(r.data?.docNumber)}`);
    voice.saved();
    setProductId(""); setAmount(""); setReason(""); setNote(""); setPhoto(null); setSig(null); setSigKey((k) => k + 1);
  };
  const [camera, setCamera] = useState(false);
  // Voice (2026-12-25): "isang sako Planters, nabasa" fills the rice, how many and why; "kunan ng litrato" opens the
  // camera here. The signature stays a tap.
  const posKeys = usePosKeys();
  const voice = useVoiceForm<{ productId: string; amount: string; reason: string; note: string }>({
    kind: "writeoff", locationId, placeName, keys: posKeys.on, hidden: busy || !products.length,
    getCtx: () => ({
      kind: "writeoff", here: locationId, locations: [], whys: REASONS.map(([code, label]) => ({ code, label })),
      now: productId && amount ? { [productId]: Number(amount) || 0 } : {},
      items: products.map((x) => ({ id: x.id, name: x.name, loose: isLoose(x), priceMinor: 0, costMinor: null, stock: {}, tracked: false })),
    }),
    autoSave: true,
    save: () => {
      if (!productId && !amount && !reason) return null;
      if (!p) return "Say or choose the rice first.";
      if (!(Number(amount) > 0)) return "Say or type how many first.";
      if (!reason) return "Say or choose the reason first.";
      if (reason === "IBA" && note.trim().length < 3) return "Say or type the reason first.";
      const lines = [{ name: p.name, qty: Number(amount), loose: isLoose(p) }];
      const why = reason === "IBA" ? note.trim() : REASONS.find(([k]) => k === reason)?.[1] ?? "";
      return {
        action: "writeoff", title: `Write off: ${why}?`, say: `Write off, ${why}.`, lines, warn: manyWords(lines), sign: "Write off",
        run: () => { document.getElementById("wo-sign")?.scrollIntoView({ block: "center" }); return "Now sign, then tap Write off."; },
      };
    },
    command: (c) => { if (c.name !== "photo") return false; setCamera(true); return true; },
    snapshot: () => ({ productId, amount, reason, note }),
    restore: (s) => { setProductId(s.productId); setAmount(s.amount); setReason(s.reason); setNote(s.note); },
    isEmpty: (s) => !s.productId && !s.amount && !s.reason && !s.note,
    keepAs: products.length ? `writeoff:${locationId}` : "",
    lines: () => (productId ? [{ key: "form", productId, qty: Number(amount) || 0 }] : []),
    apply: async (plan) => {
      if (plan.clear || (plan.removes.length && !plan.writeOff)) { setProductId(""); setAmount(""); setReason(""); setNote(""); return "Form cleared."; }
      const w = plan.writeOff;
      // Only a reason in the person's own words: it goes under Other.
      if (!w && plan.note && productId) { setReason("IBA"); setNote(plan.note.slice(0, 200)); return `Reason: ${plan.note}. Sign, then Write off.`; }
      if (!w) return null;
      const same = w.productId === productId;
      const x = products.find((y) => y.id === w.productId);
      const why = w.why ?? (same ? reason : "");
      const many = w.qty !== null ? String(w.qty) : same ? amount : "";
      setProductId(w.productId); setAmount(many); setReason(why); setNote(w.note ?? (same && !w.why ? note : ""));
      return `Filled: ${x?.name ?? "Rice"}${many ? ` ${isLoose(x) ? `${many} kg` : many}` : ""}${why ? `, ${REASONS.find(([k]) => k === why)?.[1] ?? ""}` : ""}. ${!many ? "Type how many." : !why ? "Choose the reason." : "Sign, then Write off."}`;
    },
  });
  return (
    <div className="card" style={{ maxWidth: 520 }}>
      <div className="card-body">
        <div className="d-flex flex-wrap justify-content-end gap-2 mb-2"><PaperButton kind="DAMAGE" locationId={locationId || null} />{voice.can && voice.speak("inline")}</div>
        {voice.overlays}
        {voice.floating}
        {voice.kept}
        {camera && <VoiceCamera locationId={locationId} onClose={() => setCamera(false)} onPhoto={(j) => { setPhoto(j); setCamera(false); toast("Photo added"); }} />}
        {error && <div className="alert alert-danger py-2">{error}</div>}
        <label className="form-label" htmlFor="wo-p">Product</label>
        <select id="wo-p" className="form-select form-select-lg mb-2" value={productId} onChange={(e) => setProductId(e.target.value)}>
          <option value="">Choose…</option>
          {products.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </select>
        <label className="form-label" htmlFor="wo-q">How much to write off ({isLoose(p) ? "kilos" : "sacks/pieces"})</label>
        <input id="wo-q" className="form-control form-control-lg mb-2" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(isLoose(p) ? /[^\d.]/g : /\D/g, "").slice(0, 10))} />
        <div className="d-grid gap-2 mb-2" style={{ gridTemplateColumns: "repeat(3, 1fr)" }}>
          {REASONS.map(([k, label]) => <button key={k} type="button" className={`btn ${reason === k ? "btn-dark" : "btn-outline-dark"}`} onClick={() => setReason(k)}>{label}</button>)}
        </div>
        {reason === "IBA" && <input className="form-control form-control-lg mb-2" placeholder="Reason" aria-label="Reason" value={note} onChange={(e) => setNote(e.target.value.slice(0, 200))} />}
        <label className="form-label" htmlFor="wo-photo">Photo (if any)</label>
        <input id="wo-photo" type="file" accept="image/*" capture="environment" className="form-control mb-2"
          onChange={async (e) => { const f = e.target.files?.[0]; if (!f) return; try { setPhoto(await photoToJpeg(f)); } catch (err) { setError(err instanceof Error ? err.message : "Could not read the photo"); } }} />
        {photo && <div className="d-flex align-items-center gap-2 mb-2"><img src={photo} alt="The photo for this write-off" style={{ height: 72, borderRadius: 8 }} /><span className="me-auto">Photo added.</span><button type="button" className="btn btn-outline-secondary" style={{ minHeight: 44 }} onClick={() => setPhoto(null)}>Remove</button></div>}
        <div className="fw-semibold" id="wo-sign">Your signature (staff)</div>
        <SignaturePad key={sigKey} onSignature={setSig} />
        <button type="button" className="btn btn-success btn-lg w-100 mt-3" disabled={!ready} onClick={() => void save()}>{busy ? "Please wait…" : "Write off"}</button>
      </div>
    </div>
  );
}

function BalanceView({ locationId }: { locationId: string }) {
  const [items, setItems] = useState<BalanceItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!locationId) return;
    void fetch(`${API_URL}/admin/counts/balance?locationId=${encodeURIComponent(locationId)}`, { headers: adminHeaders() })
      .then(async (r) => { const d = await r.json().catch(() => null); if (!r.ok) setError(errText(d, "Could not load")); else setItems(d.items as BalanceItem[]); });
  }, [locationId]);
  // Peso value only comes back for the owner and managers; staff and the inventory login get none.
  const showValue = items.some((i) => typeof i.valueMinor === "number");
  return (
    <div className="table-responsive">
      {error && <div className="alert alert-danger py-2">{error}</div>}
      <table className="table table-sm align-middle" style={{ fontVariantNumeric: "tabular-nums" }}>
        <thead><tr><th>Item</th><th>Last count</th><th>Moves since then</th><th className="text-end">Should have</th><th className="text-end">In the system</th>{showValue && <th className="text-end">Value</th>}</tr></thead>
        <tbody>
          {items.map((i) => (
            <tr key={i.productId}>
              <td>{i.name}{!i.matches && <span className="badge text-bg-danger ms-1">Does not match</span>}</td>
              <td className="small">{i.lastCount ? `${qty(i.loose, i.lastCount.countedQty)} (${i.lastCount.docNumber})` : "none yet"}</td>
              <td className="small">{Object.entries(i.buckets).filter(([, v]) => v !== 0).map(([k, v]) => `${BUCKET_LABEL[k] ?? k} ${v > 0 ? "+" : ""}${qty(i.loose, v)}`).join(" · ") || "—"}</td>
              <td className="text-end">{qty(i.loose, i.expected)}</td>
              <td className="text-end">{qty(i.loose, i.onHand)}{i.reserved > 0 && <span className="d-block small text-muted">reserved {qty(i.loose, i.reserved)}</span>}</td>
              {showValue && <td className="text-end">{peso(i.valueMinor ?? 0)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="small text-muted">A “short” shows up when you count. “Does not match” is a system problem — report it right away.</p>
    </div>
  );
}
