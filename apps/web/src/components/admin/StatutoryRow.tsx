"use client";

// The senior citizen or PWD discount in the sale (POS), above the total: a button for the ID on the order check, or the
// person with the money it takes off. The rule is in lib/statutory-discount.ts; it works with no internet.

import { type FormEvent, useState } from "react";
import { peso } from "../../lib/number-format";
import { normalizeStatutoryId, STATUTORY_WEEK_MINOR, type StatutoryType, validateStatutoryClaim } from "../../lib/statutory-discount";

export interface StatutoryPerson {
  type: StatutoryType;
  id: string;
  name: string;
  /** Pesos off they already got this week: the booklet's, or this business's own count when that is more. */
  usedMinor: number;
}

export default function StatutoryRow({ person, offMinor, onUse, onTakeOff, buyerName, busy = false }: {
  person: StatutoryPerson | null;
  /** What it takes off this sale now; 0 = a promo is bigger, or the week is used up. */
  offMinor: number;
  /** Left out: no ID can be typed here. */
  onUse?: (p: StatutoryPerson) => Promise<void>;
  onTakeOff: () => void;
  /** The customer picked for this sale: usually the one on the ID. */
  buyerName?: string | null;
  busy?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [type, setType] = useState<StatutoryType>("senior");
  const [id, setId] = useState("");
  const [name, setName] = useState("");
  const [used, setUsed] = useState("");
  const [asking, setAsking] = useState(false);

  if (person) {
    const why = offMinor > 0 ? null : person.usedMinor >= STATUTORY_WEEK_MINOR ? `${peso(STATUTORY_WEEK_MINOR).replace(/\.00$/, "")} used this week` : "The promo is bigger";
    return (
      <div className="suki-row full" role="status">
        <span className="text-break"><i className="bi bi-person-vcard-fill me-1" aria-hidden="true"></i><span className="fw-semibold">{person.type === "senior" ? "Senior" : "PWD"}</span><span className="small text-muted d-block">{why ?? person.name}</span></span>
        <span className="suki-off">{offMinor > 0 && `−${peso(offMinor).replace(/\.00$/, "")}`}</span>
        <button type="button" className="btn btn-outline-dark" disabled={busy} onClick={onTakeOff}>Take off</button>
      </div>
    );
  }
  if (!onUse) return null;
  if (!open) {
    return (
      <div className="suki-row">
        <button type="button" className="btn btn-outline-dark" disabled={busy} onClick={() => { setName(buyerName ?? ""); setOpen(true); }}><i className="bi bi-person-vcard me-2" aria-hidden="true"></i>Senior / PWD</button>
      </div>
    );
  }
  const close = () => { setOpen(false); setId(""); setName(""); setUsed(""); };
  const ready = validateStatutoryClaim({ statutoryType: type, statutoryId: id, statutoryName: name }).length === 0;
  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (asking || !ready) return;
    setAsking(true);
    await onUse({ type, id: normalizeStatutoryId(id), name: name.trim(), usedMinor: Math.round(Number(used || "0") * 100) });
    setAsking(false);
    close();
  };
  return (
    <form className="code-form" onSubmit={(e) => void send(e)} noValidate>
      <div className="d-flex gap-2 mb-2">
        <div className="btn-group flex-grow-1" role="group" aria-label="Which ID">
          {(["senior", "pwd"] as const).map((t) => (
            <button key={t} type="button" className={`btn flex-fill ${type === t ? "btn-dark" : "btn-outline-dark"}`} aria-pressed={type === t} onClick={() => setType(t)}>{t === "senior" ? "Senior" : "PWD"}</button>
          ))}
        </div>
        <button type="button" className="btn btn-outline-dark" onClick={close} aria-label="Close senior or PWD discount"><i className="bi bi-x-lg" aria-hidden="true"></i></button>
      </div>
      <label className="d-block fw-semibold mb-2">ID number
        <input className="form-control text-uppercase" value={id} onChange={(e) => setId(e.target.value)} maxLength={32} autoFocus autoComplete="off" autoCapitalize="characters" spellCheck={false} />
      </label>
      <label className="d-block fw-semibold mb-2">Name on the ID
        <input className="form-control" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoComplete="off" autoCapitalize="words" spellCheck={false} />
      </label>
      <div className="d-flex align-items-end gap-2">
        <label className="flex-grow-1 fw-semibold">Used this week<span className="fw-normal small text-muted d-block">Discount in their booklet</span>
          <span className="input-group"><span className="input-group-text">₱</span><input className="form-control" inputMode="decimal" value={used} onChange={(e) => setUsed(e.target.value.replace(/[^\d.]/g, "").replace(/(\..*)\./g, "$1"))} maxLength={7} placeholder="0" autoComplete="off" /></span>
        </label>
        <button type="submit" className="btn btn-success px-4" disabled={busy || asking || !ready}>{asking ? "Checking…" : "Use"}</button>
      </div>
    </form>
  );
}
