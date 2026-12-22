"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { peso } from "../../lib/number-format";
import { KeyHint } from "./PosKeys";

export type CheckLine = {
  key: string;
  name: string;
  /** "3 sacks", "2.5 kg", "4". */
  qtyText: string;
  /** "₱1,700 each" / "₱52 per kilo". */
  eachText: string;
  totalMinor: number;
  /** Short coloured notes on the line: a changed price, a promo, below cost. */
  notes?: { text: string; tone: "warning" | "success" | "danger" | "info" }[];
  /** Change the line right here (2026-11-17: the sale card is small while picking). */
  qty?: number | string;
  /** "sack" / "kilo" / "piece" for the button names. */
  unitWord?: string;
  onMinus?: () => void;
  onPlus?: () => void;
  /** At one left, "−" becomes the trash can. */
  canMinus?: boolean;
  onRemove?: () => void;
  /** Price: opens the screen's own price card… */
  onPrice?: () => void;
  /** …or a price box shown under the line (Pre-order). */
  priceEditor?: ReactNode;
  /** Where the stock of this line comes from (owner POS, 2026-11-22): a "From S1 · 12 left" button that opens the stores. */
  from?: FromChoice;
};

/** One store to take stock from, with how many it has. */
export type FromOption = { id: string; code: string; name: string; count: string; enough: boolean };
/** `value` "" = no store chosen yet (the owner must choose one on Check, 2026-11-30). */
export type FromChoice = { value: string; options: FromOption[]; onPick: (id: string) => void };

/** Bahay Tindahan (S2, the store that keeps the big stock) first in the owner's store buttons (2026-11-30); the rest keep their order. */
export function bigStockFirst<T extends { name: string; code?: string | null }>(list: T[]): T[] {
  const big = (l: T) => l.code === "S2" || /bahay\s*tindahan/i.test(l.name);
  return [...list.filter(big), ...list.filter((l) => !big(l))];
}

/** "From S1 · 12 left": the store buttons, each with its count. A store without enough is shown but cannot be picked
 *  (except the selling store itself, which may go below zero). */
