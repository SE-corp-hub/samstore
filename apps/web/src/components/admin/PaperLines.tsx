"use client";

// The lines of a paper beside its photo. A line is green only with its three proofs; every other line waits for the
// person. A number in doubt is an empty box with that row of the photo above it: the app never suggests a number,
// because a suggested number is too easy to accept.

import { useState } from "react";
import { GOT_WORD, isSale, newRice, noCredit, PAY_WORD, rowFits, unitOf, WHY_WORDS, type KeptLine, type LineView, type PaperCheck, type PaperForm, type PaperKind, type PaperSetup, type Progress, type SaleForm, type SalePay } from "../../lib/paper";
import { peso } from "../../lib/number-format";
import { NewItemForm } from "./BentaPanel";

/** The paper's own words are only shown where they are not the app's name already. */
const plain = (t: string) => t.toLowerCase().replace(/[^a-z0-9]/g, "");
const n3 = (v: number) => v.toLocaleString("en-PH", { maximumFractionDigits: 3 });
const typed = (t: string, loose: boolean): string => { const x = t.replace(/[^\d.]/g, "").replace(/(\..*)\./g, "$1"); return (loose ? x : x.replace(/\..*$/, "")).slice(0, 9); };
const toNum = (t: string): number | null => (t.trim() === "" || !Number.isFinite(Number(t)) ? null : Number(t));

/** A number box with big − and +. Keeps what is typed until it is a number. */
export function NumBox({ id, label, value, loose, onChange, stepper = false, placeholder, disabled, ask = false }: { id: string; label: string; value: number | null; loose: boolean; onChange: (n: number | null) => void; stepper?: boolean; placeholder?: string; disabled?: boolean; /** Still waits for the person. */ ask?: boolean }) {
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? (value === null ? "" : String(value));
  return (
    <div className="pp-num-field">
      <label htmlFor={id}>{label}</label>
      <div className="pp-num-row">
        {stepper && <button type="button" className="btn btn-outline-dark" aria-label={`${label}: one less`} disabled={disabled || !value} onClick={() => { setText(null); onChange(Math.max(0, (value ?? 0) - 1)); }}>−</button>}
        <input id={id} className={`form-control form-control-lg ${ask ? "pp-ask" : ""}`} inputMode={loose ? "decimal" : "numeric"} autoComplete="off" placeholder={placeholder} value={shown} disabled={disabled}
          onChange={(e) => { const t = typed(e.target.value, loose); setText(t); onChange(toNum(t)); }} onBlur={() => setText(null)} onFocus={(e) => e.target.select()} />
        {stepper && <button type="button" className="btn btn-outline-dark" aria-label={`${label}: one more`} disabled={disabled} onClick={() => { setText(null); onChange((value ?? 0) + 1); }}>+</button>}
      </div>
    </div>
  );
}

export function PesoBox({ id, label, value, onChange }: { id: string; label: string; value: number | null; onChange: (minor: number | null) => void }) {
  const [text, setText] = useState<string | null>(null);
  return (
    <div className="pp-num-field">
      <label htmlFor={id}>{label}</label>
      <input id={id} className="form-control form-control-lg" inputMode="decimal" autoComplete="off" value={text ?? (value === null ? "" : value % 100 ? (value / 100).toFixed(2) : String(value / 100))}
        onChange={(e) => { const t = typed(e.target.value, true); setText(t); const x = toNum(t); onChange(x === null ? null : Math.round(x * 100)); }} onBlur={() => setText(null)} onFocus={(e) => e.target.select()} />
    </div>
  );
}

interface LineProps {
  view: LineView; of: number; kind: PaperKind; setup: PaperSetup; form: PaperForm; practice: boolean; strip: string | null; looking: boolean;
  /** Its row is marked on the photo. */
  focused: boolean;
  /** The one line in doubt that is open now; the others wait as short rows, so there is one question at a time. */
  current: boolean;
  onFocus: () => void; onOpen: () => void; onChange: (patch: Partial<KeptLine>) => void; onRemove: () => void; onNewSale: () => void;
  /** The paper's store, and what to do with a rice that was just added to the app for this line. */
  locationId: string; onNewRice: (productId: string) => Promise<void>;
}

