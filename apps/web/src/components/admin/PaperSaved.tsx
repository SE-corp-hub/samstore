"use client";

// A paper that is done: its photo, what was on it, what was saved, and the owner's questions.

import { useState } from "react";
import { askConfirm } from "../../lib/ask";
import { sendToCount } from "../../lib/paper-go";
import { DOC_TAB, dayWords, GOT_WORD, paperCall, PAY_WORD, whenWords, wordsOf, type PaperAsk, type PaperDetail, type PaperKind, type PaperSetup } from "../../lib/paper";
import { peso } from "../../lib/number-format";
import { toast } from "../../lib/toast";
import { PesoBox } from "./PaperLines";
import PaperPhoto from "./PaperPhoto";

/** Where a paper that has no Undo is corrected. */
const FIX: Record<string, string> = {
  SLIP: "To correct a sale, open it in Orders and refund it.", NOTEBOOK: "To correct a sale, open it in Orders and refund it.",
  RESACK: "To correct a resack, use the Resack screen, or count the rice.", DAMAGE: "To correct this, count the rice again.", CREDIT_PAYMENT: "To correct a payment, ask the owner to correct the customer’s credit.",
};

/** A new cost: the selling price to go with it, filled in with the same profit as before. The owner may type another. */
function PriceAsk({ ask: a, busy, main, onAnswer }: { ask: PaperAsk; busy: boolean; /** The one green button of the screen is on the first question. */ main: string; onAnswer: (yes: boolean, priceMinor?: number) => void }) {
  const [price, setPrice] = useState<number | null>(a.offerMinor ?? null), now = a.appMinor ?? 0, cost = a.costMinor ?? 0;
  const yes = async () => { if (price && (price > cost || (await askConfirm(`${peso(price)} gives no profit: the cost is ${peso(cost)}. Use it?`, { ok: "Yes, use it", cancel: "No, go back" })))) onAnswer(true, price); };
  return (
    <>
      <div className="pp-price-ask">
        <PesoBox id={`ask-${a.id}`} label="New selling price (₱)" value={price} onChange={setPrice} />
        {price !== null && price > cost && <span className="pp-soft">Profit: {peso(price - cost)} each</span>}
      </div>
      <div className="pp-picks mt-2">
        <button type="button" className={`btn ${main} btn-lg`} disabled={busy || !price || price === now} onClick={() => void yes()}>{price && price !== now ? `Change to ${peso(price)}` : "Change the price"}</button>
        <button type="button" className="btn btn-outline-dark btn-lg" disabled={busy} onClick={() => onAnswer(false)}>Keep {peso(now)}</button>
      </div>
    </>
  );
}

