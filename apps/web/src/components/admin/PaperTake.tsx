"use client";

// Taking the photo (step 1 and 2 of Photo of paper): camera or a picture, checked on the tablet for blur, darkness and
// cut sides before it is sent, up to 4 pages, then read. With no internet the photo waits on this tablet.

import { useEffect, useRef, useState } from "react";
import { preparePhoto, PROBLEM_WORDS, type ReadyPhoto } from "../../lib/paper-image";
import { NoAnswer, paperCall, wordsOf, type DocRef, type PaperKind, type PaperSetup } from "../../lib/paper";
import { keepPhoto } from "../../lib/paper-outbox";
import { isOffline, useOffline } from "../../lib/offlineCache";

interface Props {
  setup: PaperSetup;
  locationId: string;
  kind: PaperKind | null;
  first: File | null;
  onStore: (id: string) => void;
  /** The paper is on the server and read; open it. */
  onReady: (id: string, date: string | null) => void;
  /** It waits on this tablet for the internet. */
  onKept: () => void;
  onRefused: (words: string, doc: DocRef | null) => void;
  onBack: () => void;
}
type Phase = null | "looking" | "sending" | "reading";

/** A button that opens the camera, or the pictures on the tablet. */
export function PickPhoto({ camera, className, children, onFile, disabled }: { camera: boolean; className: string; children: React.ReactNode; onFile: (f: File) => void; disabled?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" className={className} disabled={disabled} onClick={() => input.current?.click()}>{children}</button>
      <input ref={input} type="file" accept="image/*" {...(camera ? { capture: "environment" as const } : {})} className="visually-hidden" tabIndex={-1} aria-hidden="true"
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onFile(f); }} />
    </>
  );
}

