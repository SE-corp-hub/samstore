"use client";

// The customer's suki card in the sale (POS), above the total: how many stamps, or a full card with "Use it".

import { peso } from "../../lib/number-format";
import { type SukiCard, sukiWhyNot } from "../../lib/suki-card";

export default function SukiRow({ card, offMinor, itemsMinor, offline, onUse, busy = false, beaten = null }: {
  card: SukiCard | null;
  /** What it takes off this sale now; 0 = not used. */
  offMinor: number;
  itemsMinor: number;
  offline: boolean;
  onUse: (use: boolean) => void;
  busy?: boolean;
  /** Someone chose to use it, but another discount on this sale is bigger: the card stays full. */
  beaten?: string | null;
}) {
  if (!card) return null;
  const off = peso(card.offMinor).replace(/\.00$/, "");
  const star = <i className={`bi ${card.ready ? "bi-star-fill" : "bi-star"} me-1`} aria-hidden="true"></i>;
  if (offMinor > 0) {
    return (
      <div className="suki-row full" role="status">
        <span className="fw-semibold text-nowrap">{star}Suki card</span>
        <span className="suki-off">−{off}</span>
        <button type="button" className="btn btn-outline-dark" disabled={busy} onClick={() => onUse(false)}>Take off</button>
      </div>
    );
  }
  if (!card.ready) return <div className="suki-row">{star}Suki card <strong className="ms-1">{card.have} of {card.every}</strong></div>;
  const why = sukiWhyNot(card, itemsMinor, offline) ?? beaten;
  return (
    <div className="suki-row full" role="status">
      <span><span className="fw-semibold">{star}Suki card full: <span className="text-nowrap">{off} off</span></span>{why && <span className="small text-muted d-block">{why}</span>}</span>
      <button type="button" className="btn btn-success ms-auto" disabled={busy || !!why} onClick={() => onUse(true)}>Use it</button>
    </div>
  );
}
