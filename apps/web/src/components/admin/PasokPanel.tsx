"use client";

// Rice Ops M5 — Manual stock in (stock that arrived without a purchase order, signed by the
// receiver). A new item is added from here with its cost and price, lands on the stock-in list,
// and the quantity that arrived is entered there. Every stock-in has a receipt to print.

import { useCallback, useEffect, useMemo, useState } from "react";
import { API_URL } from "../../config";
import { adminHeaders } from "../../lib/admin";
import { toast } from "../../lib/toast";
import { ownsCostRole, pesoToMinor, seesCostRole } from "../../lib/below-cost";
import { checkNewCosts } from "./BelowCostDialog";
import { useOffline } from "../../lib/offlineCache";
import { sendStep } from "../../lib/offlineQueue";
import SignaturePad from "./SignaturePad";
import PaperButton from "./PaperButton";
import { askConfirm } from "../../lib/ask";
import StoreBar from "./StoreBar";
import { printSlip, type Slip } from "../../lib/slip-print";
import { getPrinterSettings } from "../../lib/printer-settings";
import { NewItemForm } from "./BentaPanel";
import { peso, kg } from "../../lib/number-format";
import { useVoiceData, useVoiceForm } from "./VoiceForm";
import { usePosKeys } from "../../lib/pos-keys";
import { manyWords } from "../../lib/voice-yes";

interface Loc { id: string; name: string; code: string | null; isActive: boolean }
interface Product { id: string; name: string; stockBaseUnit: string | null; stockBaseQuantity: number | null; isActive?: boolean; reviewStatus?: string; priceMinor?: number }
interface StockInDoc { id: string; docNumber: string; supplierName: string | null; createdAt: string; paperNo?: string | null; undoneAt?: string | null; canUndo?: boolean; lines: { name: string; loose: boolean; quantity: number; unitCostMinor: number | null }[] }
interface Row { productId: string; amount: string; cost: string }
/** An open supplier order for this store: what was ordered, and what has not arrived yet. No costs (counter staff never see them). */
interface PoOrder { id: string; docNumber: string; supplierName: string; expectedAt: string | null; overdue: boolean; lines: { id: string; productId: string; name: string; loose: boolean; quantity: number; receivedQty: number }[] }
type ApiBody = { message?: string; errors?: string[] } & Record<string, unknown>;

const isLoose = (p?: { stockBaseUnit: string | null; stockBaseQuantity: number | null }) => !!p && p.stockBaseUnit === "g" && p.stockBaseQuantity === 1;
const errText = (d: ApiBody | null, f: string) => d?.errors?.join(", ") ?? d?.message ?? f;
/** What voice keeps and undoes: everything on the form but the signature. */
interface FormSnap { rows: Row[]; supplier: string; poId: string }
const num = (v: string) => v.replace(/[^\d.]/g, "").replace(/(\..*)\./g, "$1").slice(0, 10);

