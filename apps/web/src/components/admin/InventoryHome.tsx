"use client";

// Home for the Inventory manager login (2026-12-13): stock work at ONE store, nothing about money.
// Top to bottom, the way the day goes:
//   1. how the store's rice stands: Sold out / Low / Enough (tap one = Inventory with only those),
//   2. "Waiting for you": supplier orders due here, unfinished counts and resacks, today's count list,
//   3. the four jobs as big buttons (Stock in is the main one), then What I can do, My PIN and printer.
// Every number is a count of sacks, packs or rice; the server sends this login no peso amount at all.

import { useEffect, useState } from "react";
import { cachedGet } from "../../lib/offlineCache";
import { asksWords, papersWaitingWords, usePapers } from "../../lib/paper-go";
import PaperButton from "./PaperButton";
import TextSizePicker from "./TextSizePicker";
import { useStockQuestions } from "./VoiceForm";
import { loadWaiting, type Waiting } from "../../lib/stock-waiting";
import { voiceItems, type StockRow } from "./VoiceAnywhere";

/** Inventory opens with this filter when Home's Sold out or Low tile is tapped (read once by InventoryPanel). */
export const INVENTORY_FILTER_KEY = "sam.inventoryFilter";

interface Props {
  onNavigate: (tab: string) => void;
  /** PIN lock: screens that ask for the lock PIN get a lock on their button. */
  isLocked?: (id: string) => boolean;
}

interface InvRow extends StockRow { status?: "in" | "low" | "out" }

const JOBS: { id: string; label: string; hint: string; icon: string; main?: boolean }[] = [
  { id: "pasok", label: "Stock in", hint: "Rice arrived", icon: "bi-box-arrow-in-down", main: true },
  { id: "moves", label: "Move stock", hint: "Send rice out", icon: "bi-arrow-left-right" },
  { id: "resack", label: "Resack", hint: "Sacks into packs", icon: "bi-arrow-repeat" },
  { id: "bilangin", label: "Count", hint: "Count the shelf", icon: "bi-clipboard-check" },
];

