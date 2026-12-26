"use client";

// Home: "3 papers are waiting to be checked", so a photo taken in the evening is not forgotten the next morning.

import { asksWords, papersWaitingWords, usePapers } from "../../lib/paper-go";

export default function PaperWaitingCard({ onNavigate, locationId, note }: { onNavigate: (tab: string) => void; locationId?: string | null; /** Close the store: why to do it before counting. */ note?: string }) {
  const p = usePapers(locationId);
  if (!p || (!p.waiting && (note || !p.asks))) return null;
  return (
    <div className="alert alert-info d-flex flex-wrap align-items-center gap-2" role="status">
      <i className="bi bi-camera fs-4" aria-hidden="true"></i>
      <span className="flex-grow-1"><strong>{[p.waiting ? papersWaitingWords(p.waiting) : "", p.asks && !note ? asksWords(p.asks) : ""].filter(Boolean).join(". ")}.</strong>{note ? ` ${note}` : ""}</span>
      <button type="button" className="btn btn-outline-dark btn-lg" onClick={() => onNavigate("papers")}>Open Papers</button>
    </div>
  );
}
