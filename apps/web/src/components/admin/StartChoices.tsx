"use client";

// "Start a sale" / "Start a pre-order": the owner answers two questions before the price list shows —
// which store (its own prices and shelf) and who is buying. Nothing is chosen for them, so a sale can
// never go to the wrong store or the wrong customer by accident. Shared by POS and Pre-order, so both
// screens ask the same way. It sits where the price list goes (its own scroll box), so the screen still
// fits the tablet with no page scroll.

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { StoreOption } from "./StoreBar";
import { AREAS, areaCounts, areaLabel, type Area, type AreaInfo } from "../../lib/customer-area";

const Num = ({ n, done }: { n: number; done: boolean }) => (
  <span className={`start-num${done ? " done" : ""}`} aria-hidden="true">{done ? <i className="bi bi-check-lg"></i> : n}</span>
);

export default function StartChoices({ title, storeQuestion, locations, storeId, onStore, whoQuestion, whoDone, children, ready, goLabel, onGo, foldStore = false }: {
  title: string;
  storeQuestion: string;
  locations: StoreOption[];
  /** The store chosen so far ("" = none yet). */
  storeId: string;
  onStore: (id: string) => void;
  whoQuestion: string;
  whoDone: boolean;
  /** The ways to answer "who": Walk-in and the customer list on POS; the list or a new name on Pre-order. */
  children: ReactNode;
  /** Both answered: the green button goes to the price list. */
  ready: boolean;
  goLabel: string;
  onGo: () => void;
  /** The store is already known (the owner's store from last time, 2026-11-22): it shows as one "Selling at … Change"
   *  line and the customer is the only question. Change opens the store buttons again. */
  foldStore?: boolean;
}) {
  const [storesOpen, setStoresOpen] = useState(false);
  const folded = foldStore && !!storeId && !storesOpen;
  const here = locations.find((l) => l.id === storeId);
  // 2026-11-22: after the store is tapped, part 2 slides fully into view. On most tablet sizes the customer list sat
  // under the sticky green button, so the owner did not see it without scrolling the card.
  const whoRef = useRef<HTMLDivElement>(null);
  const pickStore = (id: string) => {
    onStore(id);
    setStoresOpen(false);
    if (whoDone) return;
    requestAnimationFrame(() => {
      const reduce = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      whoRef.current?.scrollIntoView({ block: "nearest", behavior: reduce ? "auto" : "smooth" });
    });
  };
  return (
    <div className="fit-scroll">
      <section className="start-card" aria-labelledby="start-title">
        <h2 id="start-title" className="h4 fw-bold mb-1">{title}</h2>
        {folded ? (
          <div className="start-store-line">
            <span className="start-store-at"><i className="bi bi-shop me-1" aria-hidden="true"></i>Selling at</span>
            <strong className="start-store-name">{here?.code && <span className="start-code">{here.code}</span>}{here?.name ?? ""}</strong>
            <button type="button" className="btn btn-outline-dark start-store-change" onClick={() => setStoresOpen(true)}>
              <i className="bi bi-pencil me-1" aria-hidden="true"></i>Change<span className="visually-hidden"> store</span>
            </button>
          </div>
        ) : <p className="text-muted mb-3 start-sub">Answer both, then tap the rice.</p>}

        {!folded && <div className="start-q" role="group" aria-labelledby="start-where">
          <h3 id="start-where" className="h5 start-q-title"><Num n={1} done={!!storeId} />{storeQuestion}</h3>
          <div className="start-choices">
            {locations.map((l) => {
              const on = l.id === storeId;
              return (
                <button key={l.id} type="button" className={`btn btn-lg start-choice ${on ? "btn-dark" : "btn-outline-dark"}`} aria-pressed={on} onClick={() => pickStore(l.id)}>
                  {on && <i className="bi bi-check-circle-fill me-2" aria-hidden="true"></i>}
                  {l.code && <span className="start-code">{l.code}</span>}{l.name}
                </button>
              );
            })}
          </div>
        </div>}

        <div ref={whoRef} className="start-q start-who-q" role="group" aria-labelledby="start-who">
          <h3 id="start-who" className="h5 start-q-title">{!folded && <Num n={2} done={whoDone} />}{whoQuestion}</h3>
          {children}
        </div>

        <button type="button" className="btn btn-success btn-lg w-100 fw-bold start-go" disabled={!ready} onClick={onGo}>
          {ready
            ? <>{goLabel}<i className="bi bi-arrow-right ms-2" aria-hidden="true"></i></>
            : !storeId && !whoDone ? "Choose the store and the customer" : !storeId ? "Choose the store (1)" : folded ? "Choose who is buying" : "Choose who is buying (2)"}
        </button>
      </section>
    </div>
  );
}