export default function PaperTake({ setup, locationId, kind, first, onStore, onReady, onKept, onRefused, onBack }: Props) {
  const [pages, setPages] = useState<ReadyPhoto[]>([]);
  const [bad, setBad] = useState<ReadyPhoto | null>(null); // the last photo has a problem: take it again, or use it anyway
  const [phase, setPhase] = useState<Phase>(null);
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [noStore, setNoStore] = useState(false);
  const gone = useRef(false);
  const storeBox = useRef<HTMLFieldSetElement>(null);
  const offline = useOffline();
  const stores = setup.stores.filter((s) => s.mine && s.mode !== "off");
  const here = setup.stores.find((s) => s.id === locationId);

  const look = async (file: File) => {
    setPhase("looking"); setError(null); setBad(null);
    try {
      const p = await preparePhoto(file);
      // One of our own printed sheets says which store it is for.
      if (p.mark && p.mark.locationId !== locationId) {
        const at = setup.stores.find((s) => s.id === p.mark!.locationId);
        if (at?.mine && at.mode !== "off" && !pages.length) onStore(at.id);
        else if (at) { setError(`This sheet is for ${at.name}. ${at.mine ? "Choose that store first." : "Give it to someone at that store."}`); return; }
      }
      if (p.mark && pages.some((x) => x.mark?.page === p.mark!.page)) { setError(`This is page ${p.mark.page} again. Take the other page.`); return; }
      if (p.look.problem) setBad(p); else setPages((x) => [...x, p]);
    } catch (e) { setError(wordsOf(e)); }
    finally { if (!gone.current) setPhase(null); }
  };
  const started = useRef(false);
  useEffect(() => {
    gone.current = false;
    if (first && !started.current) { started.current = true; void look(first); }
    return () => { gone.current = true; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (phase !== "sending" && phase !== "reading") { setSeconds(0); return; }
    const t = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [phase]);

  const mark = pages[0]?.mark ?? null;
  const asKind: PaperKind | null = mark ? mark.sheet : kind;
  const keep = async () => {
    const ok = await keepPhoto({ locationId, kind: asKind, pages: pages.map(({ image, small, tiny, hash }) => ({ image, small, tiny, hash })) });
    if (ok) onKept(); else { setPhase(null); setError("There is no internet, and this tablet has no room to keep the photo. Keep the paper and take the photo later."); }
  };
  const send = async () => {
    if (!here) { setNoStore(true); storeBox.current?.scrollIntoView({ block: "center" }); return; }
    setError(null); setPhase("sending");
    if (isOffline() || (typeof navigator !== "undefined" && navigator.onLine === false)) { await keep(); return; }
    let id = "";
    try {
      const [one, ...more] = pages;
      const made = await paperCall<{ id: string; again: boolean; no: string | null; status: string }>("", { method: "POST", body: { image: one!.image, small: one!.small, tiny: one!.tiny, hash: one!.hash, locationId, kind: asKind ?? undefined }, waitMs: 90_000 });
      id = made.id;
      if (made.again && made.status !== "READING") { onReady(id, null); return; } // this very photo was sent before: open that paper
      for (const p of more) await paperCall(`/${id}/pages`, { method: "POST", body: { image: p.image, small: p.small, hash: p.hash }, waitMs: 90_000 });
    } catch (e) {
      // Also when page 1 is there already: the photo has a hash, so sending it all again finds the same paper and adds the rest.
      if (e instanceof NoAnswer) { await keep(); return; }
      setPhase(null); setError(wordsOf(e)); return;
    }
    setPhase("reading"); setSeconds(0);
    try {
      const r = await paperCall<{ refused: string | null; doc: DocRef | null }>(`/${id}/read`, { method: "POST", waitMs: 125_000 });
      if (gone.current) return;
      if (r.refused) { onRefused(r.refused, r.doc); return; }
      onReady(id, mark?.date ?? null);
    } catch { if (!gone.current) onReady(id, mark?.date ?? null); } // the paper is there: its own screen goes on from here
  };

  if (phase === "sending" || phase === "reading") {
    const at = phase === "sending" ? 0 : 1;
    const steps = setup.readers ? ["The photo is sent and kept", "Two readers read the paper", "The app checks every line"] : ["The photo is sent and kept", "The form opens beside the photo"];
    // Nobody knows how long a paper takes, so the bar slows down as it goes and is full only when the paper opens.
    const done = Math.round((at === 0 ? 8 : 12) + (at === 0 ? 0 : 84 * (1 - Math.exp(-seconds / 22))));
    return (
      <section className="pp-card pp-busy">
        <div className="pp-scan" aria-hidden="true">
          <img src={pages[0]?.small} alt="" />
        </div>
        <div className="pp-busy-side">
          <h2 role="status">{at === 0 ? "Sending the photo…" : "Reading the paper…"}</h2>
          <div className="progress" role="progressbar" aria-label="Reading the paper" aria-valuemin={0} aria-valuemax={100} aria-valuenow={done}><div className="progress-bar" style={{ width: `${done}%` }}></div></div>
          <ol className="pp-busy-steps">
            {steps.map((t, i) => <li key={t} className={i < at ? "is-done" : i === at ? "is-now" : ""}><i className={`bi ${i < at ? "bi-check-circle-fill" : i === at ? "bi-arrow-repeat pp-spin" : "bi-circle"}`} aria-hidden="true"></i>{t}</li>)}
          </ol>
          <p className="pp-soft mb-0">{at === 1 && setup.readers ? <>This usually takes 20 to 60 seconds. <span className="pp-num">{seconds} s</span></> : "Please wait."}</p>
          {at === 1 && <><button type="button" className="btn btn-outline-dark btn-lg" onClick={onBack}>Do other work</button><p className="pp-soft mb-0">The paper waits for you in Papers.</p></>}
        </div>
      </section>
    );
  }

  const shown = bad ?? pages[pages.length - 1] ?? null;
  const words = bad?.look.problem ? PROBLEM_WORDS[bad.look.problem] : null;
  const choose = stores.length > 1 && !mark;
  const storePick = choose && (
    <fieldset ref={storeBox} className={noStore ? "pp-need-store" : ""}>
      <legend className="form-label">Which store is this paper for?</legend>
      <div className="pp-picks">{stores.map((s) => <button key={s.id} type="button" className={`btn btn-lg ${s.id === locationId ? "btn-dark" : "btn-outline-dark"}`} aria-pressed={s.id === locationId} onClick={() => { setNoStore(false); onStore(s.id); }}>{s.id === locationId && <i className="bi bi-check-lg me-1" aria-hidden="true"></i>}{s.name}</button>)}</div>
      {noStore && <p className="text-danger fw-bold mt-2 mb-0" role="alert">Choose the store first.</p>}
    </fieldset>
  );
  const pageWords = pages.length > 1 ? `, ${pages.length} pages` : "";
  return (
    <section className="pp-take">
      <button type="button" className="btn btn-link px-0" onClick={onBack}><i className="bi bi-chevron-left me-1" aria-hidden="true"></i>Papers</button>
      {error && <div className="alert alert-danger" role="alert">{error}</div>}
      {phase === "looking" ? <p className="pp-card" role="status"><i className="bi bi-arrow-repeat pp-spin me-2" aria-hidden="true"></i>Checking the photo…</p> : !shown ? (
        <>
          {storePick && <div className="mb-3">{storePick}</div>}
          <div className="pp-card pp-start">
            <span className="pp-start-icon" aria-hidden="true"><i className="bi bi-camera"></i></span>
            <h2>Take a photo of the paper</h2>
            <ul className="pp-tips"><li><i className="bi bi-brightness-high" aria-hidden="true"></i>Put the paper flat, in good light.</li><li><i className="bi bi-bounding-box-circles" aria-hidden="true"></i>All four sides inside the photo.</li><li><i className="bi bi-file-earmark" aria-hidden="true"></i>One paper at a time. Its next page comes after.</li></ul>
            <div className="d-grid gap-2 w-100 pp-start-btns">
              <PickPhoto camera className="btn btn-success btn-lg pp-big" onFile={(f) => void look(f)}><i className="bi bi-camera-fill me-2" aria-hidden="true"></i>Take the photo</PickPhoto>
              <PickPhoto camera={false} className="btn btn-outline-dark btn-lg" onFile={(f) => void look(f)}><i className="bi bi-image me-2" aria-hidden="true"></i>Choose a picture</PickPhoto>
            </div>
            <p className="pp-soft mb-0">{here ? `For ${here.name}. ` : ""}{setup.readers ? `${setup.limit.used} of ${setup.limit.of} photos read today.` : "The app does not read photos yet, so you fill in the form beside the photo."}</p>
          </div>
        </>
      ) : (
        <>
          <div className="pp-look">
            <div className="pp-look-photo">
              <img src={shown.small} alt={bad ? "The photo with the problem" : `Page ${pages.length} of the paper`} />
            </div>
            <div className="pp-look-side">
              {bad && words ? <div className="pp-say is-ask" role="alert"><i className="bi bi-exclamation-triangle-fill" aria-hidden="true"></i><div><strong>{words.title}</strong><div>{words.help}</div></div></div>
                : <div className="pp-say is-ok" role="status"><i className="bi bi-check-circle-fill" aria-hidden="true"></i><div><strong>{pages.length > 1 ? `${pages.length} pages ready.` : shown.look.problem ? "The photo is ready." : "The photo is clear."}</strong>{mark && <div>{mark.sheet === "COUNT" ? "Count sheet" : "Order sheet"} for {setup.stores.find((s) => s.id === mark.locationId)?.name ?? "this store"}.{pages.length < mark.pages ? ` It has ${mark.pages} pages. Add the next page.` : ""}</div>}</div></div>}
              {!bad && storePick}
              <div className="pp-look-more">
                {bad ? <><button type="button" className="btn btn-outline-dark btn-lg" onClick={() => { setPages((x) => [...x, bad]); setBad(null); }}>I can read it, use this photo</button>{pages.length > 0 && <button type="button" className="btn btn-outline-dark btn-lg" onClick={() => setBad(null)}>Leave this page out</button>}</>
                  : <>{pages.length < setup.maxPages && <PickPhoto camera className="btn btn-outline-dark btn-lg" onFile={(f) => void look(f)}><i className="bi bi-plus-lg me-2" aria-hidden="true"></i>Next page of this paper</PickPhoto>}
                    <button type="button" className="btn btn-outline-dark btn-lg" onClick={() => setPages((x) => x.slice(0, -1))}><i className="bi bi-arrow-counterclockwise me-2" aria-hidden="true"></i>Take {pages.length > 1 ? `page ${pages.length}` : "it"} again</button></>}
              </div>
            </div>
          </div>
          <div className="count-bar sticky-above-bar pp-bar">
            <div className="progress-text">{bad ? "This photo may be hard to read." : here ? <span>For {here.name}{pageWords}</span> : <span className="pp-left"><i className="bi bi-shop me-1" aria-hidden="true"></i>Choose the store</span>}</div>
            {bad ? <PickPhoto camera className="btn btn-success btn-lg" onFile={(f) => void look(f)}><i className="bi bi-camera-fill me-2" aria-hidden="true"></i>Take it again</PickPhoto>
              : <button type="button" className="btn btn-success btn-lg" onClick={() => void send()}>{offline ? "Keep it until the internet is back" : setup.readers ? "Read this paper" : "Use this photo"}</button>}
          </div>
        </>
      )}
    </section>
  );
}
