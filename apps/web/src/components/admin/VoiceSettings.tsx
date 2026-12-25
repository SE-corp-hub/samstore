"use client";

// Settings › Voice ordering (owner), 2026-12-19: Speak on per store, who may speak, practice mode, Learning progress
// with "Switch to Haiku", Word rules (the free reader for plain orders, 2026-12-21), new words to approve, other
// names for rice and customers, and the voice log.
// 2026-12-25: the stock screens have their own switches, practice and learning (Selling screens / Stock screens on top).
// and "Save by voice" (Off / Practice / On): what a spoken "Yes, move" does.
// The voice test (microphone, real orders, test list) stays below this, in VoiceTest.

import { useCallback, useEffect, useMemo, useState } from "react";
import { API_URL } from "../../config";
import { adminHeaders } from "../../lib/admin";
import { toast } from "../../lib/toast";

interface Command { word: string; means: string }
type Group = "pos" | "stock";
interface Settings { who: "owner" | "inventory" | "managers" | "all"; practice: boolean; save?: "off" | "practice" | "on"; commands?: Command[]; mode: Mode; switchedAt: string | null; on: Record<string, boolean>; places: { id: string; name: string; code: string | null; type: string }[] }
type Mode = "learning" | "haiku" | "rules";
interface Goal { id: string; label: string; done: boolean; now: string; goal: string }
interface WordRules { read: number; of: number; streak: number; goals: Goal[]; ready: boolean; slipping: boolean }
interface Progress { mode: Mode; goals: Goal[]; ready: boolean; slipping: boolean; haikuMatch: number | null; sonnetMatch: number | null; steps: number; days: number; wordRules?: WordRules }
interface Word { id: string; kind: "product" | "customer"; word: string; target: string; count: number; lastSaid: string | null }
interface Named { id: string; name: string; words: string[] }
interface LogRow { id: string; at: string; who: string; store: string; screen: string; heard: string | null; error: string | null; intent: string | null; rows: number; outcome: string | null; practice: boolean }