export function FromButtons({ choice, sellingId, label, anyStore = false, byName = false }: { choice: FromChoice; sellingId?: string; label: string; /** Every store may be picked (Pre-order: rice is set aside, it may come in later). */ anyStore?: boolean; /** The store's name on the button, not its code (owner, 2026-11-30). */ byName?: boolean }) {
  return (
    <div className="check-from-stores" role="group" aria-label={label}>
      {choice.options.map((o) => {
        const on = o.id === choice.value;
        const can = anyStore || o.enough || o.id === sellingId;
        return (
          <button key={o.id} type="button" className={`btn check-from-store ${on ? "btn-dark" : can ? "btn-outline-dark" : "btn-outline-secondary"}`}
            aria-pressed={on} disabled={!can && !on} title={o.name} aria-label={`${o.name}, ${o.count}`} onClick={() => choice.onPick(o.id)}>
            {on && <i className="bi bi-check-lg me-1" aria-hidden="true"></i>}<span className="fw-bold">{byName ? o.name : o.code}</span>
            <span className={`check-from-count${o.enough ? "" : " short"}`}>{o.count}</span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * "Check the order" (2026-11-17): the whole list, the store, who is buying and the total on one card
 * before Pay (POS) or Save (Pre-order), so the seller reads it back to the customer. Back goes to the
 * price list with nothing lost; the one green button goes on. Sideways the list is on the left and the
 * total with the buttons on the right; upright the list is on top and only the list scrolls.
 */
export default function OrderCheck({
  storeName, who, lines, totalMinor, itemsText, goLabel, backLabel = "Back — change", onBack, onGo, busy = false, wide = false, note, beforeTotal, money = peso, allFrom, sellingId, storeSlot,
  mustPickFrom = false, anyStore = false,
}: {
  storeName?: string | null;
  who: string;
  lines: CheckLine[];
  totalMinor: number;
  itemsText: string;
  goLabel: string;
  backLabel?: string;
  onBack: () => void;
  onGo: () => void;
  busy?: boolean;
  wide?: boolean;
  /** One line under the total, e.g. "Saved on this tablet, sent when the internet is back." */
  note?: string | null;
  /** A row above the total (POS: the customer's suki card). */
  beforeTotal?: ReactNode;
  /** How an amount is written (a login that may not see prices passes one that shows "—"). */
  money?: (minor: number) => string;
  /** "All from": one row of stores that moves every line's stock to one store (owner POS). */
  allFrom?: FromChoice | null;
  /** The selling store: it may always be picked (its count may go below zero). */
  sellingId?: string;
  /** Shown in place of the Store box (Pre-order: the store buttons with how much of the order each has). */
  storeSlot?: ReactNode;
  /** Owner (2026-11-30): every line with a "from" must have its store chosen before the green button goes on;
   *  the stores are shown by name. */
  mustPickFrom?: boolean;
  /** Every store may be picked, also one that is short (Pre-order). */
  anyStore?: boolean;
}) {
  const [openFrom, setOpenFrom] = useState<string | null>(null);
  const [askFrom, setAskFrom] = useState(false);
  const missing = mustPickFrom ? lines.filter((l) => l.from && !l.from.value) : [];
  useEffect(() => { if (missing.length === 0) setAskFrom(false); }, [missing.length]);
  const go = () => {
    if (missing.length > 0) {
      setAskFrom(true);
      const first = missing[0]!;
      setOpenFrom(first.key);
      requestAnimationFrame(() => listRef.current?.querySelector(`[data-line="${CSS.escape(first.key)}"]`)?.scrollIntoView({ block: "nearest" }));
      return;
    }
    onGo();
  };
  // A long order scrolls: say so, until the last line has been seen.
  const listRef = useRef<HTMLOListElement>(null);
  const [more, setMore] = useState(false);
  const [openPrice, setOpenPrice] = useState<string | null>(null);
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const look = () => setMore(el.scrollHeight - el.scrollTop - el.clientHeight > 4);
    look();
    el.addEventListener("scroll", look, { passive: true });
    window.addEventListener("resize", look);
    return () => { el.removeEventListener("scroll", look); window.removeEventListener("resize", look); };
  }, [lines.length]);
  const list = (
    <div className="check-list-box">
    <ol ref={listRef} className="check-lines list-unstyled mb-0" aria-label={`Items in this order, ${lines.length} ${lines.length === 1 ? "line" : "lines"}`} tabIndex={0}>
      {lines.map((l, i) => (
        <li key={l.key} className="check-line" data-line={l.key}>
          <span className="check-no" aria-hidden="true">{i + 1}</span>
          <span className="check-what">
            <span className="check-name">{l.name}</span>
            <span className="check-qty"><strong>{l.qtyText}</strong> × {l.eachText}</span>
            {l.notes && l.notes.length > 0 && (
              <span className="check-notes">
                {l.notes.map((n) => <span key={n.text} className={`badge text-bg-${n.tone}`}>{n.text}</span>)}
              </span>
            )}
          </span>
          <span className="check-amount">{money(l.totalMinor)}</span>
          {(l.onMinus || l.onPlus || l.onPrice || l.priceEditor || l.from) && (
            <span className="check-edit">
              {l.onPlus && (
                <span className="qty" role="group" aria-label={`How many ${l.name}`}>
                  <button type="button" className={`btn qty-btn ${l.canMinus ? "btn-outline-dark" : "btn-outline-danger"}`} disabled={busy}
                    aria-label={l.canMinus ? `One ${l.unitWord ?? ""} less ${l.name}` : `Remove ${l.name}`}
                    onClick={() => (l.canMinus ? l.onMinus?.() : l.onRemove?.())}>
                    {l.canMinus ? "−" : <i className="bi bi-trash" aria-hidden="true"></i>}
                  </button>
                  <span className="qty-num" aria-live="polite">{l.qty}</span>
                  <button type="button" className="btn btn-outline-dark qty-btn" disabled={busy} aria-label={`One ${l.unitWord ?? ""} more ${l.name}`} onClick={l.onPlus}>+</button>
                </span>
              )}
              {(l.onPrice || l.priceEditor) && (
                <button type="button" className={`btn line-edit ${openPrice === l.key ? "btn-dark" : "btn-outline-primary"}`} disabled={busy}
                  aria-expanded={l.priceEditor ? openPrice === l.key : undefined} aria-label={`Change price of ${l.name}`}
                  onClick={() => (l.priceEditor ? setOpenPrice(openPrice === l.key ? null : l.key) : l.onPrice?.())}>
                  <i className="bi bi-tag me-1" aria-hidden="true"></i>{l.priceEditor && openPrice === l.key ? "Done" : "Price"}
                </button>
              )}
              {l.from && (() => {
                const cur = l.from.options.find((o) => o.id === l.from!.value);
                const short = cur ? !cur.enough : false;
                if (!cur && mustPickFrom) {
                  return (
                    <button type="button" className={`btn check-from-btn need${openFrom === l.key ? " btn-dark" : " btn-warning"}`} disabled={busy}
                      aria-expanded={openFrom === l.key} aria-label={`Choose the store ${l.name} comes from`}
                      onClick={() => setOpenFrom(openFrom === l.key ? null : l.key)}>
                      <i className="bi bi-shop me-1" aria-hidden="true"></i>Choose store
                    </button>
                  );
                }
                return (
                  <button type="button" className={`btn check-from-btn ${openFrom === l.key ? "btn-dark" : short ? "btn-warning" : "btn-outline-primary"}`} disabled={busy}
                    aria-expanded={openFrom === l.key} aria-label={`Where ${l.name} comes from: ${cur?.name ?? ""}, ${cur?.count ?? ""}. Change`}
                    onClick={() => setOpenFrom(openFrom === l.key ? null : l.key)}>
                    <i className="bi bi-shop me-1" aria-hidden="true"></i><span className="check-from-name">From {(mustPickFrom ? cur?.name : cur?.code) ?? "?"}</span><span className="check-from-count">{cur?.count}</span>
                  </button>
                );
              })()}
              {l.onRemove && l.canMinus && (
                <button type="button" className="btn btn-outline-danger line-remove" disabled={busy} aria-label={`Remove ${l.name}`} onClick={l.onRemove}>
                  <i className="bi bi-trash" aria-hidden="true"></i>
                </button>
              )}
            </span>
          )}
          {l.priceEditor && openPrice === l.key && <div className="check-price">{l.priceEditor}</div>}
          {l.from && openFrom === l.key && (
            <div className="check-price check-from">
              <div className="check-from-title">Take {l.name} from:</div>
              <FromButtons label={`Take ${l.name} from`} sellingId={sellingId} anyStore={anyStore} byName={mustPickFrom} choice={{ ...l.from, onPick: (id) => { l.from!.onPick(id); setOpenFrom(null); } }} />
            </div>
          )}
        </li>
      ))}
    </ol>
    {more && <div className="check-more" aria-hidden="true"><i className="bi bi-chevron-double-down me-1"></i>More below — slide the list up</div>}
    </div>
  );
  const allRow = allFrom && allFrom.options.length > 1 && (
    <div className={`check-all-from${mustPickFrom ? " by-name" : ""}${askFrom ? " ask" : ""}`}>
      <span className="check-from-title">{mustPickFrom ? "Where does the rice come from?" : "All items from:"}</span>
      <FromButtons label="Take every item from" sellingId={sellingId} anyStore={anyStore} byName={mustPickFrom} choice={{ ...allFrom, onPick: (id) => { allFrom.onPick(id); setOpenFrom(null); } }} />
    </div>
  );
  // Tapped the green button with a store still to choose: say so, right above the buttons.
  const askNote = askFrom && missing.length > 0 && (
    <div className="check-ask-from" role="alert"><i className="bi bi-exclamation-circle me-1" aria-hidden="true"></i>Choose a store · {missing.length} left</div>
  );
  const who_ = (
    <dl className="check-who mb-0">
      {storeSlot ? <div className="check-store-slot">{storeSlot}</div> : storeName && <div><dt><i className="bi bi-shop me-1" aria-hidden="true"></i>Store</dt><dd>{storeName}</dd></div>}
      <div><dt><i className="bi bi-person me-1" aria-hidden="true"></i>Customer</dt><dd>{who}</dd></div>
    </dl>
  );
  const total = (
    <>
      {beforeTotal}
      <div className="sale-total check-total" aria-live="polite">
        <span className="label">Total · {itemsText}</span><span className="amount">{money(totalMinor)}</span>
      </div>
    </>
  );
  const actions = (
    <div className="check-actions">
      <button type="button" className="btn btn-outline-dark btn-lg" disabled={busy} data-pos-esc onClick={onBack}>
        <i className="bi bi-arrow-left me-1" aria-hidden="true"></i>{backLabel}<KeyHint text="Esc" />
      </button>
      <button type="button" className={`btn btn-lg fw-bold check-go ${missing.length > 0 ? "btn-secondary" : "btn-success"}`} disabled={busy} aria-disabled={missing.length > 0} data-pos-key="next" data-pos-enter onClick={go}>
        {busy ? "Please wait…" : <><i className="bi bi-check-lg me-1" aria-hidden="true"></i>{goLabel}<KeyHint action="next" /></>}
      </button>
    </div>
  );
  return (
    <section className={`sale-card fit-card order-check${wide ? " wide" : ""}`} aria-labelledby="order-check-title">
      <div className="card-body">
        {wide ? (
          <div className="check-cols">
            <div className="check-left">
              <h2 id="order-check-title" className="check-title">Check the order with the customer</h2>
              {allRow}
              {list}
            </div>
            <div className="check-right">
              {who_}
              {total}
              {note && <div className="check-note">{note}</div>}
              {askNote}
              {actions}
            </div>
          </div>
        ) : (
          <>
            <h2 id="order-check-title" className="check-title">Check the order with the customer</h2>
            {who_}
            {allRow}
            {list}
            {total}
            {note && <div className="check-note">{note}</div>}
            {askNote}
            {actions}
          </>
        )}
      </div>
    </section>
  );
}
