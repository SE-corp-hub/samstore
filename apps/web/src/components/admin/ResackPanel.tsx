"use client";

// Resack: any rice into any rice. Store first, then the rice (with what is left on
// the shelf), weigh in, weigh out, and only the porter (kargador) signs. A receipt
// prints right after every resack (no signal too) and can be reprinted from "Recent resacks".
// (Old "started" jobs from before are still listed so they can be finished or cancelled.)
// The screen does the arithmetic: kilos in, kilos out, the loss and whether it is
// within 1% — before anyone signs. Over 1% goes to the owner; the stock still moves.

import { useCallback, useEffect, useMemo, useState } from "react";
import { API_URL } from "../../config";
import { adminHeaders } from "../../lib/admin";
import { toast } from "../../lib/toast";
import { QUEUE_EVENT, queuedSteps, sendStep } from "../../lib/offlineQueue";
import { offlineRef } from "../../lib/offlineCache";
import StoreBar from "./StoreBar";
import SignCapture, { type KargadorOption, type SignatureOut } from "./SignCapture";
import { askText } from "../../lib/ask";
import { printSlip, type Slip } from "../../lib/slip-print";
import { usePosKeys } from "../../lib/pos-keys";
import PaperButton from "./PaperButton";
import { useVoiceForm } from "./VoiceForm";
import { manyWords } from "../../lib/voice-yes";

interface Product { id: string; name: string; stockBaseUnit: string | null; stockBaseQuantity: number | null; stockConversionFamily: string | null; isActive?: boolean }
interface Location { id: string; name: string; code: string | null; isActive: boolean }
interface Job {
  id: string; docNumber: string; status: "STARTED" | "FINISHED" | "CANCELLED"; input: { id: string; name: string }; inputQty: number;
  inputGrams: number; outputGrams: number | null; lossGrams: number | null; lossBp: number | null; varietyChange: boolean; openSack: boolean;
  kargador: { id: string; name: string } | null; approvalId: string | null; startedAt: string;
  outputs: { product: { name: string; soldByWeight?: boolean }; quantity: number }[];
  moreInputs?: { product: { name: string; soldByWeight?: boolean }; quantity: number }[];
}
type Mode = "now";
interface OutRow { productId: string; amount: string } // sacks, or kilos for loose rice
type ApiBody = { message?: string; errors?: string[] } & Record<string, unknown>;

const isLoose = (p?: Product) => !!p && (p.stockBaseUnit ?? "") === "g" && p.stockBaseQuantity === 1;
const weighed = (p?: Product) => !!p && (p.stockBaseUnit ?? "") === "g" && !!p.stockBaseQuantity;
const kg = (g: number) => (g / 1000).toLocaleString("en-PH", { maximumFractionDigits: 3 });
const errText = (d: ApiBody | null, f: string) => d?.errors?.join(", ") ?? d?.message ?? f;
// Resacks made with no signal wait on this tablet; each keeps its receipt (the queue "view") to reprint.
const waitingResacks = (): Slip[] => queuedSteps().filter((s) => s.path.startsWith("/admin/resacks") && s.view).map((s) => s.view as Slip);

/** Stock units for an output row: sacks as typed, loose rice in grams from kilos. */
function unitsOf(p: Product | undefined, amount: string): number {
  const n = Number(amount.replace(",", "."));
  if (!p || !Number.isFinite(n) || n <= 0) return 0;
  return isLoose(p) ? Math.round(n * 1000) : Math.floor(n) === n ? n : 0;
}