async function call<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const res = await fetch(`${API_URL}/admin/voice/${path}`, {
    method: init?.method ?? "GET",
    headers: { ...(init?.body !== undefined ? { "Content-Type": "application/json" } : {}), ...adminHeaders() },
    ...(init?.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.message ?? body?.errors?.[0] ?? "Did not work. Try again.");
  return body as T;
}

function Switch({ id, on, label, sub, onChange, busy }: { id: string; on: boolean; label: string; sub?: string; onChange: (v: boolean) => void; busy?: boolean }) {
  return (
    <div className="vk-switch">
      <span className="vk-switch-hit">
        <button id={id} type="button" role="switch" className="vk-toggle" aria-checked={on} aria-labelledby={`${id}-l`} disabled={busy} onClick={() => onChange(!on)}></button>
      </span>
      <label id={`${id}-l`} htmlFor={id}><span><b>{label}</b>{sub && <><br /><span className="vk-note">{sub}</span></>}</span></label>
    </div>
  );
}

type Who = { id: Settings["who"]; label: string; sub: string };
/** The words of each group of screens. They have their own switches since 2026-12-25, so stock can start at one store alone. */
const GROUPS: Record<Group, { tab: string; title: string; note: string; who: Who[]; practice: string; learning: string; cost: string }> = {
  pos: {
    tab: "Selling screens", title: "Speak on POS", note: "Starts off. Turn it on store by store (the plan: Bogs and Lucy first). The Speak button then shows on POS, Pre-order and Products there.",
    who: [
      { id: "owner", label: "Owner only", sub: "Start here (the plan's first weeks)." },
      { id: "managers", label: "Owner and managers", sub: "Managers and store heads, at their own store." },
      { id: "all", label: "Everyone who sells", sub: "Every counter login at its own store." },
    ],
    practice: "Cards show, but nothing goes in the cart. Good for the first week.", learning: "every order", cost: "About ₱115 to ₱155 a month at 100 orders a day.",
  },
  stock: {
    tab: "Stock screens", title: "Speak on stock screens", note: "Turn it on place by place. Speak then shows on Stock in, Move stock, Resack, Count, Write-off and Inventory there. It fills the form; “Save by voice” below decides what a spoken yes does. Signatures are always by finger.",
    who: [
      { id: "owner", label: "Owner only", sub: "Try it yourself first." },
      { id: "inventory", label: "Owner and Inventory managers", sub: "The stock-only logins." },
      { id: "managers", label: "Owner, Inventory managers and managers", sub: "Managers and store heads too, at their own store." },
      { id: "all", label: "Everyone at the store", sub: "Every counter login at its own store." },
    ],
    practice: "Shows what it heard, but the form is not filled. Good for the first days.", learning: "every stock sentence", cost: "Haiku costs a small part of what Sonnet does.",
  },
};
const SAVES: { id: NonNullable<Settings["save"]>; label: string; sub: string }[] = [
  { id: "off", label: "Off", sub: "Voice only fills the form." },
  { id: "practice", label: "Practice", sub: "Reads back and listens for the yes, but a move is not saved. Start here, for about a week." },
  { id: "on", label: "On", sub: "A spoken “Yes, move” moves the stock." },
];
/** The word rules box, per group. */
const RULES: Record<Group, { on: string; off: string; what: string }> = {
  pos: { on: "On. Plain orders like “kay Ester, dalawang sako Alsa” are read by the app itself, at no Claude cost. Anything else still goes to Haiku.", off: "The app can read plain orders by itself, at no Claude cost. It already reads every order quietly, so you can see how it does before you turn it on.", what: "spoken orders" },
  stock: { on: "On. Plain lines like “Alsa walo” or “dumating sampung sako Planters” are read by the app itself, at no Claude cost. Anything else still goes to Haiku.", off: "On Count and Stock in the app can read plain lines like “Alsa walo” by itself, at no Claude cost. It already reads them quietly, so you can see how it does before you turn it on.", what: "spoken stock lines" },
};
/** What an own command word may mean (the server keeps the same list). */
const MEANS: { id: string; label: string }[] = [
  { id: "cost", label: "Cost (puhunan)" }, { id: "price", label: "Selling price" }, { id: "stock_in", label: "Rice arrived (Stock in)" },
  { id: "count", label: "Count" }, { id: "move", label: "Move stock" }, { id: "more", label: "Add more" }, { id: "remove", label: "Remove" },
  { id: "stock", label: "How many left" },
];
const SCREEN: Record<string, string> = { pos: "POS", preorder: "Pre-order", products: "Products", inventory: "Stock" };
const OUTCOME: Record<string, string> = { ok: "OK as shown", changed: "OK after a fix", cancel: "Cancelled" };

/** One group's switches: where, who, practice, and how the learning goes. */
function GroupSettings({ group }: { group: Group }) {
  const [s, setS] = useState<Settings | null>(null);
  const [p, setP] = useState<Progress | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [confirmSwitch, setConfirmSwitch] = useState(false);
  const [confirmRules, setConfirmRules] = useState(false);
  const G = GROUPS[group];
  useEffect(() => {
    let live = true;
    void Promise.all([call<Settings>(`settings?group=${group}`), call<Progress>(`progress?group=${group}`)])
      .then(([a, b]) => { if (live) { setS(a); setP(b); } })
      .catch((e) => { if (live) setProblem(e instanceof Error ? e.message : "Could not load voice ordering."); });
    return () => { live = false; };
  }, [group]);
  const save = async (patch: Partial<Pick<Settings, "who" | "practice" | "on" | "save">>) => {
    if (!s) return;
    setBusy(true);
    try { setS(await call<Settings>("settings", { method: "PATCH", body: { ...patch, group } })); toast("Saved"); }
    catch (e) { toast(e instanceof Error ? e.message : "Not saved", "danger"); }
    finally { setBusy(false); }
  };
  const switchTo = async (to: Mode) => {
    setBusy(true);
    const from = p?.mode;
    try { setP(await call<Progress>("mode", { method: "POST", body: { to, group } })); setS((x) => (x ? { ...x, mode: to } : x)); toast(to === "rules" ? "Word rules are on" : to === "haiku" ? (from === "rules" ? "Word rules are off (back to Haiku)" : "Switched to Haiku") : "Back to Sonnet (learning)"); }
    catch (e) { toast(e instanceof Error ? e.message : "Not switched", "danger"); }
    finally { setBusy(false); setConfirmSwitch(false); setConfirmRules(false); }
  };
  if (problem) return <div className="alert alert-danger" role="alert">{problem}</div>;
  if (!s || !p) return <p className="text-muted" role="status">Loading…</p>;
  const places = group === "stock" ? s.places : s.places.filter((x) => x.type !== "WAREHOUSE");
  return (
    <>
      <section className="vk-box" aria-labelledby="vs-on">
        <h2 id="vs-on">{G.title}</h2>
        <p className="vk-note">{G.note}</p>
        {places.map((x) => <Switch key={x.id} id={`vs-on-${x.id}`} on={!!s.on[x.id]} busy={busy} label={x.name} sub={s.on[x.id] ? "Speak shows here" : "Off"} onChange={(v) => void save({ on: { [x.id]: v } })} />)}
      </section>

      <section className="vk-box" aria-labelledby="vs-who">
        <h2 id="vs-who">Who may tap Speak</h2>
        <div className="vk-opts" role="radiogroup" aria-labelledby="vs-who">
          {G.who.map((w) => <button key={w.id} type="button" role="radio" className="vk-opt" aria-checked={s.who === w.id} aria-pressed={s.who === w.id} disabled={busy} onClick={() => void save({ who: w.id })}>{w.label}<small>{w.sub}</small></button>)}
        </div>
        <Switch id="vs-practice" on={s.practice} busy={busy} label="Practice mode" sub={G.practice} onChange={(v) => void save({ practice: v })} />
      </section>

      {group === "stock" && (
        <section className="vk-box" aria-labelledby="vs-save">
          <h2 id="vs-save">Save by voice</h2>
          <p className="vk-note">When a form is complete, the app reads it back and listens for “Yes, move” or “Oo, ilipat”. Only those exact words count, and a move saved this way is marked “by voice”.</p>
          <div className="vk-opts" role="radiogroup" aria-labelledby="vs-save">
            {SAVES.map((w) => <button key={w.id} type="button" role="radio" className="vk-opt" aria-checked={(s.save ?? "practice") === w.id} aria-pressed={(s.save ?? "practice") === w.id} disabled={busy} onClick={() => void save({ save: w.id })}>{w.label}<small>{w.sub}</small></button>)}
          </div>
          <p className="vk-note mb-0">Stock in, Count, Resack and Write-off still need the signature and the last tap: there the yes only takes you to the signature.</p>
        </section>
      )}

      <section className="vk-box" aria-labelledby="vs-learn">
        <h2 id="vs-learn">Learning progress</h2>
        <p className="vk-note">{p.mode === "learning"
          ? `Now learning: Sonnet reads ${G.learning}; Haiku answers the same words quietly. Switch when every goal has a tick.`
          : p.mode === "rules"
            ? "Now on word rules and Haiku. The app reads plain orders by itself; Haiku reads the rest."
            : "Now on Haiku (cheaper). Sonnet reads only when Haiku's answer fails the app's checks."}</p>
        {p.slipping && <div className="vk-row vk-no"><span className="vk-ok" aria-hidden="true">!</span><div className="vk-name"><b>Haiku is slipping</b><small>Under 92% three days in a row.</small></div><button type="button" className="vk-btn" disabled={busy} onClick={() => void switchTo("learning")}>Go back to Sonnet</button></div>}
        <table className="vk-table vk-stack">
          <thead><tr><th>Goal</th><th>Now</th><th>Ready when</th></tr></thead>
          <tbody>
            {p.goals.map((g) => (
              <tr key={g.id}>
                <td data-label="Goal"><span aria-hidden="true">{g.done ? "✓ " : "○ "}</span><b>{g.label}</b><span className="visually-hidden">{g.done ? " (done)" : " (not yet)"}</span></td>
                <td data-label="Now">{g.now}</td>
                <td data-label="Ready when">{g.goal}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {p.mode === "learning" && (p.ready
          ? (confirmSwitch
            ? <div className="vk-row"><div className="vk-name"><b>Switch to Haiku?</b><small>{G.cost} You can go back to Sonnet any time.</small></div><button type="button" className="vk-btn" onClick={() => setConfirmSwitch(false)}>Cancel</button><button type="button" className="vk-btn vk-main" disabled={busy} onClick={() => void switchTo("haiku")}>Switch to Haiku</button></div>
            : <button type="button" className="vk-btn vk-main align-self-start" onClick={() => setConfirmSwitch(true)}>Ready to switch: Switch to Haiku</button>)
          : <p className="vk-note mb-0">Not ready to switch yet.</p>)}
        {p.mode === "haiku" && !p.slipping && <button type="button" className="vk-btn align-self-start" disabled={busy} onClick={() => void switchTo("learning")}>Go back to Sonnet</button>}
      </section>

      {p.wordRules && (
        <section className="vk-box" aria-labelledby="vs-rules">
          <h2 id="vs-rules">Word rules</h2>
          <p className="vk-note">{p.mode === "rules" ? RULES[group].on : RULES[group].off}</p>
          {p.wordRules.slipping && <div className="vk-row vk-no"><span className="vk-ok" aria-hidden="true">!</span><div className="vk-name"><b>Word rules are slipping</b><small>Two or more misses in the last 7 days.</small></div><button type="button" className="vk-btn" disabled={busy} onClick={() => void switchTo("haiku")}>Go back to Haiku</button></div>}
          <table className="vk-table vk-stack">
            <thead><tr><th>Goal</th><th>Now</th><th>Ready when</th></tr></thead>
            <tbody>
              {p.wordRules.goals.map((g) => (
                <tr key={g.id}>
                  <td data-label="Goal"><span aria-hidden="true">{g.done ? "✓ " : "○ "}</span><b>{g.label}</b><span className="visually-hidden">{g.done ? " (done)" : " (not yet)"}</span></td>
                  <td data-label="Now">{g.now}</td>
                  <td data-label="Ready when">{g.goal}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="vk-note mb-0">{p.wordRules.of ? `In the last 14 days the word rules could read ${p.wordRules.read} of ${p.wordRules.of} ${RULES[group].what}.` : `No ${RULES[group].what} in the last 14 days yet.`}</p>
          {p.mode !== "rules" && (p.wordRules.ready
            ? (confirmRules
              ? <div className="vk-row"><div className="vk-name"><b>Turn on word rules?</b><small>Plain lines will cost nothing to read. You can go back to Haiku any time.</small></div><button type="button" className="vk-btn" onClick={() => setConfirmRules(false)}>Cancel</button><button type="button" className="vk-btn vk-main" disabled={busy} onClick={() => void switchTo("rules")}>Turn on word rules</button></div>
              : <button type="button" className="vk-btn vk-main align-self-start" onClick={() => setConfirmRules(true)}>Ready: Turn on word rules</button>)
            : <p className="vk-note mb-0">Not ready to turn on yet.</p>)}
          {p.mode === "rules" && !p.wordRules.slipping && <button type="button" className="vk-btn align-self-start" disabled={busy} onClick={() => void switchTo("haiku")}>Go back to Haiku</button>}
        </section>
      )}
    </>
  );
}

export default function VoiceSettings() {
  const [group, setGroup] = useState<Group>("pos");
  const [s, setS] = useState<Settings | null>(null);
  const [words, setWords] = useState<Word[]>([]);
  const [named, setNamed] = useState<{ products: Named[]; customers: Named[] } | null>(null);
  const [log, setLog] = useState<LogRow[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [nameKind, setNameKind] = useState<"products" | "customers">("products");
  const [nameQ, setNameQ] = useState("");
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [newWord, setNewWord] = useState("");
  const [newMeans, setNewMeans] = useState("cost");

  const load = useCallback(async () => {
    try {
      const [a, c] = await Promise.all([call<Settings>("settings"), call<{ words: Word[] }>("words")]);
      setS(a); setWords(c.words);
    } catch (e) { setProblem(e instanceof Error ? e.message : "Could not load voice ordering."); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const saveCommands = async (list: Command[], done: string) => {
    setBusy(true);
    try {
      const r = await call<{ commands: Command[] }>("commands", { method: "PUT", body: { commands: list } });
      setS((x) => (x ? { ...x, commands: r.commands } : x));
      if (r.commands.length < list.length) toast("Use letters and numbers only, 2 to 30 letters, and no word twice.", "danger"); else { toast(done); setNewWord(""); }
    } catch (e) { toast(e instanceof Error ? e.message : "Not saved", "danger"); }
    finally { setBusy(false); }
  };
  const decide = async (w: Word, yes: boolean) => {
    try { setWords((await call<{ words: Word[] }>(`words/${encodeURIComponent(w.id)}`, { method: "POST", body: { yes } })).words); toast(yes ? `“${w.word}” = ${w.target}` : "Not saved"); if (named) setNamed(null); }
    catch (e) { toast(e instanceof Error ? e.message : "Did not work", "danger"); }
  };
  const openNames = async () => {
    try { setNamed(await call<{ products: Named[]; customers: Named[] }>("also-called")); }
    catch (e) { toast(e instanceof Error ? e.message : "Could not load", "danger"); }
  };
  const saveNames = async (kind: "product" | "customer", id: string, text: string) => {
    try {
      const r = await call<{ words: string[] }>(`also-called/${kind}/${encodeURIComponent(id)}`, { method: "PUT", body: { words: text.split(",").map((w) => w.trim()).filter(Boolean) } });
      setNamed((n) => (n ? { ...n, [kind === "product" ? "products" : "customers"]: n[kind === "product" ? "products" : "customers"].map((x) => (x.id === id ? { ...x, words: r.words } : x)) } : n));
      setEditing(null); toast("Saved");
    } catch (e) { toast(e instanceof Error ? e.message : "Not saved", "danger"); }
  };
  const openLog = async () => {
    try { setLog((await call<{ steps: LogRow[] }>("log?limit=60")).steps); }
    catch (e) { toast(e instanceof Error ? e.message : "Could not load", "danger"); }
  };
  const shown = useMemo(() => {
    const list = named ? named[nameKind] : [];
    const q = nameQ.trim().toLowerCase();
    return (q ? list.filter((x) => x.name.toLowerCase().includes(q) || x.words.some((w) => w.toLowerCase().includes(q))) : list).slice(0, 40);
  }, [named, nameKind, nameQ]);

  if (problem) return <div className="alert alert-danger" role="alert">{problem}</div>;
  if (!s) return <p className="text-muted" role="status">Loading voice ordering…</p>;

  return (
    <div className="vk voice-settings d-flex flex-column gap-3 mb-3">
      <div className="vk-seg" role="group" aria-label="Which screens">
        {(["pos", "stock"] as const).map((g) => <button key={g} type="button" className="vk-opt" aria-pressed={group === g} onClick={() => setGroup(g)}>{GROUPS[g].tab}</button>)}
      </div>
      <GroupSettings key={group} group={group} />

      <h2 className="h5 mb-0">For every screen</h2>
      <section className="vk-box" aria-labelledby="vs-words">
        <h2 id="vs-words">New words{words.length ? ` (${words.length})` : ""}</h2>
        <p className="vk-note">Words sellers used for the rice or customer they picked on the card. Yes saves the word, so next time it needs no pick.</p>
        {words.length === 0 && <p className="vk-note mb-0">None waiting.</p>}
        {words.map((w) => (
          <div key={w.id} className="vk-row vk-plain">
            <div className="vk-name"><b>“{w.word}” = {w.target}</b><small>{w.kind === "product" ? "Rice" : "Customer"} · said {w.count} {w.count === 1 ? "time" : "times"}{w.lastSaid ? ` · “${w.lastSaid}”` : ""}</small></div>
            <button type="button" className="vk-btn" onClick={() => void decide(w, false)}>No</button>
            <button type="button" className="vk-btn vk-go" onClick={() => void decide(w, true)}>Yes</button>
          </div>
        ))}
      </section>

      <section className="vk-box" aria-labelledby="vs-names">
        <h2 id="vs-names">Other names (Also called)</h2>
        <p className="vk-note">What sellers call a rice or a customer, for example Dino for Riz Dinorado. Separate names with commas.</p>
        {!named ? <button type="button" className="vk-btn align-self-start" onClick={() => void openNames()}>Show the names</button> : (
          <>
            <div className="vk-seg" role="group" aria-label="Rice or customers">
              <button type="button" className="vk-opt" aria-pressed={nameKind === "products"} onClick={() => setNameKind("products")}>Rice</button>
              <button type="button" className="vk-opt" aria-pressed={nameKind === "customers"} onClick={() => setNameKind("customers")}>Customers</button>
            </div>
            <div className="vk-field"><label htmlFor="vs-q">Search</label><input id="vs-q" className="vk-input" value={nameQ} onChange={(e) => setNameQ(e.target.value)} /></div>
            {shown.map((x) => (
              <div key={x.id} className="vk-row vk-plain">
                <div className="vk-name"><b>{x.name}</b><small>{x.words.length ? x.words.join(", ") : "No other names"}</small></div>
                {editing?.id === x.id ? (
                  <div className="vk-grid2" style={{ flex: "1 0 100%" }}>
                    <div className="vk-field"><label htmlFor={`vs-n-${x.id}`}>Also called</label><input id={`vs-n-${x.id}`} className="vk-input" value={editing.text} onChange={(e) => setEditing({ id: x.id, text: e.target.value })} /></div>
                    <div className="d-flex gap-2 align-items-end">
                      <button type="button" className="vk-btn" onClick={() => setEditing(null)}>Cancel</button>
                      <button type="button" className="vk-btn vk-main" onClick={() => void saveNames(nameKind === "products" ? "product" : "customer", x.id, editing.text)}>Save</button>
                    </div>
                  </div>
                ) : <button type="button" className="vk-btn" onClick={() => setEditing({ id: x.id, text: x.words.join(", ") })}>Change</button>}
              </div>
            ))}
          </>
        )}
      </section>

      <section className="vk-box" aria-labelledby="vs-cmd">
        <h2 id="vs-cmd">Your own command words</h2>
        <p className="vk-note">A word your store uses for an action, for example “kapital” for cost. The app then understands “kapital ng Alsa 1100”.</p>
        {(s.commands ?? []).length === 0 && <p className="vk-note mb-0">None yet. The usual words (presyo, puhunan, dumating, bilang, ilipat) already work.</p>}
        {(s.commands ?? []).map((c) => (
          <div key={c.word} className="vk-row vk-plain">
            <div className="vk-name"><b>“{c.word}”</b><small>means: {MEANS.find((m) => m.id === c.means)?.label ?? c.means}</small></div>
            <button type="button" className="vk-btn" disabled={busy} aria-label={`Remove the word ${c.word}`} onClick={() => void saveCommands((s.commands ?? []).filter((x) => x.word !== c.word), "Removed")}>Remove</button>
          </div>
        ))}
        <div className="vk-grid2">
          <div className="vk-field"><label htmlFor="vs-cmd-w">Word</label><input id="vs-cmd-w" className="vk-input" maxLength={30} value={newWord} onChange={(e) => setNewWord(e.target.value)} /></div>
          <div className="vk-field"><label htmlFor="vs-cmd-m">Means</label>
            <select id="vs-cmd-m" className="vk-input" value={newMeans} onChange={(e) => setNewMeans(e.target.value)}>{MEANS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select>
          </div>
        </div>
        <button type="button" className="vk-btn vk-go align-self-start" disabled={busy || newWord.trim().length < 2} onClick={() => void saveCommands([...(s.commands ?? []), { word: newWord.trim(), means: newMeans }], "Saved")}>Add the word</button>
      </section>

      <section className="vk-box" aria-labelledby="vs-log">
        <h2 id="vs-log">Voice log</h2>
        <p className="vk-note">Who spoke, where, the words heard and what was kept. Words only, never the recording; kept 30 days.</p>
        {!log ? <button type="button" className="vk-btn align-self-start" onClick={() => void openLog()}>Show the voice log</button> : log.length === 0 ? <p className="vk-note mb-0">Nothing yet.</p> : (
          <table className="vk-table vk-stack">
            <thead><tr><th>When</th><th>Who · where</th><th>Heard</th><th>Result</th></tr></thead>
            <tbody>
              {log.map((r) => (
                <tr key={r.id}>
                  <td data-label="When" className="text-nowrap">{new Date(r.at).toLocaleString("en-PH", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</td>
                  <td data-label="Who">{r.who} · {r.store} · {SCREEN[r.screen] ?? r.screen}</td>
                  <td data-label="Heard">{r.heard ? `“${r.heard}”` : "—"}</td>
                  <td data-label="Result">{r.error ?? (r.outcome ? OUTCOME[r.outcome] ?? r.outcome : "Card shown")}{r.practice ? " (practice)" : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
