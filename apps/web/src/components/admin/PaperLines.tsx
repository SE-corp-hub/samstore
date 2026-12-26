"use client";

// The lines of a paper beside its photo. A line is green only with its three proofs; every other line waits for the
// person. A number in doubt is an empty box with that row of the photo above it: the app never suggests a number,
// because a suggested number is too easy to accept.

import { useState } from "react";
import { GOT_WORD, isSale, noCredit, PAY_WORD, rowFits, WHY_WORDS, type KeptLine, type LineView, type PaperCheck, type PaperForm, type PaperKind, type PaperSetup, type Progress, type SaleForm, type SalePay } from "../../lib/paper";
import { peso } from "../../lib/number-format";

const n3 = (v: number) => v.toLocaleString("en-PH", { maximumFractionDigits: 3 });
const typed = (t: string, loose: boolean): string => { const x = t.replace(/[^\d.]/g, "").replace(/(\..*)\./g, "$1"); return (loose ? x : x.replace(/\..*$/, "")).slice(0, 9); };
const toNum = (t: string): number | null => (t.trim() === "" || !Number.isFinite(Number(t)) ? null : Number(t));

/** A number box with big − and +. Keeps what is typed until it is a number. */
export function NumBox({ id, label, value, loose, onChange, stepper = false, placeholder, disabled }: { id: string; label: string; value: number | null; loose: boolean; onChange: (n: number | null) => void; stepper?: boolean; placeholder?: string; disabled?: boolean }) {
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? (value === null ? "" : String(value));
  return (
    <div className="pp-num-field">
      <label htmlFor={id}>{label}</label>
      <div className="pp-num-row">
        {stepper && <button type="button" className="btn btn-outline-dark" aria-label={`${label}: one less`} disabled={disabled || !value} onClick={() => { setText(null); onChange(Math.max(0, (value ?? 0) - 1)); }}>−</button>}
        <input id={id} className="form-control form-control-lg" inputMode={loose ? "decimal" : "numeric"} autoComplete="off" placeholder={placeholder} value={shown} disabled={disabled}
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
  view: LineView; kind: PaperKind; setup: PaperSetup; form: PaperForm; practice: boolean; strip: string | null; looking: boolean; focused: boolean;
  onFocus: () => void; onChange: (patch: Partial<KeptLine>) => void; onRemove: () => void; onNewSale: () => void;
}

export function LineCard({ view, kind, setup, form, practice, strip, looking, focused, onFocus, onChange, onRemove, onNewSale }: LineProps) {
  const { line, kept, state, at } = view;
  const [wide, setWide] = useState(false);
  const [allRice, setAllRice] = useState(false);
  const p = setup.products.find((x) => x.id === kept.productId);
  const loose = !!p?.loose, unit = loose ? "kg" : p?.kg && p.kg <= 10 ? "packs" : "sacks";
  const two = kind === "DELIVERY"; // the paper's number and what really came are both kept
  const id = `pl-${at}`;
  const fits = rowFits(line, kept);
  const open = wide || state === "open";
  // The person's typing is only checked once the number is in, so the box never says "wrong" while they type.
  // Only the amount is written: the price of one follows the number they type, so a wrong number shows as an odd price.
  const setPaper = (paper: number | null) => onChange({ paper, got: !two || kept.got === kept.paper || kept.got === null ? paper : kept.got, ok: false, ...(line && !line.priceRead && line.amountMinor && paper ? { priceMinor: Math.round(line.amountMinor / paper) } : {}) });
  const money = line && line.priceRead && typeof line.priceMinor === "number" && line.priceMinor > 0;
  const mark = state === "out" ? { icon: "bi-dash-circle", word: "Left out" } : state === "open" ? { icon: "bi-pencil-square", word: line ? "Check this" : "Fill this in" } : line?.state === "green" && !kept.ok ? { icon: "bi-check-circle-fill", word: "Read right" } : { icon: "bi-check-circle", word: line ? "You checked it" : "You added it" };
  const why = (line?.why ?? []).filter((w) => !(w === "COUNT" && (line?.why.length ?? 0) > 1));
  const options = [...new Set([...(line?.productId ? [line.productId] : []), ...(line?.options ?? [])])].slice(0, 4);
  const pickRice = !kept.productId || allRice || (state === "open" && why.some((w) => w === "NAME" || w === "NAME_OTHER" || w === "SIZE"));

  return (
    <li id={`line-${view.at}`} className={`pp-line is-${state} ${focused ? "is-focus" : ""}`} onClick={onFocus} onFocus={onFocus}>
      <div className="pp-line-top">
        <span className="pp-line-mark"><i className={`bi ${mark.icon}`} aria-hidden="true"></i>{mark.word}</span>
        {line && <span className="pp-line-text">Paper: “{line.text || "no name"}”</span>}
        {line && typeof line.amountMinor === "number" && <span className="pp-line-amt">{peso(line.amountMinor)}</span>}
      </div>

      {!open || state === "out" ? (
        <div className="pp-line-short">
          <strong className={state === "out" ? "text-decoration-line-through" : ""}>{p?.name ?? line?.text ?? "Rice"}</strong>
          {state !== "out" && two && <span>Paper {n3(kept.paper ?? 0)}</span>}
          {state !== "out" && <NumBox id={`${id}-got`} label={`${GOT_WORD[kind]} (${unit})`} value={kept.got} loose={loose} stepper onChange={(got) => onChange(two ? { got } : { got, paper: got, ok: kept.ok || got !== kept.paper })} />}
          {state === "out"
            ? <button type="button" className="btn btn-outline-dark" onClick={() => onChange({ skip: false })}>Put it back</button>
            : <button type="button" className="btn btn-outline-dark" onClick={() => setWide(true)}>Change</button>}
        </div>
      ) : (
        <div className="pp-line-wide">
          {why.length > 0 && !kept.ok && <ul className="pp-why">{why.map((w) => <li key={w}>{w === "CONVERT" && line?.shown ? `Changed to the app's sacks: ${line.shown}. Check it.` : WHY_WORDS[w]}</li>)}</ul>}
          {line?.shown && !why.includes("CONVERT") && !line.askNumber && <p className="pp-soft mb-0">On the paper: {line.shown}</p>}
          {looking && <p className="pp-soft mb-0" role="status"><i className="bi bi-arrow-repeat pp-spin me-1" aria-hidden="true"></i>The app is looking at this row again…</p>}
          {strip && (
            <figure className="pp-strip">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={strip} alt={`This row on the paper: ${line?.text ?? ""}`} />
            </figure>
          )}
          {pickRice ? (
            <div>
              <div className="form-label" id={`${id}-rice`}>Which rice is it?</div>
              {options.length > 0 && !allRice && (
                <div className="pp-picks" role="group" aria-labelledby={`${id}-rice`}>
                  {options.map((o) => { const x = setup.products.find((q) => q.id === o); return x ? <button key={o} type="button" className={`btn btn-lg ${kept.productId === o ? "btn-dark" : "btn-outline-dark"}`} aria-pressed={kept.productId === o} onClick={() => onChange({ productId: o, ok: false })}>{x.name}</button> : null; })}
                  <button type="button" className="btn btn-lg btn-outline-dark" onClick={() => setAllRice(true)}>Another rice</button>
                </div>
              )}
              {(options.length === 0 || allRice) && (
                <select className="form-select form-select-lg" aria-labelledby={`${id}-rice`} value={kept.productId ?? ""} onChange={(e) => onChange({ productId: e.target.value || null, ok: false })}>
                  <option value="">Choose the rice</option>
                  {setup.products.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </select>
              )}
            </div>
          ) : (
            <div className="pp-rice"><strong>{p?.name}</strong><button type="button" className="btn btn-outline-dark" onClick={() => setAllRice(true)}>Another rice</button></div>
          )}
          <div className="pp-line-nums">
            <NumBox id={`${id}-paper`} label={two ? `On the paper (${unit})` : `${GOT_WORD[kind]} (${unit})`} value={kept.paper} loose={loose} placeholder="Type it" onChange={setPaper} />
            {two && <NumBox id={`${id}-got`} label={`You got (${unit})`} value={kept.got} loose={loose} stepper onChange={(got) => onChange({ got })} />}
            {kind === "RESACK" && (
              <div className="pp-num-field"><span className="form-label mb-1">In or out?</span>
                <div className="pp-picks">{(["in", "out"] as const).map((s) => <button key={s} type="button" className={`btn btn-lg ${kept.side === s ? "btn-dark" : "btn-outline-dark"}`} aria-pressed={kept.side === s} onClick={() => onChange({ side: s })}>{s === "in" ? "Went in" : "Came out"}</button>)}</div>
              </div>
            )}
            {(setup.owner && two && setup.cost) || isSale(kind) ? <PesoBox id={`${id}-price`} label="Price of one (₱)" value={kept.priceMinor} onChange={(priceMinor) => onChange({ priceMinor })} /> : null}
          </div>
          {money && kept.paper !== null && (
            <p className={`pp-sum ${fits === false ? "is-bad" : "is-ok"}`}>
              <i className={`bi ${fits === false ? "bi-exclamation-triangle-fill" : "bi-check-circle-fill"}`} aria-hidden="true"></i>
              {n3(kept.paper)} × {peso(line.priceMinor!)} = {peso(Math.round(line.priceMinor! * kept.paper))}{fits === false ? `. The paper says ${peso(line.amountMinor!)}. Look at the row again.` : fits ? ", the same as the paper." : "."}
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
              ? <button type="button" className="btn btn-success btn-lg" disabled={!kept.productId || kept.paper === null || kept.got === null} onClick={() => { onChange({ ok: true }); setWide(false); setAllRice(false); }}>This is right</button>
              : state === "done" && <button type="button" className="btn btn-outline-dark btn-lg" onClick={() => { setWide(false); setAllRice(false); }}>Close</button>}
          </div>
          {practice && line?.state === "green" && !kept.ok && <p className="pp-soft mb-0">This store is in Practice, so the right lines need your tap too.</p>}
        </div>
      )}
    </li>
  );
}

export const saleName = (s: SaleForm, setup: PaperSetup): string => setup.customers.find((c) => c.id === s.customerId)?.name ?? (s.newName || s.written || "Walk-in");

/** Who bought and how they paid, for one sale of a notebook page or a sales slip. */
export function SaleHead({ sale, setup, kind, onChange, totalMinor }: { sale: SaleForm; setup: PaperSetup; kind: PaperKind; onChange: (p: Partial<SaleForm>) => void; totalMinor: number }) {
  const id = `sale-${sale.n}`;
  const value = sale.customerId ?? (sale.newName ? "new" : "");
  return (
    <div className="pp-sale-head">
      <div className="pp-sale-title"><strong>{saleName(sale, setup)}</strong><span className="pp-num">{peso(totalMinor)}</span></div>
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
        {sale.method && sale.method !== "cash" && sale.method !== "utang" && <label className="pp-num-field" htmlFor={`${id}-ref`}>Reference number<input id={`${id}-ref`} className="form-control form-control-lg" maxLength={60} value={sale.reference} onChange={(e) => onChange({ reference: e.target.value })} /></label>}
      </div>
      {!sale.skip && noCredit(sale, setup.customers) && <p className="pp-sum is-bad" role="status"><i className="bi bi-exclamation-triangle-fill" aria-hidden="true"></i>{saleName(sale, setup)} has no credit limit yet. The owner sets it in Credit. Or choose Cash or GCash.</p>}
      {kind === "NOTEBOOK" && <label className="pp-check"><input type="checkbox" className="form-check-input" checked={sale.skip} onChange={(e) => onChange({ skip: e.target.checked })} />Skip this sale (it is already in the app)</label>}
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
          <p className="mb-2">The paper has no prices or no total to check the numbers with. Look at the paper and type these two.</p>
          <div className="pp-line-nums">
            <NumBox id="pp-t-packs" label="All the numbers added up" value={form.typedPacks} loose onChange={(typedPacks) => onTotals({ typedPacks, typedLines: form.typedLines })} />
            <NumBox id="pp-t-lines" label="How many lines have a number" value={form.typedLines} loose={false} onChange={(typedLines) => onTotals({ typedPacks: form.typedPacks, typedLines })} />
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
            {others.map((l) => <li key={l.i}>{l.text || "Other amount"}{money && typeof l.amountMinor === "number" ? `: ${peso(l.amountMinor)}` : ""} <span className="pp-soft">Other amount. It never changes the stock.</span></li>)}
            {crossed.map((l) => <li key={l.i} className="pp-crossed"><s>{l.text}</s> <span className="pp-soft">Crossed out on the paper.</span></li>)}
            {blank.map((l) => <li key={l.i}>{l.text} <span className="pp-soft">No number written. Not zero, so it is left alone.</span></li>)}
          </ul>
        </details>
      )}
    </>
  );
}