export default function PasokPanel({ role }: { role?: string; onNavigate?: (tab: string) => void }) {
  const [locations, setLocations] = useState<Loc[]>([]);
  const [homeLocationId, setHomeLocationId] = useState<string | null>(null);
  const [locationId, setLocationId] = useState("");
  const [products, setProducts] = useState<Product[]>([]);
  const [supplier, setSupplier] = useState("");
  const [rows, setRows] = useState<Row[]>([{ productId: "", amount: "", cost: "" }]);
  const [sig, setSig] = useState<string | null>(null);
  const [sigKey, setSigKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [chosen, setChosen] = useState(false); // store picked first
  const [adding, setAdding] = useState(false);   // the "New item" form
  const [error, setError] = useState<string | null>(null);
  const [storeName, setStoreName] = useState("");
  const [docs, setDocs] = useState<StockInDoc[]>([]);
  const [justDone, setJustDone] = useState<string | null>(null); // docNumber just received
  const [orders, setOrders] = useState<PoOrder[]>([]); // open supplier orders for this store
  const [poId, setPoId] = useState(""); // the order this delivery is received against ("" = no order)
  const offline = useOffline();

  const load = useCallback(async () => {
    const [me, locs, ps, st] = await Promise.all([
      fetch(`${API_URL}/admin/me/rice`, { headers: adminHeaders() }).then((r) => (r.ok ? r.json() : null)),
      fetch(`${API_URL}/admin/warehouses`, { headers: adminHeaders() }).then((r) => (r.ok ? r.json() : null)),
      fetch(`${API_URL}/admin/products`, { headers: adminHeaders() }).then((r) => (r.ok ? r.json() : null)),
      fetch(`${API_URL}/admin/settings`, { headers: adminHeaders() }).then((r) => (r.ok ? r.json() : null)),
    ]);
    const active = ((locs?.warehouses ?? []) as Loc[]).filter((l) => l.isActive);
    setLocations(active);
    setHomeLocationId(me?.homeLocationId ?? null);
    setLocationId((cur) => cur || me?.homeLocationId || ((locs?.warehouses ?? []) as (Loc & { isDefault?: boolean })[]).filter((l) => l.isActive).find((l) => l.isDefault)?.id || active[0]?.id || "");
    setChosen(true);
    setProducts(((ps?.products ?? []) as Product[]).filter((p) => p.isActive !== false));
    setStoreName(st?.name ?? "");
  }, []);
  useEffect(() => { load().catch(() => setError("Could not load")); }, [load]);

  const loadDocs = useCallback(async (loc: string): Promise<StockInDoc[]> => {
    if (!loc) return [];
    const r = await fetch(`${API_URL}/admin/stock-in?locationId=${encodeURIComponent(loc)}`, { headers: adminHeaders() }).then((x) => (x.ok ? x.json() : null)).catch(() => null);
    const list = ((r?.stockIns ?? []) as StockInDoc[]);
    setDocs(list);
    return list;
  }, []);
  useEffect(() => { if (chosen && locationId) void loadDocs(locationId); }, [chosen, locationId, loadDocs]);

  const loadOrders = useCallback(async (loc: string) => {
    if (!loc) { setOrders([]); return; }
    const r = await fetch(`${API_URL}/admin/purchase-orders?status=open&locationId=${encodeURIComponent(loc)}`, { headers: adminHeaders() }).then((x) => (x.ok ? x.json() : null)).catch(() => null);
    const open = ((r?.orders ?? []) as PoOrder[]).filter((o) => o.lines.some((l) => l.quantity > l.receivedQty));
    setOrders(open);
    if (r) setPoId((cur) => (cur && !open.some((o) => o.id === cur) ? "" : cur)); // kept lines of an order that was received since
  }, []);
  useEffect(() => { setPoId(""); if (chosen && locationId) void loadOrders(locationId); }, [chosen, locationId, loadOrders]);

  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const units = (r: Row) => { const p = byId.get(r.productId); const n = Number(r.amount); return !p || !(n > 0) ? 0 : isLoose(p) ? Math.round(n * 1000) : Number.isInteger(n) ? n : 0; };
  const ready = rows.length > 0 && rows.every((r) => r.productId && units(r) > 0) && !!sig && !busy;
  const here = locations.find((l) => l.id === locationId);
  const po = orders.find((o) => o.id === poId);
  const poLine = (productId: string) => po?.lines.find((l) => l.productId === productId);
  const poLeft = (productId: string) => { const l = poLine(productId); return l ? Math.max(0, l.quantity - l.receivedQty) : 0; };
  const overOrder = !!po && rows.some((r) => units(r) > poLeft(r.productId));
  /** What is still to arrive on an order, as lines of the form. */
  const orderRows = (o: PoOrder): Row[] => o.lines.filter((l) => l.quantity > l.receivedQty).map((l) => { const left = l.quantity - l.receivedQty; return { productId: l.productId, amount: String(l.loose ? left / 1000 : left), cost: "" }; });
  const pickOrder = (id: string) => {
    setPoId(id); setJustDone(null);
    const o = orders.find((x) => x.id === id);
    if (!o) { setRows([{ productId: "", amount: "", cost: "" }]); setSupplier(""); return; }
    setSupplier(o.supplierName);
    setRows(orderRows(o));
  };

  const slipOf = (d: StockInDoc): Slip => ({
    storeName: storeName || "SAM STORE", title: "STOCK IN RECEIPT", reference: d.docNumber, when: new Date(d.createdAt).toLocaleString("en-PH"),
    lines: [{ label: "Store", value: here?.name ?? "" }, ...(d.supplierName ? [{ label: "From", value: d.supplierName }] : [])],
    rows: d.lines.map((l) => ({ name: l.name, qty: `${l.loose ? kg(l.quantity) : `${l.quantity}`}${l.unitCostMinor ? `  @ ${peso(l.unitCostMinor)}` : ""}` })),
    signatures: [{ role: "Received by", name: "" }],
  });

  /**
   * A new cost above the selling price would sell this delivery at a loss: ask per line first.
   * The owner/manager can raise the selling price right here; anyone can fix the cost they typed.
   */
  const passesCost = async (): Promise<Row[] | null> => {
    if (po) return rows; // the cost comes from the order (checked when the order was made)
    if (!ownsCostRole(role)) return rows; // only the owner sets costs: everyone else receives at the product's cost
    const lines = rows.map((r) => { const p = byId.get(r.productId); return { productId: r.productId, name: p?.name ?? "", priceMinor: p?.priceMinor ?? 0, costMinor: pesoToMinor(r.cost) ?? 0, unit: isLoose(p) ? "kilo" : p?.stockBaseUnit === "g" ? "sack" : "piece" }; });
    const ok = await checkNewCosts(lines, { proceed: "Receive anyway", canChangePrice: !seesCostRole(role) ? false : offline ? "Needs internet" : true });
    if (!ok) return null;
    const next = rows.map((r, i) => (ok[i]!.costMinor === lines[i]!.costMinor ? r : { ...r, cost: (ok[i]!.costMinor / 100).toFixed(2) }));
    setProducts((ps) => ps.map((x) => { const l = ok.find((y) => y.productId === x.id); return l && l.priceMinor !== x.priceMinor ? { ...x, priceMinor: l.priceMinor } : x; }));
    setRows(next);
    return next;
  };

  const saveIn = async () => {
    const checked = await passesCost();
    if (!checked) return;
    const rows = checked;
    setBusy(true); setError(null);
    const body = {
      locationId, supplierName: po ? undefined : supplier.trim() || undefined, purchaseOrderId: po?.id,
      // On a purchase order the cost comes from the order, never from this phone.
      lines: rows.map((r) => ({ productId: r.productId, quantity: units(r), unitCostMinor: !po && ownsCostRole(role) && r.cost ? Math.round(Number(r.cost) * 100) : undefined })),
      signatures: [{ signerKind: "STAFF", imagePng: sig }],
    };
    const sent = await sendStep("/admin/stock-in", body, `Stock in${po ? ` (${po.docNumber})` : supplier.trim() ? ` (${supplier.trim()})` : ""}`);
    setBusy(false);
    const clear = () => { voice.saved(); setRows([{ productId: "", amount: "", cost: "" }]); setSupplier(""); setPoId(""); setSig(null); setSigKey((k) => k + 1); void loadOrders(locationId); };
    if (sent.status === "queued") { clear(); return; }
    const d = sent.data as ApiBody | null;
    if (!sent.ok) { setError(errText(d, "Did not go through")); return; }
    toast(`Received: ${String(d?.docNumber ?? "")}`);
    clear();
    setJustDone(String(d?.docNumber ?? ""));
    const list = await loadDocs(locationId);
    const doc = list.find((x) => x.docNumber === String(d?.docNumber ?? ""));
    if (doc && getPrinterSettings().autoPrint) printSlip(slipOf(doc));
  };

  // 2026-12-26: a delivery saved by mistake can be taken back the same day, while its rice is still there (the server checks).
  const undo = async (d: StockInDoc) => {
    if (!(await askConfirm(`Undo ${d.docNumber}? ${d.lines.map((l) => `${l.loose ? kg(l.quantity) : l.quantity} ${l.name}`).join(", ")} is taken off the stock at ${here?.name ?? "this store"}.`, { ok: "Yes, undo it", cancel: "No", danger: true }))) return;
    setBusy(true); setError(null);
    const r = await fetch(`${API_URL}/admin/stock-in/${encodeURIComponent(d.id)}/undo`, { method: "POST", headers: { ...adminHeaders(), "Content-Type": "application/json" }, body: "{}" }).catch(() => null);
    const b = (r ? await r.json().catch(() => null) : null) as ApiBody | null;
    setBusy(false);
    if (!r?.ok) { setError(r ? errText(b, "It was not undone") : "No internet. Try again when it is back."); window.scrollTo({ top: 0 }); return; }
    toast(`${d.docNumber} undone`);
    void loadDocs(locationId); void loadOrders(locationId);
  };

  const addCreated = async (c?: { productId: string; name: string; costMinor: number }) => {
    setAdding(false);
    await load();
    if (!c?.productId) return;
    // The new item lands on the stock-in list; staff enter how many arrived there.
    const row: Row = { productId: c.productId, amount: "", cost: c.costMinor > 0 ? String(c.costMinor / 100) : "" };
    setRows((cur) => (cur.length === 1 && !cur[0]!.productId ? [row] : [...cur, row]));
  };

  const doneDoc = justDone ? docs.find((x) => x.docNumber === justDone) : undefined;

  // Voice (2026-12-19): "dumating sampung sako Alsa at limang Planters" fills the lines below. The signature and
  // Receive stay taps. The owner may say the delivery's cost too ("puhunan 1100"). 2026-12-25: the supplier, an open
  // order ("yung order ng ABC, kumpleto"), "dagdag tatlo" and "tanggalin ang Mango" too.
  const posKeys = usePosKeys();
  const voice = useVoiceForm<FormSnap>({
    kind: "stockin", locationId, placeName: here?.name ?? "", keys: posKeys.on,
    hidden: !chosen || adding || !locationId,
    getCtx: () => ({
      kind: "stockin", here: locationId, locations: vdata.locations, only: po ? po.lines.map((l) => l.productId) : null,
      orders: orders.map((o) => ({ id: o.id, label: `${o.docNumber} · ${o.supplierName}`, supplier: o.supplierName, only: o.lines.map((l) => l.productId) })), orderNow: poId || null,
      now: Object.fromEntries(rows.filter((r) => r.productId).map((r) => [r.productId, Number(r.amount) || 0])),
      rights: { mainPrice: false, storePrices: [], cost: ownsCostRole(role) && !po, seesCost: seesCostRole(role) },
      items: products.map((p) => ({ id: p.id, name: p.name, loose: isLoose(p), priceMinor: p.priceMinor ?? 0, costMinor: null, stock: vdata.stock.get(p.id) ?? {}, tracked: true })),
    }),
    autoSave: true, handsFree: true, pickPlace: homeLocationId ? undefined : (id) => { setLocationId(id); setJustDone(null); setPoId(""); },
    save: () => {
      const on = rows.filter((r) => r.productId || r.amount);
      if (!on.length) return null;
      const bad = on.find((r) => !r.productId || units(r) <= 0);
      if (bad) return bad.productId ? `${byId.get(bad.productId)?.name ?? "Rice"}: type how many first.` : "Choose the rice first.";
      const lines = on.map((r) => { const p = byId.get(r.productId); return { name: p?.name ?? "Rice", qty: Number(r.amount), loose: isLoose(p) }; });
      const more = po ? on.filter((r) => units(r) > poLeft(r.productId)).map((r) => `${byId.get(r.productId)?.name ?? "Rice"} is more than the order.`) : [];
      const whom = po?.supplierName ?? supplier.trim();
      return {
        action: "receive", title: `Receive at ${here?.name ?? "this store"}?`, say: `Receive at ${here?.name ?? "this store"}${whom ? `, from ${whom}` : ""}.`, lines,
        warn: [manyWords(lines), ...more].filter(Boolean).join(" ") || null, sign: "Receive",
        run: () => { document.getElementById("pk-sign")?.scrollIntoView({ block: "center" }); return "Now sign, then tap Receive."; },
      };
    },
    command: (c) => {
      if (c.name !== "print_last") return false;
      if (!docs[0]) return "No stock in here yet to print.";
      printSlip(slipOf(docs[0])); return `Printing ${docs[0].docNumber}.`;
    },
    snapshot: () => ({ rows, supplier, poId }),
    restore: (s) => { setRows(s.rows); setSupplier(s.supplier); setPoId(s.poId); },
    isEmpty: (s) => !s.supplier && !s.poId && s.rows.every((r) => !r.productId && !r.amount && !r.cost),
    keepAs: chosen && locationId && products.length ? `stockin:${locationId}` : "",
    lines: () => rows.map((r, i) => ({ key: String(i), productId: r.productId, qty: Number(r.amount) || 0 })),
    apply: async (plan) => {
      const said: string[] = [];
      let next = plan.clear ? [] : rows.filter((r) => r.productId || r.amount || r.cost);
      let onOrder = po;
      if (plan.clear) { setSupplier(""); setPoId(""); onOrder = undefined; said.push("form cleared"); }
      if (plan.orderId) {
        const o = orders.find((x) => x.id === plan.orderId);
        if (o) { pickOrder(o.id); next = orderRows(o); onOrder = o; said.push(`order ${o.docNumber}`); }
      } else if (plan.supplier) { setSupplier(plan.supplier.slice(0, 80)); said.push(`from ${plan.supplier}`); }
      for (const id of plan.removes) { next = next.filter((r) => r.productId !== id); said.push(`${byId.get(id)?.name ?? "rice"} taken off`); }
      for (const f of plan.fills) {
        const at = next.findIndex((r) => r.productId === f.productId);
        const was = at >= 0 ? next[at]! : { productId: f.productId, amount: "", cost: "" };
        const row: Row = { ...was, amount: f.qty !== null ? String(f.qty) : was.amount, cost: typeof f.costMinor === "number" && ownsCostRole(role) && !onOrder ? String(f.costMinor / 100) : was.cost };
        next = at >= 0 ? next.map((r, i) => (i === at ? row : r)) : [...next, row];
      }
      setRows(next.length ? next : [{ productId: "", amount: "", cost: "" }]);
      setJustDone(null);
      said.push(...plan.fills.map((f) => { const p = byId.get(f.productId); return `${p?.name ?? "Rice"}${f.qty !== null ? ` ${isLoose(p) ? kg(f.qty * 1000) : f.qty}` : ""}`; }));
      return said.length ? `Filled: ${said.join(", ")}. Sign, then Receive.` : null;
    },
  });
  const vdata = useVoiceData(voice.can);

  return (
    <div style={{ fontSize: 18 }}>
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
        <h1 className="h4 mb-0">Stock in</h1>
        {!adding && <div className="d-flex flex-wrap gap-2"><PaperButton kind="DELIVERY" locationId={locationId || null} label="Photo of receipt" />{voice.speak("inline")}</div>}
      </div>
      {voice.overlays}
      {voice.floating}
      {chosen && !adding && voice.kept}
      <StoreBar includeBuffer locations={locations} value={locationId} homeLocationId={homeLocationId} locked={adding || rows.some((r) => r.productId || r.amount)}
        lockedNote="Receive or clear what you started to switch store." onPick={(id) => { setLocationId(id); setJustDone(null); setPoId(""); }} />
      {chosen && adding && <NewItemForm preorder via="STOCK_IN" onCancel={() => setAdding(false)} onDone={addCreated} locationId={locationId} />}
      {chosen && !adding && (<>
      {error && <div className="alert alert-danger py-2" role="alert">{error}</div>}
      {justDone && (
        <div className="alert alert-success d-flex flex-wrap align-items-center justify-content-between gap-2" style={{ maxWidth: 620 }}>
          <strong>Received — {justDone}.</strong>
          <span className="d-flex gap-2">
            {doneDoc && <button type="button" className="btn btn-dark btn-lg" onClick={() => printSlip(slipOf(doneDoc))}><i className="bi bi-printer me-1"></i>Print receipt</button>}
            <button type="button" className="btn btn-outline-secondary" onClick={() => setJustDone(null)}>Close</button>
          </span>
        </div>
      )}

      <div className="card mb-4" style={{ maxWidth: 620 }}>
        <div className="card-body">
          {orders.length > 0 && (
            <div className="mb-3">
              <label className="form-label" htmlFor="pk-po">Is this a delivery for an order?</label>
              <select id="pk-po" className="form-select form-select-lg" value={poId} disabled={!poId && rows.some((r) => r.productId || r.amount)} onChange={(e) => pickOrder(e.target.value)}>
                <option value="">No order — enter it myself</option>
                {orders.map((o) => <option key={o.id} value={o.id}>{o.docNumber} · {o.supplierName}{o.expectedAt ? ` · due ${new Date(o.expectedAt).toLocaleDateString("en-PH", { day: "numeric", month: "short" })}` : ""}{o.overdue ? " · late" : ""}</option>)}
              </select>
              {!poId && rows.some((r) => r.productId || r.amount) && <div className="small text-muted mt-1">Clear what you started to pick an order.</div>}
              {po && <div className="small text-muted mt-1">The amounts below are what is still to arrive. Change them to what really came; the cost comes from the order.</div>}
            </div>
          )}
          {!po && (<>
          <label className="form-label" htmlFor="pk-sup">Supplier (if any)</label>
          <input id="pk-sup" className="form-control form-control-lg mb-3" value={supplier} onChange={(e) => setSupplier(e.target.value.slice(0, 80))} />
          </>)}
          {rows.map((r, i) => {
            const p = byId.get(r.productId);
            if (po) {
              const left = poLeft(r.productId);
              const over = units(r) > left;
              return (
                <div key={r.productId || i} className="row g-2 mb-2 align-items-center">
                  <div className="col-12 col-sm-6"><div className="fw-semibold">{poLine(r.productId)?.name ?? p?.name ?? ""}</div><div className="small text-muted">{left > 0 ? `${isLoose(p) ? kg(left) : left} still to arrive` : "complete"}</div></div>
                  <div className="col-8 col-sm-4">
                    <input className={`form-control form-control-lg text-center ${over ? "is-invalid" : ""}`} aria-label={isLoose(p) ? "How many kilos arrived" : "How many arrived"} placeholder={isLoose(p) ? "kilos" : "how many"} inputMode="decimal" value={r.amount} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, amount: num(e.target.value) } : x)))} />
                    {over && <div className="invalid-feedback">More than is left on the order</div>}
                  </div>
                  <div className="col-4 col-sm-2">{rows.length > 1 && <button type="button" className="btn btn-link text-danger" aria-label="Did not arrive" onClick={() => setRows(rows.filter((_, j) => j !== i))}>×</button>}</div>
                </div>
              );
            }
            return (
              <div key={i} className="row g-2 mb-2 align-items-end">
                <div className="col-12 col-sm-5">
                  <select className="form-select form-select-lg" aria-label={`Product ${i + 1}`} value={r.productId} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, productId: e.target.value } : x)))}>
                    <option value="">Choose…</option>
                    {products.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                  </select>
                </div>
                <div className="col-5 col-sm-3">
                  <input className="form-control form-control-lg text-center" aria-label={isLoose(p) ? "How many kilos" : "How many"} placeholder={isLoose(p) ? "kilos" : "how many"} inputMode="decimal" value={r.amount} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, amount: num(e.target.value) } : x)))} />
                </div>
                <div className="col-5 col-sm-3">
                  {ownsCostRole(role) && !po
                    ? <input className="form-control form-control-lg text-center" aria-label="Cost each" placeholder="₱ cost" inputMode="decimal" value={r.cost} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, cost: num(e.target.value) } : x)))} />
                    : <div className="small text-muted">{po ? "Cost from the order" : "Cost set by the owner"}</div>}
                </div>
                <div className="col-2 col-sm-1">{rows.length > 1 && <button type="button" className="btn btn-link text-danger" aria-label="Remove" onClick={() => setRows(rows.filter((_, j) => j !== i))}>×</button>}</div>
              </div>
            );
          })}
          {!po && (
            <div className="d-flex flex-wrap gap-2 mb-3">
              <button type="button" className="btn btn-outline-secondary" onClick={() => setRows([...rows, { productId: "", amount: "", cost: "" }])}>+ One more</button>
              {/* 2026-12-13: a new item asks for its cost and selling price, so the stock-only login asks the owner or a manager to add it. */}
              {role === "INVENTORY"
                ? <p className="text-muted mb-0 align-self-center">Rice not in the list? Ask the owner or the store manager to add it first.</p>
                : <button type="button" className="btn btn-outline-success" onClick={() => setAdding(true)}>+ New item (not in the list)</button>}
            </div>
          )}
          <div className="fw-semibold">Signature of the receiver</div>
          <span id="pk-sign"></span><SignaturePad key={sigKey} onSignature={setSig} />
          <button type="button" className="btn btn-success btn-lg w-100 mt-3" disabled={!ready || overOrder} onClick={() => void saveIn()}>{busy ? "Please wait…" : "Receive"}</button>
        </div>
      </div>

      <h2 className="h5">Recent stock in</h2>
      {docs.length === 0 ? <p className="text-muted">None yet.</p> : (
        <div className="list-group" style={{ maxWidth: 620 }}>
          {docs.map((d) => (
            <div key={d.id} className="list-group-item d-flex justify-content-between align-items-center gap-2">
              <div style={{ minWidth: 0, overflowWrap: "anywhere" }}>
                <div className="fw-semibold">{d.undoneAt ? <><s>{d.docNumber}</s> <span className="badge text-bg-secondary">Undone</span></> : d.docNumber}{d.supplierName ? ` · ${d.supplierName}` : ""}{d.paperNo ? ` · paper ${d.paperNo}` : ""}</div>
                <div className="small text-muted">{d.lines.map((l) => `${l.loose ? kg(l.quantity) : l.quantity} ${l.name}`).join(", ")} · {new Date(d.createdAt).toLocaleString("en-PH")}</div>
              </div>
              <span className="d-flex flex-wrap justify-content-end gap-2 flex-shrink-0">
                {d.canUndo && !offline && <button type="button" className="btn btn-outline-danger text-nowrap" disabled={busy} onClick={() => void undo(d)}><i className="bi bi-arrow-counterclockwise me-1" aria-hidden="true"></i>Undo</button>}
                <button type="button" className="btn btn-outline-dark text-nowrap" onClick={() => printSlip(slipOf(d))}><i className="bi bi-receipt me-1" aria-hidden="true"></i>Receipt</button>
              </span>
            </div>
          ))}
        </div>
      )}
    </>)}
    </div>
  );
}
