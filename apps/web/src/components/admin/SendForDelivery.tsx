"use client";

// A finished counter sale that still has to be brought to the customer: one button sends it to the delivery list in
// SE Corp Hub, where the delivery person sees it with "collect nothing" (it is paid, or on credit, here already).
// The sale itself stays as it is. Shown after a sale and on the sale's page in Orders. API: integrations/hub-drops.ts.

import { type FormEvent, useCallback, useEffect, useState } from "react";
import { API_URL } from "../../config";
import { adminHeaders } from "../../lib/admin";

interface DropView {
  state: "none" | "waiting" | "listed" | "delivered" | "off";
  blocked: string;
  nameFixed: boolean;
  name: string;
  phone: string;
  address: string;
  note: string;
  lines: { at: string; say: string }[];
}

const STATE_WORDS: Record<DropView["state"], string> = {
  none: "",
  waiting: "Sent for delivery. It shows on the delivery list in the hub within a minute.",
  listed: "On the delivery list in the hub. The delivery person collects nothing at the door.",
  delivered: "Delivered to the customer.",
  off: "Taken off the delivery list.",
};

export default function SendForDelivery({ orderId, onChange }: { orderId: string; /** After a send or a take-back, so the page around can reload. */ onChange?: () => void }) {
  const [view, setView] = useState<DropView | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [form, setForm] = useState({ name: "", phone: "", address: "", note: "" });

  const take = useCallback((v: DropView) => {
    setView(v);
    setForm({ name: v.name, phone: v.phone, address: v.address, note: v.note });
  }, []);

  useEffect(() => {
    let live = true;
    setView(null); setOpen(false); setError("");
    fetch(`${API_URL}/admin/benta/${encodeURIComponent(orderId)}/delivery`, { headers: adminHeaders() })
      .then((r) => (r.ok ? r.json() : null))
      .then((v) => { if (live && v) take(v as DropView); })
      .catch(() => {});
    return () => { live = false; };
  }, [orderId, take]);

  const post = async (path: string, body: unknown, after: () => void) => {
    setBusy(true); setError("");
    try {
      const res = await fetch(`${API_URL}/admin/benta/${encodeURIComponent(orderId)}/${path}`, { method: "POST", headers: { "Content-Type": "application/json", ...adminHeaders() }, body: JSON.stringify(body) });
      const d = await res.json().catch(() => null);
      if (!res.ok) { setError((d?.errors as string[] | undefined)?.join(" ") || d?.message || "That did not save. Try again."); return; }
      take(d as DropView); after(); onChange?.();
    } catch {
      setError("No signal. Try again when you are online.");
    } finally {
      setBusy(false);
    }
  };
  const send = (e: FormEvent) => { e.preventDefault(); void post("delivery", form, () => setOpen(false)); };

  // Nothing to show: still loading, or a sale that cannot be sent this way (an order from the hub, a cancelled sale).
  if (!view || (view.blocked && view.state === "none")) return null;
  const live = view.state === "waiting" || view.state === "listed";
  // The last try that did not work, while it is still on the list.
  const missed = live ? view.lines.find((l) => l.say.startsWith("Not delivered")) : undefined;

  return (
    <div className="card mb-3"><div className="card-body">
      <div className="fw-semibold mb-1"><i className="bi bi-truck me-1" aria-hidden="true"></i>Delivery</div>
      {view.state !== "none" && !open && (
        <div className={`mb-2 ${view.state === "delivered" ? "text-success fw-semibold" : ""}`}>
          {STATE_WORDS[view.state]}
          {view.state !== "off" && view.address && <div className="small text-muted">{view.name}{view.phone ? ` · ${view.phone}` : ""} · {view.address}{view.note ? ` (${view.note})` : ""}</div>}
          {missed && <div className="small text-danger mt-1">{missed.say}</div>}
        </div>
      )}
      {open ? (
        <form onSubmit={send}>
          <div className="small text-muted mb-2">This sale stays as it is: paid or on credit here. The delivery person only brings the rice and collects nothing.</div>
          <label className="form-label mb-1" htmlFor={`sfd-name-${orderId}`}>Customer&apos;s name</label>
          <input id={`sfd-name-${orderId}`} className="form-control form-control-lg mb-2" value={form.name} disabled={view.nameFixed} maxLength={80} required onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <label className="form-label mb-1" htmlFor={`sfd-phone-${orderId}`}>Mobile number</label>
          <input id={`sfd-phone-${orderId}`} className="form-control form-control-lg mb-2" inputMode="tel" placeholder="09…" value={form.phone} maxLength={30} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          <label className="form-label mb-1" htmlFor={`sfd-address-${orderId}`}>Address to deliver to</label>
          <input id={`sfd-address-${orderId}`} className="form-control form-control-lg mb-2" value={form.address} maxLength={200} required onChange={(e) => setForm({ ...form, address: e.target.value })} />
          <label className="form-label mb-1" htmlFor={`sfd-note-${orderId}`}>Landmark or note (optional)</label>
          <input id={`sfd-note-${orderId}`} className="form-control form-control-lg mb-2" value={form.note} maxLength={200} onChange={(e) => setForm({ ...form, note: e.target.value })} />
          {error && <div className="alert alert-danger py-2 mb-2" role="alert">{error}</div>}
          <div className="d-flex flex-wrap gap-2">
            <button type="submit" className="btn btn-primary btn-lg flex-fill" disabled={busy}><i className="bi bi-truck me-1" aria-hidden="true"></i>{live ? "Save the changes" : "Send to the delivery list"}</button>
            <button type="button" className="btn btn-outline-dark btn-lg" disabled={busy} onClick={() => { setOpen(false); setError(""); }}>Back</button>
          </div>
        </form>
      ) : view.state === "delivered" ? null : (
        <>
          {error && <div className="alert alert-danger py-2 mb-2" role="alert">{error}</div>}
          <div className="d-flex flex-wrap gap-2">
            <button type="button" className="btn btn-outline-primary btn-lg flex-fill" disabled={busy} onClick={() => setOpen(true)}>
              <i className="bi bi-truck me-1" aria-hidden="true"></i>{live ? "Change the address" : "Send for delivery"}
            </button>
            {live && <button type="button" className="btn btn-outline-danger btn-lg" disabled={busy} onClick={() => void post("delivery/cancel", {}, () => {})}>Take it off the list</button>}
          </div>
        </>
      )}
    </div></div>
  );
}
