"use client";

// Orders → an order's details: a Facebook order that was changed here, whose prices or discounts should now be
// different (10 sacks cut down to 2 still pay the price of 10). Sam Store only warns; the owner or a manager picks one
// of the two amounts, and the order can go on meanwhile. The rules: apps/api/src/integrations/hub-promo-check.ts.

import { type CSSProperties, useState } from "react";
import { API_URL } from "../../config";
import { adminHeaders, getAdminRole, isOwnerRole } from "../../lib/admin";
import { changeRows, type PromoCheck } from "../../lib/order-discounts";
import { peso } from "../../lib/number-format";
import { toast } from "../../lib/toast";

type Action = "again" | "apply" | "keep";

export default function PromoCheckCard({ orderId, orderNumber, check, offline, onDone }: {
  orderId: string;
  orderNumber: string;
  check: PromoCheck;
  offline: boolean;
  /** Something was decided or worked out again: load the order again. */
  onDone: () => void;
}) {
  const role = getAdminRole();
  const decides = isOwnerRole(role) || role === "MANAGER";
  const [busy, setBusy] = useState<Action | null>(null);
  const [error, setError] = useState<string | null>(null);
  const rows = changeRows(check);
  const unknown = check.state === "unknown";

  const send = async (action: Action) => {
    setBusy(action);
    setError(null);
    try {
      const res = await fetch(`${API_URL}/admin/orders/${orderId}/promo-check`, { method: "POST", headers: { "Content-Type": "application/json", ...adminHeaders() }, body: JSON.stringify({ action }) });
      const d = await res.json().catch(() => null);
      if (!res.ok) { setError(d?.message ?? "Could not save it. Try again."); return; }
      if (action === "again") toast(d?.promoCheck?.state === "unknown" ? "Still no answer from SE Corp Hub" : d?.promoCheck ? "Worked out again" : "The amounts are right");
      else toast(action === "apply" ? `${orderNumber}: new total ${peso(d?.totalMinor ?? check.now.totalMinor)}` : `${orderNumber}: old amounts kept`);
      onDone();
    } catch {
      setError("No answer from the server. Check the internet and try again.");
    } finally {
      setBusy(null);
    }
  };
  const button = (action: Action, look: string, words: string) => (
    <button type="button" className={`btn ${look} flex-fill`} disabled={busy !== null || offline} onClick={() => void send(action)}>
      {busy === action && <span className="spinner-border spinner-border-sm me-2" aria-hidden="true"></span>}{words}
    </button>
  );
  const amount = (minor: number, off: boolean) => (off ? (minor > 0 ? `−${peso(minor)}` : "none") : peso(minor));

  return (
    <section className="alert alert-warning mb-3 promo-check" aria-label="Check the discount">
      <h3 className="h6 fw-bold mb-1"><i className="bi bi-exclamation-triangle-fill me-2" aria-hidden="true"></i>{unknown ? "Check the discount by hand" : "This order was changed. Its discount should change too."}</h3>
      {unknown ? (
        <p className="mb-2">The order was changed, and SE Corp Hub did not answer. Look at the discount and the price each before the customer pays.</p>
      ) : (
        <>
          {check.why.length > 0 && <ul className="mb-2 ps-3">{check.why.map((w) => <li key={w}>{w}</li>)}</ul>}
          {/* The name on its own line: two amounts side by side fit a phone at every text size. */}
          <table className="table table-sm mb-3" style={{ "--bs-table-bg": "transparent", tableLayout: "fixed" } as CSSProperties}>
            <thead><tr><th scope="col">Now on it</th><th scope="col">Should be</th></tr></thead>
            {rows.map((r) => (
              <tbody key={r.name}>
                <tr><th scope="rowgroup" colSpan={2} className="fw-normal border-0 pb-0">{r.name}</th></tr>
                <tr><td className="num pt-0">{amount(r.wasMinor, r.off)}</td><td className="num fw-bold pt-0">{amount(r.nowMinor, r.off)}</td></tr>
              </tbody>
            ))}
            <tbody>
              <tr><th scope="rowgroup" colSpan={2} className="border-0 pb-0">Total</th></tr>
              <tr className="fw-bold fs-5"><td className="num pt-0">{peso(check.was.totalMinor)}</td><td className="num pt-0">{peso(check.now.totalMinor)}</td></tr>
            </tbody>
          </table>
        </>
      )}
      {error && <div className="text-danger fw-semibold mb-2" role="alert">{error}</div>}
      <div className="d-flex flex-wrap gap-2">
        {!unknown && decides && button("apply", "btn-dark", `Use the new total, ${peso(check.now.totalMinor)}`)}
        {decides && button("keep", "btn-outline-dark", unknown ? "It is right, keep it" : `Keep ${peso(check.was.totalMinor)}`)}
        {(unknown || error) && button("again", "btn-outline-dark", "Check again")}
      </div>
      {!decides && <p className="mb-0 fw-semibold">Ask the owner or a manager to decide. You can go on with the order.</p>}
    </section>
  );
}
