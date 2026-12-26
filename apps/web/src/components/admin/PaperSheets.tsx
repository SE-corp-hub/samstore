"use client";

// Print our own count sheet or order sheet. A sheet of the store's own rice, with its code, reads best.

import { useState } from "react";
import { getAdminStoreId } from "../../lib/admin";
import { savedCopy } from "../../lib/offlineCache";
import { todayManila, wordsOf, type PaperSetup } from "../../lib/paper";
import { printSheet } from "../../lib/paper-sheet";

/** The business name, as the menu shows it. */
const businessName = (): string => savedCopy<{ stores?: { id: string; name: string }[] }>("/admin/stores/mine", { perStore: false })?.stores?.find((s) => s.id === getAdminStoreId())?.name ?? "";

export default function PaperSheets({ setup, onStore, onBack }: { setup: PaperSetup; onStore: (id: string) => void; onBack: () => void }) {
  const [sheet, setSheet] = useState<"COUNT" | "ORDER">("COUNT");
  const [date, setDate] = useState(todayManila());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const stores = setup.stores.filter((s) => s.mine), here = setup.stores.find((s) => s.id === setup.locationId) ?? stores[0];
  const orders = setup.kinds.some((k) => k.id === "ORDER");
  const print = async () => {
    if (!here) return;
    setBusy(true); setError(null);
    try { await printSheet({ sheet, business: businessName() || here.name, storeName: here.name, locationId: here.id, date, rice: setup.products.map((p) => ({ name: p.name, kg: p.kg, loose: p.loose })) }); }
    catch (e) { setError(wordsOf(e)); } finally { setBusy(false); }
  };
  return (
    <div className="pp-work">
      <button type="button" className="btn btn-link px-0" onClick={onBack}><i className="bi bi-chevron-left me-1" aria-hidden="true"></i>Papers</button>
      <h1 className="h4">Print sheets</h1>
      <p>These sheets have this app&rsquo;s own rice names and one box for each digit, so the app reads them best. The code in the corner says the store and the day.</p>
      <div className="pp-card pp-fields">
        {orders && <div className="pp-field" role="group" aria-label="Sheet"><div className="pp-picks">{([["COUNT", "Count sheet"], ["ORDER", "Order sheet"]] as const).map(([k, l]) => <button key={k} type="button" className={`btn btn-lg ${sheet === k ? "btn-dark" : "btn-outline-dark"}`} aria-pressed={sheet === k} onClick={() => setSheet(k)}>{l}</button>)}</div></div>}
        {stores.length > 1 && <div className="pp-field" role="group" aria-labelledby="sh-store"><div className="form-label" id="sh-store">Store</div><div className="pp-picks">{stores.map((s) => <button key={s.id} type="button" className={`btn btn-lg ${s.id === here?.id ? "btn-dark" : "btn-outline-dark"}`} aria-pressed={s.id === here?.id} onClick={() => onStore(s.id)}>{s.name}</button>)}</div></div>}
        <label className="pp-num-field">Date on the sheet<input type="date" className="form-control form-control-lg" value={date} onChange={(e) => setDate(e.target.value || todayManila())} /></label>
        {error && <div className="alert alert-danger mb-0" role="alert">{error}</div>}
        <button type="button" className="btn btn-success btn-lg pp-big" disabled={busy || !here} onClick={() => void print()}><i className="bi bi-printer me-2" aria-hidden="true"></i>{busy ? "Opening the printer…" : "Print the sheet"}</button>
        <p className="pp-soft mb-0">Prints on A4 paper with an ordinary printer, not the small receipt printer.</p>
      </div>
    </div>
  );
}
