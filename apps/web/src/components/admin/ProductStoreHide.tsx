"use client";

// 2026-11-30 (owner: "can hide products per location", "can hide multiple items", "can delete item, have a
// proper flow"): the parts of Products that hide a rice at chosen stores and delete rice.
// - <ShowsAt>: in the rice window, one button per store: "Shows" or "Hidden". A tap saves at once.
// - <HideAtDialog>: Select → "Hide at stores" / "Show at stores" for many rice at once.
// - <DeleteDialog>: Select → Delete (or Delete in the rice window): checks first (stock left, open orders),
//   then deletes the ones that may go. Deleted rice can be brought back from the Deleted tile.
// Hidden at a store = not on that store's POS, Pre-order or price list. Its stock there still counts.

import { useEffect, useState } from "react";
import { API_URL } from "../../config";
import { adminHeaders } from "../../lib/admin";
import { toast } from "../../lib/toast";

export interface Place { id: string; name: string }

async function post<T>(path: string, body: unknown): Promise<{ ok: true; data: T } | { ok: false; message: string }> {
  try {
    const res = await fetch(`${API_URL}${path}`, { method: "POST", headers: { "Content-Type": "application/json", ...adminHeaders() }, body: JSON.stringify(body) });
    const d = await res.json().catch(() => null);
    if (!res.ok) return { ok: false, message: (d?.errors?.join(", ") ?? d?.message ?? "Not saved. Try again.") as string };
    return { ok: true, data: d as T };
  } catch {
    return { ok: false, message: "No internet. Try again when it is back." };
  }
}

/** Hide (or show again) these rice at these stores. Returns an error message, or null when saved. */
export async function sendHideAt(productIds: string[], warehouseIds: string[], hide: boolean): Promise<string | null> {
  const r = await post("/admin/products/hide-at", { productIds, warehouseIds, hide });
  return r.ok ? null : r.message;
}

/** "Hidden at Lipa, Bodega" / "Hidden at every store" / null. */
export function hiddenWords(hiddenAtIds: string[] | undefined, places: Place[]): string | null {
  const at = places.filter((p) => hiddenAtIds?.includes(p.id));
  if (at.length === 0) return null;
  if (places.length > 1 && at.length === places.length) return "Hidden at every store";
  return `Hidden at ${at.map((p) => p.name).join(", ")}`;
}