export function LineCard({ view, of, kind, setup, form, practice, strip, looking, focused, current, onFocus, onOpen, onChange, onRemove, onNewSale, locationId, onNewRice }: LineProps) {
  const { line, kept, state, at } = view;
  const [wide, setWide] = useState(!view.line && !view.kept.productId); // a line the person adds stays open while they type
  const [allRice, setAllRice] = useState(false);
  const [adding, setAdding] = useState(false); // a rice the app does not have yet
  const p = setup.products.find((x) => x.id === kept.productId);
  const loose = !!p?.loose, unit = unitOf(p);
  const two = kind === "DELIVERY"; // the paper's number and what really came are both kept
  const id = `pl-${at}`;
  const fits = rowFits(line, kept);
  // Practice: the app read it right, and the person only says so.
  const tap = state === "open" && line?.state === "green";
  const open = wide || (state === "open" && current && !tap);
  // The person's typing is only checked once the number is in, so the box never says "wrong" while they type.
  // Only the amount is written: the price of one follows the number they type, so a wrong number shows as an odd price.
  const setPaper = (paper: number | null) => onChange({ paper, got: !two || kept.got === kept.paper || kept.got === null ? paper : kept.got, ok: false, ...(line && !line.priceRead && line.amountMinor && paper ? { priceMinor: Math.round(line.amountMinor / paper) } : {}) });
  const money = line && line.priceRead && typeof line.priceMinor === "number" && line.priceMinor > 0;
  const mark = state === "out" ? { icon: "bi-dash-circle", word: "Left out" } : state === "open" ? { icon: "bi-pencil-square", word: line ? "Check this" : "Fill this in" } : line?.state === "green" && !kept.ok ? { icon: "bi-check-circle-fill", word: "Read right" } : { icon: "bi-check-circle-fill", word: line ? "You checked it" : "You added it" };
  const why = (line?.why ?? []).filter((w) => !(w === "COUNT" && (line?.why.length ?? 0) > 1));
  const whyWords = kept.ok ? [] : why.map((w) => (w === "CONVERT" && line?.shown ? `Changed to the app's sacks: ${line.shown}. Check it.` : WHY_WORDS[w]));
  const options = [...new Set([...(line?.productId ? [line.productId] : []), ...(line?.options ?? [])])].slice(0, 4);
  const pickRice = !kept.productId || allRice || (state === "open" && why.some((w) => w === "NAME" || w === "NAME_OTHER" || w === "SIZE"));
  // The price was read and fits: one box less to look at. "Change" still shows it.
  const priceBox = isSale(kind) || (two && setup.owner && setup.cost && (wide || !line || kept.priceMinor === null || why.some((w) => w === "PRICE_FAR" || w === "NO_COST" || w === "LINE_SUM")));
  // New rice comes in with a delivery, or is found by a count. The stock-only login sees no prices, so others add it.
  const canAdd = kind === "DELIVERY" || kind === "COUNT";
  const addRice = canAdd && setup.money ? <button type="button" className="btn btn-lg btn-outline-dark" onClick={() => setAdding(true)}><i className="bi bi-plus-lg me-1" aria-hidden="true"></i>Add a new item</button> : null;
  const right = () => { onChange({ ok: true }); setWide(false); setAllRice(false); };

  if (!open) return (
    <li id={`line-${at}`} tabIndex={-1} className={`pp-line is-short is-${tap ? "tap" : state} ${focused ? "is-focus" : ""}`} onClick={state === "open" && !tap ? onOpen : onFocus}>
      <i className={`bi ${tap ? "bi-circle" : mark.icon} pp-line-icon`} aria-hidden="true"></i>
      <div className="pp-line-name">
        <strong className={state === "out" ? "text-decoration-line-through" : ""}>{(!pickRice || state !== "open") && p ? p.name : line?.text || p?.name || "New line"}</strong>
        <span className="pp-line-sub">{state === "open" && !tap ? <b>{why[0] === "COUNT" ? "Check this number." : whyWords[0] ?? "Fill this in."}</b> : <>{tap ? "Is this right?" : mark.word}{line && plain(line.text) !== plain(p?.name ?? "") ? <> · Paper: “{line.text || "no name"}”</> : null}</>}</span>
      </div>
      {state !== "out" && kept.got !== null && (
        <div className="pp-line-qty"><span><b>{n3(kept.got)}</b> {unitOf(p, kept.got)}</span>
          {kept.got !== kept.paper ? <small className="is-off">Paper says {n3(kept.paper ?? 0)}</small> : line && typeof line.amountMinor === "number" ? <small>{peso(line.amountMinor)}</small> : null}</div>
      )}
      <div className="pp-line-acts">
        {state === "out" ? <button type="button" className="btn btn-outline-dark" onClick={(e) => { e.stopPropagation(); onChange({ skip: false }); }}>Put it back</button>
          : state === "open" && !tap ? <button type="button" className="btn btn-outline-dark" onClick={(e) => { e.stopPropagation(); onOpen(); }}>Check</button>
            : <button type="button" className="btn btn-outline-dark" onClick={() => setWide(true)}>Change</button>}
        {tap && <button type="button" className={`btn ${current ? "btn-success" : "btn-outline-success"}`} onClick={right}>This is right</button>}
      </div>
    </li>
  );

  return (
    <li id={`line-${at}`} tabIndex={-1} className={`pp-line is-wide is-${state} ${focused ? "is-focus" : ""}`} onClick={onFocus} onFocus={onFocus}>
      <div className="pp-line-top">
        <span className="pp-line-mark"><i className={`bi ${mark.icon}`} aria-hidden="true"></i>{mark.word}</span>
        <span className="pp-line-text">Line {at + 1} of {of}{line ? <>. Paper: “{line.text || "no name"}”</> : ""}</span>
        {line && typeof line.amountMinor === "number" && <span className="pp-line-amt">{peso(line.amountMinor)}</span>}
      </div>
      <div className="pp-line-wide">
        {whyWords.length > 0 && <div className="pp-why"><strong>{whyWords[0]}</strong>{whyWords.length > 1 && <ul>{whyWords.slice(1).map((w) => <li key={w}>{w}</li>)}</ul>}</div>}
        {line?.shown && !why.includes("CONVERT") && !line.askNumber && <p className="pp-soft mb-0">On the paper: {line.shown}</p>}
        {looking && <p className="pp-soft mb-0" role="status"><i className="bi bi-arrow-repeat pp-spin me-1" aria-hidden="true"></i>The app is looking at this row again…</p>}
        {strip && (
          <figure className="pp-strip">
            <img src={strip} alt={`This row on the paper: ${line?.text ?? ""}`} />
          </figure>
        )}
        {adding ? (
          <NewItemForm preorder via="PAPER" locationId={locationId} start={newRice(line, kept)} onCancel={() => setAdding(false)}
            onDone={async (made) => { if (made?.productId) await onNewRice(made.productId); setAdding(false); setAllRice(false); }} />
        ) : pickRice ? (
          <div>
            <div className="form-label" id={`${id}-rice`}>Which rice is it?</div>
            {options.length > 0 && !allRice && (
              <div className="pp-picks" role="group" aria-labelledby={`${id}-rice`}>
                {options.map((o) => { const x = setup.products.find((q) => q.id === o); return x ? <button key={o} type="button" className={`btn btn-lg ${kept.productId === o ? "btn-dark" : "btn-outline-dark"}`} aria-pressed={kept.productId === o} onClick={() => onChange({ productId: o, ok: false })}>{kept.productId === o && <i className="bi bi-check-lg me-1" aria-hidden="true"></i>}{x.name}</button> : null; })}
                <button type="button" className="btn btn-lg btn-outline-dark" onClick={() => setAllRice(true)}>Another rice</button>
                {addRice}
              </div>
            )}
            {(options.length === 0 || allRice) && (
              <div className="pp-picks">
              <select className={`form-select form-select-lg ${kept.productId ? "" : "pp-ask"}`} aria-labelledby={`${id}-rice`} value={kept.productId ?? ""} onChange={(e) => onChange({ productId: e.target.value || null, ok: false })}>
                <option value="">Choose the rice</option>
                {setup.products.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
              {addRice}
              </div>
            )}
            {canAdd && !setup.money && <p className="pp-soft mt-2 mb-0">Not in the list? Ask the owner or the store manager to add it first.</p>}
          </div>
        ) : (
          <div className="pp-rice"><strong>{p?.name}</strong><button type="button" className="btn btn-outline-dark" onClick={() => setAllRice(true)}>Another rice</button></div>
        )}
        {!adding && <>
        <div className="pp-line-nums">
          <NumBox id={`${id}-paper`} label={two ? `On the paper (${unit})` : `${GOT_WORD[kind]} (${unit})`} value={kept.paper} loose={loose} placeholder="Type it" ask={kept.paper === null} onChange={setPaper} />
          {two && <NumBox id={`${id}-got`} label={`You got (${unit})`} value={kept.got} loose={loose} stepper onChange={(got) => onChange({ got })} />}
          {kind === "RESACK" && (
            <div className="pp-num-field"><span className="form-label mb-1">In or out?</span>
              <div className="pp-picks">{(["in", "out"] as const).map((s) => <button key={s} type="button" className={`btn btn-lg ${kept.side === s ? "btn-dark" : "btn-outline-dark"}`} aria-pressed={kept.side === s} onClick={() => onChange({ side: s })}>{s === "in" ? "Went in" : "Came out"}</button>)}</div>
            </div>
          )}
          {priceBox && <PesoBox id={`${id}-price`} label={two ? "Price of one (₱), 0 if it was free" : "Price of one (₱)"} value={kept.priceMinor} onChange={(priceMinor) => onChange({ priceMinor })} />}
        </div>
        {money && kept.paper !== null && (
          <p className={`pp-sum ${fits === false ? "is-bad" : "is-ok"}`}>
            <i className={`bi ${fits === false ? "bi-exclamation-triangle-fill" : "bi-check-circle-fill"}`} aria-hidden="true"></i>
            <span>{n3(kept.paper)} × {peso(line.priceMinor!)} = {peso(Math.round(line.priceMinor! * kept.paper))}{fits === false ? `. The paper says ${peso(line.amountMinor!)}. Look at the row again.` : fits ? ", the same as the paper." : "."}</span>
          </p>
        )}
        {kind === "NOTEBOOK" && form.sales.length > 0 && (
          <label className="pp-num-field w-100">Whose sale is it?
            <select className="form-select form-select-lg" value={kept.sale} onChange={(e) => { if (e.target.value === "new") onNewSale(); else onChange({ sale: Number(e.target.value) }); }}>
              {form.sales.map((s) => <option key={s.n} value={s.n}>{saleName(s, setup)}</option>)}
              <option value="new">+ Another customer</option>
            </select>
          </label>
        )}
        <div className="pp-line-btns">
          {line ? <button type="button" className="btn btn-outline-dark btn-lg" onClick={() => { onChange({ skip: true }); setWide(false); }}>Leave this out</button>
            : <button type="button" className="btn btn-outline-dark btn-lg" onClick={onRemove}>Remove</button>}
          {line && (state === "open" || !kept.ok)
            ? <button type="button" className="btn btn-success btn-lg" disabled={!kept.productId || kept.paper === null || kept.got === null} onClick={right}><i className="bi bi-check-lg me-1" aria-hidden="true"></i>This is right</button>
            : <button type="button" className={`btn btn-lg ${line ? "btn-outline-dark" : "btn-success"}`} disabled={state !== "done"} onClick={() => { setWide(false); setAllRice(false); }}>{line ? "Close" : "Done"}</button>}
        </div>
        </>}
        {practice && line?.state === "green" && !kept.ok && <p className="pp-soft mb-0">This store is in Practice, so the right lines need your tap too.</p>}
      </div>
    </li>
  );
}

export const saleName = (s: SaleForm, setup: PaperSetup): string => setup.customers.find((c) => c.id === s.customerId)?.name ?? (s.newName || s.written || "Walk-in");

/** Who bought and how they paid, for one sale of a notebook page or a sales slip. */
export function SaleHead({ sale, setup, kind, onChange, totalMinor }: { sale: SaleForm; setup: PaperSetup; kind: PaperKind; onChange: (p: Partial<SaleForm>) => void; totalMinor: number }) {
  const id = `sale-${sale.n}`;
  const value = sale.customerId ?? (sale.newName ? "new" : "");
  const elsewhere = !!sale.method && sale.method !== "cash" && sale.method !== "utang"; // GCash and the like have a reference number
  const missing = !sale.skip && ((!!sale.written && !sale.customerId && !sale.newName) || !sale.method || noCredit(sale, setup.customers));
  // Who and how is one short line once it is known. It stays open while the person fills it in, until they tap Done.
  const [wide, setWide] = useState(missing);
  const title = <div className="pp-sale-title"><strong>{saleName(sale, setup)}</strong>{!wide && !missing && <span className="pp-soft">{sale.skip ? "Skipped, already in the app" : sale.method ? PAY_WORD[sale.method] : ""}</span>}<span className="pp-num">{peso(totalMinor)}</span></div>;
  if (!wide && !missing) return <div className="pp-sale-head is-short">{title}<button type="button" className="btn btn-outline-dark" onClick={() => setWide(true)}>Change</button></div>;
  return (
    <div className="pp-sale-head">
      {title}
      <div className="pp-sale-row">
        <label className="pp-num-field" htmlFor={`${id}-who`}>Customer{sale.written ? ` (paper: “${sale.written}”)` : ""}
          <select id={`${id}-who`} className={`form-select form-select-lg ${sale.written && !sale.customerId && !sale.newName ? "pp-ask" : ""}`} value={value}
            onChange={(e) => onChange(e.target.value === "new" ? { customerId: null, newName: sale.written || "New customer" } : { customerId: e.target.value || null, newName: "" })}>
            <option value="">Walk-in, no name</option>
            {setup.customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            <option value="new">+ New customer{sale.written ? `: ${sale.written}` : ""}</option>
          </select>
        </label>
        {sale.newName && <label className="pp-num-field" htmlFor={`${id}-name`}>New customer&rsquo;s name<input id={`${id}-name`} className="form-control form-control-lg" maxLength={80} value={sale.newName} onChange={(e) => onChange({ newName: e.target.value })} /></label>}
        <label className="pp-num-field" htmlFor={`${id}-pay`}>Paid by
          <select id={`${id}-pay`} className={`form-select form-select-lg ${sale.method ? "" : "pp-ask"}`} value={sale.method ?? ""} onChange={(e) => onChange({ method: (e.target.value || null) as SalePay | null })}>
            <option value="">Choose</option>
            {(Object.keys(PAY_WORD) as SalePay[]).map((m) => <option key={m} value={m}>{PAY_WORD[m]}</option>)}
          </select>
        </label>
        {elsewhere && <label className="pp-num-field" htmlFor={`${id}-ref`}>Reference number (if written)<input id={`${id}-ref`} className="form-control form-control-lg" maxLength={60} value={sale.reference} onChange={(e) => onChange({ reference: e.target.value })} /></label>}
      </div>
      {!sale.skip && noCredit(sale, setup.customers) && <p className="pp-sum is-bad" role="status"><i className="bi bi-exclamation-triangle-fill" aria-hidden="true"></i>{saleName(sale, setup)} has no credit limit yet. The owner sets it in Credit. Or choose Cash or GCash.</p>}
      <div className="pp-sale-end">
        {kind === "NOTEBOOK" && <label className="pp-check"><input type="checkbox" className="form-check-input" checked={sale.skip} onChange={(e) => onChange({ skip: e.target.checked })} />Skip this sale (it is already in the app)</label>}
        {!missing && <button type="button" className="btn btn-outline-dark" onClick={() => setWide(false)}>Done</button>}
      </div>
    </div>
  );
}

/** The paper's own sums, its other amounts and the lines that are not counted. */
export function PaperSums({ check, prog, money, onTotals, form }: { check: PaperCheck; prog: Progress; money: boolean; onTotals: (p: Pick<PaperForm, "typedPacks" | "typedLines">) => void; form: PaperForm }) {
  const crossed = check.lines.filter((l) => l.state === "crossed"), others = check.lines.filter((l) => l.state === "other"), blank = check.lines.filter((l) => l.state === "blank");
  return (
    <>
      {check.countNeeded && (
        <div className={`pp-card pp-totals is-${prog.totals}`}>
          <h3 className="h5 mb-1">Count the paper yourself</h3>
          {prog.totals !== "right" && <p className="mb-2">The paper has no total that proves its numbers. Add them up from the photo, and type these two.</p>}
          <div className="pp-line-nums">
            <NumBox id="pp-t-packs" label="All the numbers added up" value={form.typedPacks} loose placeholder="Type it" ask={form.typedPacks === null} onChange={(typedPacks) => onTotals({ typedPacks, typedLines: form.typedLines })} />
            <NumBox id="pp-t-lines" label="How many lines have a number" value={form.typedLines} loose={false} placeholder="Type it" ask={form.typedLines === null} onChange={(typedLines) => onTotals({ typedPacks: form.typedPacks, typedLines })} />
          </div>
          {prog.totals === "right" && <p className="pp-sum is-ok"><i className="bi bi-check-circle-fill" aria-hidden="true"></i>Your totals and the lines are the same.</p>}
          {prog.totals === "wrong" && form.typedPacks !== null && form.typedLines !== null && <p className="pp-sum is-bad" role="status"><i className="bi bi-exclamation-triangle-fill" aria-hidden="true"></i>Your totals and the lines are not the same. Check each line beside the photo.</p>}
        </div>
      )}
      {money && check.sumsMatch === false && typeof check.totalMinor === "number" && typeof check.linesSumMinor === "number" && (
        <div className="pp-say is-ask"><i className="bi bi-exclamation-triangle-fill" aria-hidden="true"></i><div><strong>The paper&rsquo;s sum does not match its lines.</strong><div>Total written on the paper: {peso(check.totalMinor)}. Its lines add up to {peso(check.linesSumMinor + (check.othersMinor ?? 0))}. Check the lines, or tell the supplier.</div></div></div>
      )}
      {(others.length > 0 || crossed.length > 0 || blank.length > 0) && (
        <details className="pp-more" open={others.length > 0}>
          <summary>Not rice, or not counted ({others.length + crossed.length + blank.length})</summary>
          <ul className="list-unstyled mb-0">
            {others.map((l) => <li key={l.i}>{l.text || "Other amount"}{money && typeof l.amountMinor === "number" ? `: ${peso(l.amountMinor)}` : ""} <span className="pp-soft">{!isSale(check.kind) ? "Other amount. It never changes the stock." : l.what === "money" ? "Not saved from this paper. Record it on its own screen." : "It is not part of the sale."}</span></li>)}
            {crossed.map((l) => <li key={l.i} className="pp-crossed"><s>{l.text}</s> <span className="pp-soft">Crossed out on the paper.</span></li>)}
            {blank.map((l) => <li key={l.i}>{l.text} <span className="pp-soft">No number written. Not zero, so it is left alone.</span></li>)}
          </ul>
        </details>
      )}
    </>
  );
}