/** After both are chosen: one short line that says where and who, with Change while nothing is in the sale yet. */
export function ChosenRow({ store, who, onChange, compact = false }: {
  store: StoreOption | undefined;
  who: string;
  /** Left out once the sale has items (the store and the customer are fixed then). */
  onChange?: () => void;
  /** Upright: only the store's code, so the row stays one line beside the steps. */
  compact?: boolean;
}) {
  const storeText = store ? (compact && store.code ? store.code : `${store.code ? `${store.code} · ` : ""}${store.name}`) : "—";
  return (
    <div className="chosen-row" aria-label="This sale is for">
      <span className="chosen-chip" title={store?.name}><i className="bi bi-shop" aria-hidden="true"></i><span className="visually-hidden">Store: </span>{storeText}</span>
      <span className="chosen-chip chosen-who"><i className="bi bi-person-fill" aria-hidden="true"></i><span className="visually-hidden">Customer: </span>{who}</span>
      {onChange && <button type="button" className="btn btn-outline-dark chosen-change" onClick={onChange}><i className="bi bi-pencil me-1" aria-hidden="true"></i>Change</button>}
    </div>
  );
}

/** Same name, any spacing or capitals: "  maria  SANTOS" matches "Maria Santos". */
export const sameName = (a: string | null | undefined, b: string) => (a ?? "").trim().replace(/\s+/g, " ").toLowerCase() === b.trim().replace(/\s+/g, " ").toLowerCase();

/**
 * "Not on the list? New customer": one big button in the "Who is buying?" choices. Tapped, it opens a name box
 * (mobile optional) right there; "Add and choose" puts the name on the sale. The screen decides how the name is
 * saved (at once when online, or with the sale when there is no internet), so this only asks.
 */
export function NewCustomerChoice({ chosenName, onAdd, defaultTown = "" }: {
  /** The new customer already chosen for this sale (the button then shows their name with a tick). */
  chosenName?: string;
  /** Saves the name; returns an error to show under the box, or null when done. `town` = "Lipa", "Bauan" or "". */
  onAdd: (name: string, phone: string, town: string) => Promise<string | null>;
  /** The town button already on in the list's filter ("lipa" / "bauan"): the new customer's town starts there. */
  defaultTown?: string;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [town, setTown] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLDivElement>(null);
  // Opened: the whole box (with "Add and choose") scrolls into view inside the card, and the name box gets the keyboard.
  useEffect(() => {
    if (!open) return;
    nameRef.current?.focus({ preventScroll: true });
    formRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [open]);
  const tooShort = name.trim().length < 2;
  const add = async () => {
    if (tooShort || busy) return;
    setBusy(true); setError(null);
    const err = await onAdd(name.trim().replace(/\s+/g, " "), phone.trim(), areaLabel(town as Area)).catch(() => "Could not add. Try again.");
    setBusy(false);
    if (err) { setError(err); return; }
    setOpen(false); setName(""); setPhone("");
  };

  if (!open) {
    const on = !!chosenName;
    return (
      <button type="button" className={`btn btn-lg start-choice new-cust ${on ? "btn-dark" : "btn-outline-success"}`} aria-pressed={on}
        onClick={() => { setName(chosenName ?? ""); setTown(defaultTown); setOpen(true); }}>
        <i className={`bi ${on ? "bi-check-circle-fill" : "bi-person-plus-fill"} me-2`} aria-hidden="true"></i>
        {on ? <span>{chosenName}<small>New customer · tap to change the name</small></span>
          : <span>New customer<small>Not on the list? Type the name</small></span>}
      </button>
    );
  }

  return (
    <div ref={formRef} className="new-cust-form" role="group" aria-labelledby="new-cust-title">
      <div id="new-cust-title" className="fw-bold mb-2"><i className="bi bi-person-plus-fill me-2" aria-hidden="true"></i>New customer</div>
      <label htmlFor="new-cust-name" className="form-label fw-semibold mb-1">Name</label>
      <input id="new-cust-name" ref={nameRef} className="form-control form-control-lg" autoComplete="off" autoCapitalize="words" enterKeyHint="done"
        placeholder="e.g. Aling Rosa" value={name} maxLength={80} aria-invalid={!!error} aria-describedby={error ? "new-cust-error" : undefined}
        onChange={(e) => { setName(e.target.value); setError(null); }} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void add(); } }} />
      <label htmlFor="new-cust-phone" className="form-label fw-semibold mb-1 mt-2">Mobile <span className="fw-normal text-muted">(if they have one)</span></label>
      <input id="new-cust-phone" className="form-control form-control-lg" inputMode="tel" autoComplete="off" enterKeyHint="done"
        placeholder="09xx xxx xxxx" value={phone} maxLength={16}
        onChange={(e) => setPhone(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void add(); } }} />
      {/* Where they are from: the tag the Lipa / Bauan buttons find them by (kept as their address). */}
      <div className="form-label fw-semibold mb-1 mt-2" id="new-cust-town">Where are they from?</div>
      <div className="town-choice" role="group" aria-labelledby="new-cust-town">
        {[...AREAS.map((a) => ({ id: a.id as string, label: a.label })), { id: "", label: "Other place" }].map((t) => {
          const on = t.id === town;
          return (
            <button key={t.id || "other"} type="button" className={`btn btn-lg ${on ? "btn-dark" : "btn-outline-dark"}`} aria-pressed={on} onClick={() => setTown(t.id)}>
              {on && <i className="bi bi-check-lg me-1" aria-hidden="true"></i>}{t.label}
            </button>
          );
        })}
      </div>
      {error && <div id="new-cust-error" className="text-danger fw-semibold mt-2" role="alert">{error}</div>}
      <div className="new-cust-actions">
        <button type="button" className="btn btn-outline-dark btn-lg" disabled={busy} onClick={() => { setOpen(false); setError(null); }}>Cancel</button>
        <button type="button" className="btn btn-success btn-lg fw-bold" disabled={tooShort || busy} onClick={() => void add()}>
          {busy ? "Adding…" : tooShort ? "Type the name" : "Add and choose"}
        </button>
      </div>
    </div>
  );
}