/** The rice window: where this rice shows. `canChange` = the stores this login may change (others are read-only). */
export function ShowsAt({ productId, productName, hiddenAtIds, places, canChange, onChanged }: {
  productId: string; productName: string; hiddenAtIds: string[]; places: Place[]; canChange: string[]; onChanged: (next: string[]) => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const flip = async (ids: string[], hide: boolean, label: string) => {
    setBusy(label); setErr("");
    const why = await sendHideAt([productId], ids, hide);
    setBusy(null);
    if (why) { setErr(why); return; }
    const next = hide ? [...new Set([...hiddenAtIds, ...ids])] : hiddenAtIds.filter((id) => !ids.includes(id));
    onChanged(next);
    const names = places.filter((p) => ids.includes(p.id)).map((p) => p.name).join(", ");
    toast(hide ? `${productName}: hidden at ${names}` : `${productName}: shows again at ${names}`, "success");
  };
  const mine = places.filter((p) => canChange.includes(p.id));
  const allHidden = mine.length > 1 && mine.every((p) => hiddenAtIds.includes(p.id));
  return (
    <section className="prod-sec" aria-labelledby="prod-shows-title">
      <h6 id="prod-shows-title" className="prod-sec-title"><i className="bi bi-shop me-2" aria-hidden="true"></i>Where it sells</h6>
      <p className="small text-muted mb-2">Tap a store to hide this rice there. Hidden rice is not on that store&apos;s POS, Pre-order or price list. Its stock there still counts.</p>
      <div className="shows-at" role="group" aria-label={`Stores where ${productName} sells`}>
        {places.map((p) => {
          const hidden = hiddenAtIds.includes(p.id);
          const may = canChange.includes(p.id);
          return (
            <button key={p.id} type="button" className={`shows-at-btn${hidden ? " is-hidden" : ""}`} aria-pressed={!hidden} disabled={!may || busy !== null}
              aria-label={`${p.name}: ${hidden ? "hidden. Tap to show it here" : "shows. Tap to hide it here"}`}
              onClick={() => void flip([p.id], !hidden, p.id)}>
              <span className="shows-at-name">{p.name}</span>
              <span className="shows-at-state"><i className={`bi ${hidden ? "bi-eye-slash-fill" : "bi-eye-fill"}`} aria-hidden="true"></i>{busy === p.id ? "Saving…" : hidden ? "Hidden" : "Shows"}</span>
            </button>
          );
        })}
      </div>
      {mine.length > 1 && (
        <button type="button" className="btn btn-outline-dark mt-2" disabled={busy !== null} onClick={() => void flip(mine.map((p) => p.id), !allHidden, "all")}>
          <i className={`bi ${allHidden ? "bi-eye" : "bi-eye-slash"} me-2`} aria-hidden="true"></i>{busy === "all" ? "Saving…" : allHidden ? "Show at every store" : "Hide at every store"}
        </button>
      )}
      {mine.length < places.length && <p className="small text-muted mt-2 mb-0">{mine.length === 0 ? "Only the owner or the store's manager can change this." : "You can change your own store only."}</p>}
      {err && <div className="alert alert-danger py-2 mt-2 mb-0" role="alert">{err}</div>}
    </section>
  );
}

/** Select → Hide at stores / Show at stores, for many rice at once. */
export function HideAtDialog({ hide, productIds, places, canChange, onClose, onDone }: {
  hide: boolean; productIds: string[]; places: Place[]; canChange: string[]; onClose: () => void; onDone: () => void;
}) {
  const mine = places.filter((p) => canChange.includes(p.id));
  const [picked, setPicked] = useState<string[]>(mine.length === 1 ? [mine[0]!.id] : []);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const n = productIds.length;
  const go = async () => {
    setBusy(true); setErr("");
    const why = await sendHideAt(productIds, picked, hide);
    setBusy(false);
    if (why) { setErr(why); return; }
    const names = places.filter((p) => picked.includes(p.id)).map((p) => p.name).join(", ");
    toast(`${n} rice ${hide ? "hidden at" : "show again at"} ${names}`, "success");
    onDone();
  };
  return (
    <Dialog title={`${hide ? "Hide" : "Show"} ${n} rice at…`} onClose={onClose}>
      <div className="modal-body">
        <p className="mb-2">{hide ? "Tap the stores where these rice should NOT show." : "Tap the stores where these rice should show again."}</p>
        <div className="shows-at" role="group" aria-label="Stores">
          {mine.map((p) => {
            const on = picked.includes(p.id);
            return (
              <button key={p.id} type="button" className={`shows-at-btn shows-at-pick${on ? " is-on" : ""}`} aria-pressed={on} disabled={busy}
                onClick={() => setPicked((s) => (on ? s.filter((x) => x !== p.id) : [...s, p.id]))}>
                <span className="shows-at-name">{p.name}</span>
                <span className="shows-at-state"><i className={`bi ${on ? "bi-check-circle-fill" : "bi-circle"}`} aria-hidden="true"></i>{on ? "Chosen" : "Tap to choose"}</span>
              </button>
            );
          })}
        </div>
        {mine.length > 1 && (
          <button type="button" className="btn btn-link px-0 mt-1" onClick={() => setPicked(picked.length === mine.length ? [] : mine.map((p) => p.id))}>
            {picked.length === mine.length ? "Clear all" : "Choose every store"}
          </button>
        )}
        <p className="small text-muted mt-2 mb-0">{hide ? "Hidden rice is not on those stores' POS, Pre-order or price list. Stock still counts, and you can show it again any time." : "They come back on those stores' POS, Pre-order and price list."}</p>
        {err && <div className="alert alert-danger py-2 mt-2 mb-0" role="alert">{err}</div>}
      </div>
      <div className="modal-footer">
        <button type="button" className="btn btn-outline-dark" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="button" className={`btn ${hide ? "btn-dark" : "btn-primary"}`} disabled={busy || picked.length === 0} onClick={() => void go()}>
          {busy ? "Saving…" : picked.length === 0 ? "Choose a store" : `${hide ? "Hide" : "Show"} at ${picked.length} ${picked.length === 1 ? "store" : "stores"}`}
        </button>
      </div>
    </Dialog>
  );
}

interface CheckRow { id: string; name: string; ok: boolean; blocks: string[]; kiloItem: string | null }

/** Delete: check first, then delete the ones that may go. `onHideInstead`: hide the others at every store. */
export function DeleteDialog({ productIds, onClose, onDone, onHideInstead }: {
  productIds: string[]; onClose: () => void; onDone: () => void; onHideInstead?: (ids: string[]) => void;
}) {
  const [rows, setRows] = useState<CheckRow[] | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    void post<{ products: CheckRow[] }>("/admin/products/delete-check", { productIds }).then((r) => {
      if (!live) return;
      if (r.ok) setRows(r.data.products); else setErr(r.message);
    });
    return () => { live = false; };
  }, [productIds]);
  const ok = rows?.filter((r) => r.ok) ?? [];
  const blocked = rows?.filter((r) => !r.ok) ?? [];
  const go = async () => {
    setBusy(true); setErr("");
    const r = await post<{ deleted: string[]; kept: CheckRow[] }>("/admin/products/delete", { productIds: ok.map((x) => x.id) });
    setBusy(false);
    if (!r.ok) { setErr(r.message); return; }
    if (r.data.kept.length > 0) { setRows(r.data.kept); toast(`${r.data.deleted.length} deleted. ${r.data.kept.length} could not be: see why.`, "danger"); return; }
    toast(r.data.deleted.length === 1 ? `${r.data.deleted[0]} deleted` : `${r.data.deleted.length} rice deleted`, "success");
    onDone();
  };
  return (
    <Dialog title={productIds.length === 1 ? "Delete this rice?" : `Delete ${productIds.length} rice?`} onClose={onClose}>
      <div className="modal-body">
        <ol className="del-steps" aria-label="How Delete works">
          <li>The app checks each rice: no stock left at any store and no open order.</li>
          <li>Rice that pass are deleted: gone from every store&apos;s POS, Pre-order, Products and Inventory.</li>
          <li>Past sales and reports keep them. You can bring them back from <strong>Deleted</strong> on Products.</li>
        </ol>
        {!rows && !err && <p role="status" className="mb-0">Checking…</p>}
        {rows && (
          <ul className="del-list" aria-label="Check">
            {[...ok, ...blocked].map((r) => (
              <li key={r.id} className={`del-row${r.ok ? " is-ok" : " is-blocked"}`}>
                <i className={`bi ${r.ok ? "bi-check-circle-fill" : "bi-x-octagon-fill"}`} aria-hidden="true"></i>
                <div>
                  <strong>{r.name}</strong> <span className="del-word">{r.ok ? "Can be deleted" : "Cannot be deleted yet"}</span>
                  {r.ok && r.kiloItem && <div className="small">Its per-kilo item ({r.kiloItem}) goes too.</div>}
                  {r.blocks.map((b) => <div key={b} className="small">{b}</div>)}
                </div>
              </li>
            ))}
          </ul>
        )}
        {blocked.length > 0 && onHideInstead && (
          <p className="small mb-0 mt-2">Want them off the screens now? <button type="button" className="btn btn-link p-0 align-baseline" onClick={() => onHideInstead(blocked.map((b) => b.id))}>Hide {blocked.length === 1 ? "it" : `these ${blocked.length}`} at every store instead</button>.</p>
        )}
        {err && <div className="alert alert-danger py-2 mt-2 mb-0" role="alert">{err}</div>}
      </div>
      <div className="modal-footer">
        <button type="button" className="btn btn-outline-dark" onClick={onClose} disabled={busy}>{ok.length === 0 && rows ? "Close" : "Cancel"}</button>
        {ok.length > 0 && (
          <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void go()}>
            <i className="bi bi-trash me-2" aria-hidden="true"></i>{busy ? "Deleting…" : ok.length === 1 ? `Delete ${ok[0]!.name}` : `Delete ${ok.length} rice`}
          </button>
        )}
      </div>
    </Dialog>
  );
}

/** Bring deleted rice back on sale. Returns an error message, or null. */
export async function sendRestore(productIds: string[]): Promise<string | null> {
  const r = await post("/admin/products/restore", { productIds });
  return r.ok ? null : r.message;
}

function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  return (
    <>
      <div className="modal fade show d-block prod-small-modal" tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="prod-small-title">
        <div className="modal-dialog modal-dialog-scrollable modal-dialog-centered prod-small-dialog">
          <div className="modal-content">
            <div className="modal-header">
              <h5 className="modal-title" id="prod-small-title">{title}</h5>
              <button type="button" className="btn-close" aria-label="Close" onClick={onClose}></button>
            </div>
            {children}
          </div>
        </div>
      </div>
      <div className="modal-backdrop fade show prod-small-backdrop"></div>
    </>
  );
}