const greeting = () => { const h = new Date().getHours(); return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening"; };

export default function InventoryHome({ onNavigate, isLocked }: Props) {
  const [home, setHome] = useState<string | null | undefined>(undefined);
  const [storeName, setStoreName] = useState("");
  const [tally, setTally] = useState<{ out: number; low: number; in: number } | null>(null);
  const [waiting, setWaiting] = useState<Waiting[] | null>(null);
  const [rice, setRice] = useState<InvRow[]>([]);
  const papers = usePapers(home);
  const rows: Waiting[] = [
    ...(papers?.waiting ? [{ key: "papers", text: papersWaitingWords(papers.waiting), go: "Papers", tab: "papers", tone: "stock" as const }] : []),
    ...(papers?.asks ? [{ key: "paper-asks", text: asksWords(papers.asks), go: "Papers", tab: "papers", tone: "careful" as const }] : []),
    ...(waiting ?? []),
  ];
  // Voice (2026-12-21): stock questions for this store ("ilan pa ang Alsa?", "ano ang paubos?"). 2026-12-25: anything else
  // said here opens its screen, already filled ("dumating sampung sako Alsa" = Stock in).
  const voice = useStockQuestions({
    at: "home",
    locationId: home ?? "", placeName: storeName, here: home ?? "", hidden: !home,
    locations: home ? [{ id: home, name: storeName || "This store", code: null, type: "STORE" }] : [],
    items: () => voiceItems(rice),
  });

  useEffect(() => {
    let live = true;
    void (async () => {
      const me = await cachedGet<{ homeLocationId?: string | null }>("/admin/me/rice");
      const loc = me?.homeLocationId ?? null;
      if (!live) return;
      setHome(loc);
      if (!loc) return;
      const at = encodeURIComponent(loc);
      void cachedGet<{ warehouses?: { id: string; name: string }[] }>("/admin/warehouses").then((w) => {
        const here = w?.warehouses?.find((x) => x.id === loc);
        if (live && here) setStoreName(here.name);
      });
      const [inv, list] = await Promise.all([cachedGet<{ items?: InvRow[] }>(`/admin/inventory?warehouseId=${at}`), loadWaiting(loc)]);
      if (!live) return;
      const t = { out: 0, low: 0, in: 0 };
      for (const r of inv?.items ?? []) if (r.trackStock !== false && r.status) t[r.status] += 1;
      setTally(inv ? t : null);
      setRice(inv?.items ?? []);
      setWaiting(list);
    })();
    return () => { live = false; };
  }, []);

  const openInventory = (status: "out" | "low" | "in") => {
    try { sessionStorage.setItem(INVENTORY_FILTER_KEY, status); } catch { /* Inventory opens on All rice */ }
    onNavigate("inventory");
  };
  const lock = (id: string) => (isLocked?.(id) ? <i className="bi bi-lock-fill tile-lock" role="img" aria-label="Needs the lock PIN"></i> : null);

  return (
    <div className="rice-ui inv-home inv-board">
      <h1 className="inv-home-hello">{greeting()}{storeName ? `. ${storeName} stock` : ""}</h1>

      {home === null ? (
        <div className="alert alert-warning" role="alert">Your login has no store yet. Ask the owner to choose your store in Team.</div>
      ) : (
        <>
          <section aria-labelledby="inv-home-now">
            <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-2">
              <h2 id="inv-home-now" className="inv-home-title mb-0">Stock now</h2>
              {voice.speak("inline")}
            </div>
            {voice.overlays}
            {voice.floating}
            <div className="inv-tiles inv-home-tiles" role="group" aria-label="Rice by stock: tap to see them">
              {([
                { id: "out" as const, word: "Sold out", icon: "bi-x-octagon", tone: "inv-tile-out" },
                { id: "low" as const, word: "Low", icon: "bi-exclamation-triangle", tone: "inv-tile-low" },
                { id: "in" as const, word: "Enough", icon: "bi-check-circle", tone: "inv-tile-in" },
              ]).map((t) => (
                <button key={t.id} type="button" className={`inv-tile ${t.tone}`} onClick={() => openInventory(t.id)}>
                  <span className="inv-tile-num">{tally ? tally[t.id] : "…"}</span>
                  <span className="inv-tile-word"><i className={`bi ${t.icon}`} aria-hidden="true"></i>{t.word}</span>
                </button>
              ))}
            </div>
          </section>

          {rows.length > 0 && (
            <section className="inv-home-wait" aria-labelledby="inv-home-wait">
              <h2 id="inv-home-wait" className="inv-home-title">Waiting for you</h2>
              <ul className="list-unstyled m-0">
                {rows.map((w) => (
                  <li key={w.key} className={`inv-home-row ${w.tone === "careful" ? "is-careful" : ""}`}>
                    <span className="inv-home-row-text">{w.text}</span>
                    <button type="button" className="btn btn-outline-primary inv-home-go" onClick={() => onNavigate(w.tab)}>{w.go}<i className="bi bi-chevron-right ms-1" aria-hidden="true"></i></button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}

      <section aria-labelledby="inv-home-jobs">
        <h2 id="inv-home-jobs" className="inv-home-title">What do you need to do?</h2>
        <div className="inv-home-jobs">
          {JOBS.map((j) => (
            <button key={j.id} type="button" className={`inv-home-job position-relative ${j.main ? "is-main" : ""}`} onClick={() => onNavigate(j.id)}>
              <i className={`bi ${j.icon}`} aria-hidden="true"></i>
              <span className="inv-home-job-label">{j.label}</span>
              <span className="inv-home-job-hint">{j.hint}</span>
              {lock(j.id)}
            </button>
          ))}
        </div>
        <PaperButton kind={null} locationId={home ?? null} className="w-100 mt-2" />
        <div className="inv-home-more">
          <button type="button" className="btn btn-outline-primary" onClick={() => onNavigate("inventory")}><i className="bi bi-boxes me-2" aria-hidden="true"></i>Inventory</button>
          <button type="button" className="btn btn-outline-primary" onClick={() => onNavigate("drafts")}><i className="bi bi-hourglass-split me-2" aria-hidden="true"></i>To finish</button>
          <button type="button" className="btn btn-outline-dark" onClick={() => onNavigate("mypin")}><i className="bi bi-key me-2" aria-hidden="true"></i>My PIN and printer</button>
          <button type="button" className="btn btn-outline-dark" onClick={() => onNavigate("whatican")}><i className="bi bi-question-circle me-2" aria-hidden="true"></i>What I can do</button>
        </div>
      </section>

      <section className="card p-3 mt-3" aria-label="Text size">
        <TextSizePicker />
      </section>
    </div>
  );
}
