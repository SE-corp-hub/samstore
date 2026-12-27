"use client";

// Photo of paper: take a photo, and Papers (Waiting, Saved, Different from the paper).

import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { askConfirm } from "../../lib/ask";
import { getAdminUserId } from "../../lib/admin";
import { cachedGet, useOffline } from "../../lib/offlineCache";
import { dayHead, dayWords, dotted, hasNoNumber, KIND_ICON, paperCall, whenWords, wordsOf, type DocRef, type PaperKind, type PaperRow, type PaperSetup } from "../../lib/paper";
import { PAPER_GO, takeStart, type PaperStart } from "../../lib/paper-go";
import { dropPhoto, OUTBOX_EVENT, sendPhotos, waitingPhotos, type WaitingPhoto } from "../../lib/paper-outbox";
import { toast } from "../../lib/toast";
import PaperSheets from "./PaperSheets";
import PaperTake, { PickPhoto } from "./PaperTake";
import PaperWork from "./PaperWork";

type ListTab = "waiting" | "saved" | "different";
type View = { at: "list" } | { at: "take"; file: File | null; kind: PaperKind | null } | { at: "paper"; id: string; sheetDate: string | null; /** Opened once more, as a waiting paper. */ again?: number } | { at: "sheets" };
const inAddress = (): string | null => { try { return new URL(window.location.href).searchParams.get("paper"); } catch { return null; } };
const ago = (iso: string): string => { const h = Math.floor((Date.now() - new Date(iso).getTime()) / 3_600_000); return h >= 24 ? `${Math.floor(h / 24)} day${h >= 48 ? "s" : ""} waiting` : ""; };

