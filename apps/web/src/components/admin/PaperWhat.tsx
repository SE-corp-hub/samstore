"use client";

// Step 1, "What is this paper?": the kind, the store, and the few things written at the top of that kind of paper.
// The app fills in what it read; the person only corrects.

import { useState } from "react";
import { AMOUNT_KINDS, DAMAGE_WORD, dayWords, foundWords, isSale, kindDoes, KIND_ICON, oldCash, PAY_WORD, todayManila, whenWords, type CashPlace, type PaperDetail, type PaperForm, type PaperKind, type PaperSetup, type SalePay } from "../../lib/paper";
import { PesoBox } from "./PaperLines";

export const EXPENSE_WORD: Record<string, string> = { food: "Food", supplies: "Supplies", transport: "Transport", wages: "Wages", utilities: "Electricity, water", rent: "Rent", other: "Other" };

interface Props { detail: PaperDetail; setup: PaperSetup; form: PaperForm; busy: boolean; onChange: (p: Partial<PaperForm>) => void; onKind: (k: PaperKind) => void; onStore: (id: string) => void; onKeep: () => void }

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

function When({ form, onChange, time, label, need, needTime }: { form: PaperForm; onChange: Props["onChange"]; time: boolean; label: string; need?: boolean; needTime?: boolean }) {
  return (
    <>
      <label className="pp-num-field">{label}
        <input type="date" className={`form-control form-control-lg ${need && !form.date ? "pp-ask" : ""}`} value={form.date} max={todayManila()} onChange={(e) => onChange({ date: e.target.value })} />
      </label>
      {time && (
        <label className="pp-num-field">Time{needTime ? "" : " (if written)"}
          <input type="time" className={`form-control form-control-lg ${needTime && !form.time ? "pp-ask" : ""}`} value={form.time} onChange={(e) => onChange({ time: e.target.value })} />
        </label>
      )}
    </>
  );
}

