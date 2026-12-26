"use client";

// Step 1, "What is this paper?": the kind, the store, and the few things written at the top of that kind of paper.
// The app fills in what it read; the person only corrects.

import { useState } from "react";
import { AMOUNT_KINDS, DAMAGE_WORD, dayWords, isSale, KIND_ICON, PAY_WORD, todayManila, whenWords, type CashPlace, type PaperDetail, type PaperForm, type PaperKind, type PaperSetup, type SalePay } from "../../lib/paper";
import { PesoBox } from "./PaperLines";

export const EXPENSE_WORD: Record<string, string> = { food: "Food", supplies: "Supplies", transport: "Transport", wages: "Wages", utilities: "Electricity, water", rent: "Rent", other: "Other" };

interface Props { detail: PaperDetail; setup: PaperSetup; form: PaperForm; busy: boolean; onChange: (p: Partial<PaperForm>) => void; onKind: (k: PaperKind) => void; onStore: (id: string) => void }

function Choice<T extends string>({ label, value, options, onPick, id }: { label: string; value: T | null; options: { id: T; label: string; note?: string }[]; onPick: (v: T) => void; id: string }) {
  return (
    <div className="pp-field" role="group" aria-labelledby={id}>
      <div className="form-label" id={id}>{label}</div>
      <div className={`pp-picks ${options.some((o) => o.note) ? "has-notes" : ""}`}>
        {options.map((o) => <button key={o.id} type="button" className={`btn btn-lg ${value === o.id ? "btn-dark" : "btn-outline-dark"}`} aria-pressed={value === o.id} onClick={() => onPick(o.id)}>{o.label}{o.note && <small>{o.note}</small>}</button>)}
      </div>
    </div>
  );
}

function When({ form, onChange, time, label, need }: { form: PaperForm; onChange: Props["onChange"]; time: boolean; label: string; need?: boolean }) {
  return (
    <>
      <label className="pp-num-field">{label}
        <input type="date" className={`form-control form-control-lg ${need && !form.date ? "pp-ask" : ""}`} value={form.date} max={todayManila()} onChange={(e) => onChange({ date: e.target.value })} />
      </label>
      {time && (
        <label className="pp-num-field">Time{need ? "" : " (if written)"}
          <input type="time" className={`form-control form-control-lg ${need && !form.time ? "pp-ask" : ""}`} value={form.time} onChange={(e) => onChange({ time: e.target.value })} />
        </label>
      )}
    </>
  );
}

