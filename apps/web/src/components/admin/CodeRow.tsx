"use client";

// A promo code in the sale (POS), above the total: a button to type one on the order check, or the code with the money
// it takes off. A code that works once per customer asks for a mobile number when the customer picked has none.

import { type FormEvent, useState } from "react";
import { peso } from "../../lib/number-format";
import type { HubCode } from "../../lib/promo-code";

export interface UsedCode extends HubCode {
  /** The mobile number staff typed for it. */
  phone?: string;
}

export default function CodeRow({ used, offMinor, whyNot, offline, onCheck, onTakeOff, busy = false }: {
  used: UsedCode | null;
  /** What it takes off this sale now. */
  offMinor: number;
  /** Why it takes nothing off the sale as it is now. */
  whyNot: string | null;
  offline: boolean;
  /** Asks the hub. A good code goes on the sale; else the words for the staff. Left out: no code can be typed here. */
  onCheck?: (code: string, phone: string) => Promise<{ why: string; needPhone?: boolean } | null>;
  onTakeOff: () => void;
  busy?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState("");
  const [phone, setPhone] = useState("");
  const [askPhone, setAskPhone] = useState(false);
  const [why, setWhy] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);

  if (used) {
    return (
      <div className="suki-row full" role="status">
        <span className="text-break"><i className="bi bi-ticket-perforated-fill me-1" aria-hidden="true"></i><span className="fw-semibold">{used.code}</span>{whyNot && <span className="small text-muted d-block">{whyNot}</span>}</span>
        <span className="suki-off">{offMinor > 0 && `−${peso(offMinor).replace(/\.00$/, "")}`}</span>
        <button type="button" className="btn btn-outline-dark" disabled={busy} onClick={onTakeOff}>Take off</button>
      </div>
    );
  }
  if (!onCheck) return null;
  if (!open) {
    return (
      <div className="suki-row">
        <button type="button" className="btn btn-outline-dark" disabled={busy || offline} onClick={() => setOpen(true)}><i className="bi bi-ticket-perforated me-2" aria-hidden="true"></i>Promo code</button>
        {offline && <span className="small text-muted">Needs internet</span>}
      </div>
    );
  }
  const close = () => { setOpen(false); setCode(""); setPhone(""); setAskPhone(false); setWhy(null); };
  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (asking || !code.trim()) return;
    setAsking(true);
    setWhy(null);
    const no = await onCheck(code.trim(), askPhone ? phone.trim() : "");
    setAsking(false);
    if (!no) return close();
    // The first "type their number" needs no red words: the box says it.
    if (no.needPhone && !askPhone) setAskPhone(true);
    else setWhy(no.why);
  };
  return (
    <form className="code-form" onSubmit={(e) => void send(e)} noValidate>
      <div className="d-flex align-items-end gap-2">
        <label className="flex-grow-1 fw-semibold">Promo code
          <input className="form-control text-uppercase" value={code} onChange={(e) => { setCode(e.target.value); setWhy(null); }} maxLength={20} autoFocus autoComplete="off" autoCapitalize="characters" spellCheck={false} aria-describedby={why ? "code-why" : undefined} />
        </label>
        {!askPhone && <button type="submit" className="btn btn-success" disabled={busy || asking || offline || !code.trim()}>{asking ? "Checking…" : "Use"}</button>}
        <button type="button" className="btn btn-outline-dark" onClick={close} aria-label="Close promo code"><i className="bi bi-x-lg" aria-hidden="true"></i></button>
      </div>
      {why && <div id="code-why" className="text-danger mt-1" role="alert">{why}</div>}
      {askPhone && (
        <div className="d-flex align-items-end gap-2 mt-1">
          <label className="flex-grow-1 fw-semibold">Mobile number<span className="fw-normal small text-muted d-block">Once per customer</span>
            <input className="form-control" type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={20} placeholder="0917 123 4567" autoFocus autoComplete="off" />
          </label>
          <button type="submit" className="btn btn-success" disabled={busy || asking || offline || !phone.trim()}>{asking ? "Checking…" : "Use"}</button>
        </div>
      )}
    </form>
  );
}
