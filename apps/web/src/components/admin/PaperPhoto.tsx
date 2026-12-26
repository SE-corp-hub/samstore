"use client";

// The photo beside the lines: the whole page first, bigger with + or two fingers, and it moves to the row being checked.

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

export interface PhotoFocus { page: number; top: number; bottom: number; tone: "ok" | "ask" }

const STEPS = [1, 1.6, 2.4, 3.4];

export default function PaperPhoto({ pages, focus, loading = false, note }: { pages: (string | null)[]; focus: PhotoFocus | null; loading?: boolean; note?: string }) {
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(1);
  const box = useRef<HTMLDivElement>(null);
  const img = useRef<HTMLImageElement>(null);
  const pinch = useRef<{ apart: number; zoom: number } | null>(null);
  const src = pages[page - 1] ?? null;

  const toFocus = useCallback(() => {
    const b = box.current, i = img.current;
    if (!b || !i || !focus || focus.page !== page || !i.clientHeight) return;
    const middle = ((focus.top + focus.bottom) / 200) * i.clientHeight;
    // Any scroll here stops the page's own smooth scroll to the line, so only when the photo is not there yet, and at once.
    const top = Math.max(0, Math.min(middle - b.clientHeight / 2, b.scrollHeight - b.clientHeight));
    if (Math.abs(b.scrollTop - top) > 2) b.scrollTo({ top, behavior: "auto" });
  }, [focus?.page, focus?.top, focus?.bottom, page]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (focus) setPage(focus.page); }, [focus?.page, focus?.top]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => { toFocus(); }, [toFocus, zoom, src]);

  const apart = (t: React.TouchList) => Math.hypot(t[0]!.clientX - t[1]!.clientX, t[0]!.clientY - t[1]!.clientY);
  const step = (by: 1 | -1) => setZoom((z) => (by > 0 ? STEPS.find((s) => s > z + 0.05) ?? STEPS[STEPS.length - 1]! : [...STEPS].reverse().find((s) => s < z - 0.05) ?? 1));

  return (
    <div className="pp-photo">
      <div className="pp-photo-bar">
        {pages.length > 1 && (
          <div className="pp-pages" role="group" aria-label="Page">
            {pages.map((_, i) => <button key={i} type="button" className="btn btn-outline-dark" aria-pressed={page === i + 1} onClick={() => setPage(i + 1)}>{i + 1}</button>)}
          </div>
        )}
        <span className={`pp-photo-note ${pages.length > 1 ? "is-many" : ""}`}>{note}</span>
        <button type="button" className="btn btn-outline-dark" aria-label="Smaller" disabled={zoom <= 1} onClick={() => step(-1)}><i className="bi bi-zoom-out" aria-hidden="true"></i></button>
        <button type="button" className="btn btn-outline-dark" aria-label="Bigger" disabled={zoom >= STEPS[STEPS.length - 1]!} onClick={() => step(1)}><i className="bi bi-zoom-in" aria-hidden="true"></i></button>
      </div>
      <div ref={box} className="pp-photo-box" tabIndex={0} role="region" aria-label={`Photo of the paper${pages.length > 1 ? `, page ${page} of ${pages.length}` : ""}. Move it with your finger.`}
        onTouchStart={(e) => { if (e.touches.length === 2) pinch.current = { apart: apart(e.touches), zoom }; }}
        onTouchMove={(e) => { const p = pinch.current; if (p && e.touches.length === 2) setZoom(Math.min(4, Math.max(1, Math.round((p.zoom * apart(e.touches) / p.apart) * 20) / 20))); }}
        onTouchEnd={() => { pinch.current = null; }}
        onDoubleClick={() => setZoom((z) => (z > 1 ? 1 : 2.4))}>
        {src ? (
          <div className="pp-photo-in" style={{ width: `${zoom * 100}%` }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img ref={img} src={src} alt="The paper" draggable={false} onLoad={toFocus} />
            {focus && focus.page === page && <span className={`pp-mark ${focus.tone === "ask" ? "is-ask" : ""}`} style={{ top: `${Math.max(0, focus.top - 0.6)}%`, height: `${Math.min(100, focus.bottom - focus.top + 1.2)}%` }} aria-hidden="true"></span>}
          </div>
        ) : <p className="pp-photo-none">{loading ? "Opening the photo…" : "The photo is not kept any more. The lines and the numbers are."}</p>}
      </div>
    </div>
  );
}