/** A supplier or a customer: from the list, or typed when the list does not have the name. */
function Who({ id, label, list, value, name, written, typed, onPick }: { id: string; label: string; list: { id: string; name: string }[]; value: string | null; name: string; written: string; typed: boolean; onPick: (id: string | null, name: string) => void }) {
  const [other, setOther] = useState(typed && !value && !!name);
  return (
    <div className="pp-two">
      <label className="pp-num-field" htmlFor={id}>{label}{written ? ` (paper: “${written}”)` : ""}
        <select id={id} className={`form-select form-select-lg ${!value && !other ? "pp-ask" : ""}`} value={value ?? (other ? "other" : "")}
          onChange={(e) => { const v = e.target.value; setOther(v === "other"); if (v === "other") onPick(null, name || written); else onPick(v || null, list.find((x) => x.id === v)?.name ?? ""); }}>
          <option value="">Choose</option>
          {list.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          {typed && <option value="other">Not in the list</option>}
        </select>
      </label>
      {typed && other && !value && <label className="pp-num-field" htmlFor={`${id}-name`}>Type the name<input id={`${id}-name`} className="form-control form-control-lg" maxLength={80} value={name} onChange={(e) => onPick(null, e.target.value)} /></label>}
    </div>
  );
}

export function CashChoice({ value, onPick, id = "pp-cash" }: { value: CashPlace | null; onPick: (v: CashPlace) => void; id?: string }) {
  return <Choice id={id} label="Where is the cash?" value={value} onPick={onPick} options={[
    { id: "drawer", label: "In the drawer now", note: "Added to today's drawer" }, { id: "counted", label: "Already counted that day", note: "Today's drawer stays the same" }, { id: "owner", label: "With the owner", note: "Today's drawer stays the same" },
  ]} />;
}

export default function PaperWhat({ detail, setup, form, busy, onChange, onKind, onStore }: Props) {
  const kind = detail.kind, known = setup.kinds.find((k) => k.id === kind);
  const [change, setChange] = useState(!known);
  const stores = setup.stores.filter((s) => s.mine && s.mode !== "off");
  const party = detail.written?.party ?? "";
  const orders = setup.orders.filter((o) => !form.supplierId || !o.supplierId || o.supplierId === form.supplierId);
  const k = (...x: PaperKind[]) => (x as string[]).includes(kind);
  const order = (id: string | null, make: boolean) => {
    const o = setup.orders.find((x) => x.id === id);
    onChange({ purchaseOrderId: id, makeOrder: make, ...(o ? { supplierId: o.supplierId, supplierName: o.supplierName } : {}) });
  };

  return (
    <div className="pp-what">
      <h2>{known && !change ? "Same as the paper?" : "What is this paper?"}</h2>
      {known && !change ? (
        <div className="pp-kind-now">
          <i className={`bi ${KIND_ICON[kind] ?? "bi-file-text"}`} aria-hidden="true"></i>
          <div><strong>{known.label}</strong><div>{detail.locationName}</div></div>
          <button type="button" className="btn btn-outline-dark" onClick={() => setChange(true)}>Change</button>
        </div>
      ) : (
        <fieldset disabled={busy}>
          {stores.length > 1 && <Choice id="pp-store" label="Store" value={detail.locationId} options={stores.map((s) => ({ id: s.id, label: s.name }))} onPick={onStore} />}
          <div className="pp-kinds" role="group" aria-label="Kind of paper">
            {setup.kinds.map((x) => <button key={x.id} type="button" className={`btn btn-lg ${x.id === kind ? "btn-dark" : "btn-outline-dark"}`} aria-pressed={x.id === kind} onClick={() => { onKind(x.id); setChange(false); }}><i className={`bi ${KIND_ICON[x.id]}`} aria-hidden="true"></i>{x.label}</button>)}
          </div>
          {known && <button type="button" className="btn btn-outline-dark mt-2" onClick={() => setChange(false)}>Close</button>}
        </fieldset>
      )}

      {known && (
        <div className="pp-fields">
          {k("DELIVERY") && (
            <>
              <Who key={`s-${form.supplierId}`} id="pp-supplier" label="Supplier" list={setup.suppliers} value={form.supplierId} name={form.supplierName} written={party} typed onPick={(supplierId, supplierName) => onChange({ supplierId, supplierName, ...(form.purchaseOrderId && setup.orders.find((o) => o.id === form.purchaseOrderId)?.supplierId !== supplierId ? { purchaseOrderId: null } : {}) })} />
              <div className="pp-row">
                <label className="pp-num-field">Receipt number<input className="form-control form-control-lg" maxLength={40} autoComplete="off" value={form.paperNo} onChange={(e) => onChange({ paperNo: e.target.value })} /></label>
                <When form={form} onChange={onChange} time label="Date on the receipt" />
              </div>
              {(orders.length > 0 || setup.owner) && (
                <div className="pp-field" role="group" aria-labelledby="pp-po">
                  <div className="form-label" id="pp-po">Supplier order</div>
                  <div className="pp-radios">
                    {orders.map((o) => (
                      <label key={o.id} className={form.purchaseOrderId === o.id ? "is-on" : ""}><input type="radio" name="pp-po" className="form-check-input" checked={form.purchaseOrderId === o.id} onChange={() => order(o.id, false)} />
                        <span><strong>{o.docNumber}</strong> {o.supplierName}<small>Ordered {whenWords(o.createdAt)}. Still to come: {o.lines.filter((l) => l.left > 0).map((l) => `${l.left} ${setup.products.find((p) => p.id === l.productId)?.name ?? "rice"}`).join(", ") || "nothing"}</small></span></label>
                    ))}
                    {setup.owner && <label className={form.makeOrder ? "is-on" : ""}><input type="radio" name="pp-po" className="form-check-input" checked={form.makeOrder} onChange={() => order(null, true)} /><span><strong>Make the order from this paper</strong><small>So what you owe this supplier is recorded too.</small></span></label>}
                    <label className={!form.purchaseOrderId && !form.makeOrder ? "is-on" : ""}><input type="radio" name="pp-po" className="form-check-input" checked={!form.purchaseOrderId && !form.makeOrder} onChange={() => order(null, false)} /><span><strong>No supplier order</strong><small>{setup.owner ? "Only the stock goes up. What you owe stays the same." : "The stock goes up. The owner is asked about what is owed."}</small></span></label>
                  </div>
                </div>
              )}
            </>
          )}
          {k("COUNT") && <><div className="pp-row"><When form={form} onChange={onChange} time need label="Date of the count" /></div><p className="pp-soft mb-0">The time matters: rice sold after the count is not called missing.</p></>}
          {k("MOVE") && <><Choice id="pp-to" label="Where did the rice go?" value={form.toLocationId} options={setup.stores.filter((s) => s.id !== detail.locationId).map((s) => ({ id: s.id, label: s.name }))} onPick={(toLocationId) => onChange({ toLocationId })} /><div className="pp-row"><When form={form} onChange={onChange} time={false} label="Date on the paper" /></div></>}
          {k("RESACK") && (setup.porters.length ? <Choice id="pp-porter" label="Which porter did the resack?" value={form.kargadorId} options={setup.porters.map((p) => ({ id: p.id, label: p.name }))} onPick={(kargadorId) => onChange({ kargadorId })} /> : <p className="mb-0">No porter is set up for this store. The owner adds one in Porters.</p>)}
          {k("DAMAGE") && (
            <>
              <Choice id="pp-why" label="What happened to the rice?" value={form.reason || null} options={Object.entries(DAMAGE_WORD).map(([id, label]) => ({ id, label }))} onPick={(reason) => onChange({ reason })} />
              <label className="pp-num-field">Note{form.reason === "IBA" ? "" : " (if needed)"}<input className="form-control form-control-lg" maxLength={160} value={form.note} onChange={(e) => onChange({ note: e.target.value })} /></label>
            </>
          )}
          {isSale(kind) && (
            <div className="pp-row">
              {k("SLIP") && <label className="pp-num-field">Number on the slip<input className={`form-control form-control-lg ${form.paperNo ? "" : "pp-ask"}`} maxLength={16} autoComplete="off" value={form.paperNo} onChange={(e) => onChange({ paperNo: e.target.value })} /></label>}
              <When form={form} onChange={onChange} time={k("SLIP")} need label="Date on the paper" />
            </div>
          )}
          {AMOUNT_KINDS.includes(kind) && (
            <>
              {k("SUPPLIER_PAYMENT") && <Who id="pp-supplier" label="Supplier you paid" list={setup.suppliers} value={form.supplierId} name={form.supplierName} written={party} typed={false} onPick={(supplierId, supplierName) => onChange({ supplierId, supplierName })} />}
              {k("CREDIT_PAYMENT") && <Who id="pp-customer" label="Customer who paid" list={setup.customers} value={form.customerId} name={form.customerName} written={party} typed={false} onPick={(customerId, customerName) => onChange({ customerId, customerName })} />}
              <div className="pp-row">
                <PesoBox id="pp-amount" label="Amount on the paper (₱)" value={form.amountMinor} onChange={(amountMinor) => onChange({ amountMinor })} />
                <When form={form} onChange={onChange} time={false} label="Date on the paper" />
              </div>
              {k("EXPENSE") && <Choice id="pp-category" label="What was it for?" value={form.category || null} options={Object.entries(EXPENSE_WORD).map(([id, label]) => ({ id, label }))} onPick={(category) => onChange({ category })} />}
              {k("EXPENSE") && <Choice id="pp-exp-cash" label="Was it paid from the drawer?" value={form.cash === "drawer" ? "yes" : form.cash ? "no" : null} options={[{ id: "yes", label: "Yes, from the drawer" }, { id: "no", label: "No" }]} onPick={(v) => onChange({ cash: v === "yes" ? "drawer" : "owner" })} />}
              {k("CREDIT_PAYMENT") && <Choice id="pp-method" label="How did they pay?" value={form.method} options={(["cash", "gcash"] as SalePay[]).map((m) => ({ id: m, label: PAY_WORD[m] }))} onPick={(method) => onChange({ method })} />}
              {k("CREDIT_PAYMENT") && form.method === "gcash" && <label className="pp-num-field">Reference number<input className="form-control form-control-lg" maxLength={40} value={form.reference} onChange={(e) => onChange({ reference: e.target.value })} /></label>}
              {!k("CREDIT_PAYMENT") && <label className="pp-num-field">Note (if needed)<input className="form-control form-control-lg" maxLength={120} value={form.note} onChange={(e) => onChange({ note: e.target.value })} /></label>}
            </>
          )}
          {k("ORDER") && <><Who id="pp-customer" label="Customer" list={setup.customers} value={form.customerId} name={form.customerName} written={party} typed onPick={(customerId, customerName) => onChange({ customerId, customerName })} /><div className="pp-row"><When form={form} onChange={onChange} time={false} label="Date on the paper" /></div></>}
          {form.date && <p className="pp-soft mb-0">Date: {dayWords(form.date)}{detail.written?.date && !k("COUNT") ? `. Written on the paper: “${detail.written.date}”` : ""}</p>}
        </div>
      )}
    </div>
  );
}
