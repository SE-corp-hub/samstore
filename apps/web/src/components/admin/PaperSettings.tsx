"use client";

// Settings › Photo of paper (owner), 2026-12-26: Off, Practice or On for each store, who reads the photos, the ways the
// rice names were written in the store's own Excel, and the paper test that has to pass before any photo is read.

import { useCallback, useEffect, useState } from "react";
import { askConfirm } from "../../lib/ask";
import { paperCall, wordsOf, type PhotoMode } from "../../lib/paper";
import { toast } from "../../lib/toast";
import PaperTest from "./PaperTest";

export interface PhotoSettings {
  pair: string | null; pairLabel: string | null; pairAt: string | null; ready: { claude: boolean; gemini: boolean }; limit: { used: number; of: number }; photosKept: number; practiceGoal: number;
  stores: { id: string; name: string; mode: PhotoMode; streak: number }[];
}
interface Written { word: string; productId: string; product: string }
const MODES: { id: PhotoMode; label: string; sub: string }[] = [
  { id: "off", label: "Off", sub: "No button here" }, { id: "practice", label: "Practice", sub: "Every line needs a tap" }, { id: "on", label: "On", sub: "Right lines are already green" },
];

export default function PaperSettings() {
  const [s, setS] = useState<PhotoSettings | null>(null);
  const [names, setNames] = useState<Written[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const load = useCallback(async () => {
    try { const [a, b] = await Promise.all([paperCall<PhotoSettings>("/settings"), paperCall<{ names: Written[] }>("/names")]); setS(a); setNames(b.names); setProblem(null); }
    catch (e) { setProblem(wordsOf(e)); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const setMode = async (id: string, mode: PhotoMode) => {
    const store = s?.stores.find((x) => x.id === id);
    if (!s || !store || store.mode === mode) return;
    if (mode === "on" && store.streak < s.practiceGoal && !(await askConfirm(`${store.name} has ${store.streak} of ${s.practiceGoal} papers in a row with no wrong green line. Turn it On now?`, { ok: "Yes, turn it On", cancel: "Keep Practice" }))) return;
    setBusy(true);
    try { setS(await paperCall<PhotoSettings>("/settings", { method: "PATCH", body: { stores: { [id]: mode } } })); toast("Saved"); } catch (e) { toast(wordsOf(e), "danger"); } finally { setBusy(false); }
  };
  const choosePair = async (pair: string | null) => {
    if (pair === null && !(await askConfirm("Stop reading photos? Photos are still kept, and the form is filled in by hand beside them.", { ok: "Stop reading", cancel: "No" }))) return;
    setBusy(true);
    try { setS(await paperCall<PhotoSettings>("/settings", { method: "PATCH", body: { pair } })); toast(pair ? "These two now read the photos" : "Photos are only kept now"); } catch (e) { toast(wordsOf(e), "danger"); } finally { setBusy(false); }
  };
  const answer = async (w: Written, yes: boolean) => {
    setBusy(true);
    try { await paperCall("/names", { method: "POST", body: { word: w.word, productId: w.productId, yes } }); setNames((x) => x.filter((y) => y !== w)); } catch (e) { toast(wordsOf(e), "danger"); } finally { setBusy(false); }
  };

  if (problem) return <div className="alert alert-danger" role="alert">{problem} <button type="button" className="btn btn-outline-dark ms-2" onClick={() => void load()}>Try again</button></div>;
  if (!s) return <p role="status">Loading…</p>;
  const missing = [!s.ready.claude ? "ANTHROPIC_API_KEY" : "", !s.ready.gemini ? "GEMINI_API_KEY" : ""].filter(Boolean);
  return (
    <div className="pp pp-settings">
      <section className="pp-card" aria-labelledby="ps-stores">
        <h3 id="ps-stores" className="h5">Which stores use it</h3>
        <p>Start with Practice at one store. After {s.practiceGoal} papers in a row with no wrong green line, turn it On.</p>
        <p className="pp-soft d-sm-none">Practice: every line needs a tap. On: right lines are already green.</p>
        {s.stores.map((x) => (
          <div key={x.id} className="pp-mode">
            <div className="pp-mode-name"><strong>{x.name}</strong>{x.mode !== "off" && <><span className="pp-soft">{Math.min(x.streak, s.practiceGoal)} of {s.practiceGoal} papers with no wrong green line</span><span className="progress" aria-hidden="true"><span className="progress-bar" style={{ width: `${Math.min(100, (x.streak / s.practiceGoal) * 100)}%` }}></span></span></>}</div>
            <div className="pp-picks" role="group" aria-label={x.name}>{MODES.map((m) => <button key={m.id} type="button" className={`btn btn-lg ${x.mode === m.id ? "btn-dark" : "btn-outline-dark"}`} aria-pressed={x.mode === m.id} disabled={busy} onClick={() => void setMode(x.id, m.id)}>{m.label}<small>{m.sub}</small></button>)}</div>
          </div>
        ))}
      </section>

      <section className="pp-card" aria-labelledby="ps-readers">
        <h3 id="ps-readers" className="h5">Who reads the photos</h3>
        {s.pairLabel ? <div className="pp-say is-ok"><i className="bi bi-check-circle-fill" aria-hidden="true"></i><div><strong>{s.pairLabel}</strong><div>They passed your paper test. Two readers from two companies must read the same number before a line turns green.</div></div></div>
          : <div className="pp-say is-info"><i className="bi bi-info-circle-fill" aria-hidden="true"></i><div><strong>Nobody yet. Photos are kept, and the form is filled in by hand beside them.</strong><div>The paper test below chooses the readers with your own papers.</div></div></div>}
        {missing.length > 0 && <div className="pp-say is-ask"><i className="bi bi-exclamation-triangle-fill" aria-hidden="true"></i><div><strong>{missing.join(" and ")} {missing.length === 1 ? "is" : "are"} not set on the server.</strong><div>Add {missing.length === 1 ? "it" : "them"} in Render, on the API service, under Environment.</div></div></div>}
        <p className="mb-1">Read today: {s.limit.used} of {s.limit.of} photos. After that, photos are kept and filled in by hand.</p>
        <p className="mb-0">Photos kept: {s.photosKept.toLocaleString("en-PH")}. Each one is kept 6 months.</p>
        {s.pair && <button type="button" className="btn btn-outline-danger mt-3" disabled={busy} onClick={() => void choosePair(null)}>Stop reading photos</button>}
      </section>

      <section className="pp-card" aria-labelledby="ps-names">
        <h3 id="ps-names" className="h5">How the rice names are written</h3>
        {names.length === 0 ? <p className="mb-0">Every written name from your Excel is answered. New names from papers wait for your yes in Voice ordering, New words.</p> : (
          <>
            <p>These come from your own Excel. A Yes lets the app know the rice by that name on papers, and by voice. <strong>{names.length} left to answer.</strong></p>
            <ul className="pp-names">{names.map((w) => (
              <li key={`${w.word}-${w.productId}`}><span>“{w.word}” is <strong>{w.product}</strong></span>
                <span className="pp-picks"><button type="button" className="btn btn-outline-success" disabled={busy} onClick={() => void answer(w, true)}>Yes</button><button type="button" className="btn btn-outline-dark" disabled={busy} onClick={() => void answer(w, false)}>No</button></span></li>
            ))}</ul>
          </>
        )}
      </section>

      <PaperTest pair={s.pair} busy={busy} onUse={(p) => void choosePair(p)} />
    </div>
  );
}