export default function PaperPanel({ onNavigate }: { onNavigate?: (tab: string) => void }) {
  const [setup, setSetup] = useState<PaperSetup | null>(null);
  const [failed, setFailed] = useState(false);
  const [locationId, setLocationId] = useState<string>("");
  const [view, setView] = useState<View>({ at: "list" });
  const [tab, setTab] = useState<ListTab>("waiting");
  const [storeFilter, setStoreFilter] = useState("");
  const [rows, setRows] = useState<PaperRow[] | null>(null);
  const [more, setMore] = useState(false);
  const [waiting, setWaiting] = useState(0);
  const [listError, setListError] = useState<string | null>(null);
  const [outbox, setOutbox] = useState<WaitingPhoto[]>([]);
  const [refused, setRefused] = useState<{ words: string; doc: DocRef | null } | null>(null);
  const [sending, setSending] = useState(false);
  const offline = useOffline();
  const setupNow = useRef<PaperSetup | null>(null);
  setupNow.current = setup;

  /** A paper added a rice or a supplier: the next paper has it too. */
  const newSetup = useCallback((s: PaperSetup) => { if (s.locationId === setupNow.current?.locationId) setSetup(s); }, []);
  const loadSetup = useCallback(async (at?: string | null) => {
    if (at) setLocationId(at); // the store chosen counts at once, also with no internet
    try {
      const s = await cachedGet<PaperSetup>(`/admin/papers/setup${at ? `?locationId=${encodeURIComponent(at)}` : ""}`);
      if (!s) { setFailed(true); return null; }
      setFailed(false); setSetup(s);
      // A login with several stores says each time whose paper it is: a wrong store would put the rice in the wrong place.
      setLocationId(!at && s.stores.filter((x) => x.mine && x.mode !== "off").length > 1 ? "" : s.locationId ?? "");
      return s;
    } catch { setFailed(true); return null; }
  }, []);
  const loadList = useCallback(async (which: ListTab, store: string, before?: string, quiet = false) => {
    if (!before && !quiet) setRows(null);
    setListError(null);
    try {
      const r = await paperCall<{ papers: PaperRow[]; more: boolean; total: number | null }>(`?tab=${which}${store ? `&locationId=${encodeURIComponent(store)}` : ""}${before ? `&before=${encodeURIComponent(before)}` : ""}`);
      setRows((x) => (before && x ? [...x, ...r.papers] : r.papers)); setMore(r.more);
      if (which === "waiting" && !before) setWaiting(r.total ?? r.papers.length);
    } catch (e) { setRows((x) => (quiet && x ? [...x] : x ?? [])); if (!quiet) setListError(wordsOf(e)); }
  }, []);
  const loadOutbox = useCallback(() => { void waitingPhotos().then(setOutbox); }, []);

  // One paper has its own address, so Back goes to the list and a reload opens the same paper.
  const show = useCallback((v: View, replace = false) => {
    setView(v);
    try {
      const url = new URL(window.location.href), had = url.searchParams.get("paper"), want = v.at === "paper" ? v.id : null;
      if (had === want) return;
      if (want) url.searchParams.set("paper", want); else url.searchParams.delete("paper");
      window.history[replace || (had && want) ? "replaceState" : "pushState"](window.history.state, "", url);
    } catch { /* an odd browser: the screen still opens */ }
  }, []);
  const begin = useCallback((s: PaperStart) => {
    if (s.open) { show({ at: "paper", id: s.open, sheetDate: null }); return; }
    void (async () => { if (s.locationId && s.locationId !== setupNow.current?.locationId) await loadSetup(s.locationId); else if (s.locationId) setLocationId(s.locationId); show({ at: "take", file: s.file, kind: s.kind }); })();
  }, [loadSetup, show]);

  useEffect(() => {
    const s = takeStart(), id = inAddress();
    void loadSetup(s?.locationId).then(() => { if (s) begin(s); });
    if (!s && id) setView({ at: "paper", id, sheetDate: null });
    loadOutbox();
    const go = () => { const n = takeStart(); if (n) begin(n); };
    const pop = () => { const p = inAddress(); setView(p ? { at: "paper", id: p, sheetDate: null } : { at: "list" }); };
    window.addEventListener(PAPER_GO, go); window.addEventListener("popstate", pop); window.addEventListener(OUTBOX_EVENT, loadOutbox);
    return () => { window.removeEventListener(PAPER_GO, go); window.removeEventListener("popstate", pop); window.removeEventListener(OUTBOX_EVENT, loadOutbox); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const listing = view.at === "list";
  useEffect(() => { if (listing) void loadList(tab, storeFilter); }, [listing, tab, storeFilter, outbox.length]); // eslint-disable-line react-hooks/exhaustive-deps

  // A paper still being read turns into its real name by itself.
  const reading = listing && !!rows?.some((r) => r.status === "READING");
  useEffect(() => { if (!reading || offline) return; const t = setTimeout(() => { void loadList(tab, storeFilter, undefined, true); }, 8000); return () => clearTimeout(t); }, [reading, rows, offline]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!setup) return failed
    ? <section className="pp"><div className="pp-card"><p className="mb-2">The server did not answer, and this screen is not saved on this tablet yet.</p><button type="button" className="btn btn-success btn-lg" onClick={() => void loadSetup()}>Try again</button></div></section>
    : <section className="pp"><p className="pp-card" role="status">Opening Photo of paper…</p></section>;

  const mineOn = setup.stores.filter((s) => s.mine && s.mode !== "off");
  const mineStores = setup.stores.filter((s) => s.mine);
  const toList = () => { show({ at: "list" }); setRefused(null); };

  if (view.at === "sheets") return <section className="pp"><PaperSheets setup={setup} onStore={(id) => void loadSetup(id)} onBack={toList} /></section>;
  if (view.at === "paper") return (
    <section className="pp">
      <PaperWork key={`${view.id}:${view.again ?? 0}`} id={view.id} setup={setup} sheetDate={view.sheetDate} waiting={waiting} onBack={toList} onSetup={newSetup} onNavigate={(t) => onNavigate?.(t)} onAgain={(id) => { setWaiting((n) => n + 1); show({ at: "paper", id, sheetDate: null, again: (view.again ?? 0) + 1 }); }}
        onNext={() => { void paperCall<{ papers: PaperRow[]; total: number | null }>("?tab=waiting").then((r) => { const next = r.papers.filter((p) => !p.checkingBy && p.id !== view.id).pop(); setWaiting(r.total ?? r.papers.length); if (next) show({ at: "paper", id: next.id, sheetDate: null }); else toList(); }).catch(toList); }} />
    </section>
  );
  if (view.at === "take" && mineOn.length) return (
    <section className="pp">
      <h1 className="visually-hidden">Photo of paper</h1>
      <PaperTake setup={setup} locationId={locationId} kind={view.kind} first={view.file} onStore={(id) => void loadSetup(id)}
        onReady={(id, sheetDate) => { setWaiting((n) => n + 1); show({ at: "paper", id, sheetDate }); }}
        onKept={() => { toast("No internet. The photo is kept on this tablet and is sent when the internet is back."); setTab("waiting"); toList(); }}
        onRefused={(words, doc) => { toList(); setRefused({ words, doc }); }} onBack={toList} />
    </section>
  );

  const pick = (file: File) => show({ at: "take", file, kind: null });
  const me = getAdminUserId();
  return (
    <section className="pp">
      <h1 className="visually-hidden">Photo of paper</h1>
      {mineOn.length === 0 ? (
        <div className="pp-say is-info"><i className="bi bi-info-circle-fill" aria-hidden="true"></i><div><strong>Photo of paper is off{mineStores.length === 1 ? ` at ${mineStores[0]!.name}` : ""}.</strong>
          <div>{setup.owner ? "Turn it on for a store in Settings, Photo of paper." : "The owner turns it on in Settings."}</div>{setup.owner && <button type="button" className="btn btn-success btn-lg mt-2" onClick={() => onNavigate?.("settings")}>Open Settings</button>}</div></div>
      ) : (
        <div className="pp-top">
          <div className="pp-top-main">
            <PickPhoto camera className="btn btn-success pp-hero" onFile={pick}><i className="bi bi-camera-fill" aria-hidden="true"></i><span><strong>Take a photo</strong><small>Receipt, count sheet, sales slip or notebook page</small></span></PickPhoto>
            <PickPhoto camera={false} className="btn btn-outline-dark pp-way" onFile={pick}><i className="bi bi-image" aria-hidden="true"></i>Choose a picture</PickPhoto>
            <button type="button" className="btn btn-outline-dark pp-way" onClick={() => show({ at: "sheets" })}><i className="bi bi-printer" aria-hidden="true"></i>Print sheets</button>
          </div>
          <p className="pp-soft mb-0"><i className="bi bi-shield-check me-2" aria-hidden="true"></i>Nothing changes in the stock until you check the paper and save it.</p>
        </div>
      )}
      {refused && (
        <div className="pp-say is-ask" role="alert"><i className="bi bi-exclamation-triangle-fill" aria-hidden="true"></i><div className="flex-grow-1"><strong>{refused.words}</strong>{refused.doc && <div>It is already in the app as {refused.doc.no}.</div>}</div><button type="button" className="btn btn-outline-dark" onClick={() => setRefused(null)}>OK</button></div>
      )}
      {outbox.length > 0 && (
        <section className="pp-card pp-outbox" aria-label="Photos waiting on this tablet">
          <h2 className="h5 mb-1"><i className={`bi ${outbox.every((p) => p.said) ? "bi-exclamation-triangle-fill" : "bi-wifi-off"} me-2`} aria-hidden="true"></i>{outbox.length === 1 ? "1 photo" : `${outbox.length} photos`} on this tablet, {outbox.every((p) => p.said) ? "not sent" : "waiting for the internet"}</h2>
          <ul>{outbox.map((p) => (
            <li key={p.key}>
              <img src={p.pages[0]?.small} alt="" />
              <span>{setup.stores.find((s) => s.id === p.locationId)?.name ?? "Store"}, {whenWords(new Date(p.at).toISOString())}{p.pages.length > 1 ? `, ${p.pages.length} pages` : ""}{p.userId !== me ? <small>Sent when the person who took it logs in on this tablet.</small> : p.said ? <small className="is-said">Not sent: {p.said}</small> : null}</span>
              <button type="button" className="btn btn-outline-danger" onClick={() => void (async () => { if (await askConfirm("Delete this photo from the tablet? It was not sent yet.", { ok: "Delete it", cancel: "Keep it", danger: true })) await dropPhoto(p.key); })()}>Delete</button>
            </li>
          ))}</ul>
          {!offline && outbox.some((p) => p.userId === me) && <button type="button" className="btn btn-outline-dark btn-lg" disabled={sending} onClick={() => void (async () => { setSending(true); const n = await sendPhotos(); setSending(false); toast(n ? `${n} sent.` : "They could not be sent yet.", n ? "success" : "danger"); })()}>{sending ? "Sending…" : "Send now"}</button>}
        </section>
      )}

      <div className="pp-tabs" role="group" aria-label="Papers">
        {([["waiting", "Waiting", ""], ["saved", "Saved", ""], ["different", "Different", " from the paper"]] as const).map(([k, label, rest]) => <button key={k} type="button" className="btn" aria-pressed={tab === k} onClick={() => setTab(k)}><span>{label}<span className="pp-wide">{rest}</span></span>{k === "waiting" && waiting > 0 && <b className="pp-count">{waiting}</b>}</button>)}
      </div>
      {mineStores.length > 1 && (
        <div className="pp-filter" role="group" aria-label="Store">
          {[{ id: "", name: "All stores" }, ...mineStores].map((s) => <button key={s.id} type="button" className={`btn ${storeFilter === s.id ? "btn-dark" : "btn-outline-dark"}`} aria-pressed={storeFilter === s.id} onClick={() => setStoreFilter(s.id)}>{s.name}</button>)}
        </div>
      )}
      {listError && <div className="alert alert-warning d-flex flex-wrap align-items-center gap-2" role="alert"><span className="flex-grow-1">{listError}</span><button type="button" className="btn btn-outline-dark" onClick={() => void loadList(tab, storeFilter)}>Try again</button></div>}
      {rows === null ? (
        <div role="status"><span className="visually-hidden">Loading papers…</span><ul className="pp-list" aria-hidden="true">{[0, 1, 2].map((n) => <li key={n} className="pp-ghost"></li>)}</ul></div>
      ) : rows.length === 0 ? (!listError && (
        <div className="pp-empty"><i className={`bi ${tab === "waiting" ? "bi-check2-circle" : "bi-folder2-open"}`} aria-hidden="true"></i>
          <strong>{tab === "waiting" ? "No papers are waiting." : tab === "saved" ? "No papers are saved yet." : "No saved paper is different from what was written on it."}</strong>
          {tab === "waiting" && mineOn.length > 0 && <span className="pp-soft">Take a photo when a delivery comes, or of the notebook at the end of the day.</span>}
        </div>
      )) : (
        <ul className="pp-list">
          {rows.map((r, n) => {
            const old = tab === "waiting" ? ago(r.createdAt) : "", head = dayHead(r.createdAt), icon = KIND_ICON[r.kind] ?? "bi-file-text";
            const no = r.documentNo && !hasNoNumber(r.documentNo) ? r.documentNo : "", amount = r.documentNo && !no ? r.documentNo.replace(/^\D*(?=₱)/, "") : "";
            return (
              <Fragment key={r.id}>
              {(n === 0 || dayHead(rows[n - 1]!.createdAt) !== head) && <li className="pp-day"><h2>{head}</h2></li>}
              <li>
                <button type="button" onClick={() => show({ at: "paper", id: r.id, sheetDate: null })}>
                  <span className="pp-thumb" aria-hidden="true">{r.tiny ? <><img src={r.tiny} alt="" /><i className={`bi ${icon}`}></i></> : <i className={`bi ${icon} is-alone`}></i>}</span>
                  <span className="pp-list-main">
                    <strong>{[no, r.party || r.label, amount].filter(Boolean).join(", ")}</strong>
                    <span>{dotted([r.party ? r.label : "", r.store, r.paperNo ? `No. ${r.paperNo}` : "", r.paperDate ? dayWords(r.paperDate) : ""])}</span>
                    <small>{tab === "waiting" ? `Photo by ${r.takenBy}, ${whenWords(r.createdAt)}` : `${r.status === "KEPT_ONLY" ? "Kept" : "Saved"} by ${r.savedBy ?? r.takenBy}, ${whenWords(r.savedAt)}`}</small>
                  </span>
                  <span className="pp-list-tags">
                    {r.status === "READING" && <span className="pp-tag">Reading</span>}
                    {r.checkingBy && <span className="pp-tag">{r.checkingBy} is checking</span>}
                    {old && <span className="pp-tag is-ask">{old}</span>}
                    {r.asks > 0 && <span className="pp-tag is-ask">{r.asks === 1 ? "1 question" : `${r.asks} questions`}</span>}
                    {r.short !== null && r.short !== 0 && <span className="pp-tag is-ask">{r.short > 0 ? `${r.short} more than the paper` : `${-r.short} fewer than the paper`}</span>}
                    {r.status === "KEPT_ONLY" && <span className="pp-tag">Paper only</span>}
                    {r.undone && <span className="pp-tag is-no">Undone</span>}
                  </span>
                  <i className="bi bi-chevron-right pp-list-go" aria-hidden="true"></i>
                </button>
              </li>
              </Fragment>
            );
          })}
        </ul>
      )}
      {more && rows && rows.length > 0 && <button type="button" className="btn btn-outline-dark btn-lg w-100" onClick={() => void loadList(tab, storeFilter, rows[rows.length - 1]!.createdAt)}>Show more</button>}
    </section>
  );
}
