"use client";

// The paper test (step 0): the owner's own papers grade the readers. Add a photo, fix what was read once, and for ten
// of them also type the paper by hand, so the app knows if the photo is really faster. Nothing here changes the stock.

import { useCallback, useEffect, useRef, useState } from "react";
import { askConfirm } from "../../lib/ask";
import { paperCall, wordsOf, type PaperKind } from "../../lib/paper";
import { preparePhoto, PROBLEM_WORDS } from "../../lib/paper-image";
import { peso } from "../../lib/number-format";
import { toast } from "../../lib/toast";
import { NumBox } from "./PaperLines";
import PaperPhoto from "./PaperPhoto";
import { PickPhoto } from "./PaperTake";

interface PairScore { pair: string; label: string; papers: number; green: number; wrongGreen: number; lines: number; right: number; rightPercent: number; pesosEach: number; failed: number; passes: boolean; why: string[] }
interface TestList {
  goal: { papers: number; traps: number; timed: number; rightPercent: number }; traps: { id: string; label: string }[];
  score: { papers: number; fixed: number; traps: string[]; timed: number; photoSeconds: number; typingSeconds: number; faster: boolean | null; pairs: PairScore[]; best: string | null };
  ready: { claude: boolean; gemini: boolean }; readers: { id: string; label: string }[];
  papers: { id: string; number: number; trap: string | null; fixed: boolean; photoSeconds: number | null; typingSeconds: number | null; read: number; tried: boolean; createdAt: string }[];
}
interface Line { productId: string | null; quantity: number | null; text?: string }
interface TestPaper {
  id: string; number: number; trap: string | null; photoSeconds: number | null; typingSeconds: number | null; photos: string[]; truth: { kind: PaperKind; lines: { productId: string; quantity: number }[] } | null;
  start: { kind: PaperKind; lines: Line[] }; products: { id: string; name: string; loose: boolean }[]; readers: { id: string; label: string; ok: boolean; error: string | null; seconds: number | null }[];
}
const KINDS: { id: PaperKind; label: string }[] = [{ id: "DELIVERY", label: "Delivery receipt" }, { id: "COUNT", label: "Count sheet" }, { id: "MOVE", label: "Rice sent to another store" }, { id: "RESACK", label: "Resack list" }, { id: "DAMAGE", label: "Damaged rice" }, { id: "SLIP", label: "Paper sales slip" }, { id: "NOTEBOOK", label: "Notebook page of sales" }, { id: "ORDER", label: "Order sheet" }];