const AREA_KEY = "sam.customerArea";
/**
 * The area filter (Lipa / Bauan / everyone), shared by POS and Pre-order. 2026-11-22: it starts on the town of the
 * store the sale is at (`storeTown`, from storeArea): a Lipa login sees Lipa customers, Bogs and Lucy / Bahay Tindahan
 * / Bodega see Bauan. It is put back on that town for every new sale (`fresh` = nothing chosen yet), and whenever the
 * store changes; "All" or the other town is still one tap away. With no store known, the last choice on this tablet.
 */
export function useCustomerArea(storeTown?: string | null, fresh = true): [string, (a: string) => void] {
  const [area, setArea] = useState("");
  useEffect(() => { try { const v = localStorage.getItem(AREA_KEY); if (v && AREAS.some((a) => a.id === v)) setArea(v); } catch { /* private window */ } }, []);
  const pick = useCallback((a: string) => { setArea(a); try { localStorage.setItem(AREA_KEY, a); } catch { /* private window */ } }, []);
  useEffect(() => { if (storeTown && fresh) setArea(storeTown); }, [storeTown, fresh]);
  return [area, pick];
}

/**
 * "All · Lipa · Bauan" above the customer list (2026-11-21): one tap and the list shows only that town's customers.
 * Hidden when no customer has a town yet. `compact` = the one-line staff row (no counts shown, still 44 px tall), so it
 * fits beside "Who is it for?" and the selling screen keeps its room.
 */
export function CustomerAreaFilter({ customers, area, onArea, compact = false }: {
  customers: AreaInfo[];
  area: string;
  onArea: (a: string) => void;
  compact?: boolean;
}) {
  const n = areaCounts(customers);
  if (n.lipa + n.bauan === 0) return null;
  const opts = [{ id: "", label: "All", count: customers.length }, ...AREAS.map((a) => ({ id: a.id as string, label: a.label, count: n[a.id] }))];
  return (
    <div className={`area-filter${compact ? " compact" : ""}`} role="group" aria-label="Show customers from">
      {opts.map((o) => {
        const on = o.id === area;
        return (
          <button key={o.id || "all"} type="button" className={`btn area-btn ${on ? "btn-dark" : "btn-outline-dark"}`} aria-pressed={on} aria-label={`${o.label}: ${o.count} ${o.count === 1 ? "customer" : "customers"}`}
            disabled={o.count === 0 && !on} onClick={() => onArea(o.id)}>
            {on && <i className="bi bi-check-lg me-1" aria-hidden="true"></i>}{o.label}
            {compact ? <span className="visually-hidden">, {o.count}</span> : <span className="area-count">{o.count}</span>}
          </button>
        );
      })}
    </div>
  );
}

/**
 * The customer list block in "Who is buying?": its own full-width box with the town buttons right above the list,
 * so it is clear the buttons narrow THIS list (2026-11-21 alignment pass).
 */
export function CustomerListPick({ customers, area, onArea, children }: {
  customers: AreaInfo[];
  area: string;
  onArea: (a: string) => void;
  /** The customer drop-down. */
  children: ReactNode;
}) {
  return (
    <div className="start-list" role="group" aria-labelledby="start-list-title">
      <div id="start-list-title" className="start-list-title"><i className="bi bi-people-fill me-2" aria-hidden="true"></i>From the customer list</div>
      <CustomerAreaFilter customers={customers} area={area} onArea={onArea} />
      {children}
    </div>
  );
}