/** A supplier or a customer: from the list, or a new one, typed. `like`: names on the list almost like the written one. */
function Who({ id, label, list, value, name, written, typed, like, hint, onPick }: { id: string; label: string; list: { id: string; name: string }[]; value: string | null; name: string; written: string; typed: "supplier" | "customer" | null; like: string[]; /** What happens with a new name. */ hint?: string; onPick: (id: string | null, name: string) => void }) {
  const [other, setOther] = useState(!!typed && !value && !!name);
  const near = value ? [] : list.filter((x) => like.includes(x.id));
  return (
    <div>
    <div className="pp-two">
      <label className="pp-num-field" htmlFor={id}>{label}{written ? ` (paper: “${written}”)` : ""}
        <select id={id} className={`form-select form-select-lg ${!value && !other ? "pp-ask" : ""}`} value={value ?? (other ? "other" : "")}
          onChange={(e) => { const v = e.target.value; setOther(v === "other"); if (v === "other") onPick(null, name || written); else onPick(v || null, list.find((x) => x.id === v)?.name ?? ""); }}>
          <option value="">Choose</option>
          {list.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          {typed && <option value="other">+ New {typed}</option>}
        </select>
      </label>
      {typed && other && !value && <label className="pp-num-field" htmlFor={`${id}-name`}>New {typed}&rsquo;s name<input id={`${id}-name`} className="form-control form-control-lg" maxLength={80} value={name} onChange={(e) => onPick(null, e.target.value)} /></label>}
    </div>
    {near.length > 0 && <div className="pp-near" role="group" aria-label="A name on the list like this one"><span>On your list there is a name like it. Is it this one?</span><div className="pp-picks">{near.map((x) => <button key={x.id} type="button" className="btn btn-lg btn-outline-dark" onClick={() => { setOther(false); onPick(x.id, x.name); }}>{x.name}</button>)}</div></div>}
    {typed && other && !value && name.trim().length >= 2 && hint && <p className="pp-soft mt-2 mb-0">{hint}</p>}
    </div>
  );
}

export function CashChoice({ value, onPick, id = "pp-cash" }: { value: CashPlace | null; onPick: (v: CashPlace) => void; id?: string }) {
  return <Choice id={id} label="Where is the cash?" value={value} onPick={onPick} options={[
    { id: "drawer", label: "In the drawer now", note: "Added to today's drawer" }, { id: "counted", label: "Already counted that day", note: "Today's drawer stays the same" }, { id: "owner", label: "With the owner", note: "Today's drawer stays the same" },
  ]} />;
}

export default function PaperWhat({ detail, setup, form, busy, onChange, onKind, onStore, onKeep }: Props) {
  const kind = detail.kind, known = setup.kinds.find((k) => k.id === kind);
  const [change, setChange] = useState(!known), looks = detail.looksLike;
  const [picked, setPicked] = useState(false); // the person said what it is, so the app does not ask about it again
  const pick = (x: PaperKind) => { setPicked(true); setChange(false); onKind(x); };
  const stores = setup.stores.filter((s) => s.mine && s.mode !== "off");
  const party = detail.written?.party ?? "", like = detail.written?.like ?? [], found = foundWords(kind, detail.check, form);
  const orders = setup.orders.filter((o) => !form.supplierId || !o.supplierId || o.supplierId === form.supplierId);
  const k = (...x: PaperKind[]) => (x as string[]).includes(kind);
  const order = (id: string | null, make: boolean) => {
    const o = setup.orders.find((x) => x.id === id);
    onChange({ purchaseOrderId: id, makeOrder: make, ...(o ? { supplierId: o.supplierId, supplierName: o.supplierName } : {}) });
  };

  return (
    <div className="pp-what">
      <div className="pp-what-head">
      <h2>{known && !change ? "Is this right?" : "What is this paper?"}</h2>
      {!known && looks && !looks.who && (
        <div className="pp-say is-ask mb-0" role="status"><i className="bi bi-question-circle-fill" aria-hidden="true"></i><div><strong>It looks like: {looks.label}.</strong><div>{kindDoes(looks.kind, detail.locationName)}</div>
          <button type="button" className="btn btn-outline-dark mt-2" disabled={busy} onClick={() => pick(looks.kind)}>Yes, it is</button></div></div>
      )}
      {!known && detail.written && (!looks || looks.who) && (
        <div className="pp-say is-ask mb-0" role="status"><i className="bi bi-question-circle-fill" aria-hidden="true"></i><div>{looks ? <><strong>It looks like: {looks.label}.</strong><div>Only {looks.who} can save that. Tap Finish later, and they open it in Papers.</div></> : <><strong>The app is not sure what this paper is.</strong><div>Choose it here. Then the app checks its lines.</div></>}</div></div>
      )}
      {known && !change && looks && !picked && (
        <div className="pp-say is-ask mb-0" role="status"><i className="bi bi-question-circle-fill" aria-hidden="true"></i><div><strong>The app reads another kind: {looks.label}.</strong>
          <div>{looks.who ? `Only ${looks.who} can save that. If the app is right, tap Finish later, and they open it in Papers.` : "Look at the photo. If the app is right, change it."}</div>
          {!looks.who && <button type="button" className="btn btn-outline-dark mt-2" disabled={busy} onClick={() => pick(looks.kind)}>Change to {looks.label}</button>}</div></div>
      )}
      {known && !change ? (
        <div className="pp-kind-now">
          <i className={`bi ${KIND_ICON[kind] ?? "bi-file-text"}`} aria-hidden="true"></i>
          <div><strong>{known.label}</strong><div>{kindDoes(known.id, detail.locationName)}</div>{found && <div className="pp-soft">On the paper: {found}</div>}</div>
          {!detail.docs.length && detail.status === "WAITING" && <button type="button" className="btn btn-outline-dark" onClick={() => setChange(true)}>No, change it</button>}
        </div>
      ) : (
        <fieldset disabled={busy}>
          {stores.length > 1 && <Choice id="pp-store" label="Store" value={detail.locationId} options={stores.map((s) => ({ id: s.id, label: s.name }))} onPick={onStore} />}
          <div className="form-label" id="pp-kinds">Kind of paper</div>
          <div className="pp-kinds" role="group" aria-labelledby="pp-kinds">
            {setup.kinds.map((x) => <button key={x.id} type="button" className={`btn btn-lg ${x.id === kind ? "btn-dark" : "btn-outline-dark"}`} aria-pressed={x.id === kind} onClick={() => pick(x.id)}><i className={`bi ${KIND_ICON[x.id]}`} aria-hidden="true"></i>{x.label}</button>)}
          </div>
          <div className="pp-kind-end">
            {!detail.docs.length && <button type="button" className="btn btn-outline-dark" onClick={onKeep}><i className="bi bi-archive me-2" aria-hidden="true"></i>None of these, keep the paper only</button>}
            {known && <button type="button" className="btn btn-outline-dark" onClick={() => setChange(false)}>Close</button>}
          </div>
        </fieldset>
      )}

      </div>

      {known && !change && (
        <div className="pp-fields">
          {k("DELIVERY") && (
            <>
              <Who key={`s-${form.supplierId}`} id="pp-supplier" label="Supplier" list={setup.suppliers} value={form.supplierId} name={form.supplierName} written={party} typed="supplier" like={like} hint={setup.owner ? "A new supplier. It goes on your supplier list when you save this paper." : "A new supplier. The owner is asked to add it to the supplier list."} onPick={(supplierId, supplierName) => onChange({ supplierId, supplierName, ...(form.purchaseOrderId && setup.orders.find((o) => o.id === form.purchaseOrderId)?.supplierId !== supplierId ? { purchaseOrderId: null } : {}) })} />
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
          {k("COUNT") && <><div className="pp-row"><When form={form} onChange={onChange} time need needTime label="Date of the count" /></div><p className="pp-soft mb-0">The time matters: rice sold after the count is not called missing.</p></>}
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
          {k("NOTEBOOK") && <p className="pp-soft mb-0">Two days on one page? Take a photo for each day. On each one, skip the sales of the other day.</p>}
          {AMOUNT_KINDS.includes(kind) && (
            <>
              {k("SUPPLIER_PAYMENT") && <Who id="pp-supplier" label="Supplier you paid" list={setup.suppliers} value={form.supplierId} name={form.supplierName} written={party} typed={null} like={like} onPick={(supplierId, supplierName) => onChange({ supplierId, supplierName })} />}
              {k("CREDIT_PAYMENT") && <Who id="pp-customer" label="Customer who paid" list={setup.customers} value={form.customerId} name={form.customerName} written={party} typed={null} like={like} onPick={(customerId, customerName) => onChange({ customerId, customerName })} />}
              <div className="pp-row">
                <PesoBox id="pp-amount" label="Amount on the paper (₱)" value={form.amountMinor} onChange={(amountMinor) => onChange({ amountMinor })} />
                <When form={form} onChange={onChange} time={false} label="Date on the paper" />
              </div>
              {k("EXPENSE") && <Choice id="pp-category" label="What was it for?" value={form.category || null} options={Object.entries(EXPENSE_WORD).map(([id, label]) => ({ id, label }))} onPick={(category) => onChange({ category })} />}
              {k("EXPENSE") && <Choice id="pp-exp-cash" label="Was it paid from the drawer?" value={form.cash === "drawer" ? "yes" : form.cash ? "no" : null} options={[{ id: "yes", label: "Yes, from the drawer" }, { id: "no", label: "No" }]} onPick={(v) => onChange({ cash: v === "yes" ? "drawer" : "owner" })} />}
              {k("CREDIT_PAYMENT") && <Choice id="pp-method" label="How did they pay?" value={form.method} options={(["cash", "gcash"] as SalePay[]).map((m) => ({ id: m, label: PAY_WORD[m] }))} onPick={(method) => onChange({ method })} />}
              {k("CREDIT_PAYMENT") && form.method === "gcash" && <label className="pp-num-field">Reference number (if written)<input className="form-control form-control-lg" maxLength={40} value={form.reference} onChange={(e) => onChange({ reference: e.target.value })} /></label>}
              {oldCash(kind, form) && <CashChoice id="pp-credit-cash" value={form.cash} onPick={(cash) => onChange({ cash })} />}
              {!k("CREDIT_PAYMENT") && <label className="pp-num-field">Note (if needed)<input className="form-control form-control-lg" maxLength={120} value={form.note} onChange={(e) => onChange({ note: e.target.value })} /></label>}
            </>
          )}
          {k("ORDER") && <><Who id="pp-customer" label="Customer" list={setup.customers} value={form.customerId} name={form.customerName} written={party} typed="customer" like={like} onPick={(customerId, customerName) => onChange({ customerId, customerName })} /><div className="pp-row"><When form={form} onChange={onChange} time={false} label="Date on the paper" /></div></>}
          {form.date && <p className="pp-soft mb-0">Date: {dayWords(form.date)}{detail.written?.date && !k("COUNT") ? `. Written on the paper: “${detail.written.date}”` : ""}</p>}
        </div>
      )}
    </div>
  );
}