export default function PaperSaved({ detail: d, setup, photos, opening, onBack, onNavigate, onChanged, onAgain }: { detail: PaperDetail; setup: PaperSetup; photos: (string | null)[]; opening: boolean; onBack: () => void; onNavigate: (tab: string) => void; onChanged: () => void; /** The paper waits again, as this one. */ onAgain: (id: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (path: string, body: unknown, ok: string) => {
    setBusy(true); setError(null);
    try { await paperCall(path, { method: "POST", body, waitMs: 60_000 }); toast(ok); onChanged(); } catch (e) { setError(wordsOf(e)); } finally { setBusy(false); }
  };
  const undo = async () => {
    if (await askConfirm(`Undo this paper? ${d.docs.map((x) => x.no).join(", ")} ${d.docs.length === 1 ? "is" : "are"} taken back, as if the paper was never saved. The photo stays.`, { ok: "Yes, undo it", cancel: "No", danger: true })) await run(`/${d.id}/undo`, {}, "Paper undone.");
  };
  const again = async () => {
    setBusy(true); setError(null);
    try { onAgain((await paperCall<{ id: string }>(`/${d.id}/again`, { method: "POST" })).id); } catch (e) { setError(wordsOf(e)); setBusy(false); }
  };
  const mayAgain = (d.undoneAt || d.status === "KEPT_ONLY") && setup.kinds.some((k) => k.id === d.kind || d.kind === "UNKNOWN") && setup.stores.some((s) => s.id === d.locationId && s.mine);
  const name = (id: string | null) => setup.products.find((p) => p.id === id)?.name ?? "Rice";
  const f = d.form, facts = [
    f.supplierName && (d.kind === "DELIVERY" || d.kind === "SUPPLIER_PAYMENT") ? ["Supplier", f.supplierName] : null, f.customerName && !f.supplierName ? ["Customer", f.customerName] : null,
    f.paperNo ? ["Paper number", f.paperNo] : null, f.date ? ["Date on the paper", dayWords(f.date)] : null, typeof f.amountMinor === "number" ? ["Amount", peso(f.amountMinor)] : null,
    f.method && d.kind === "CREDIT_PAYMENT" ? ["Paid by", PAY_WORD[f.method]] : null, ["Photo by", `${d.takenBy}, ${whenWords(d.createdAt)}`], d.savedBy ? [d.status === "SAVED" ? "Saved by" : "Kept by", `${d.savedBy}, ${whenWords(d.savedAt)}`] : null,
  ].filter((x): x is string[] => !!x);
  return (
    <div className="pp-work">
      <button type="button" className="btn btn-link px-0" onClick={onBack}><i className="bi bi-chevron-left me-1" aria-hidden="true"></i>Papers</button>
      {d.asks.filter((a) => a.state === "open").map((a, n) => ({ a, main: n ? "btn-outline-success" : "btn-success" })).map(({ a, main }) => (
        <div key={a.id} className="pp-say is-ask"><i className="bi bi-question-circle-fill" aria-hidden="true"></i><div><strong>{a.text}</strong>
          {a.type === "PRICE" ? <PriceAsk ask={a} busy={busy} main={main} onAnswer={(yes, priceMinor) => void run(`/${d.id}/asks/${a.id}`, { yes, priceMinor }, yes ? "Price changed." : "Price kept.")} />
            : a.type === "SUPPLIER" && a.like?.length ? (
              <div className="pp-near"><span>On your list there is a name like it. Is it this one?</span>
                <div className="pp-picks">{a.like.map((x, i) => <button key={x.id} type="button" className={`btn ${i ? "btn-outline-success" : main} btn-lg`} disabled={busy} onClick={() => void run(`/${d.id}/asks/${a.id}`, { yes: true, supplierId: x.id }, `It is ${x.name}.`)}>It is {x.name}</button>)}
                  <button type="button" className="btn btn-outline-dark btn-lg" disabled={busy} onClick={() => void run(`/${d.id}/asks/${a.id}`, { yes: true }, "Added to your supplier list.")}>No, add the new name</button>
                  <button type="button" className="btn btn-outline-dark btn-lg" disabled={busy} onClick={() => void run(`/${d.id}/asks/${a.id}`, { yes: false }, "Left as it is.")}>Do not add it</button></div></div>
            )
            : <div className="pp-picks mt-2"><button type="button" className={`btn ${main} btn-lg`} disabled={busy} onClick={() => void run(`/${d.id}/asks/${a.id}`, { yes: true }, "Done.")}>Yes</button><button type="button" className="btn btn-outline-dark btn-lg" disabled={busy} onClick={() => void run(`/${d.id}/asks/${a.id}`, { yes: false }, "Left as it is.")}>No</button></div>}</div></div>
      ))}
      {error && <div className="alert alert-danger" role="alert">{error}</div>}
      <div className="pp-saved-head">
        <h2 className="mb-0">{d.documentNo ?? d.kindLabel}</h2>
        <span className={`pp-tag ${d.undoneAt ? "is-no" : d.status === "SAVED" ? "is-ok" : ""}`}>{d.undoneAt ? "Undone" : d.status === "SAVED" ? "Saved" : d.status === "KEPT_ONLY" ? "Paper kept, no stock changed" : "Thrown away"}</span>
      </div>
      <p className="mb-2">{d.kindLabel}, {d.locationName}{d.undoneBy ? `. Undone by ${d.undoneBy}, ${whenWords(d.undoneAt)}` : ""}</p>
      {mayAgain && (
        <div className="pp-say is-info"><i className="bi bi-info-circle-fill" aria-hidden="true"></i><div><strong>{d.undoneAt ? "Was only a number wrong?" : "Does this paper still have to be saved?"}</strong><div>{d.undoneAt ? "The paper opens again with everything you typed. Correct it, then save it." : "It goes back to Waiting with everything on its form."}</div>
          <button type="button" className="btn btn-success btn-lg mt-2" disabled={busy} onClick={() => void again()}>{d.undoneAt ? "Correct it and save again" : "Check this paper after all"}</button></div></div>
      )}
      <div className="pp-side is-saved">
        <PaperPhoto pages={photos.length ? photos : [null]} focus={null} loading={opening} />
        <div className="pp-main">
          {!d.photo && d.pages.length > 0 && <p className="pp-soft">Saved photos show prices, so they open for the owner and the managers only.</p>}
          <dl className="pp-facts">{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
          {f.lines.length > 0 && (
            <table className="table pp-table"><thead><tr><th scope="col">Rice</th><th scope="col">Paper</th><th scope="col">{GOT_WORD[d.kind as PaperKind] || "Saved"}</th></tr></thead>
              <tbody>{f.lines.map((l, i) => { const off = l.skip || l.got !== l.paper; return <tr key={i} className={off ? "is-off" : ""}><td>{name(l.productId)}</td><td>{l.paper ?? ""}</td><td>{l.skip ? "Left out" : l.got}{off && !l.skip && <small> ({(l.got ?? 0) > (l.paper ?? 0) ? "+" : "−"}{Math.abs((l.got ?? 0) - (l.paper ?? 0))})</small>}</td></tr>; })}</tbody></table>
          )}
          {d.docs.length > 0 && <div className="pp-picks">{d.docs.map((x) => <button key={x.id} type="button" className="btn btn-outline-dark btn-lg" onClick={() => { if (x.type === "COUNT") sendToCount({ locationId: d.locationId, id: x.id }); onNavigate(DOC_TAB[x.type] ?? "papers"); }}>See {x.no}</button>)}</div>}
          {d.asks.some((a) => a.state !== "open") && <ul className="mt-2 mb-0">{d.asks.filter((a) => a.state !== "open").map((a) => <li key={a.id}>{a.text} <strong>{a.state === "yes" ? (a.chosenMinor ? `Yes, ${peso(a.chosenMinor)}` : a.chosenName ? `It is ${a.chosenName}` : "Yes") : "No"}</strong></li>)}</ul>}
          {d.canUndo && <button type="button" className="btn btn-outline-danger btn-lg mt-3" disabled={busy} onClick={() => void undo()}><i className="bi bi-arrow-counterclockwise me-2" aria-hidden="true"></i>Undo this paper</button>}
          {d.status === "SAVED" && !d.undoneAt && !d.canUndo && FIX[d.kind] && <p className="pp-soft mt-3 mb-0">{FIX[d.kind]}</p>}
        </div>
      </div>
    </div>
  );
}
