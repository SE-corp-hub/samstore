"use client";

// Rice Ops M10 — install to the home screen: register the service worker (production
// builds only, so development never serves stale screens).
// 2026-12-01: each time the app opens online with a new version, the service worker is asked to
// save every screen's files, so a screen that was never opened still opens with no signal.
import { useEffect } from "react";

const SAVED_KEY = "sam.appFilesSaved"; // the version whose files are all saved on this tablet

async function saveAhead(reg: ServiceWorkerRegistration) {
  if (navigator.onLine === false) return;
  const res = await fetch("/api/app-files", { cache: "no-store" });
  if (!res.ok) return;
  const d = (await res.json()) as { version?: string; files?: string[] };
  if (!d.version || !Array.isArray(d.files) || d.files.length === 0) return;
  try { if (localStorage.getItem(SAVED_KEY) === d.version) return; } catch { /* no storage: just save again */ }
  const sw = reg.active ?? (await navigator.serviceWorker.ready).active;
  if (!sw) return;
  const done = await new Promise<{ ok?: boolean }>((resolve) => {
    const ch = new MessageChannel();
    ch.port1.onmessage = (e) => resolve((e.data ?? {}) as { ok?: boolean });
    sw.postMessage({ type: "save-ahead", files: d.files }, [ch.port2]);
    setTimeout(() => resolve({}), 5 * 60_000); // a slow signal: try again at the next open
  });
  if (done.ok) { try { localStorage.setItem(SAVED_KEY, d.version); } catch { /* fine */ } }
}

export default function PwaRegister() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
    let tried = false;
    const go = () => {
      if (tried && navigator.onLine === false) return;
      tried = true;
      // After the first paint: saving ahead must never slow the screen the counter is waiting for.
      setTimeout(() => { void navigator.serviceWorker.ready.then(saveAhead).catch(() => undefined); }, 4000);
    };
    navigator.serviceWorker.register("/sw.js").then(go).catch(() => { /* the app still works without it */ });
    window.addEventListener("online", go);
    return () => window.removeEventListener("online", go);
  }, []);
  return null;
}