export default function ResackPanel() {
  const [products, setProducts] = useState<Product[]>([]);
  const [locations, setLocations] = useState<Location[]>([]);
  const [kargadors, setKargadors] = useState<KargadorOption[]>([]);
  const [homeLocationId, setHomeLocationId] = useState<string | null>(null);
  const [locationId, setLocationId] = useState("");
  const [jobs, setJobs] = useState<Job[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode | null>(null);
  const [finishing, setFinishing] = useState<Job | null>(null);
  // Going in: the first rice, plus any more added with "+ Add another item" (2026-11-22).
  const [ins, setIns] = useState<OutRow[]>([{ productId: "", amount: "1" }]);
  const [outs, setOuts] = useState<OutRow[]>([{ productId: "", amount: "" }]);
  const [kargadorId, setKargadorId] = useState("");
  const [signing, setSigning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [chosen, setChosen] = useState(false);            // store picked (or fixed to this staff's store)
  const [stock, setStock] = useState<Record<string, number>>({});
  const [storeName, setStoreName] = useState("");
  const [receipt, setReceipt] = useState<Slip | null>(null);
  // Every resack prints its receipt right away. If the printer is not connected, the
  // "Printer not connected" box keeps it and offers Connect printer — no error.
  useEffect(() => { if (receipt) printSlip(receipt); }, [receipt]);
  const [waiting, setWaiting] = useState<Slip[]>([]);

  useEffect(() => {
    (async () => {
      const [me, locs, ks, ps] = await Promise.all([
        fetch(`${API_URL}/admin/me/rice`, { headers: adminHeaders() }).then((r) => (r.ok ? r.json() : null)),
        fetch(`${API_URL}/admin/warehouses`, { headers: adminHeaders() }).then((r) => (r.ok ? r.json() : null)),
        fetch(`${API_URL}/admin/kargadors`, { headers: adminHeaders() }).then((r) => (r.ok ? r.json() : null)),
        fetch(`${API_URL}/admin/products`, { headers: adminHeaders() }).then((r) => (r.ok ? r.json() : null)),
      ]);
      const active = ((locs?.warehouses ?? []) as Location[]).filter((l) => l.isActive);
      setLocations(active);
      setHomeLocationId(me?.homeLocationId ?? null);
      // The store is pre-selected (own store, else the main one) and can be switched from the bar — the same as the owner.
      setLocationId(me?.homeLocationId ?? (active.find((l) => (l as { isDefault?: boolean }).isDefault) ?? active[0])?.id ?? "");
      setChosen(true);
      fetch(`${API_URL}/admin/settings`, { headers: adminHeaders() }).then((r) => (r.ok ? r.json() : null)).then((d) => setStoreName(d?.name ?? "")).catch(() => {});
      setKargadors((ks?.kargadors ?? []) as KargadorOption[]);
      setProducts(((ps?.products ?? []) as Product[]).filter((p) => p.isActive !== false && weighed(p)));
    })().catch(() => setError("Could not load"));
  }, []);

  const loadJobs = useCallback(async () => {
    if (!locationId) return;
    const res = await fetch(`${API_URL}/admin/resacks?status=ALL&locationId=${encodeURIComponent(locationId)}`, { headers: adminHeaders() });
    if (res.ok) setJobs((await res.json()).resacks);
  }, [locationId]);
  useEffect(() => { void loadJobs(); }, [loadJobs]);
  useEffect(() => {
    let count = waitingResacks().length;
    const refresh = () => {
      const now = waitingResacks();
      setWaiting(now);
      if (now.length < count) void loadJobs(); // one was uploaded: it now shows under Recent
      count = now.length;
    };
    refresh();
    window.addEventListener(QUEUE_EVENT, refresh);
    return () => window.removeEventListener(QUEUE_EVENT, refresh);
  }, [loadJobs]);
  const loadStock = useCallback(async () => {
    if (!locationId) return;
    const res = await fetch(`${API_URL}/admin/benta/catalog?locationId=${encodeURIComponent(locationId)}`, { headers: adminHeaders() });
    const d = res.ok ? ((await res.json().catch(() => null)) as { products?: { id: string; stock: Record<string, number> }[] } | null) : null;
    setStock(Object.fromEntries((d?.products ?? []).map((i) => [i.id, i.stock?.[locationId] ?? 0])));
  }, [locationId]);
  useEffect(() => { void loadStock(); }, [loadStock]);
  const left = (p: Product) => (isLoose(p) ? `${kg(stock[p.id] ?? 0)} kg left` : `${stock[p.id] ?? 0} sacks left`);

  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const here = locations.find((l) => l.id === locationId);
  const inProduct = finishing ? byId.get(finishing.input.id) : byId.get(ins[0]?.productId ?? "");
  const inUnits = ins.map((o) => unitsOf(byId.get(o.productId), o.amount));
  const inQty = finishing ? finishing.inputQty : inUnits[0] ?? 0;
  const insValid = ins.length > 0 && ins.every((o, i) => o.productId && (inUnits[i] ?? 0) > 0) && new Set(ins.map((o) => o.productId)).size === ins.length;
  const gramsIn = finishing ? finishing.inputGrams : insValid ? ins.reduce((s, o, i) => s + (byId.get(o.productId)?.stockBaseQuantity ?? 0) * (inUnits[i] ?? 0), 0) : 0;
  // "1 × Sinandomeng 25 kg + 3.5 kg Sinandomeng (per kilo)" — every rice going in, for the receipt and the porter's sentence.
  const amountOf = (p: Product | undefined, units: number) => (p ? (isLoose(p) ? `${kg(units)} kg ${p.name}` : `${units} × ${p.name}`) : "");
  const inText = finishing ? `${finishing.inputQty} × ${finishing.input.name}` : ins.map((o, i) => amountOf(byId.get(o.productId), inUnits[i] ?? 0)).filter(Boolean).join(" + ");
  const outUnits = outs.map((o) => unitsOf(byId.get(o.productId), o.amount));
  const gramsOut = outs.reduce((s, o, i) => s + (byId.get(o.productId)?.stockBaseQuantity ?? 0) * (outUnits[i] ?? 0), 0);
  const loss = gramsIn - gramsOut;
  const lossPct = gramsIn > 0 ? (loss * 100) / gramsIn : 0;
  const overTolerance = loss * 10_000 > 100 * gramsIn;
  const outsValid = outs.length > 0 && outs.every((o, i) => o.productId && (outUnits[i] ?? 0) > 0);
  const readyToSign = gramsIn > 0 && outsValid && gramsOut <= gramsIn && !!(finishing?.kargador?.id ?? kargadorId);

  // Voice (2026-12-25): "isang sako Mango, lumabas limang five kilo, si Boy" fills the rows and the porter. Said on the
  // first view it opens the form. Next and the porter's signature stay taps.
  const posKeys = usePosKeys();
  const amounts = (rows: OutRow[]) => rows.filter((r) => r.productId).map((r) => [r.productId, Number(r.amount.replace(",", ".")) || 0] as const);
  const voice = useVoiceForm<{ open: boolean; ins: OutRow[]; outs: OutRow[]; kargadorId: string }>({
    kind: "resack", locationId, placeName: here?.name ?? "", keys: posKeys.on,
    hidden: !chosen || !locationId || signing || !products.length,
    getCtx: () => ({
      kind: "resack", here: locationId, locations: here ? [{ id: here.id, name: here.name, code: here.code, type: "STORE" }] : [], finishing: !!finishing,
      porters: kargadors.map((k) => ({ id: k.id, name: k.name })),
      now: Object.fromEntries([...(finishing ? [] : amounts(ins)), ...amounts(outs)]),
      side: Object.fromEntries([...outs.map((o) => [o.productId, "out"] as const), ...(finishing ? [] : ins.map((o) => [o.productId, "in"] as const))]),
      items: products.map((p) => ({ id: p.id, name: p.name, loose: isLoose(p), priceMinor: 0, costMinor: null, stock: { [locationId]: stock[p.id] ?? 0 }, tracked: true })),
    }),
    autoSave: true, pickPlace: homeLocationId ? undefined : (id) => { setLocationId(id); reset(); setReceipt(null); },
    save: () => {
      if (!mode && !finishing) return null;
      if (!finishing && !ins.some((r) => r.productId) && !outs.some((r) => r.productId)) return null;
      if (!finishing && !insValid) return "Say or type what went in first.";
      if (!outsValid) return "Say or type what came out first.";
      if (gramsOut > gramsIn) return "More came out than went in. Weigh again.";
      if (!readyToSign) return "Say or choose the porter first.";
      const row = (o: OutRow, sub: string) => { const p = byId.get(o.productId); return { name: p?.name ?? "Rice", qty: Number(o.amount.replace(",", ".")), loose: isLoose(p), sub }; };
      const lines = [...(finishing ? [] : ins.map((o) => row(o, "going in"))), ...outs.map((o) => row(o, "coming out"))];
      const who = kargadors.find((k) => k.id === (finishing?.kargador?.id ?? kargadorId))?.name ?? "";
      const short = loss > 0 ? `Short ${kg(loss)} kilos.` : "";
      return {
        action: "resack", title: `Resack${who ? ` by ${who}` : ""}?`, say: `Resack${who ? ` by ${who}` : ""}. ${short}`, lines,
        warn: [manyWords(lines), overTolerance ? `Short ${kg(loss)} kg, more than 1%: the owner will be told.` : ""].filter(Boolean).join(" ") || null, sign: "Done",
        run: () => { setSigning(true); return "Now the porter signs, then tap Done."; },
      };
    },
    command: async (c, tools) => {
      if (c.name === "weight") {
        if (!mode && !finishing) return "Fill the resack first.";
        if (!gramsIn) return "Say what went in first.";
        tools.tell("Weight", [{ title: `In ${kg(gramsIn)} kg · Out ${kg(gramsOut)} kg`, sub: gramsOut > gramsIn ? "More came out than went in. Weigh again." : loss > 0 ? `Short ${kg(loss)} kg (${lossPct.toFixed(1)}%). ${overTolerance ? "Over 1%: the owner will be told." : "OK, within 1%."}` : "Correct, nothing short." }]);
        return true;
      }
      if (c.name === "print_last") {
        const w = waiting[waiting.length - 1];
        if (receipt ?? w) { printSlip((receipt ?? w)!); return "The last resack is printing."; }
        const j = recent.find((x) => x.status === "FINISHED");
        if (!j) return "No resack here yet to print.";
        reprint(j); return `Printing ${j.docNumber}.`;
      }
      if (c.name === "finish" || c.name === "cancel_saved") {
        if (!started.length) return "No resack is waiting here.";
        const mine = tools.porterId ? started.filter((j) => j.kargador?.id === tools.porterId) : started;
        const list = mine.length ? mine : started;
        const id = c.nth && list[c.nth - 1] ? list[c.nth - 1]!.id : await tools.pickOne(c.name === "finish" ? "Finish which resack?" : "Cancel which resack?", list.map((j) => ({ id: j.id, label: `${j.docNumber} · ${j.inputQty} × ${j.input.name}`, sub: j.kargador?.name })));
        const j = started.find((x) => x.id === id);
        if (!j) return true;
        if (c.name === "finish") { setFinishing(j); setOuts([{ productId: "", amount: "" }]); return `Finishing ${j.docNumber}. Say what came out.`; }
        void cancelJob(j); return true;
      }
      return false;
    },
    snapshot: () => ({ open: !!mode, ins, outs, kargadorId }),
    restore: (s) => { if (!finishing) { setMode(s.open ? "now" : null); setIns(s.ins); } setOuts(s.outs); setKargadorId(s.kargadorId); },
    isEmpty: (s) => !s.kargadorId && [...s.ins, ...s.outs].every((r) => !r.productId),
    // A resack being finished keeps its own lines; a new one has one per store.
    keepAs: chosen && locationId && products.length ? (finishing ? `resack-finish:${finishing.id}` : `resack:${locationId}`) : "",
    lines: () => [...(finishing ? [] : ins.map((r, i) => ({ key: `in-${i}`, ...r }))), ...outs.map((r, i) => ({ key: `out-${i}`, ...r }))].map((r) => ({ key: r.key, productId: r.productId, qty: Number(r.amount.replace(",", ".")) || 0 })),
    apply: async (plan) => {
      const said: string[] = [];
      const word = (id: string, n: number | null) => { const p = byId.get(id); return `${p?.name ?? "Rice"}${n !== null ? ` ${isLoose(p) ? `${n} kg` : n}` : ""}`; };
      const put = (rows: OutRow[], lines: { productId: string; qty: number | null }[], blank: string): OutRow[] => {
        let next = plan.clear ? [] : rows.filter((r) => r.productId && !plan.removes.includes(r.productId));
        for (const l of lines) {
          const amount = l.qty !== null ? String(l.qty) : null;
          next = next.some((r) => r.productId === l.productId) ? next.map((r) => (r.productId === l.productId ? { ...r, amount: amount ?? r.amount } : r)) : [...next, { productId: l.productId, amount: amount ?? "" }];
        }
        return next.length ? next.slice(0, 10) : [{ productId: "", amount: blank }];
      };
      if (!finishing) { setReceipt(null); setMode("now"); setIns(put(ins, plan.ins, "1")); }
      setOuts(put(outs, plan.outs, ""));
      if (plan.clear) { setKargadorId(""); said.push("form cleared"); }
      said.push(...plan.removes.map((id) => `${word(id, null)} taken off`), ...plan.ins.map((l) => `${word(l.productId, l.qty)} in`), ...plan.outs.map((l) => `${word(l.productId, l.qty)} out`));
      if (plan.porterId) { setKargadorId(plan.porterId); said.push(`porter ${kargadors.find((k) => k.id === plan.porterId)?.name ?? ""}`); }
      return said.length ? `Filled: ${said.join(", ")}. Check it, then tap Next.` : null;
    },
  });

  const reset = () => {
    setMode(null); setFinishing(null); setSigning(false); setIns([{ productId: "", amount: "1" }]);
    setOuts([{ productId: "", amount: "" }]); setKargadorId("");
  };

  const sentence = () => {
    const outText = outs.map((o, i) => amountOf(byId.get(o.productId), outUnits[i] ?? 0)).filter(Boolean).join(", ");
    const k = kargadors.find((x) => x.id === (finishing?.kargador?.id ?? kargadorId))?.name;
    const dala = k ? `, done by ${k}` : "";
    return `Resack at ${here?.name}: ${inText} (${kg(gramsIn)} kg) → ${outText} (${kg(gramsOut)} kg). ${loss > 0 ? `Short ${kg(loss)} kg (${lossPct.toFixed(1)}%)` : "Nothing short"}${dala}.`;
  };

  const submit = async (signatures: SignatureOut[]) => {
    setBusy(true);
    setError(null);
    const outputs = outs.map((o, i) => ({ productId: o.productId, quantity: outUnits[i] }));
    const k = kargadorId || undefined;
    let path = "/admin/resacks";
    let body: Record<string, unknown>;
    if (finishing) { path = `/admin/resacks/${finishing.id}/finish`; body = { outputs, signatures }; }
    else {
      const moreInputs = ins.slice(1).map((o, i) => ({ productId: o.productId, quantity: inUnits[i + 1] }));
      body = { locationId, inputProductId: ins[0]?.productId, inputQty: inQty, ...(moreInputs.length ? { moreInputs } : {}), outputs, kargadorId: k, signatures };
    }
    const slip: Slip = {
      storeName: storeName || "SAM STORE", title: "RESACK RECEIPT", reference: null, when: new Date().toLocaleString("en-PH"),
      lines: [{ label: "Store", value: here?.name ?? "" }, { label: "From", value: `${inText} (${kg(gramsIn)} kg)` }],
      rows: outs.map((o, i) => { const p = byId.get(o.productId); return { name: p?.name ?? "", qty: p ? (isLoose(p) ? `${kg(outUnits[i] ?? 0)} kg` : `${outUnits[i]} sacks`) : "" }; }),
      totals: [{ label: "Out", value: `${kg(gramsOut)} kg` }, { label: "Short", value: loss > 0 ? `${kg(loss)} kg (${lossPct.toFixed(1)}%)` : "none" }],
      signatures: [{ role: "Porter", name: kargadors.find((x) => x.id === (finishing?.kargador?.id ?? kargadorId))?.name ?? "" }],
      footer: "Signed on the device by the porter.", widthMm: 58,
    };
    const offline: Slip = { ...slip, reference: offlineRef(String(Date.now())), footer: "Saved on this tablet · uploads when online. Signed by the porter." };
    const r = await sendStep(path, body, `Resack ${inProduct?.name ?? ""}${ins.length > 1 && !finishing ? ` + ${ins.length - 1} more` : ""}`.trim(), offline);
    setBusy(false);
    // No signal: the resack waits on the tablet, and its receipt still prints now.
    if (r.status === "queued") { voice.saved(); reset(); setReceipt(offline); return; }
    const data = r.data as ApiBody | null;
    if (!r.ok) { setSigning(false); setError(errText(data, "Did not go through")); return; }
    toast(data?.needsApproval ? "Done — short by more than 1%, the owner was told" : "Resack done");
    voice.saved();
    reset();
    setReceipt({ ...slip, reference: String(data?.docNumber ?? "") || null });
    await Promise.all([loadJobs(), loadStock()]);
  };

  const cancelJob = async (j: Job) => {
    const reason = await askText(`Why cancel ${j.docNumber}? (${j.inputQty} × ${j.input.name} goes back to the shelf)`, { ok: "Yes, cancel", danger: true });
    if (!reason) return;
    const res = await fetch(`${API_URL}/admin/resacks/${j.id}/cancel`, { method: "POST", headers: { "Content-Type": "application/json", ...adminHeaders() }, body: JSON.stringify({ reason }) });
    const d = (await res.json().catch(() => null)) as ApiBody | null;
    if (!res.ok) { setError(errText(d, "Did not go through")); return; }
    toast("Cancelled — returned to the shelf");
    await loadJobs();
  };

  const started = jobs.filter((j) => j.status === "STARTED");
  const recent = jobs.filter((j) => j.status !== "STARTED").slice(0, 10);
  const jobIn = (j: Job) => [`${j.inputQty} × ${j.input.name}`, ...(j.moreInputs ?? []).map((m) => (m.product.soldByWeight ? `${kg(m.quantity)} kg ${m.product.name}` : `${m.quantity} × ${m.product.name}`))].join(" + ");
  const reprint = (j: Job) => printSlip({
    storeName: storeName || "SAM STORE", title: j.status === "STARTED" ? "RESACK (IN PROGRESS)" : "RESACK RECEIPT", reference: j.docNumber, when: new Date(j.startedAt).toLocaleString("en-PH"),
    lines: [{ label: "Store", value: here?.name ?? "" }, { label: "From", value: `${jobIn(j)} (${kg(j.inputGrams)} kg)` }],
    rows: j.outputs.map((o) => ({ name: o.product.name, qty: o.product.soldByWeight ? `${kg(o.quantity)} kg` : `${o.quantity} sacks` })),
    totals: j.status === "FINISHED" ? [{ label: "Out", value: `${kg(j.outputGrams ?? 0)} kg` }, { label: "Short", value: `${kg(j.lossGrams ?? 0)} kg` }] : [],
    signatures: j.kargador ? [{ role: "Porter", name: j.kargador.name }] : [],
  });

  // One list of rice rows (Going in / Coming out): the rice with what is left here, how many (sacks, or kg
  // for loose rice) and a Remove button once there is more than one row.
  const riceRows = (rows: OutRow[], set: (r: OutRow[]) => void, what: string) => rows.map((o, i) => {
    const p = byId.get(o.productId);
    const twice = !!o.productId && rows.findIndex((x) => x.productId === o.productId) !== i;
    const change = (patch: Partial<OutRow>) => set(rows.map((x, j) => (j === i ? { ...x, ...patch } : x)));
    return (
      <div key={i} className="mb-2">
        {/* On a phone the rice takes its own line and the amount + Remove go under it. */}
        <div className="d-flex flex-wrap gap-2 align-items-center">
          <select className={`form-select form-select-lg${twice ? " is-invalid" : ""}`} style={{ flex: "1 1 14rem", minWidth: 0 }} aria-label={`${what} ${i + 1}`} value={o.productId} onChange={(e) => change({ productId: e.target.value })}>
            <option value="">Choose…</option>
            {products.map((x) => <option key={x.id} value={x.id}>{x.name} — {left(x)}</option>)}
          </select>
          <div className="input-group input-group-lg flex-shrink-0" style={{ width: "10.5rem" }}>
            <input className="form-control text-center" aria-label={`${what} ${i + 1}: ${isLoose(p) ? "how many kilos" : "how many sacks"}`} inputMode="decimal" value={o.amount}
              onChange={(e) => change({ amount: e.target.value.replace(/[^\d.,]/g, "").slice(0, 8) })} />
            <span className="input-group-text">{isLoose(p) ? "kg" : "sacks"}</span>
          </div>
          {rows.length > 1 && (
            <button type="button" className="btn btn-outline-danger btn-lg flex-shrink-0" aria-label={`Remove ${p?.name ?? `row ${i + 1}`} from ${what.toLowerCase()}`} onClick={() => set(rows.filter((_, j) => j !== i))}>
              <i className="bi bi-trash" aria-hidden="true"></i>
            </button>
          )}
        </div>
        {twice && <div className="small text-danger mt-1">{p?.name} is already on this list — change the number on that line instead.</div>}
      </div>
    );
  });

  return (
    <div style={{ fontSize: 18 }}>
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
        <h1 className="h4 mb-0">Resack</h1>
        <div className="d-flex flex-wrap gap-2"><PaperButton kind="RESACK" locationId={locationId || null} />{voice.speak("inline")}</div>
      </div>
      {voice.overlays}
      {voice.floating}
      {!signing && voice.kept}
      <StoreBar locations={locations} value={locationId} homeLocationId={homeLocationId} locked={!!(mode || finishing)}
        lockedNote="Finish or go back from this resack to switch store." onPick={(id) => { setLocationId(id); reset(); setReceipt(null); }} />
      {error && <div className="alert alert-danger py-2" role="alert">{error}</div>}
      {products.length === 0 && <div className="alert alert-warning py-2">No rice with a weight set. In Products, set the size of each sack (e.g. 25 kg), or 1 g for loose rice.</div>}

      {chosen && receipt && !mode && !finishing && (
        <div className="alert alert-success d-flex flex-wrap align-items-center justify-content-between gap-2">
          <strong>{receipt.reference?.startsWith("OFFLINE-") ? "Resack saved on this tablet — uploads when online" : "Resack saved"}{receipt.reference ? ` — ${receipt.reference}` : ""}.</strong>
          <span className="d-flex gap-2">
            <button type="button" className="btn btn-dark btn-lg" onClick={() => printSlip(receipt)}><i className="bi bi-printer me-1"></i>Print receipt</button>
            <button type="button" className="btn btn-outline-secondary" onClick={() => setReceipt(null)}>Close</button>
          </span>
        </div>
      )}

      {chosen && !mode && !finishing && (
        <>
          <div className="d-grid gap-2 mb-4" style={{ maxWidth: 420 }}>
            <button className="btn btn-success btn-lg" onClick={() => { setReceipt(null); setMode("now"); }}>Resack now</button>
          </div>
          <h2 className="h5">In resack ({started.length})</h2>
          {started.length === 0 ? <p className="text-muted">None.</p> : (
            <div className="list-group mb-4">
              {started.map((j) => (
                <div key={j.id} className="list-group-item py-3 d-flex justify-content-between align-items-center gap-2">
                  <div>
                    <div className="fw-semibold">{j.docNumber} · {j.inputQty} × {j.input.name}</div>
                    <div className="small text-muted">{kg(j.inputGrams)} kg{j.kargador ? ` · ${j.kargador.name}` : ""} · {new Date(j.startedAt).toLocaleString("en-PH")}</div>
                  </div>
                  <div className="d-flex gap-2">
                    <button className="btn btn-outline-dark" onClick={() => reprint(j)}><i className="bi bi-receipt me-1"></i>Receipt</button>
                    <button className="btn btn-outline-secondary" onClick={() => void cancelJob(j)}>Cancel</button>
                    <button className="btn btn-success" onClick={() => { setFinishing(j); setOuts([{ productId: "", amount: "" }]); }}>Finish</button>
                  </div>
                </div>
              ))}
            </div>
          )}
          <h2 className="h5">Recent resacks</h2>
          {waiting.length > 0 && (
            <div className="list-group mb-2">
              {waiting.map((w) => (
                <div key={w.reference} className="list-group-item d-flex justify-content-between align-items-center gap-2">
                  <div>
                    <div className="fw-semibold">{w.reference} · {w.lines?.find((l) => l.label === "From")?.value}</div>
                    <div className="small text-muted">{w.when} · <span className="badge text-bg-warning">Waiting to upload</span></div>
                  </div>
                  <button type="button" className="btn btn-sm btn-outline-dark" onClick={() => printSlip(w)}><i className="bi bi-receipt me-1"></i>Receipt</button>
                </div>
              ))}
            </div>
          )}
          {recent.length === 0 && waiting.length === 0 ? <p className="text-muted">None yet.</p> : (
            <div className="list-group">
              {recent.map((j) => (
                <div key={j.id} className="list-group-item">
                  <div className="d-flex justify-content-between gap-2">
                    <div>
                      <div className="fw-semibold">{j.docNumber} · {jobIn(j)} → {j.outputs.map((o) => (o.product.soldByWeight ? `${kg(o.quantity)} kg ${o.product.name}` : `${o.quantity} × ${o.product.name}`)).join(", ") || "—"}</div>
                      {j.status === "FINISHED" && <div className="small">{kg(j.inputGrams)} kg → {kg(j.outputGrams ?? 0)} kg · short {kg(j.lossGrams ?? 0)} kg ({((j.lossBp ?? 0) / 100).toFixed(2)}%)</div>}
                    </div>
                    <div className="text-end">
                      {j.status !== "CANCELLED" && <button type="button" className="btn btn-sm btn-outline-dark me-2" onClick={() => reprint(j)}><i className="bi bi-receipt me-1"></i>Receipt</button>}
                      {j.status === "CANCELLED" && <span className="badge text-bg-secondary">Cancelled</span>}
                      {j.varietyChange && <span className="badge text-bg-info ms-1">Variety change</span>}
                      {j.approvalId && <span className="badge text-bg-warning ms-1">To the owner</span>}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {chosen && (mode || finishing) && !signing && (
        <div className="card border-success">
          <div className="card-body">
            <h2 className="h5">{finishing ? `Finish ${finishing.docNumber}` : "Resack now"}</h2>

            <div className="fw-semibold mt-2">Going in</div>
            {finishing ? <p className="mb-2">{finishing.inputQty} × {finishing.input.name} ({kg(finishing.inputGrams)} kg)</p> : (
              <>
                {riceRows(ins, setIns, "Going in")}
                {ins.length < 10 && (
                  <button type="button" className="btn btn-outline-primary btn-lg mb-1" onClick={() => setIns([...ins, { productId: "", amount: "" }])}>
                    <i className="bi bi-plus-lg me-1" aria-hidden="true"></i>Add another item going in
                  </button>
                )}
              </>
            )}

            {(
              <>
                <div className="fw-semibold mt-3">Coming out</div>
                {riceRows(outs, setOuts, "Coming out")}
                {outs.length < 10 && (
                  <button type="button" className="btn btn-outline-primary btn-lg mb-1" onClick={() => setOuts([...outs, { productId: "", amount: "" }])}>
                    <i className="bi bi-plus-lg me-1" aria-hidden="true"></i>Add another item coming out
                  </button>
                )}

                {gramsIn > 0 && (
                  <div className={`alert mt-3 mb-0 ${gramsOut > gramsIn ? "alert-danger" : overTolerance ? "alert-warning" : "alert-success"}`} style={{ fontVariantNumeric: "tabular-nums" }}>
                    <div>In: <strong>{kg(gramsIn)} kg</strong> · Out: <strong>{kg(gramsOut)} kg</strong></div>
                    {gramsOut > gramsIn ? <div>More came out than went in (<strong>over</strong>) — weigh again.</div>
                      : loss > 0 ? <div><strong>Short {kg(loss)} kg ({lossPct.toFixed(1)}%)</strong> — {overTolerance ? "over 1%: the owner will be told" : "OK, within 1%"}</div>
                      : <div><strong>Correct</strong> — nothing short</div>}
                  </div>
                )}
              </>
            )}

            {!finishing && (
              <div className="mt-3">
                <label className="form-label" htmlFor="rs-kargador">Porter (kargador) who did it — he signs</label>
                <select id="rs-kargador" className="form-select form-select-lg" value={kargadorId} onChange={(e) => setKargadorId(e.target.value)}>
                  <option value="">Choose…</option>
                  {kargadors.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
                </select>
              </div>
            )}

            <div className="d-flex justify-content-between mt-3">
              <button type="button" className="btn btn-outline-secondary btn-lg" onClick={() => { voice.saved(); reset(); }}>Back</button>
              <button type="button" className="btn btn-success btn-lg" disabled={!readyToSign || (!finishing && !insValid)} onClick={() => setSigning(true)}>Next</button>
            </div>
          </div>
        </div>
      )}

      {(mode || finishing) && signing && (
        <SignCapture
          sentence={sentence()}
          staffName="you (staff)"
          skipStaff
          needKargador
          kargadors={kargadors}
          presetKargadorId={finishing?.kargador?.id ?? (kargadorId || null)}
          busy={busy}
          onCancel={() => setSigning(false)}
          onDone={(sigs) => void submit(sigs)}
        />
      )}
    </div>
  );
}