export default function PaperTest({ pair, busy: outside, onUse }: { pair: string | null; busy: boolean; onUse: (pair: string) => void }) {
  const [t, setT] = useState<TestList | null>(null);
  const [open, setOpen] = useState<TestPaper | null>(null);
  const [trap, setTrap] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const load = useCallback(async () => { try { setT(await paperCall<TestList>("/test")); setProblem(null); } catch (e) { setProblem(wordsOf(e)); } }, []);
  useEffect(() => { void load(); }, [load]);

  const show = async (id: string) => { setBusy("Opening the paper…"); try { setOpen(await paperCall<TestPaper>(`/test/${id}`, { waitMs: 60_000 })); } catch (e) { setProblem(wordsOf(e)); } finally { setBusy(null); } };
  const read = async (id: string) => {
    setBusy("All four readers are reading this paper. This takes about a minute…");
    try { const r = await paperCall<{ read: number; errors: string[] }>(`/test/${id}/read`, { method: "POST", waitMs: 180_000 }); if (r.errors.length) setProblem(r.errors.join(" ")); await load(); await show(id); }
    catch (e) { setProblem(wordsOf(e)); } finally { setBusy(null); }
  };
  const add = async (file: File) => {
    setProblem(null); setBusy("Checking the photo…");
    try {
      const p = await preparePhoto(file);
      if (p.look.problem && !(await askConfirm(`${PROBLEM_WORDS[p.look.problem].title} Use this photo anyway?`, { ok: "Use it", cancel: "Take it again" }))) { setBusy(null); return; }
      setBusy("Sending the photo…");
      const made = await paperCall<{ id: string }>("/test", { method: "POST", body: { image: p.image, small: p.small, hash: p.hash, ...(trap ? { trap } : {}) }, waitMs: 90_000 });
      setTrap(""); await read(made.id);
    } catch (e) { setProblem(wordsOf(e)); setBusy(null); }
  };

  if (!t) return problem ? <div className="alert alert-danger" role="alert">{problem}</div> : <p role="status">Loading the paper test…</p>;
  if (open) return <TestEditor key={open.id} paper={open} traps={t.traps} onRead={() => void read(open.id)} busy={busy} problem={problem} onBack={() => { setOpen(null); setProblem(null); void load(); }} />;
  const s = t.score, left = t.traps.filter((x) => !s.traps.includes(x.id));
  return (
    <section className="pp-card" aria-labelledby="pt-title">
      <h3 id="pt-title" className="h5">Paper test</h3>
      <p>Take photos of {t.goal.papers} papers from your stores, {t.goal.traps} of them hard ones. Fix each one once. The app then shows which two readers are safe to use, and what they cost. Nothing here changes your stock.</p>
      <dl className="pp-goals">
        {([["Papers fixed", s.fixed, t.goal.papers], ["Hard papers", s.traps.length, t.goal.traps], ["Timed both ways", s.timed, t.goal.timed]] as const).map(([name, n, of]) => (
          <div key={name}><dt>{name}</dt><dd>{n} of {of}</dd><div className="progress" aria-hidden="true"><div className="progress-bar" style={{ width: `${Math.min(100, (n / of) * 100)}%` }}></div></div></div>
        ))}
      </dl>
      {s.faster !== null && <p>{s.faster ? "The photo is faster" : "The photo is not faster"}: {Math.round(s.photoSeconds / s.timed)} seconds a paper by photo, {Math.round(s.typingSeconds / s.timed)} by typing.</p>}
      {left.length > 0 && <p>Hard papers still needed: {left.map((x) => x.label.toLowerCase()).join(", ")}.</p>}
      {problem && <div className="alert alert-warning" role="alert">{problem}</div>}
      {busy ? <p role="status"><i className="bi bi-arrow-repeat pp-spin me-2" aria-hidden="true"></i>{busy}</p> : (
        <div className="pp-test-add">
          <label className="pp-num-field">Is this one of the hard papers?<select className="form-select form-select-lg" value={trap} onChange={(e) => setTrap(e.target.value)}><option value="">No, an ordinary paper</option>{t.traps.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select></label>
          <div className="pp-picks">
            <PickPhoto camera className="btn btn-success btn-lg" onFile={(f) => void add(f)}><i className="bi bi-camera-fill me-2" aria-hidden="true"></i>Add a test paper</PickPhoto>
            <PickPhoto camera={false} className="btn btn-outline-dark btn-lg" onFile={(f) => void add(f)}><i className="bi bi-image me-2" aria-hidden="true"></i>Choose a picture</PickPhoto>
          </div>
        </div>
      )}
      {t.papers.length > 0 && (
        <ul className="pp-tests">{t.papers.map((p) => (
          <li key={p.id}><button type="button" disabled={!!busy} onClick={() => void show(p.id)}><strong>Paper {p.number}</strong>{p.trap && <span className="pp-tag">{t.traps.find((x) => x.id === p.trap)?.label ?? "Hard paper"}</span>}<span className={`pp-tag ${p.fixed ? "is-ok" : "is-ask"}`}>{p.fixed ? "Fixed" : p.tried ? "Fix it" : "Not read yet"}</span>{p.photoSeconds && p.typingSeconds ? <span className="pp-tag">Timed</span> : null}</button></li>
        ))}</ul>
      )}
      {s.fixed > 0 && (
        <div className="table-responsive"><table className="table pp-table pp-pairs"><thead><tr><th scope="col">Readers</th><th scope="col">Wrong green lines</th><th scope="col">Right by itself</th><th scope="col">Each paper</th><th scope="col">Result</th></tr></thead>
          <tbody>{s.pairs.map((p) => (
            <tr key={p.pair}><td>{p.label}{p.pair === pair && <span className="pp-tag is-ok ms-2">In use</span>}{!p.passes && <small className="d-block">{p.why.join(". ")}.</small>}</td><td data-label="Wrong green lines">{p.wrongGreen}</td><td data-label="Right by itself">{p.rightPercent}%</td><td data-label="Each paper">about {peso(Math.round(p.pesosEach * 100))}</td>
              <td data-label="Result">{p.passes ? p.pair === pair ? "Passed" : <button type="button" className={`btn ${p.pair === s.best ? "btn-success" : "btn-outline-dark"}`} disabled={outside} onClick={() => onUse(p.pair)}>Use {p.pair === s.best ? "this pair (cheapest)" : "this pair"}</button> : "Not yet"}</td></tr>
          ))}</tbody></table></div>
      )}
    </section>
  );
}

/** Fix what was read (timed), or type the same paper from nothing (timed too, to compare). */
function TestEditor({ paper, traps, busy, problem, onRead, onBack }: { paper: TestPaper; traps: { id: string; label: string }[]; busy: string | null; problem: string | null; onRead: () => void; onBack: () => void }) {
  const [mode, setMode] = useState<"look" | "fix" | "type">("look");
  const [kind, setKind] = useState<PaperKind>(paper.truth?.kind ?? paper.start.kind);
  const [lines, setLines] = useState<Line[]>(paper.truth?.lines ?? paper.start.lines);
  const [trap, setTrap] = useState(paper.trap ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const from = useRef(0);
  const read = paper.readers.filter((r) => r.ok).length, slowest = Math.max(0, ...paper.readers.map((r) => r.seconds ?? 0));
  const loose = (id: string | null) => paper.products.find((p) => p.id === id)?.loose ?? false;
  const begin = (m: "fix" | "type") => {
    setMode(m); from.current = Date.now(); setError(null);
    setLines(m === "type" ? [{ productId: null, quantity: null }] : paper.truth?.lines ?? (paper.start.lines.length ? paper.start.lines : [{ productId: null, quantity: null }]));
  };
  const save = async () => {
    const secs = Math.max(1, Math.round((Date.now() - from.current) / 1000));
    setSaving(true); setError(null);
    try {
      // The photo's time counts the reading too: the person waits for it.
      const time = mode === "type" ? { typingSeconds: Math.min(3600, secs) } : paper.truth ? {} : { photoSeconds: Math.min(3600, secs + Math.round(slowest)) };
      await paperCall(`/test/${paper.id}`, { method: "PATCH", body: { truth: { kind, lines: lines.map((l) => ({ productId: l.productId, quantity: l.quantity })) }, trap: trap || null, ...time } });
      toast(mode === "type" ? `Saved. ${secs} seconds by typing.` : "Saved."); onBack();
    } catch (e) { setError(wordsOf(e)); } finally { setSaving(false); }
  };
  const drop = async () => {
    if (!(await askConfirm(`Delete test paper ${paper.number} and its photo?`, { ok: "Delete it", cancel: "Keep it", danger: true }))) return;
    try { await paperCall(`/test/${paper.id}`, { method: "DELETE" }); onBack(); } catch (e) { setError(wordsOf(e)); }
  };
  const set = (at: number, p: Partial<Line>) => setLines((x) => x.map((l, i) => (i === at ? { ...l, ...p } : l)));
  return (
    <section className="pp-card" aria-labelledby="te-title">
      <button type="button" className="btn btn-link px-0" onClick={onBack}><i className="bi bi-chevron-left me-1" aria-hidden="true"></i>Paper test</button>
      <h3 id="te-title" className="h5">Test paper {paper.number}</h3>
      <div className="pp-side">
        <PaperPhoto pages={paper.photos} focus={null} />
        <div className="pp-main">
          {((mode === "look" && error) || problem) && <div className="alert alert-warning" role="alert">{(mode === "look" && error) || problem}</div>}
          {busy ? <p role="status"><i className="bi bi-arrow-repeat pp-spin me-2" aria-hidden="true"></i>{busy}</p> : mode === "look" ? (
            <div className="pp-fields">
              <ul className="mb-0">{paper.readers.map((r) => <li key={r.id}>{r.label}: {r.ok ? `read in ${r.seconds} seconds` : r.error ?? "not read yet"}</li>)}</ul>
              {read < paper.readers.length && <button type="button" className="btn btn-outline-dark btn-lg" onClick={onRead}>Read it {read ? "again with the ones that failed" : "now"}</button>}
              <label className="pp-num-field">Hard paper<select className="form-select form-select-lg" value={trap} onChange={(e) => { setTrap(e.target.value); void paperCall(`/test/${paper.id}`, { method: "PATCH", body: { trap: e.target.value || null } }).catch((x) => setError(wordsOf(x))); }}><option value="">No, an ordinary paper</option>{traps.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select></label>
              <button type="button" className={`btn btn-lg ${paper.truth ? "btn-outline-dark" : "btn-success"}`} onClick={() => begin("fix")}>{paper.truth ? "Change the fixed copy" : paper.start.lines.length ? "Fix what was read" : "Type what is on the paper"}</button>
              {paper.truth && !paper.typingSeconds && <button type="button" className="btn btn-success btn-lg" onClick={() => begin("type")}>Type it by hand, to compare the time</button>}
              {(paper.photoSeconds || paper.typingSeconds) && <p className="mb-0">{[paper.photoSeconds ? `${paper.photoSeconds} seconds by photo` : "", paper.typingSeconds ? `${paper.typingSeconds} seconds by typing` : ""].filter(Boolean).join(", ")}.</p>}
              <button type="button" className="btn btn-outline-danger align-self-start" onClick={() => void drop()}>Delete this test paper</button>
            </div>
          ) : (
            <div className="pp-fields">
              <p className="mb-0">{mode === "type" ? "Type the whole paper from the photo, as you would today. The clock is running." : "Make every line exactly what the paper says. For a crossed-out line, remove it."}</p>
              <label className="pp-num-field">What is this paper?<select className="form-select form-select-lg" value={kind} onChange={(e) => setKind(e.target.value as PaperKind)}>{KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}</select></label>
              {lines.map((l, i) => (
                <div key={i} className="pp-test-line">
                  <label className="pp-num-field">Rice {i + 1}{l.text ? ` (“${l.text}”)` : ""}<select className={`form-select form-select-lg ${l.productId ? "" : "pp-ask"}`} value={l.productId ?? ""} onChange={(e) => set(i, { productId: e.target.value || null })}><option value="">Choose the rice</option>{paper.products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
                  <NumBox id={`te-${i}`} label={loose(l.productId) ? "Kilos" : "How many"} value={l.quantity} loose={loose(l.productId)} onChange={(quantity) => set(i, { quantity })} />
                  <button type="button" className="btn btn-outline-danger" aria-label={`Remove line ${i + 1}`} onClick={() => setLines((x) => x.filter((_, j) => j !== i))}><i className="bi bi-trash" aria-hidden="true"></i></button>
                </div>
              ))}
              <button type="button" className="btn btn-outline-dark btn-lg" onClick={() => setLines((x) => [...x, { productId: null, quantity: null }])}><i className="bi bi-plus-lg me-2" aria-hidden="true"></i>Add a line</button>
              {error && <div className="alert alert-warning mb-0" role="alert">{error}</div>}
              <div className="pp-picks"><button type="button" className="btn btn-outline-dark btn-lg" onClick={() => { setMode("look"); setError(null); }}>Cancel</button><button type="button" className="btn btn-success btn-lg flex-grow-1" disabled={saving} onClick={() => void save()}>{saving ? "Saving…" : "This is what the paper says"}</button></div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
