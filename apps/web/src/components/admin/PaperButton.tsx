"use client";

// "Photo of paper" beside Speak on Stock in, Count and Move stock: opens the tablet's camera right away. The paper
// screen then opens with the photo. It shows only at a store where the owner turned the feature on.

import { useRef } from "react";
import type { PaperKind } from "../../lib/paper";
import { goPaper, usePapers } from "../../lib/paper-go";

export default function PaperButton({ kind, locationId, label = "Photo of paper", className = "" }: { kind: PaperKind | null; locationId: string | null; label?: string; className?: string }) {
  const papers = usePapers(locationId);
  const input = useRef<HTMLInputElement>(null);
  if (!papers?.on || !locationId) return null;
  return (
    <>
      <button type="button" className={`btn btn-outline-dark btn-lg pp-go ${className}`} onClick={() => input.current?.click()}>
        <i className="bi bi-camera me-2" aria-hidden="true"></i>{label}
      </button>
      <input ref={input} type="file" accept="image/*" capture="environment" className="visually-hidden" tabIndex={-1} aria-hidden="true"
        onChange={(e) => { const file = e.target.files?.[0] ?? null; e.target.value = ""; if (file) goPaper({ file, kind, locationId }); }} />
    </>
  );
}
