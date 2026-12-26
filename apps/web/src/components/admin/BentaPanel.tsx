"use client";

// Rice Ops M5 — Benta: the counter sale on the staff member's own phone.
//   1. Tap the rice: each tap puts one more in the sale (one sack, or one kilo of loose rice) — no
//      "how many?" step. The sale card has − / + on every line; "Price" opens a card with only the
//      new price (big pad, no keyboard) and the reason — never "how many" — plus "Take from another
//      store" for a tracked product.
//   2. Each tile shows the stock of the store in "Selling at" only; "Take from …" serves a line from another one.
//   3. Payment: Cash (pad → change), GCash (reference) or Credit (customer + their signature).
//   4. From a paper slip: encode a paper slip — its number, the real time, a photo, staff signs.
//   New item: a rice that isn't in the system yet, with what is on hand now.
// One idempotency key per sale, kept until it succeeds: a double-tap is one sale.

import { tapGuard } from "../../lib/same-spot-tap";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { API_URL } from "../../config";
import { adminHeaders, getAdminRole, getAdminStoreId, hasNoStoreYet } from "../../lib/admin";
import { toast } from "../../lib/toast";
import { heldSteps, queuedSteps, sendStep } from "../../lib/offlineQueue";
import { PROMO_OFF, PROMO_REASON, promoFrom, promoPrices, promoSacks, type QuotaPromo } from "../../lib/quota-promo";
import { levelSale, nextLevel, priceAtLevel, saleSacks, type LevelLine, type LevelPrices, type LevelRules } from "../../lib/price-levels";
import { pagePriceReason } from "../../lib/page-price";
import PriceLevelNote, { tagWords } from "./PriceLevelNote";
import CodeRow, { type UsedCode } from "./CodeRow";
import SendForDelivery from "./SendForDelivery";
import StatutoryRow, { type StatutoryPerson } from "./StatutoryRow";
import SukiRow from "./SukiRow";
import { type SukiCard, sukiAfter, sukiOff } from "../../lib/suki-card";
import { codeOff, codeWhyNot, type HubCode } from "../../lib/promo-code";
import { statutoryName, statutoryOff } from "../../lib/statutory-discount";
import { cachedGet, offlineRef, savedCopy, savedThenFresh, useOffline } from "../../lib/offlineCache";
import { takeOffShelf, waitingShelf } from "../../lib/offline-stock";

/** Shown on a button that needs the internet while the tablet is offline. */
export const NEEDS_NET = "Needs internet";
import { newSaleKey } from "../../lib/saleKey";
import { photoToJpeg } from "../../lib/photo";
import NumPad from "./NumPad";
import SignaturePad from "./SignaturePad";
import QuickCount from "./QuickCount";
import StoreBar from "./StoreBar";
import StartChoices, { ChosenRow, CustomerAreaFilter, CustomerListPick, NewCustomerChoice, sameName, useCustomerArea } from "./StartChoices";
import { alphabetical, byArea, customerArea, nameWithTown, storeArea } from "../../lib/customer-area";
import { lastReason, reasonOk, ReasonButtons } from "./PriceReason";
import { askBelowCost, saveUnitCost } from "./BelowCostDialog";
import { isBelowCost, okKey, OWNER_COST_NOTE, packMarkup } from "../../lib/below-cost";
import LocationPicker from "../LocationPicker";
import { PesoInput } from "../NumberBoxes";
import { buildText, openTextApp } from "../../lib/text-message";
import { printSlip } from "../../lib/slip-print";
import { saleReceipt } from "../../lib/sale-receipt";
import { getPrinterSettings } from "../../lib/printer-settings";
import { creditStatusWords } from "../../lib/credit-status";
import { peso, kg } from "../../lib/number-format";
import { FIT, SELL_WIDE, useMediaQuery } from "../../lib/use-media-query";
import { rememberedStore, rememberStore } from "../../lib/owner-store";
import { useLinesCap } from "../../lib/use-lines-cap";
import { useFitHeight } from "../../lib/use-fit-height";
import { quickCash } from "../../lib/quick-cash";
import Steps from "./Steps";
import DayBar, { type DayState } from "./DayBar";
import DrawerMoney, { DrawerMoneyButtons, type DrawerKind } from "./DrawerMoney";
import OrderCheck, { bigStockFirst, type CheckLine, type FromChoice } from "./OrderCheck";
import ProductFinder from "./ProductFinder";
import PickTile from "./PickTile";
import { noteUse } from "../../lib/product-find";
import { usePosKeys } from "../../lib/pos-keys";
import { KeyHint, PosKeysContext, PosKeysHelp, usePosKeyboard } from "./PosKeys";
import { newLineKey, useVoiceOrder } from "./VoiceOrder";
import { usedCounts } from "../../lib/product-find";
import type { CardContext, VoicePlan } from "../../lib/voice-card";

interface Loc { id: string; name: string; code: string | null; type: string; isMain?: boolean; consignment?: boolean }
interface Item {
  id: string; name: string; photoKey?: string | null; loose: boolean; gramsPerUnit: number | null; /** A kilo item: its sack rice. */ kiloOfId?: string | null; /** A kilo item (display rack): every sack that can fill it. */ sackIds?: string[]; priceMinor: number; forReview: boolean;
  /** SE Corp Hub's Wholesale, Wholesale discount and Special prices, where this store uses its list. */
  levels?: LevelPrices;
  /** Products → group; the quota promo is for some groups only. */
  categoryId?: string | null;
  /** Products → group's name (Premium, Imported, 5kg …): the group buttons on the product list. */
  group?: string | null;
  stock: Record<string, number>; tracked: boolean;
  /** Unit cost here (per piece, or per kilo): selling under it loses money. Staff get it only to compare. */
  floorMinor?: number; ownShelfCost?: boolean;
  /** The lowest price staff may change a line to (the owner's lowest price, else the cost). */
  lowestMinor?: number;
}
// Shape of GET /admin/customers (flat: name/phone on the row).
interface Customer { id: string; name: string | null; phone: string | null; address?: string | null; addedAt?: { id: string; name: string } | null; creditApproved: boolean; creditLimitMinor: number; creditUnlimited?: boolean; creditStatus?: string; creditAvailableMinor?: number | null; creditBalanceMinor: number; /** "Reseller" or "Suki" in SE Corp Hub: gets the Special price. */ hubTag?: string | null }
type Mode = "PIECE" | "KILO" | "PESO";
interface CartLine { productId: string; mode: Mode; value: string; sourceLocationId: string | null; /** The owner chose the store this line comes from on Check (2026-11-30). */ fromPicked?: boolean; /** Manual price (centavos per piece / per kilo), only when it differs from the list price. */ price?: number; reason?: string; /** Voice ordering: the line's own key, so "isa pa" names this line (2026-12-19). */ vid?: string }
interface Held { id: string; label: string; at: number; locationId: string; cart: CartLine[]; /** Who was buying: a customer id, "walkin", or missing (holds saved before 2026-11-21). */ who?: string }
type Pay = "cash" | "gcash" | "maya" | "bank" | "split" | "utang";
const PAY_LABEL: Record<Pay, string> = { cash: "Cash", gcash: "GCash", maya: "Maya", bank: "Bank transfer", split: "Split", utang: "Credit" };
const STEPS = ["Pick items", "Check", "Pay", "Done"];
/** The owner's sale (2026-11-22): the customer is its own first step. */
const OWNER_STEPS = ["Customer", "Items", "Check", "Pay", "Done"];
/** The keys for the ways to pay (Settings → Keyboard shortcuts); the others are under "Other ways". */
const PAY_KEY: Partial<Record<Pay, "cash" | "gcash" | "credit">> = { cash: "cash", gcash: "gcash", utang: "credit" };
const PAY_ICON: Record<Pay, string> = { cash: "bi-cash", gcash: "bi-phone", maya: "bi-phone", bank: "bi-bank", split: "bi-pie-chart", utang: "bi-journal-text" };
interface SplitPart { method: "cash" | "gcash" | "maya" | "bank"; amount: string; reference: string }
const needsRef = (m: Pay) => m === "gcash" || m === "maya" || m === "bank";
type ApiBody = { message?: string; errors?: string[] } & Record<string, unknown>;

const errText = (d: ApiBody | null, f: string) => d?.errors?.join(", ") ?? d?.message ?? f;
const toMinor = (s: string) => Math.round(Number(s || "0") * 100);
/** "₱1,480": a whole price beside another one, where the centavos only take room. */
const shortPeso = (minor: number) => peso(minor).replace(/\.00$/, "");

/** What a cart line comes to — the same arithmetic the server does (domain/selling.ts). */
function lineOf(item: Item | undefined, l: CartLine): { grams: number | null; units: number; totalMinor: number } {
  if (!item) return { grams: null, units: 0, totalMinor: 0 };
  const unit = l.price ?? item.priceMinor;
  if (l.mode === "PESO") {
    const amt = toMinor(l.value);
    const g = amt > 0 ? Math.floor((amt * 1000) / unit) : 0;
    return { grams: g, units: g, totalMinor: g > 0 ? amt : 0 };
  }
  if (l.mode === "KILO") {
    const g = Math.round(Number(l.value || "0") * 1000);
    const scaled = g * unit;
    return { grams: g, units: g, totalMinor: Math.floor(scaled / 1000) + (scaled % 1000 >= 500 ? 1 : 0) };
  }
  const n = Number(l.value || "0");
  return { grams: item.gramsPerUnit ? item.gramsPerUnit * n : null, units: n, totalMinor: n * unit };
}

/** Held sales ("Hold"): parked on this phone so staff can serve the next customer and come back. */
const holdKey = () => { try { return `rice-benta-holds:${getAdminStoreId() ?? ""}`; } catch { return "rice-benta-holds"; } };
function loadHolds(): Held[] {
  try { const v = JSON.parse(window.localStorage.getItem(holdKey()) ?? "[]"); return Array.isArray(v) ? v : []; } catch { return []; }
}
function saveHolds(h: Held[]) { try { window.localStorage.setItem(holdKey(), JSON.stringify(h)); } catch { /* convenience only */ } }

/** The cart is kept on this phone while staff look at another tab, so nothing is retyped. */
const cartKey = () => {
  try { return `rice-benta-cart:${getAdminStoreId() ?? ""}`; } catch { return "rice-benta-cart"; }
};
function savedCart(): { locationId: string; cart: CartLine[]; key: string | null; who?: string } | null {
  try {
    const raw = window.sessionStorage.getItem(cartKey());
    const v = raw ? JSON.parse(raw) : null;
    return v && Array.isArray(v.cart) && typeof v.locationId === "string" ? v : null;
  } catch { return null; }
}

/** The owner (or a manager) must choose the store and the customer for every sale: nothing is pre-chosen. */
const choosesEachSale = (role: string | undefined) => ["OWNER", "MANAGER", "PLATFORM_ADMIN"].includes(role ?? "");
/** "Who is buying" when nobody's name is needed: a walk-in pays the store's prices. */
const WALK_IN = "walkin";
/** A customer added at the counter with no internet: "new:<name>" until the sale reaches the server, which adds them then. */
const NEW_ID = "new:";
const isNewId = (id: string) => id.startsWith(NEW_ID);

export default function BentaPanel() {
  const [locations, setLocations] = useState<Loc[]>([]);
  /** Where this store may take rice from, itself first (null = no rule set, any place). */
  const [takeFrom, setTakeFrom] = useState<string[] | null>(null);
  // 2026-12-01: another store's rice in a sale is for the owner or a manager; a counter sells its own store's stock.
  const [mayTakeOther, setMayTakeOther] = useState(() => ["OWNER", "MANAGER"].includes(savedCopy<{ role?: string }>("/admin/me/rice")?.role ?? ""));
  const [locationId, setLocationId] = useState("");
  const [homeLocationId, setHomeLocationId] = useState<string | null>(null);
  const [storeItems, setItems] = useState<Item[]>([]); // the store's price list, before the customer's own prices (`items`)
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [cleared, setCleared] = useState(0); // bumps to empty the search after an item goes in
  const [cart, setCart] = useState<CartLine[]>(() => savedCart()?.cart ?? []);
  const [editing, setEditing] = useState<CartLine | null>(null);
  const [editIdx, setEditIdx] = useState<number | null>(null); // which cart line is being edited (null = adding a new one)
  const [holds, setHolds] = useState<Held[]>(() => loadHolds());
  const [showHeld, setShowHeld] = useState(false);
  const [step, setStep] = useState<"pick" | "check" | "pay" | "done">("pick");
  const [pay, setPay] = useState<Pay | null>(null);
  // The owner selling: who keeps the cash of this sale — this store's drawer, or the owner (then it is
  // written as handed to the owner at once, so the store's Close day still balances).
  const [cashTo, setCashTo] = useState<"" | "drawer" | "owner">("");
  const [tendered, setTendered] = useState("");
  const [reference, setReference] = useState("");
  const [parts, setParts] = useState<SplitPart[]>([{ method: "cash", amount: "", reference: "" }, { method: "gcash", amount: "", reference: "" }]);
  const [customerId, setCustomerId] = useState(() => { const w = savedCart()?.who; return savedCart()?.cart.length && w && w !== WALK_IN ? w : ""; });
  const [customerSig, setCustomerSig] = useState<string | null>(null);
  const [newCust, setNewCust] = useState(false);       // the "New customer" mini form in the credit step
  const [paper, setPaper] = useState(false);
  const [slipNo, setSlipNo] = useState("");
  const [slipTime, setSlipTime] = useState("");
  const [slipPhoto, setSlipPhoto] = useState<string | null>(null);
  const [staffSig, setStaffSig] = useState<string | null>(null);
  const [last, setLast] = useState<{ status: "COMPLETED" | "WAITING_OWNER" | "DECLINED"; /** Saved on this tablet, not sent yet. */ offline?: boolean; /** Printed on the receipt; empty = walk-in. */ customerName?: string | null; smsStatus: string | null; /** Not there for a sale kept on this tablet. */ orderId?: string; orderNumber: string; totalMinor: number; changeMinor: number; lines: { name: string; soldBy: string | null; quantity: number; grams: number | null; unitPriceMinor?: number | null; lineTotalMinor: number }[]; /** How it was paid, for the receipt. */ payLabel?: string | null; tenderedMinor?: number | null; releases: { docNumber: string }[]; zeroCheck: { productId: string; name: string }[]; belowCost?: string[]; /** What came off, by name. */ discounts?: { name: string; amountMinor: number }[]; /** The suki card after this sale. */ suki?: ReturnType<typeof sukiAfter>; /** Whose senior citizen or PWD discount it was. */ statutory?: (Omit<StatutoryPerson, "usedMinor"> & { offMinor: number }) | null } | null>(null);
  const [checking, setChecking] = useState<{ productId: string; name: string } | null>(null);
  // "Open a sack" (sell per kilo): the kilo rice whose sack to open (null = choose it first, from the "Open sacks" button);
  // `addAfter` = a tap on it asked for one more kilo. `openCount` = how many sacks (filling the display rack).
  // A display rack can take several rice: `sackId` = the rice chosen to go in (null = ask, when there is a choice).
  const [opening, setOpeningRaw] = useState<{ kiloId: string | null; sackId?: string | null; addAfter: boolean } | null>(null);
  const [openCount, setOpenCount] = useState(1);
  const setOpening = (o: { kiloId: string | null; sackId?: string | null; addAfter: boolean } | null) => { setOpeningRaw(o); setOpenCount(1); };
  const [openBusy, setOpenBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // An error stands above the sale: on a phone, bring it into view (the button that caused it is far below).
  const errRef = useRef<HTMLDivElement | null>(null);
  const [newItem, setNewItem] = useState(false);
  const keyRef = useRef<string | null>(savedCart()?.key ?? null);
  const [drawerOpen, setDrawerOpen] = useState<boolean | null>(null);
  const offline = useOffline();
  const [shiftRequired, setShiftRequired] = useState(true); // the owner can switch this off in Settings
  const [storeName, setStoreName] = useState("");
  // What the done screen needs to text the customer, kept after the cart is cleared.
  const [textInfo, setTextInfo] = useState<{ customerId: string; name: string | null; phone: string | null; balanceAfterMinor: number } | null>(null);
  const [textPhone, setTextPhone] = useState("");
  // A customer picked at the counter: their special prices apply (a sale kept on this tablet keeps its customer).
  const [priceCustomer, setPriceCustomer] = useState(() => { const w = savedCart()?.who; return savedCart()?.cart.length && w && w !== WALK_IN ? w : ""; });
  const [own, setOwn] = useState<{ who: string; prices: Map<string, number> }>({ who: "", prices: new Map() });
  // Less used choices stay folded away until asked for, so the screen shows one clear next step.
  const [morePay, setMorePay] = useState(false);
  const [priceText, setPriceText] = useState(""); // what is typed on the price pad while a line is open
  // Kilo rice: the line's amount typed on the pad (kilos, or pesos worth) instead of its price.
  const [editWhat, setEditWhat] = useState<"price" | "kilos">("price");
  const [amountText, setAmountText] = useState("");
  const [fromOpen, setFromOpen] = useState(false);
  const [seesCost, setSeesCost] = useState(false);
  const [promo, setPromo] = useState<QuotaPromo>(PROMO_OFF); // the owner's quota promo (Settings), saved with the price list
  const [hubPrices, setHubPrices] = useState<LevelRules | null>(null); // SE Corp Hub's price list is used here; it comes with the price list too
  // Who is buying: their own prices go on the buttons. A credit sale may name them only while paying.
  const buyerId = pay === "utang" ? customerId : priceCustomer;
  const ownPrices = buyerId && own.who === buyerId ? own.prices : null;
  const specialCount = ownPrices?.size ?? 0;
  // A customer's own price beats the store's. With the hub's list the lower one wins: a regular never pays more than a stranger.
  const items = useMemo(() => (ownPrices?.size ? storeItems.map((i) => {
    const mine = ownPrices.get(i.id);
    return mine === undefined ? i : { ...i, priceMinor: hubPrices ? Math.min(mine, i.priceMinor) : mine };
  }) : storeItems), [storeItems, ownPrices, hubPrices]);
  // The buyer's suki card, from SE Corp Hub; null = nothing to show. Used only when staff tap "Use it".
  const [sukiCard, setSukiCard] = useState<SukiCard | null>(null);
  const [useSuki, setUseSuki] = useState(false);
  const sukiAsk = useRef(0); // only the customer chosen last
  const readSuki = useCallback(async (who: string, at: string) => {
    const ask = ++sukiAsk.current;
    try {
      const res = await fetch(`${API_URL}/admin/benta/suki-card?customerId=${encodeURIComponent(who)}&locationId=${encodeURIComponent(at)}`, { headers: adminHeaders() });
      const d = res.ok ? ((await res.json()) as { card?: SukiCard | null }) : null;
      if (ask === sukiAsk.current) setSukiCard(d?.card ?? null);
    } catch { /* no signal: the sale goes on without the card */ }
  }, []);
  useEffect(() => { sukiAsk.current++; setSukiCard(null); setUseSuki(false); }, [buyerId, locationId]);
  useEffect(() => { if (buyerId && !isNewId(buyerId) && locationId && !offline) void readSuki(buyerId, locationId); }, [buyerId, locationId, offline, readSuki]);
  // A promo code of SE Corp Hub on this sale. It can be typed only where one runs today (takesCodes, with the price list).
  const [takesCodes, setTakesCodes] = useState(false);
  const [promoCode, setPromoCode] = useState<UsedCode | null>(null);
  useEffect(() => { setPromoCode(null); }, [locationId]);
  // A senior citizen or PWD buying, where the owner turned their discount on (Settings; it comes with the price list).
  const [takesStatutory, setTakesStatutory] = useState(false);
  const [statutory, setStatutory] = useState<StatutoryPerson | null>(null);
  const keptBelow = useRef(new Set<string>()); // below-cost prices someone chose to sell at anyway
  const sameSpot = useMemo(() => tapGuard(), []); // two quick taps on one spot = the same rice, even when the list moved
  // Owner: "Start a sale" asks the store and who is buying first; both start empty for every sale.
  const [mustChoose, setMustChoose] = useState(() => choosesEachSale(savedCopy<{ role?: string }>("/admin/me/rice")?.role));
  // Only the owner may keep a sale's cash ("Who keeps the cash?"), not a manager.
  const [ownerLogin, setOwnerLogin] = useState(() => savedCopy<{ role?: string }>("/admin/me/rice")?.role === "OWNER");
  const [storePicked, setStorePicked] = useState(() => !!savedCart()?.cart.length);
  const [walkIn, setWalkIn] = useState(() => (savedCart()?.cart.length ? (savedCart()?.who ?? WALK_IN) === WALK_IN : false));
  const [startOpen, setStartOpen] = useState(() => !savedCart()?.cart.length);
  // "All · Lipa · Bauan" above the customer list: starts on the town of the store this sale is at (2026-11-22), for
  // every new sale; the owner's own choice of store first ("Selling at which store?").
  const sellTown = mustChoose && !storePicked && locations.length > 1 ? null : storeArea(locations.find((l) => l.id === locationId)?.name);
  const [area, setArea] = useCustomerArea(sellTown, cart.length === 0 && !priceCustomer);
  // Open day + Close day (Z-read): while the store's day is not open, the price list steps aside.
  const [dayState, setDayState] = useState<DayState>("off");
  // "Cash in" / "Expense": drawer money that is not a sale (on the Z-read).
  const [drawer, setDrawer] = useState<DrawerKind | null>(null);

  // PC keyboard shortcuts (F1 search, F8 next step …): Settings → Keyboard shortcuts. The tablet has no keyboard: nothing changes there.
  const keysCfg = usePosKeys();
  const [keysHelp, setKeysHelp] = useState(false);
  const screenRef = useRef<HTMLDivElement | null>(null);

  const catalogAsk = useRef(0); // only the latest location asked for may fill the screen
  /** The price list of a location: the copy saved on this tablet at once, then the server's. Returns the location shown. */
  const loadCatalog = useCallback(async (loc?: string): Promise<string | null> => {
    const q = loc ? `?locationId=${encodeURIComponent(loc)}` : "";
    const ask = ++catalogAsk.current;
    let shown: string | null = null;
    const show = (d: ApiBody) => {
      if (ask !== catalogAsk.current || !d?.products) return;
      setLocations((d.locations as Loc[]).filter((l) => (l as { type?: string }).type !== "BUFFER"));
      setTakeFrom(Array.isArray(d.takeFrom) ? (d.takeFrom as string[]) : null);
      // Sales and opened sacks still waiting on this tablet are not in the server's (or the saved) numbers yet.
      const list = d.products as Item[];
      setItems(takeOffShelf(list, waitingShelf([...queuedSteps(), ...heldSteps()], list)));
      setSeesCost(d.seesCost === true);
      setPromo(promoFrom(d.quotaPromo as Parameters<typeof promoFrom>[0]));
      setHubPrices((d.hubPrices as LevelRules | null | undefined) ?? null);
      setTakesCodes(d.takesCodes === true);
      setTakesStatutory(d.statutory === true);
      shown = (d.location as Loc).id;
      setLocationId(shown);
    };
    // Offline in the store: the last product list and prices saved on this tablet.
    const d = await savedThenFresh<ApiBody>(`/admin/benta/catalog${q}`, show);
    // A login with no store yet: the banner at the top already says why nothing loads.
    if (!d?.products && ask === catalogAsk.current && !hasNoStoreYet(getAdminRole())) setError(errText(d, "Could not load the products — connect to the internet once so the tablet can save them"));
    return shown;
  }, []);

  /** A customer's own prices on the product buttons. */
  const ownAsk = useRef(0); // only the customer chosen last
  const putSpecialPrices = async (id: string) => {
    const ask = ++ownAsk.current;
    if (!id || isNewId(id)) return; // a customer just added has no special prices yet
    const d = await cachedGet<{ prices?: { productId: string; priceMinor: number }[] }>(`/admin/benta/customer-prices?customerId=${encodeURIComponent(id)}`);
    if (ask === ownAsk.current) setOwn({ who: id, prices: new Map((d?.prices ?? []).map((x) => [x.productId, x.priceMinor])) });
  };
  // Choosing a customer at the start of a sale puts their special prices on the product buttons.
  const pickPriceCustomer = async (id: string) => {
    setPriceCustomer(id); setCustomerId(id); setCustomerSig(null);
    await putSpecialPrices(id);
  };
  /** The credit customer named while paying: the sale is worked out again with what they pay. */
  const pickCreditCustomer = (id: string) => { setCustomerId(id); setCustomerSig(null); void putSpecialPrices(id); };
  // "Start a sale": both answers given, the price list shows by itself (no extra tap).
  const startStore = async (id: string) => {
    setStorePicked(true);
    rememberStore(id);
    if (walkIn || priceCustomer) setStartOpen(false);
    if (id === locationId) return;
    await loadCatalog(id);
    await putSpecialPrices(priceCustomer);
  };
  const startWho = (who: string) => {
    if (who === WALK_IN) {
      setWalkIn(true);
      if (priceCustomer) void pickPriceCustomer("");
    } else {
      setWalkIn(false);
      void pickPriceCustomer(who);
    }
    if (who && storePicked) setStartOpen(false);
  };
  /** "New customer" in "Who is buying?": put on the list at once when online; with no internet the name goes with the sale. */
  const addNewCustomer = async (name: string, phone: string, town: string, byVoice = false): Promise<string | null> => {
    const known = customers.find((c) => !isNewId(c.id) && sameName(c.name, name));
    if (known) { startWho(known.id); toast(`${known.name ?? name} is already on the list — chosen`); return null; }
    const row = (id: string): Customer => ({ id, name, phone: phone || null, address: town || null, creditApproved: false, creditLimitMinor: 0, creditBalanceMinor: 0 });
    if (!offline) {
      const stop = new AbortController();
      const timer = setTimeout(() => stop.abort(), 8000); // a sleeping server: keep the name on the tablet instead of waiting
      try {
        const res = await fetch(`${API_URL}/admin/pos/quick-customer`, { method: "POST", headers: { "Content-Type": "application/json", ...adminHeaders() }, body: JSON.stringify({ name, phone: phone || undefined, address: town || undefined, locationId: locationId || undefined, via: byVoice ? "POS_VOICE" : "POS" }), signal: stop.signal });
        const d = (await res.json().catch(() => null)) as ApiBody | null;
        if (res.ok && d?.id) {
          const id = String(d.id);
          setCustomers((cs) => (cs.some((c) => c.id === id) ? cs : [...cs, row(id)].sort((a, b) => (a.name ?? "").localeCompare(b.name ?? ""))));
          startWho(id);
          toast(`Added: ${name}`);
          return null;
        }
        if (res.status >= 400 && res.status < 500) return errText(d, "Could not add this customer");
      } catch { /* no signal: keep the name on the tablet */ } finally { clearTimeout(timer); }
    }
    const id = `${NEW_ID}${name}`;
    setCustomers((cs) => (cs.some((c) => c.id === id) ? cs : [...cs, row(id)]));
    startWho(id);
    toast(`${name} is chosen. They go on the customer list when the internet is back.`);
    return null;
  };

  useEffect(() => {
    (async () => {
      // A kept cart belongs to the location it was started at; the person's home location comes first.
      const kept = savedCart();
      const where = (home: string | null | undefined) => home ?? (kept?.cart.length ? kept.locationId : undefined);
      // Ask for the price list right away, for the home location this tablet saved last time,
      // instead of waiting for "who am I" first (one server answer less before prices show).
      const savedMe = savedCopy<{ homeLocationId?: string | null; role?: string }>("/admin/me/rice");
      // The owner (no home store): the store they last sold at on this tablet.
      const ownerStore = !savedMe?.homeLocationId && choosesEachSale(savedMe?.role) ? rememberedStore() ?? undefined : undefined;
      const guess = where(savedMe?.homeLocationId) ?? ownerStore;
      const catalog = loadCatalog(guess);
      const firstAsk = catalogAsk.current;
      void savedThenFresh<{ name?: string }>("/admin/settings", (d) => setStoreName(d?.name ?? ""));
      void savedThenFresh<{ customers?: Customer[] }>("/admin/customers", (cs) => setCustomers((cs?.customers ?? []) as Customer[]));
      const me = await cachedGet<{ homeLocationId?: string | null; role?: string }>("/admin/me/rice");
      setHomeLocationId(me?.homeLocationId ?? null);
      if (me) { setMustChoose(choosesEachSale(me.role) && !me.homeLocationId); setOwnerLogin(me.role === "OWNER"); setMayTakeOther(me.role === "OWNER" || me.role === "MANAGER"); }
      const ownerWant = me && !me.homeLocationId && choosesEachSale(me.role) ? rememberedStore() ?? undefined : undefined;
      const want = where(me?.homeLocationId) ?? ownerWant;
      const shown = await catalog;
      // A sale kept on this tablet for a customer: their special prices back on the buttons.
      const keptWho = kept?.cart.length && kept.who && kept.who !== WALK_IN ? kept.who : "";
      // The saved guess was wrong (home location changed): show the right one, unless staff already picked a location.
      let showing = shown;
      if (catalogAsk.current === firstAsk && want !== guess && want !== shown) showing = await loadCatalog(want);
      // The owner's store from last time is on screen: it counts as chosen (Change is on the start card).
      if (ownerWant && showing === ownerWant) setStorePicked(true);
      if (keptWho) await putSpecialPrices(keptWho);
    })().catch(() => setError("Could not load"));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the screen opens
  }, [loadCatalog]);

  useEffect(() => {
    try {
      if (cart.length === 0) window.sessionStorage.removeItem(cartKey());
      else if (locationId) window.sessionStorage.setItem(cartKey(), JSON.stringify({ locationId, cart, key: keyRef.current, who: priceCustomer || WALK_IN }));
    } catch { /* convenience only */ }
  }, [cart, locationId, priceCustomer]);

  const checkDrawer = useCallback(async () => {
    // The drawer rule is each store's own ("This store" in Settings).
    const r = await cachedGet<{ session?: unknown; required?: boolean }>(`/admin/registers/current${locationId ? `?locationId=${encodeURIComponent(locationId)}` : ""}`);
    setDrawerOpen(r ? !!r.session : null);
    setShiftRequired(r?.required !== false);
  }, [locationId]);
  useEffect(() => { if (pay === "cash") void checkDrawer(); }, [pay, checkDrawer]);

  const receiptSlip = (l: NonNullable<typeof last>) => saleReceipt({ ...l, sukiCard: l.suki?.card }, storeName || "SAM STORE", locationId);
  // "Print the receipt right after each sale" (Printer settings on this phone): once per sale.
  const printedFor = useRef<string | null>(null);
  useEffect(() => {
    if (step !== "done" || !last || last.status === "DECLINED" || printedFor.current === last.orderNumber) return;
    printedFor.current = last.orderNumber;
    if (getPrinterSettings().autoPrint) printSlip(receiptSlip(last));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, last]);

  const wide = useMediaQuery(SELL_WIDE);
  // Tablet or PC: the screen is exactly the space between the bars (no page scroll); only the product list scrolls.
  const fit = useMediaQuery(FIT);
  const fitRef = useFitHeight<HTMLDivElement>(fit && step !== "done");
  // Upright, a long sale can take the whole screen ("See whole order"); "Back to price list" brings the list back.
  const [orderBigOn, setOrderBig] = useState(false);
  // Every line taken out on the Check card: back to the price list.
  useEffect(() => { if (step === "check" && cart.length === 0) setStep("pick"); }, [step, cart.length]);
  useEffect(() => { if (cart.length === 0) setOrderBig(false); }, [cart.length]);
  // Upright the sale shows 3 lines (they scroll), so the price list keeps its room; "See cart" shows them all.
  const linesRef = useLinesCap<HTMLUListElement>(fit && !wide && !orderBigOn && step === "pick", cart.length);
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  /** How much of a product is already in this sale: pieces for sacks, grams for loose rice (all its lines together). */
  const inSale = (productId: string) => cart.filter((l) => l.productId === productId).reduce((n, l) => {
    const it = byId.get(l.productId);
    return n + (it?.loose ? lineOf(it, l).grams ?? 0 : Number(l.value) || 0);
  }, 0);
  /** Open a sale line's price card. The pad starts on the price the line has now (the usual one, or the one already chosen). */
  const startEdit = (l: CartLine, idx: number | null) => {
    const usual = byId.get(l.productId)?.priceMinor ?? 0;
    setPriceText(String((l.price ?? (idx === null ? null : listAt[idx]) ?? usual) / 100));
    // A price that already differs (e.g. "Fix selling price" from the below-cost question) gets a reason chosen too.
    const differs = l.price !== undefined && l.price !== usual;
    setEditing(differs && !reasonOk(l.reason) ? { ...l, reason: lastReason() } : l); setEditIdx(idx); setFromOpen(!!l.sourceLocationId); setEditWhat("price");
  };
  /** The kilos on a kilo-rice line: type 2.5 kg, or "₱100 worth". */
  const startKilos = (l: CartLine, idx: number) => {
    setAmountText(l.mode === "PIECE" ? "1" : l.value);
    setEditing(l); setEditIdx(idx); setFromOpen(false); setEditWhat("kilos");
  };
  const here = locations.find((l) => l.id === locationId);
  // "Take from another store" offers only the places the owner allowed, in the owner's order.
  const fromChoicesAll = takeFrom ? takeFrom.map((id) => locations.find((l) => l.id === id)).filter((l): l is Loc => !!l) : locations;
  // A counter login: only the stores the owner listed for this store (no list = its own store only).
  const fromChoices = mayTakeOther || takeFrom ? fromChoicesAll : fromChoicesAll.filter((l) => l.id === locationId);
  // The warehouse keeps rice, it does not sell: it is never offered under "Selling at" (it stays a place to take rice from).
  const sellPlaces = locations.filter((l) => l.type !== "WAREHOUSE");
  const code = (id: string) => { const l = locations.find((x) => x.id === id); return l?.code ?? l?.name ?? "?"; };
  // Quota promo: enough sacks of the chosen groups in this sale and each of them is cheaper. It goes to
  // the server as a price change with the reason "Quota promo"; a price someone typed is left alone.
  const promoLines = cart.map((l) => {
    const it = byId.get(l.productId);
    return { categoryId: it?.categoryId, isSack: l.mode === "PIECE" && !!it?.gramsPerUnit && !it.loose, quantity: Number(l.value) || 0, listMinor: it?.priceMinor ?? 0, manualPrice: l.price !== undefined };
  });
  const promoAt = promoPrices(promoLines, promo);
  const sacksForPromo = promoSacks(promoLines, promo);
  // SE Corp Hub's price list (then there is no quota promo): enough sacks, or a Reseller or Suki buying, and the lower
  // price goes on by itself. The server works it out again with the same rules (lib/price-levels.ts).
  const buyer = customers.find((c) => c.id === buyerId);
  const isSpecial = !!hubPrices && !!buyer?.hubTag;
  const levelLines: LevelLine[] = cart.map((l) => {
    const it = byId.get(l.productId);
    return { name: it?.name ?? "", loose: !!it?.loose, gramsPerUnit: it?.gramsPerUnit ?? null, quantity: it?.loose ? lineOf(it, l).grams ?? 0 : Number(l.value) || 0, usualMinor: it?.priceMinor ?? 0, prices: it?.levels, fixed: l.price !== undefined };
  });
  // "Suki: Special price. Own price on 2 items."
  const tagLine = isSpecial ? <><strong className="text-success">{buyer.hubTag}: Special price.</strong>{specialCount > 0 && ` Own price on ${specialCount} ${specialCount === 1 ? "item" : "items"}, when lower.`}</> : null;
  const byList = hubPrices ? levelSale(hubPrices, levelLines, isSpecial) : null;
  const nextPrice = hubPrices ? nextLevel(hubPrices, levelLines, isSpecial) : null;
  const listAt = cart.map((_, i) => byList?.each[i] ?? null);
  const priced: CartLine[] = cart.map((l, i) => (promoAt[i] != null ? { ...l, price: promoAt[i]!, reason: PROMO_REASON } : listAt[i] != null ? { ...l, price: listAt[i]!, reason: pagePriceReason(byList!.level) } : l));
  const computed = priced.map((l) => lineOf(byId.get(l.productId), l));
  const itemsMinor = computed.reduce((s, c) => s + c.totalMinor, 0);
  // What comes off: a promo code first, then the suki reward. 0 = none.
  const sacks = saleSacks(levelLines);
  const codeCould = codeOff(promoCode, itemsMinor, sacks, offline);
  const sukiCould = sukiOff(sukiCard, useSuki, itemsMinor - codeCould, offline);
  // A senior citizen or PWD gets the bigger one, their 5% or the promos, never both. A promo that is not used stays theirs.
  const seniorCould = statutory ? statutoryOff(priced.map((l, i) => {
    const it = byId.get(l.productId);
    const regular = storeItems.find((x) => x.id === l.productId)?.priceMinor ?? 0;
    return { totalMinor: computed[i]!.totalMinor, unitMinor: l.price ?? it?.priceMinor ?? 0, regularUnitMinor: regular, units: computed[i]!.units, loose: !!it?.loose };
  }), statutory.usedMinor) : 0;
  const seniorMinor = seniorCould > codeCould + sukiCould ? seniorCould : 0;
  const codeMinor = seniorMinor ? 0 : codeCould;
  const suki = seniorMinor ? 0 : sukiCould;
  const total = itemsMinor - codeMinor - suki - seniorMinor;
  const change = pay === "cash" && tendered ? toMinor(tendered) - total : 0;
  const customer = customers.find((c) => c.id === customerId);
  // A customer with a limit who would pass it must pay first (the server refuses it too).
  const overLimit = !!customer && !customer.creditUnlimited && customer.creditLimitMinor > 0 && customer.creditBalanceMinor + total > customer.creditLimitMinor;

  const reset = () => {
    keyRef.current = null;
    try { window.sessionStorage.removeItem(cartKey()); } catch { /* convenience only */ }
    // A customer added with no internet: once online, the list from the server has them for real.
    if (isNewId(priceCustomer) && !offline) void savedThenFresh<{ customers?: Customer[] }>("/admin/customers", (cs) => { if (cs?.customers) setCustomers(cs.customers as Customer[]); });
    setPriceCustomer("");
    setCart([]); setStep("pick"); setPay(null); setCashTo(""); setTendered(""); setReference(""); setParts([{ method: "cash", amount: "", reference: "" }, { method: "gcash", amount: "", reference: "" }]); setCustomerId(""); setCustomerSig(null);
    setPaper(false); setMorePay(false); setSlipNo(""); setSlipTime(""); setSlipPhoto(null); setStaffSig(null); setError(null); setPromoCode(null); setStatutory(null);
    // The next sale starts at the customer again; the store stays (shown with Change on the start card, 2026-11-22).
    setStorePicked(!!locationId && rememberedStore() === locationId); setWalkIn(false); setStartOpen(true);
  };

  const allPay = morePay || pay === "maya" || pay === "bank" || pay === "split";
  const takesCash = pay === "cash" || (pay === "split" && parts.some((x) => x.method === "cash" && toMinor(x.amount || "0") > 0));
  const asksCashTo = ownerLogin && takesCash;
  // The drawer rule is about cash that goes INTO the drawer: cash the owner keeps does not wait for it.
  const drawerShut = drawerOpen === false && shiftRequired && !(asksCashTo && cashTo === "owner");
  // Why Finish sale is still grey, in the order the counter fixes it (shown under the button).
  const whyNot = !pay || busy ? null
    : pay === "cash" && drawerShut ? (asksCashTo && !cashTo ? "Choose who keeps the cash, or open the cash drawer first." : "Open the cash drawer first.")
    : pay === "cash" && !tendered ? "Tap Exact or enter the cash received first."
    : pay === "cash" && toMinor(tendered) < total ? "The cash received is less than the total."
    : asksCashTo && !cashTo ? "Choose who keeps the cash."
    : null;
  const canSubmit = total > 0 && !!pay && !busy
    && (!asksCashTo || !!cashTo)
    && (pay !== "cash" || (!!tendered && toMinor(tendered) >= total))
    && (!needsRef(pay) || reference.trim().length >= 4)
    && (pay !== "split" || (parts.reduce((s, x) => s + toMinor(x.amount || "0"), 0) === total && parts.every((x) => toMinor(x.amount || "0") > 0 && (x.method === "cash" || x.reference.trim().length >= 4))))
    && (pay !== "utang" || (!!customer && !!customerSig && !overLimit))
    && (!paper || (!!slipNo.trim() && !!slipTime && !!slipPhoto && !!staffSig));

  const submit = async () => {
    if (!canSubmit || !pay) return;
    setBusy(true); setError(null);
    if (!keyRef.current) keyRef.current = newSaleKey();
    // Keep the key with the cart: if the answer is lost and staff come back later, a retry is still one sale.
    try { window.sessionStorage.setItem(cartKey(), JSON.stringify({ locationId, cart, key: keyRef.current })); } catch { /* convenience only */ }
    const signatures: Record<string, unknown>[] = [];
    if (pay === "utang" && customerSig) signatures.push({ signerKind: "CUSTOMER", signerName: customer?.name ?? "Customer", imagePng: customerSig });
    if (paper && staffSig && slipPhoto) signatures.push({ signerKind: "STAFF", imagePng: staffSig }, { signerKind: "SLIP_PHOTO", imagePng: slipPhoto });
    // The buyer's name for the receipt (a customer added with no internet is still "new:<name>" here).
    const buyerId = pay === "utang" ? customerId : priceCustomer;
    const buyerName = buyerId ? (customers.find((c) => c.id === buyerId)?.name?.trim() || (isNewId(buyerId) ? buyerId.slice(NEW_ID.length) : null)) : null;
    const payLabel = pay ? PAY_LABEL[pay] : null;
    const tenderedMinor = pay === "cash" && tendered ? toMinor(tendered) : null;
    const body = {
      idempotencyKey: keyRef.current, locationId,
      lines: priced.map((l) => ({
        productId: l.productId, sourceLocationId: l.sourceLocationId ?? undefined,
        ...(l.mode === "PIECE" ? { quantity: Number(l.value) } : l.mode === "KILO" ? { kilos: l.value } : { amountMinor: toMinor(l.value) }),
        ...(l.price !== undefined && l.price !== byId.get(l.productId)?.priceMinor
          ? { unitPriceMinorOverride: l.price, priceOverrideReason: l.reason?.trim() }
          : { shownPriceMinor: byId.get(l.productId)?.priceMinor ?? undefined }), // what the customer was told, if the price changes before this arrives
      })),
      payment: {
        method: pay, tenderedMinor: pay === "cash" && tendered ? toMinor(tendered) : undefined, reference: needsRef(pay) ? reference.trim() : undefined,
        ...(pay === "split" ? { tenders: parts.map((x) => ({ method: x.method, amountMinor: toMinor(x.amount || "0"), reference: x.method === "cash" ? undefined : x.reference.trim() })) } : {}),
      },
      ...(pay !== "utang" && isNewId(priceCustomer)
        ? { newCustomerName: customers.find((c) => c.id === priceCustomer)?.name ?? priceCustomer.slice(NEW_ID.length), newCustomerPhone: customers.find((c) => c.id === priceCustomer)?.phone ?? undefined, newCustomerAddress: customers.find((c) => c.id === priceCustomer)?.address ?? undefined }
        : { customerId: pay === "utang" ? customerId : priceCustomer || undefined }),
      paperSlip: paper ? { slipNo: slipNo.trim(), occurredAt: new Date(slipTime).toISOString() } : undefined,
      ...(asksCashTo && cashTo === "owner" ? { cashToOwner: true } : {}),
      ...(suki ? { sukiOffMinor: suki } : {}),
      ...(promoCode && codeMinor ? { promoCode: { code: promoCode.code, offMinor: codeMinor, phone: promoCode.phone } } : {}),
      ...(statutory && seniorMinor ? { statutory: { ...statutory, offMinor: seniorMinor } } : {}),
      signatures,
      soldAt: new Date().toISOString(), // a sale that waits offline keeps its real time
    };
    const senior = statutory && seniorMinor ? { type: statutory.type, id: statutory.id, name: statutory.name, offMinor: seniorMinor } : null;
    try {
      // Rice Ops M10: with no signal the sale waits on the phone and is sent later — once (same key).
      // A sale with a promo code or the suki reward is never kept: the hub has to give it.
      const sent = await sendStep("/admin/benta", body, `Sale ${peso(total)}`, undefined, codeMinor > 0 ? "promo code" : suki > 0 && "suki reward");
      if (sent.status === "queued") {
        // Offline: the sale is done at the counter — show it and print the receipt from this tablet.
        setLast({
          status: "COMPLETED", offline: true, smsStatus: null, orderNumber: offlineRef(keyRef.current), totalMinor: total, changeMinor: Math.max(0, change),
          lines: priced.map((l) => {
            const it = byId.get(l.productId);
            const c = lineOf(it, l);
            return { name: it?.name ?? "Item", soldBy: l.mode === "PIECE" ? "PIECE" : "WEIGHT", quantity: c.units, grams: c.grams, unitPriceMinor: l.price ?? it?.priceMinor ?? null, lineTotalMinor: c.totalMinor };
          }),
          releases: [], zeroCheck: [], customerName: buyerName, payLabel, tenderedMinor, suki: sukiAfter(sukiCard, total, 0),
          ...(senior ? { statutory: senior, discounts: [{ name: statutoryName(senior.type), amountMinor: senior.offMinor }] } : {}),
        });
        setTextInfo(null);
        // What this sale took leaves the shelf on this tablet too (the server catalog cannot be read offline),
        // so "left" on the buttons stays true and kilo rice still asks to open a sack when it runs low.
        setItems((prev) => takeOffShelf(prev, priced.map((l) => ({ productId: l.productId, units: lineOf(byId.get(l.productId), l).units, at: l.sourceLocationId ?? locationId }))));
        keyRef.current = null;
        try { window.sessionStorage.removeItem(cartKey()); } catch { /* convenience only */ }
        setStep("done");
        return;
      }
      const d = sent.data as ApiBody | null;
      if (!sent.ok || !d) {
        if (/cash drawer/i.test(String(d?.message ?? ""))) setDrawerOpen(false);
        const why = errText(d, "The sale did not go through");
        setError(why);
        // The prices changed since this tablet read them (the store's, the hub's or the customer's own): read them again, and show the order at the new ones.
        if (/prices changed/i.test(why)) {
          await Promise.all([loadCatalog(locationId), savedThenFresh<{ customers?: Customer[] }>("/admin/customers", (cs) => { if (cs?.customers) setCustomers(cs.customers); }), putSpecialPrices(buyerId)]);
          setStep("check");
        }
        // The card was used somewhere else, or the owner changed the reward: read it again, and show the order without it.
        if (sent.data && suki && /suki reward (was already|changed)/i.test(why)) {
          setUseSuki(false);
          setError(`${why} It is off this sale now.`);
          await readSuki(buyerId, locationId);
          setStep("check");
        }
        // The same for a promo code the hub refused: used up, used by this customer already, or changed.
        if (sent.data && codeMinor && /^the promo code/i.test(why)) {
          setPromoCode(null);
          setError(`${why} It is off this sale now.`);
          setStep("check");
        }
        // They bought at another store of this business a moment ago, or a price changed: ask again what they used.
        if (sent.data && statutory && /^the senior or PWD discount changed/i.test(why)) {
          await giveStatutory(statutory);
          setStep("check");
        }
        return;
      }
      setLast({ ...(d as unknown as NonNullable<typeof last>), customerName: buyerName, payLabel, tenderedMinor, suki: sukiAfter(sukiCard, Number(d.totalMinor) || total, suki), statutory: senior });
      setTextInfo(pay === "utang" && customer ? { customerId: customer.id, name: customer.name, phone: customer.phone, balanceAfterMinor: customer.creditBalanceMinor + total } : null);
      setTextPhone(customer?.phone ?? "");
      toast(d.status === "WAITING_OWNER" ? `Waiting for the owner: ${String(d.orderNumber)}` : `Sold: ${String(d.orderNumber)}`);
      keyRef.current = null;
      try { window.sessionStorage.removeItem(cartKey()); } catch { /* convenience only */ }
      setStep("done");
      await loadCatalog(locationId);
    } catch {
      setError("No signal — try again. The sale will not be counted twice.");
    } finally {
      setBusy(false);
    }
  };

  // Keys for the last line of the sale (+ / − / Delete), the same as its − / + / trash buttons.
  usePosKeyboard(screenRef, keysCfg, {
    step,
    more: () => { if (cart.length) bump(cart.length - 1, 1); },
    less: () => { if (cart.length) bump(cart.length - 1, -1); },
    removeLast: () => setCart((c) => c.slice(0, -1)),
    escape: () => setShowHeld(false),
    help: () => setKeysHelp(true),
  });
  useEffect(() => { if (error) errRef.current?.scrollIntoView({ block: "center" }); }, [error, step]);
  const keysHelpModal = keysHelp && <PosKeysHelp cfg={keysCfg} onClose={() => setKeysHelp(false)} />;
  // Root of both screens: the key caps on the buttons show only here, only on a PC with a mouse (desktop.css).
  const keysRoot = (el: HTMLDivElement | null) => { screenRef.current = el; };

  // ───────────── screens ─────────────

  // Voice ordering (2026-12-19): every line gets its own key, so a spoken follow-up acts on the right one.
  useEffect(() => { if (cart.some((l) => !l.vid)) setCart((c) => c.map((l) => (l.vid ? l : { ...l, vid: newLineKey() }))); }, [cart]);
  const voiceApply = useRef<(plan: VoicePlan) => Promise<string | null>>(async () => null);
  const voiceCtx = (): CardContext => {
    const town = (a: string | null) => (a === "lipa" ? "Lipa" as const : a === "bauan" ? "Bauan" as const : null);
    const counts = usedCounts("pos");
    return {
      screen: "pos",
      items: items.map((i) => ({ id: i.id, name: i.name, loose: i.loose, gramsPerUnit: i.gramsPerUnit, priceMinor: i.priceMinor, stock: i.stock, tracked: i.tracked, levels: i.levels })),
      lines: cart.map((l, i) => ({ key: l.vid ?? `i${i}`, productId: l.productId, mode: l.mode, value: l.value, sourceLocationId: l.sourceLocationId, price: l.price, reason: l.reason })),
      customers: customers.filter((c) => !isNewId(c.id)).map((c) => ({ id: c.id, name: c.name, town: town(customerArea(c)) })),
      locations: locations.map((l) => ({ id: l.id, name: l.name, code: l.code, type: l.type })),
      here: locationId,
      fromIds: fromChoices.map((l) => l.id),
      who: priceCustomer || (walkIn ? WALK_IN : ""),
      mustChooseWho: mustChoose,
      townHere: town(storeArea(here?.name)) ?? "Bauan",
      soldCount: (id) => counts[id] ?? 0,
      hubPrices,
      getsSpecial: (id) => !!customers.find((c) => c.id === id)?.hubTag,
    };
  };
  const voice = useVoiceOrder<{ cart: CartLine[]; who: string }>({
    screen: "pos", locationId, placeName: here?.name ?? "",
    hidden: !locationId || step !== "pick" || (mustChoose && !storePicked && locations.length > 1),
    closed: dayState === "blocked",
    keys: keysCfg.on,
    customers: alphabetical(customers.filter((c) => !isNewId(c.id))).map((c) => ({ id: c.id, name: c.name, town: customerArea(c) === "lipa" ? "Lipa" : customerArea(c) === "bauan" ? "Bauan" : null })),
    getCtx: voiceCtx,
    getCustomer: () => ({ customerId: priceCustomer && !isNewId(priceCustomer) ? priceCustomer : null, newCustomerName: isNewId(priceCustomer) ? priceCustomer.slice(NEW_ID.length) : null }),
    snapshot: () => ({ cart, who: priceCustomer || (walkIn ? WALK_IN : "") }),
    restore: (snap) => {
      setCart(snap.cart);
      const now = priceCustomer || (walkIn ? WALK_IN : "");
      if (snap.who !== now) { if (snap.who) startWho(snap.who); else { setWalkIn(false); if (priceCustomer) void pickPriceCustomer(""); } }
    },
    apply: (plan) => voiceApply.current(plan),
  });

  if (step === "done" && last) {
    return (
      <PosKeysContext.Provider value={keysCfg}>
      <div ref={keysRoot} className={`sell-screen tone-sell sell-done${keysCfg.on ? " pos-keys-on" : ""}`}>
        {keysHelpModal}
        {/* Left, like the steps on Pick items / Check / Pay, so the row does not jump to the middle at the end. */}
        <Steps className="mb-3 steps-start" items={mustChoose ? OWNER_STEPS : STEPS} current={mustChoose ? 4 : 3} />
        {/* Sideways and on a PC: what was sold on the left, what to do next on the right, so "New sale" is on
            screen without scrolling. Upright and on a phone: one column, same order. */}
        <div className="done-grid"><div className="done-left">
        {last.status === "WAITING_OWNER" ? (
          <div className="alert alert-warning">
            <div className="h4 mb-1">Waiting for the owner</div>
            <div>{last.orderNumber} — over the credit limit. The rice is set aside; it will be handed over when the owner approves.</div>
          </div>
        ) : (
          <div className="alert alert-success">
            <div className="h4 mb-1">Sold</div>
            <div>{last.orderNumber}</div>
            {last.offline && <div className="small">Offline — saved on this tablet. Upload it with &quot;Upload now&quot; at the top when you have Wi-Fi.</div>}
            {last.suki && <div className="fw-semibold mt-1"><i className="bi bi-star-fill me-1" aria-hidden="true"></i>Suki card: {last.suki.card}{last.suki.note && <span className="small fw-normal"> · {last.suki.note}</span>}</div>}
            {last.statutory && <div className="fw-semibold mt-1"><i className="bi bi-journal-check me-1" aria-hidden="true"></i>Write in their booklet: {peso(last.statutory.offMinor)} off</div>}
            {last.smsStatus === "QUEUED" && <div className="small">Sending a text to the customer.</div>}
            {last.smsStatus === "SKIPPED" && <div className="small">No text — the customer has no mobile number.</div>}
          </div>
        )}
        <ul className="list-group mb-3" style={{ fontVariantNumeric: "tabular-nums" }}>
          {last.lines.map((l, i) => (
            <li key={i} className="list-group-item d-flex justify-content-between">
              <span>{l.soldBy === "PIECE" || !l.grams ? `${l.quantity} × ` : `${kg(l.grams)} `}{l.name}</span>
              <span className="text-nowrap ms-2">{peso(l.lineTotalMinor)}</span>
            </li>
          ))}
          {(last.discounts ?? []).map((x) => <li key={x.name} className="list-group-item d-flex justify-content-between text-success fw-semibold"><span>{x.name}</span><span>−{peso(x.amountMinor)}</span></li>)}
          <li className="list-group-item d-flex justify-content-between fw-bold" style={{ fontSize: "1.75rem" }}><span>Total</span><span>{peso(last.totalMinor)}</span></li>
          {last.changeMinor > 0 && <li className="list-group-item d-flex justify-content-between change-due text-success"><span>Change to give</span><span>{peso(last.changeMinor)}</span></li>}
        </ul>
        </div><div className="done-right">
        <div className="d-flex flex-wrap gap-2 mb-3">
          <button type="button" className="btn btn-outline-primary btn-lg flex-fill" data-pos-key="print" onClick={() => printSlip(receiptSlip(last))}><i className="bi bi-printer me-1"></i>Print receipt<KeyHint action="print" /></button>
        </div>
        {textInfo && last.status !== "DECLINED" && (
          <div className="card mb-3"><div className="card-body">
            <div className="fw-semibold mb-1">Text {textInfo.name ?? "the customer"} about this utang</div>
            <div className="small text-muted mb-2">Opens your phone's text app with the message ready. Press Send there.</div>
            {!textInfo.phone && (
              <input className="form-control form-control-lg mb-2" inputMode="tel" placeholder="Mobile number (09…)" value={textPhone} onChange={(e) => setTextPhone(e.target.value)} />
            )}
            <button type="button" className="btn btn-outline-primary btn-lg w-100" onClick={() => {
              const text = buildText("credit_sale", {
                storeName: storeName || "SAM STORE", customerName: textInfo.name, reference: last.orderNumber, totalMinor: last.totalMinor, balanceMinor: textInfo.balanceAfterMinor,
                items: last.lines.map((l) => ({ name: l.name, qty: l.soldBy === "PIECE" || !l.grams ? `${l.quantity}×` : kg(l.grams) })),
              });
              const phone = textInfo.phone || textPhone;
              if (!openTextApp({ phone, text, template: "credit_sale", storeCustomerId: textInfo.customerId, documentType: "SALE" })) { toast("That is not a mobile number", "danger"); return; }
              if (!textInfo.phone) void fetch(`${API_URL}/admin/customers/${textInfo.customerId}`, { method: "PATCH", headers: { "Content-Type": "application/json", ...adminHeaders() }, body: JSON.stringify({ phone }) }).catch(() => {});
            }}><i className="bi bi-chat-dots me-1"></i>Text customer</button>
          </div></div>
        )}
        {/* The customer wants it brought home: it goes on the delivery list in the hub. Not for a sale kept on this tablet (no signal). */}
        {last.status === "COMPLETED" && !last.offline && last.orderId && <SendForDelivery orderId={last.orderId} />}
        {(last.belowCost?.length ?? 0) > 0 && (
          <div className="alert alert-warning">Sold below the main store&apos;s cost: {last.belowCost!.join(", ")}. This store still owes the full cost — check the price.</div>
        )}
        {checking ? (
          <QuickCount productId={checking.productId} name={checking.name} loose={!!byId.get(checking.productId)?.loose} locationId={locationId}
            onCancel={() => { setLast({ ...last, zeroCheck: last.zeroCheck.filter((z) => z.productId !== checking.productId) }); setChecking(null); }}
            onDone={async () => { setLast({ ...last, zeroCheck: last.zeroCheck.filter((z) => z.productId !== checking.productId) }); setChecking(null); await loadCatalog(locationId); }} />
        ) : last.zeroCheck.length > 0 && (
          <div className="alert alert-warning">
            <div className="fw-semibold mb-2">Shows as out of stock here: {last.zeroCheck.map((z) => z.name).join(", ")}. Is there any left?</div>
            <div className="d-flex flex-wrap gap-2">
              {last.zeroCheck.map((z) => <button key={z.productId} type="button" className="btn btn-dark" onClick={() => setChecking(z)}>Count {z.name}</button>)}
              <button type="button" className="btn btn-outline-dark" onClick={() => setLast({ ...last, zeroCheck: [] })}>None left</button>
            </div>
          </div>
        )}
        <button className="btn btn-success btn-lg w-100 py-3 done-new" data-pos-key="newSale" data-pos-enter onClick={reset}><i className="bi bi-plus-lg me-1"></i>New sale<KeyHint action="newSale" /></button>
        </div></div>
      </div>
      </PosKeysContext.Provider>
    );
  }

  // The customer picked at the counter (their special prices go on the product buttons): above the sale sideways, beside the steps upright.
  const customerSelect = customers.length > 0 && (
    <div className={wide ? "mb-2" : ""} style={wide ? undefined : { flex: "1 1 16rem", minWidth: 0 }}>
      <div className="d-flex flex-wrap align-items-center gap-2">
      {cart.length === 0 && <CustomerAreaFilter compact customers={customers} area={area} onArea={setArea} />}
      <select className="form-select" style={{ flex: "1 1 14rem", minWidth: 0 }} aria-label="Customer with special prices" disabled={cart.length > 0} value={priceCustomer} onChange={(e) => void pickPriceCustomer(e.target.value)}>
        <option value="">Customer: walk-in (store prices)</option>
        {byArea(customers, area, priceCustomer).map((c) => <option key={c.id} value={c.id}>{nameWithTown(c, c.phone ?? "—")}{tagWords(c, !!hubPrices)}</option>)}
      </select>
      </div>
      {priceCustomer && <div className="small text-muted mt-1">{isSpecial ? tagLine : specialCount > 0 ? `${specialCount} special ${specialCount === 1 ? "price" : "prices"} for this customer.` : "No special prices for this customer — store prices apply."}</div>}
    </div>
  );
  // The product buttons: the search bar stays put, the buttons scroll in their own box, "+ New item" after the last one.
  const finder = (
    <ProductFinder list="pos" items={items} clearSignal={cleared} colClass="col-6 col-md-3" fit={fit}
      lead={wide ? voice.speak("inline") ?? undefined : undefined}
      footer={(
        <div className="text-center mb-2">
          <button type="button" className="btn btn-outline-primary" disabled={offline} onClick={() => setNewItem(true)}>+ New item (not on the list yet){offline && <> · <i className="bi bi-lock"></i> {NEEDS_NET}</>}</button>
        </div>
      )}
      renderTile={(i, view) => {
        const n = inSale(i.id);
        const inText = i.loose ? kg(n) : `${n}`;
        // Only the count of the store in "Selling at" (other stores show only when a line is taken from them).
        // An item whose stock is not counted ("sell any time") has no count to show.
        const left = i.stock[locationId] ?? 0;
        return (
          <PickTile layout={view === "list" ? "row" : "tile"} name={i.name} photoKey={i.photoKey} price={peso(i.loose || !byList ? i.priceMinor : priceAtLevel(i.priceMinor, i.levels, byList.level))} priceNote={i.loose ? "/kg" : undefined}
            countText={n > 0 ? `${inText} in sale` : undefined}
            stock={!i.tracked ? undefined : left <= 0 ? (view === "list" ? "None left" : "None left here") : `${i.loose ? kg(left) : left} left`} stockOut={i.tracked && left <= 0}
            extra={i.forReview ? <span className="badge text-bg-warning">To review</span> : undefined}
            ariaLabel={`Add ${i.loose ? "one kilo of " : ""}${i.name}${n > 0 ? `, ${inText} in this sale` : ""}`}
            onClick={() => void addOne(byId.get(sameSpot(i.id)) ?? i)} />
        );
      }} />
  );
  /**
   * Below cost: ask before the line goes in (or before paying). Resolves true when the line may stay as it is.
   * "Fix selling price" puts the new price on the line card (a reason is still asked for), "Change unit cost"
   * saves the product cost (owner/manager, online), "Sell anyway" is remembered for this price.
   */
  const passesCost = async (l: CartLine, idx: number | null): Promise<boolean> => {
    const it = byId.get(l.productId);
    if (!it) return true;
    const unit = l.price ?? it.priceMinor;
    let floor = it.floorMinor ?? 0;
    // Staff who changed the price may go down to the lowest price only; the server refuses lower (selling/lowest-price.ts).
    const low = !seesCost && l.price !== undefined && l.price !== it.priceMinor ? it.lowestMinor ?? floor : 0;
    const tooLow = low > 0 && unit < low;
    for (;;) {
      if (!tooLow && (!isBelowCost(unit, floor) || keptBelow.current.has(okKey(it.id, unit, floor)))) return true;
      const pick = await askBelowCost({
        name: it.name, priceMinor: unit, costMinor: tooLow ? low : floor, noProceed: tooLow, unit: it.loose ? "kilo" : it.gramsPerUnit ? "sack" : "piece", showCost: seesCost, proceed: "Sell anyway",
        canChangeCost: !seesCost ? false : !ownerLogin ? OWNER_COST_NOTE : offline ? NEEDS_NET : it.ownShelfCost ? "This location has its own cost. Change it in Inventory." : true,
      });
      if (!pick) return false;
      if (pick.kind === "proceed") { keptBelow.current.add(okKey(it.id, unit, floor)); return true; }
      if (pick.kind === "price") {
        const price = pick.priceMinor === it.priceMinor ? undefined : pick.priceMinor;
        startEdit({ ...l, price, reason: price === undefined ? undefined : l.reason }, idx);
        return false;
      }
      const err = await saveUnitCost(it.id, pick.costMinor);
      if (err) { toast(err); return false; }
      toast("Unit cost saved");
      floor = pick.costMinor;
      const saved = floor;
      setItems((prev) => prev.map((x) => (x.id === it.id ? { ...x, floorMinor: saved } : x)));
    }
  };
  /** The line a tap on a product tile adds to: the last line of that product sold by the piece (or by the kilo). */
  const tapLineIdx = (it: Item) => {
    for (let i = cart.length - 1; i >= 0; i--) {
      const l = cart[i]!;
      if (l.productId === it.id && l.mode === (it.loose ? "KILO" : "PIECE")) return i;
    }
    return -1;
  };
  /** A kilo rice's own sack (on this list), when it has one. */
  /** The sacks (on this list) that can fill a kilo rice: its own sack, then the display rack's. */
  const sacksOf = (it: Item | undefined): Item[] => {
    if (!it?.loose) return [];
    const ids = it.sackIds ?? (it.kiloOfId ? [it.kiloOfId] : []);
    return ids.map((id) => byId.get(id)).filter((x): x is Item => !!x && !!x.gramsPerUnit);
  };
  const canOpen = (it: Item | undefined) => sacksOf(it).length > 0;
  /** Kilos of a kilo rice still on this store's shelf after this sale (grams). */
  const kilosLeft = (it: Item) => (it.stock[locationId] ?? 0) - inSale(it.id);
  /**
   * One tap on a product: one more sack (or one more kilo of loose rice) in the sale. The first tap checks the price against the cost.
   * Kilo rice with less than a kilo left asks first: open one of its sacks? (`force` = "Sell anyway").
   */
  const addOne = async (it: Item, force = false) => {
    noteUse("pos", it.id);
    setError(null);
    if (!force && it.loose && canOpen(it) && kilosLeft(it) < 1000) { setOpening({ kiloId: it.id, addAfter: true }); return; }
    const at = tapLineIdx(it);
    if (at >= 0) { bump(at, 1, 1); return; }
    const line: CartLine = { productId: it.id, mode: it.loose ? "KILO" : "PIECE", value: "1", sourceLocationId: null };
    if (!(await passesCost(line, null))) return;
    setCart((c) => [...c, line]);
    setCleared((n) => n + 1);
  };
  /** − / + on a sale line: one sack, or ½ kilo of kilo rice (a tap on the product adds a whole kilo). At zero the line goes out. */
  const bump = (idx: number, delta: number, kiloStep = 0.5) => {
    setCart((c) => c.flatMap((l, j) => {
      if (j !== idx || l.mode === "PESO") return [l];
      const next = l.mode === "KILO" ? Math.round((Number(l.value) || 0) * 1000 + delta * kiloStep * 1000) / 1000 : (Number(l.value) || 0) + delta;
      if (next <= 0) return [];
      return [{ ...l, value: l.mode === "KILO" ? String(next) : String(Math.round(next)) }];
    }));
  };
  const goPay = async () => {
    // A price from the hub's list is the owner's own: nothing to ask the counter about.
    for (let i = 0; i < priced.length; i++) if (listAt[i] == null && !(await passesCost(priced[i]!, i))) return;
    // First the whole order on one card ("Check the order"), read back to the customer; then Pay.
    setError(null);
    setStep("check");
  };
  /**
   * Voice ordering: OK on the card. The plan goes in like taps: the store (empty cart), the customer (made like the
   * "New customer" button), then the lines; every new line and new price passes the same below-cost check as a tap.
   */
  voiceApply.current = async (plan: VoicePlan): Promise<string | null> => {
    if (plan.sellAt && plan.sellAt !== locationId) {
      if (cart.length) { toast("To switch store, hold or clear this sale first.", "danger"); return null; }
      if (mustChoose) await startStore(plan.sellAt); else { reset(); await loadCatalog(plan.sellAt); }
      return null;
    }
    if (plan.customer?.kind === "id") startWho(plan.customer.id);
    else if (plan.customer?.kind === "walkin") startWho(WALK_IN);
    else if (plan.customer?.kind === "new") {
      const err = await addNewCustomer(plan.customer.name.trim(), plan.customer.phone.replace(/\D/g, ""), plan.customer.town, true);
      if (err) toast(err, "danger");
    }
    const before = new Map(cart.filter((l) => l.vid).map((l) => [l.vid!, l]));
    let next: CartLine[] = [];
    const prices: { vid: string; price: number | undefined; reason: string | undefined }[] = [];
    for (const v of plan.lines) {
      const was = before.get(v.key);
      const line: CartLine = { ...(was ?? {}), vid: v.key, productId: v.productId, mode: v.mode, value: v.value, sourceLocationId: v.sourceLocationId, price: v.price, reason: v.price !== undefined ? v.reason ?? lastReason() : undefined };
      if (!was) {
        // A new line: the same check as a tap (below cost asks first; "Fix selling price" opens the price card).
        if (!(await passesCost(line, null))) continue;
        noteUse("pos", line.productId);
        next.push(line);
      } else if (plan.priced.includes(v.key) && line.price !== was.price) {
        prices.push({ vid: v.key, price: line.price, reason: line.reason });
        next.push({ ...line, price: was.price, reason: was.reason });
      } else next.push(line);
    }
    if (plan.clear) next = [];
    setCart(next);
    for (const p of prices) {
      const idx = next.findIndex((l) => l.vid === p.vid);
      const line = { ...next[idx]!, price: p.price, reason: p.reason };
      if (await passesCost(line, idx)) setCart((c) => c.map((l) => (l.vid === p.vid ? { ...l, price: p.price, reason: p.reason } : l)));
    }
    if (next.length && (walkIn || priceCustomer || plan.customer)) { setStorePicked(true); setStartOpen(false); }
    setCleared((n) => n + 1);
    if (plan.goCheck && next.length) await goPay();
    const added = next.filter((l) => !before.has(l.vid!)).length;
    return plan.clear ? "Cart cleared" : added && !before.size ? `Added to the cart: ${added} ${added === 1 ? "line" : "lines"}` : "Cart changed";
  };
  /** This sale as a held one: its lines, its store and who is buying (their special prices come back with them). */
  const heldNow = (): Held => {
    const first = byId.get(cart[0]!.productId)?.name ?? "Sale";
    const name = priceCustomer ? customers.find((c) => c.id === priceCustomer)?.name ?? (isNewId(priceCustomer) ? priceCustomer.slice(NEW_ID.length) : null) : null;
    return { id: `${Date.now()}`, label: `${name ? `${name}: ` : ""}${first}${cart.length > 1 ? ` +${cart.length - 1}` : ""} · ${peso(total)}`, at: Date.now(), locationId, cart, who: priceCustomer || WALK_IN };
  };
  // Hold: the sale is parked WITH its customer, and the counter starts fresh for the next one (no name,
  // no special prices left on the buttons, so the next buyer is never charged or credited as the last one).
  const holdSale = () => {
    const all = [...holds, heldNow()]; setHolds(all); saveHolds(all);
    reset(); toast("Sale put on hold");
  };
  // Resume: the held lines and their customer come back. A sale already on screen is put on hold in its place.
  const resumeHold = (h: Held) => {
    const rest = [...holds.filter((x) => x.id !== h.id), ...(cart.length ? [heldNow()] : [])];
    setHolds(rest); saveHolds(rest); setShowHeld(false);
    keyRef.current = null; setError(null); setStep("pick");
    setCart(h.cart); setStorePicked(true); setStartOpen(false);
    if (h.who === WALK_IN) { setWalkIn(true); if (priceCustomer) void pickPriceCustomer(""); }
    else if (h.who) { setWalkIn(false); if (h.who !== priceCustomer) void pickPriceCustomer(h.who); }
  };
  // Pieces count one each; a kilo or peso line counts once.
  const upright = fit && !wide;
  const orderBig = orderBigOn && upright && cart.length > 0;
  const bigToggle = upright && (orderBig || cart.length > 3) && (
    <button type="button" className="btn btn-outline-dark order-big-toggle ms-auto" onClick={() => setOrderBig(!orderBig)}>
      {orderBig
        ? <><i className="bi bi-list-ul me-1" aria-hidden="true"></i>Back to price list</>
        : <><i className="bi bi-arrows-expand me-1" aria-hidden="true"></i>See cart</>}
    </button>
  );
  const cartCount = cart.reduce((n, l) => n + (l.mode === "PIECE" ? Number(l.value) || 0 : 1), 0);
  const saleStore = locations.find((l) => l.id === locationId);
  const checkPromoCode = async (code: string, phone: string): Promise<{ why: string; needPhone?: boolean } | null> => {
    const q = new URLSearchParams({ code, locationId, sumMinor: String(itemsMinor), sacks: String(sacks), ...(buyerId && !isNewId(buyerId) ? { customerId: buyerId } : {}), ...(phone ? { phone } : {}) });
    try {
      const res = await fetch(`${API_URL}/admin/benta/promo-code?${q}`, { headers: adminHeaders() });
      const d = (await res.json()) as { code?: HubCode; why?: string; needPhone?: boolean; message?: string };
      if (res.ok && d.code) { setPromoCode({ ...d.code, ...(phone ? { phone } : {}) }); setError(null); return null; }
      return { why: d.why ?? d.message ?? "Could not check the code. Try again.", needPhone: d.needPhone };
    } catch {
      return { why: "No signal, so the code can't be checked now." };
    }
  };
  /** Puts their discount on the sale, with what this business already gave them this week when that is more than the booklet says. */
  const giveStatutory = async (p: StatutoryPerson) => {
    let here = 0;
    if (!offline) {
      try {
        const res = await fetch(`${API_URL}/admin/benta/statutory-used`, { method: "POST", headers: { "Content-Type": "application/json", ...adminHeaders() }, body: JSON.stringify({ id: p.id }) });
        if (res.ok) here = Number(((await res.json()) as { usedMinor?: number }).usedMinor) || 0;
      } catch { /* no signal: the booklet says it */ }
    }
    setStatutory({ ...p, usedMinor: Math.max(p.usedMinor, here) });
  };
  const seniorRow = (typing: boolean) => (
    <StatutoryRow person={statutory} offMinor={seniorMinor} busy={busy} buyerName={buyer?.name} onUse={typing && takesStatutory ? giveStatutory : undefined} onTakeOff={() => setStatutory(null)} />
  );
  const promoBeaten = seniorMinor ? "Senior or PWD discount is bigger" : null;
  const codeRow = (typing: boolean) => (
    <CodeRow used={promoCode} offMinor={codeMinor} whyNot={promoCode && (codeWhyNot(promoCode, itemsMinor, sacks, offline) ?? promoBeaten)} offline={offline} busy={busy}
      onCheck={typing && takesCodes ? checkPromoCode : undefined} onTakeOff={() => setPromoCode(null)} />
  );
  const sukiRow = <SukiRow card={sukiCard} offMinor={suki} itemsMinor={itemsMinor - codeMinor} offline={offline} onUse={setUseSuki} busy={busy} beaten={useSuki ? promoBeaten : null} />;
  const cartCard = cart.length > 0 && (
    <div className={`sale-card fit-card${fit || wide ? "" : " position-sticky bottom-0 sticky-above-bar shadow"}${upright ? " fit-bottom" : ""}${orderBig ? " order-big" : ""}`}>
      <div className="card-body">
        <div className="sale-card-title"><i className="bi bi-basket2-fill" aria-hidden="true"></i>This sale · {cartCount} {cartCount === 1 ? "item" : "items"}
          {/* Sideways the store buttons step aside during a sale (they are locked then): the sale says where it is. */}
          {/* Upright too: the store row is hidden during a sale, so the badge (just the code there, e.g. "S1") names it. */}
          {fit && locations.length > 1 && saleStore && !(mustChoose && !orderBig) && <span className={`badge text-bg-dark fs-6 fw-semibold sale-store${wide ? " ms-auto" : ""}`}><i className="bi bi-shop me-1" aria-hidden="true"></i>{wide ? <>{saleStore.code ? `${saleStore.code} · ` : ""}{saleStore.name}</> : saleStore.code || saleStore.name}</span>}
          {promo.on && sacksForPromo > 0 && (promoAt.some((x) => x != null)
            ? <span className="badge text-bg-success ms-2">Promo −{peso(promo.offMinor)} each</span>
            : <span className="text-muted fw-normal ms-2">· {promo.minSacks - sacksForPromo} more {promo.minSacks - sacksForPromo === 1 ? "sack" : "sacks"} for the promo</span>)}
          <PriceLevelNote sale={byList} next={nextPrice} />
          {upright && voice.speak("title")}
          {bigToggle}
        </div>
        <ul ref={linesRef} className="list-unstyled mb-2 sale-lines" style={{ fontVariantNumeric: "tabular-nums", maxHeight: fit || wide ? undefined : "32vh" }}>
          {cart.map((l, idx) => {
            const it = byId.get(l.productId);
            const c = computed[idx]!;
            const name = it?.name ?? "Item";
            const unitWord = l.mode === "KILO" ? "half kilo" : it?.gramsPerUnit ? "sack" : "piece";
            // A kilo line goes by ½ kg on − / +; tap the kilos to type them (2.5 kg) or the pesos ("₱100 worth").
            // A line sold by pesos has no − / +, only the trash can and its kilos to tap.
            const qtyText = l.mode === "PIECE" ? l.value : kg(c.grams ?? 0);
            const canMinus = l.mode !== "PESO" && (l.mode === "PIECE" ? Number(l.value) > 1 : (c.grams ?? 0) > 500);
            return (
              <li key={idx} className="sale-line">
                <span className="name">
                  {name}
                  {l.mode === "PESO" && <span className="text-muted"> (₱{l.value})</span>}
                  {it?.loose && canOpen(it) && kilosLeft(it) < 0 && (
                    <button type="button" className="btn btn-sm btn-outline-success ms-1 open-sack-btn" onClick={() => setOpening({ kiloId: it.id, addAfter: false })}>
                      <i className="bi bi-box-arrow-up me-1" aria-hidden="true"></i>Open a sack
                    </button>
                  )}
                  {l.sourceLocationId && <span className="badge text-bg-info ms-1">from {code(l.sourceLocationId)}</span>}
                  {l.price !== undefined && <span className="badge text-bg-warning ms-1">new price</span>}
                  {promoAt[idx] != null && <span className="badge text-bg-success ms-1">promo</span>}
                  {listAt[idx] != null && <span className="text-muted small text-nowrap ms-1"><s>{shortPeso(it!.priceMinor)}</s> <strong className="text-success">{shortPeso(listAt[idx]!)}</strong></span>}
                  {it && isBelowCost(priced[idx]!.price ?? it.priceMinor, it.floorMinor) && <span className="badge text-bg-danger ms-1">below cost</span>}
                </span>
                {/* Beside the name, so sideways (narrow card) the row wraps as: name + Price, then − n + and the amount. */}
                <button type="button" className="btn btn-outline-primary line-edit" aria-label={`Price of ${name}`} onClick={() => startEdit(l, idx)}>
                  <i className="bi bi-tag me-1" aria-hidden="true"></i>Price
                </button>
                <span className="qty-amount">
                <span className="qty" role="group" aria-label={`How many ${name}`}>
                  {l.mode !== "PESO" ? (
                    <button type="button" className={`btn qty-btn ${canMinus ? "btn-outline-dark" : "btn-outline-danger"}`}
                      aria-label={canMinus ? `One ${unitWord} less ${name}` : `Remove ${name}`}
                      onClick={() => (canMinus ? bump(idx, -1) : setCart(cart.filter((_, j) => j !== idx)))}>
                      {canMinus ? "−" : <i className="bi bi-trash" aria-hidden="true"></i>}
                    </button>
                  ) : (
                    <button type="button" className="btn btn-outline-danger qty-btn" aria-label={`Remove ${name}`} onClick={() => setCart(cart.filter((_, j) => j !== idx))}>
                      <i className="bi bi-trash" aria-hidden="true"></i>
                    </button>
                  )}
                  {it?.loose ? (
                    <button type="button" className="btn btn-link qty-num qty-kilos" aria-label={`Type the kilos or pesos of ${name}: now ${qtyText}`} onClick={() => startKilos(l, idx)}>{qtyText}</button>
                  ) : <span className="qty-num" aria-live="polite">{qtyText}</span>}
                  {l.mode !== "PESO" && <button type="button" className="btn btn-outline-dark qty-btn" aria-label={`One ${unitWord} more ${name}`} onClick={() => bump(idx, 1)}>+</button>}
                </span>
                <span className="amount">{peso(c.totalMinor)}</span>
                </span>
              </li>
            );
          })}
        </ul>
        {codeRow(false)}
        {seniorRow(false)}
        {sukiRow}
        <div className="sale-total mb-2"><span className="label">Total</span><span className="amount">{peso(total)}</span></div>
        {!fit && voice.speak("cart")}
        <div className="d-flex gap-2">
          <button type="button" className="btn btn-outline-dark btn-lg" data-pos-key="hold" onClick={holdSale}><i className="bi bi-pause-circle me-1" aria-hidden="true"></i>Hold<KeyHint action="hold" /></button>
          <button type="button" className="btn btn-success btn-lg flex-fill py-3 fw-bold sale-pay position-relative" data-pos-key="next" data-pos-enter onClick={() => void goPay()}>
            Pay {peso(total)}<KeyHint action="next" corner />
          </button>
        </div>
      </div>
    </div>
  );
  const quickCount = checking && (
    <QuickCount productId={checking.productId} name={checking.name} loose={!!byId.get(checking.productId)?.loose} locationId={locationId}
      onCancel={() => setChecking(null)} onDone={async () => { setChecking(null); await loadCatalog(locationId); }} />
  );
  /**
   * Open sacks into a kilo rice (its display rack) at this store: n sacks of the chosen rice off the shelf,
   * their kilos (25 kg each) on the rack. Works offline (sent later); a sack the count does not show still opens.
   */
  const openSack = async (kilo: Item, sack: Item, addAfter: boolean, n: number) => {
    if (!sack.gramsPerUnit) return;
    const grams = sack.gramsPerUnit * n;
    const sacksWord = n === 1 ? "1 sack" : `${n} sacks`;
    setOpenBusy(true); setError(null);
    try {
      const r = await sendStep("/admin/resacks/open-for-kilos", { locationId, kiloProductId: kilo.id, sackProductId: sack.id, sacks: n }, `Open ${sacksWord}: ${sack.name} → ${kilo.name}`);
      if (r.status === "sent" && !r.ok) { setError(errText(r.data as ApiBody | null, "Could not open the sack. Try again.")); return; }
      setItems((prev) => prev.map((x) => (x.id === kilo.id ? { ...x, tracked: true, stock: { ...x.stock, [locationId]: (x.stock[locationId] ?? 0) + grams } }
        : x.id === sack.id ? { ...x, stock: { ...x.stock, [locationId]: (x.stock[locationId] ?? 0) - n } } : x)));
      toast(`${sacksWord} of ${sack.name} opened: ${kg(grams)} more ${kilo.name}${r.status === "queued" ? " (sent when the internet is back)" : ""}`, "success");
      setOpening(null);
      if (addAfter) await addOne(kilo, true);
    } finally { setOpenBusy(false); }
  };
  /** Kilo rice (racks) that can be filled from a sack here (for the "Open sacks" button). */
  const kiloItems = items.filter((i) => canOpen(i));
  const openCard = opening && (() => {
    const shell = (body: ReactNode) => (
      <div className="sale-card fit-card mx-auto w-100" style={{ maxWidth: 520 }}>
        <div className="card-body">{body}</div>
      </div>
    );
    const backBtn = (to: (() => void) | null) => (
      <button type="button" className="btn btn-outline-dark btn-lg w-100" data-pos-esc disabled={openBusy} onClick={() => (to ? to() : setOpening(null))}>Back<KeyHint text="Esc" /></button>
    );
    // From the "Open sacks" button: first choose which rack (kilo rice) to fill.
    if (!opening.kiloId) {
      return shell(<>
        <h2 className="h4 text-center mb-2">Open sacks for kilo selling</h2>
        <p className="text-center mb-3">Which display rack?</p>
        <div className="d-grid gap-2 mb-3">
          {kiloItems.map((k) => (
            <button key={k.id} type="button" className="btn btn-outline-success btn-lg text-start d-flex justify-content-between align-items-center gap-2" onClick={() => setOpening({ kiloId: k.id, addAfter: false })}>
              <span>{k.name} <span className="fw-normal">· {peso(k.priceMinor)}/kg</span></span><span className="small text-nowrap">{kg(Math.max(0, kilosLeft(k)))} left</span>
            </button>
          ))}
        </div>
        {backBtn(null)}
      </>);
    }
    const kilo = byId.get(opening.kiloId);
    const sacks = sacksOf(kilo);
    if (!kilo || sacks.length === 0) return null;
    const left = Math.max(0, kilosLeft(kilo));
    const leftLine = <p className="text-center mb-2">{left > 0 ? <strong>{kg(left)}</strong> : <strong>No kilos</strong>} of {kilo.name} left at {here?.name ?? "this store"}.</p>;
    const sack = opening.sackId ? sacks.find((x) => x.id === opening.sackId) : sacks.length === 1 ? sacks[0] : undefined;
    // A rack that takes several rice: which rice goes in now?
    if (!sack) {
      return shell(<>
        <h2 className="h4 text-center mb-2">Which rice goes in?</h2>
        {leftLine}
        <div className="d-grid gap-2 mb-3">
          {sacks.map((sk) => {
            const here_ = sk.stock[locationId] ?? 0;
            return (
              <button key={sk.id} type="button" className="btn btn-outline-success btn-lg text-start d-flex justify-content-between align-items-center gap-2" onClick={() => setOpening({ ...opening, sackId: sk.id })}>
                <span>{sk.name}</span>{here_ > 0 ? <span className="small text-nowrap">{here_} here</span> : <span className="badge text-bg-warning text-nowrap">None here</span>}
              </button>
            );
          })}
        </div>
        <div className="d-flex gap-2">
          {backBtn(opening.addAfter ? null : () => setOpening({ kiloId: null, addAfter: false }))}
          {opening.addAfter && <button type="button" className="btn btn-outline-dark btn-lg w-100" onClick={() => { setOpening(null); void addOne(kilo, true); }}>Sell anyway</button>}
        </div>
      </>);
    }
    const sacksHere = Math.max(0, sack.stock[locationId] ?? 0);
    const n = openCount;
    const sacksWord = n === 1 ? "1 sack" : `${n} sacks`;
    const over = n - sacksHere;
    return shell(<>
      <h2 className="h4 text-center mb-2">Open sacks?</h2>
      {leftLine}
      <p className="text-center mb-2">How many sacks of <strong>{sack.name}</strong>? {sacksHere > 0 ? `${sacksHere} ${sacksHere === 1 ? "sack" : "sacks"} here now.` : "The count shows none here."}</p>
      <div className="qty d-flex justify-content-center align-items-center gap-2 mb-2" role="group" aria-label="How many sacks to open">
        <button type="button" className="btn btn-outline-dark qty-btn" aria-label="One sack less" disabled={openBusy || n <= 1} onClick={() => setOpenCount(Math.max(1, n - 1))}>−</button>
        <span className="qty-num fs-3 px-3" aria-live="polite">{n}</span>
        <button type="button" className="btn btn-outline-dark qty-btn" aria-label="One sack more" disabled={openBusy || n >= 50} onClick={() => setOpenCount(Math.min(50, n + 1))}>+</button>
      </div>
      <p className="text-center mb-2">= <strong>{kg((sack.gramsPerUnit ?? 0) * n)}</strong> more on the rack</p>
      {over > 0 && (
        <div className="alert alert-warning py-2 text-center" role="status">
          {sacksHere > 0 ? `Only ${sacksHere} here in the app.` : "The app shows no sack here."} You can still open {over === 1 ? "it" : "them"}; the stock count fixes the number.
        </div>
      )}
      <div className="d-grid gap-2">
        <button type="button" className="btn btn-success btn-lg py-3 fw-bold" data-pos-enter disabled={openBusy} onClick={() => void openSack(kilo, sack, opening.addAfter, n)}>
          <i className="bi bi-box-arrow-up me-2" aria-hidden="true"></i>{openBusy ? "Opening…" : `Yes, open ${sacksWord}`}
        </button>
        <div className="d-flex gap-2">
          {backBtn(sacks.length > 1 ? () => { setOpeningRaw({ ...opening, sackId: null }); setOpenCount(1); } : opening.addAfter ? null : () => setOpening({ kiloId: null, addAfter: false }))}
          {opening.addAfter && <button type="button" className="btn btn-outline-dark btn-lg w-100" disabled={openBusy} onClick={() => { setOpening(null); void addOne(kilo, true); }}>Sell anyway</button>}
        </div>
      </div>
    </>);
  })();
  // Kilo rice: how much on one line, typed on the big pad: kilos (2.5) or pesos worth (₱100).
  const kilosCard = editing && editWhat === "kilos" && (() => {
    const it = byId.get(editing.productId);
    if (!it) return null;
    const byPeso = editing.mode === "PESO";
    const line: CartLine = { ...editing, mode: byPeso ? "PESO" : "KILO", value: amountText };
    const c = lineOf(it, line);
    const unit = editing.price ?? it.priceMinor;
    const ok = c.totalMinor > 0 && (c.grams ?? 0) > 0;
    const switchTo = (mode: "KILO" | "PESO") => {
      if (mode === line.mode) return;
      // Keep the same rice: 2 kg becomes ₱108 worth, ₱100 worth becomes 1.852 kg.
      setAmountText(mode === "PESO" ? String(c.totalMinor > 0 ? c.totalMinor / 100 : "") : c.grams ? String(c.grams / 1000) : "");
      setEditing({ ...editing, mode });
    };
    const lead = (
      <div className="btn-group" role="group" aria-label="Kilos or pesos">
        <button type="button" className={`btn ${byPeso ? "btn-outline-dark" : "btn-dark"}`} aria-pressed={!byPeso} onClick={() => switchTo("KILO")}>Kilos</button>
        <button type="button" className={`btn ${byPeso ? "btn-dark" : "btn-outline-dark"}`} aria-pressed={byPeso} onClick={() => switchTo("PESO")}>₱ worth</button>
      </div>
    );
    return (
      <div className="sale-card fit-card mx-auto w-100" style={{ maxWidth: 520 }}>
        <div className="card-body">
          <h2 className="h5 text-center mb-1">How much · {it.name}</h2>
          <div className="text-center mb-2" style={{ fontVariantNumeric: "tabular-nums" }}>
            {peso(unit).replace(/\.00$/, "")} per kilo
            {ok && <> · <strong>{kg(c.grams ?? 0)}</strong> = <strong>{peso(c.totalMinor)}</strong></>}
          </div>
          <NumPad startFresh value={amountText} onChange={setAmountText} decimals={byPeso ? 2 : 3} label={byPeso ? "Pesos worth" : "Kilos"} unit={byPeso ? "₱" : "kg"} lead={lead} />
          {!ok && <div className="mt-1 text-center text-danger">{byPeso ? "Type how many pesos" : "Type the kilos"}</div>}
          <div className="d-flex align-items-stretch gap-2 mt-2 pos-actions">
            <button type="button" className="btn btn-outline-dark btn-lg text-nowrap" data-pos-esc onClick={() => { setEditing(null); setEditIdx(null); }}>Back<KeyHint text="Esc" /></button>
            <button type="button" className="btn btn-success btn-lg flex-grow-1 text-nowrap" data-pos-enter disabled={!ok}
              onClick={() => { const at = editIdx; if (at === null) return; setCart(cart.map((x, j) => (j === at ? line : x))); setEditing(null); setEditIdx(null); }}>Save<KeyHint text="Enter" /></button>
          </div>
        </div>
      </div>
    );
  })();
  // "Price" on a sale line: only the price (the big pad, no keyboard) and the reason. How many is − / + on the line.
  const editCard = kilosCard || editing && (() => {
    const it = byId.get(editing.productId);
    if (!it) return null;
    const c = lineOf(it, editing);
    const from = editing.sourceLocationId ?? locationId;
    const avail = it.stock[from] ?? 0;
    const over = it.tracked && c.units > avail;
    const short = over && from !== locationId; // the counter itself may sell below zero
    const belowZero = over && from === locationId;
    const changed = editing.price !== undefined && editing.price !== it.priceMinor;
    const reasonGiven = !changed || reasonOk(editing.reason);
    const per = it.loose ? "per kilo" : it.gramsPerUnit ? "per sack" : "each";
    // The title already names the rice: the line under it says only how many (short, so it stays one line at Extra large text).
    const amount = editing.mode === "PIECE" ? `${editing.value} ×` : editing.mode === "KILO" ? kg(c.grams ?? 0) : `₱${editing.value} worth`;
    const listed = editIdx === null ? null : listAt[editIdx] ?? null; // the price this line gets from the hub's list by itself
    const typePrice = (v: string) => {
      setPriceText(v);
      const m = v === "" ? undefined : toMinor(v);
      const same = m === undefined || m === it.priceMinor || m === listed;
      // A new price starts with a reason already chosen (the one picked last on this tablet), so Save works straight away.
      setEditing({ ...editing, price: same ? undefined : m, reason: same ? undefined : reasonOk(editing.reason) ? editing.reason : lastReason() });
    };
    return (
      <div className="sale-card fit-card mx-auto w-100" style={{ maxWidth: 520 }}>
        <div className="card-body">
          <h2 className="h5 text-center mb-1">Change price · {it.name}</h2>
          {/* One line: how many, the usual price, and what the line comes to with the new price. */}
          <div className="text-center mb-2" style={{ fontVariantNumeric: "tabular-nums" }}>
            {amount} · usual <strong>{shortPeso(it.priceMinor)}</strong> {per}
            {listed !== null && <> · {byList!.level} <strong className="text-success">{shortPeso(listed)}</strong></>}
            {changed && c.totalMinor > 0 && <> · line <strong>{shortPeso(c.totalMinor)}</strong></>}
          </div>
          <NumPad startFresh value={priceText} onChange={typePrice} decimals={2} label={`New price ${per}`} unit="₱" />
          {c.totalMinor <= 0 && <div className="mt-1 text-center text-danger">Type the new price</div>}
          {/* The reason: three buttons, one already chosen, in one row right under the pad (no drop-down, no
              scrolling). Always there, so nothing moves when the first digit is typed; it is only saved with a new price. */}
          <div className="mt-2"><ReasonButtons value={reasonOk(editing.reason) ? editing.reason! : lastReason()} onChange={(v) => setEditing({ ...editing, reason: v })} /></div>
          {it.tracked && !it.loose && (fromOpen || short) && (
            <div className="mt-2">
              <LocationPicker id="bt-from" size="md" label="Taken from (where the item comes from)" locations={fromChoices} value={from}
                labelFor={(l) => `${l.name}${l.id === locationId ? " (here)" : ""} — ${it.loose ? kg(it.stock[l.id] ?? 0) : `${it.stock[l.id] ?? 0}`}`}
                onAdded={(loc) => setLocations([...locations, { id: loc.id, name: loc.name, code: null, type: "STORE" }])}
                onChange={(id) => setEditing({ ...editing, sourceLocationId: id === locationId ? null : id })} />
            </div>
          )}
          {belowZero && (
            <div className="alert alert-warning mt-2 mb-0">
              <strong>Count is {it.loose ? kg(avail) : avail}</strong> — you can still sell. The count goes below zero until the next count.
              <button type="button" className="btn btn-dark btn-sm ms-2" onClick={() => setChecking({ productId: it.id, name: it.name })}>Any left? Count</button>
            </div>
          )}
          {short && (
            <div className="alert alert-danger mt-2 mb-0">
              <strong>Short</strong> — only {it.loose ? kg(avail) : avail} at {code(from)}. {fromChoices.length > 1 ? "Use − on the line, or take from another location." : "Use − on the line."}
              {from === locationId && <button type="button" className="btn btn-dark btn-sm ms-2" onClick={() => setChecking({ productId: it.id, name: it.name })}>Any left? Count</button>}
            </div>
          )}
          <div className="d-flex align-items-stretch gap-2 mt-2 pos-actions">
            <button type="button" className="btn btn-outline-dark btn-lg text-nowrap" data-pos-esc onClick={() => { setEditing(null); setEditIdx(null); }}>Back<KeyHint text="Esc" /></button>
            {/* On the Back / Save line, so it costs no row of its own. */}
            {/* Kilo rice is scooped from this store's rack only (open a sack here when it runs out). */}
            {it.tracked && !it.loose && fromChoices.length > 1 && !fromOpen && !short && (
              <button type="button" className="btn btn-outline-primary text-nowrap" aria-label="Take from another store" onClick={() => setFromOpen(true)}><i className="bi bi-shop me-1" aria-hidden="true"></i>Other store</button>
            )}
            <button type="button" className="btn btn-success btn-lg flex-grow-1 text-nowrap" data-pos-enter disabled={c.totalMinor <= 0 || short || !reasonGiven}
              onClick={async () => { const line = editing, at = editIdx; if (!(await passesCost(line, at))) return; setCart(at === null ? [...cart, line] : cart.map((x, j) => (j === at ? line : x))); setEditing(null); setEditIdx(null); setCleared((n) => n + 1); }}>{editIdx === null ? "Add to sale" : "Save"}<KeyHint text="Enter" /></button>
            {/* editIdx is null only when the below-cost popup's "Fix selling price" opened this card for a product not in the sale yet. */}
          </div>
        </div>
      </div>
    );
  })();

  // Tablet held sideways (or a PC): products on the left, the sale on the right, both always in view.
  const sideBySide = wide && step === "pick" && !newItem;
  const padSide = pay === "cash" || pay === "utang" || pay === "split"; // the pay step has a second column: the number pad, the signature, or the parts of a split
  // Held sales: the button only shows when there is one to come back to.
  // Owner: "Start a sale" (which store, who is buying) takes the price list's place until both are answered.
  const storeKnown = storePicked || locations.length <= 1;
  const whoKnown = walkIn || !!priceCustomer;
  const asking = mustChoose && step === "pick" && !newItem && cart.length === 0 && (startOpen || !storeKnown || !whoKnown);
  const whoName = priceCustomer ? (customers.find((c) => c.id === priceCustomer)?.name ?? customers.find((c) => c.id === priceCustomer)?.phone ?? (isNewId(priceCustomer) ? priceCustomer.slice(NEW_ID.length) : "Customer")) : "Walk-in";
  const whoTagged = isSpecial ? `${whoName}${tagWords(buyer!, true)}` : whoName;
  const startCard = asking && (
    <StartChoices title="Start a sale" storeQuestion="Selling at which store?" locations={sellPlaces} storeId={storeKnown ? locationId : ""} onStore={(id) => void startStore(id)}
      whoQuestion="Who is buying?" whoDone={whoKnown} ready={storeKnown && whoKnown} goLabel="Tap the rice" onGo={() => { setStorePicked(true); setStartOpen(false); }} foldStore={storeKnown && locations.length > 1}>
      {storeKnown && voice.can && <>{voice.speak("start", "Speak the order")}<p className="text-muted mb-2">Customer and rice in one go, or tap below.</p></>}
      <div className="start-choices">
        <button type="button" className={`btn btn-lg start-choice walkin ${walkIn ? "btn-dark" : "btn-outline-dark"}`} aria-pressed={walkIn} onClick={() => startWho(WALK_IN)}>
          {walkIn && <i className="bi bi-check-circle-fill me-2" aria-hidden="true"></i>}
          <span>Walk-in<small>No name needed · store prices</small></span>
        </button>
        <NewCustomerChoice onAdd={addNewCustomer} defaultTown={area} />
        {customers.length > 0 && (
          <CustomerListPick customers={customers} area={area} onArea={setArea}>
            <select className={`form-select form-select-lg start-cust${priceCustomer ? " chosen" : ""}`} aria-label="A customer from the list" value={priceCustomer} onChange={(e) => startWho(e.target.value)}>
              <option value="">Choose a customer…</option>
              {byArea(customers, area, priceCustomer).map((c) => <option key={c.id} value={c.id}>{nameWithTown(c, c.phone ?? "—")}{tagWords(c, !!hubPrices)}{isNewId(c.id) ? " (new)" : ""}</option>)}
            </select>
          </CustomerListPick>
        )}
      </div>
      {priceCustomer && isNewId(priceCustomer) && <div className="text-muted mt-2">New customer: saved on this tablet, added to the list when the sale is sent.</div>}
      {priceCustomer && !isNewId(priceCustomer) && <div className="text-muted mt-2">{isSpecial ? tagLine : specialCount > 0 ? `${specialCount} special ${specialCount === 1 ? "price" : "prices"} for ${whoName}.` : `No special prices for ${whoName}: store prices apply.`}</div>}
    </StartChoices>
  );
  // After choosing: one line naming the store and the customer; Change goes back while the sale is empty.
  const chosenRow = mustChoose && !asking && (
    <ChosenRow store={locations.find((l) => l.id === locationId)} who={whoTagged} compact={!wide}
      onChange={cart.length === 0 && step === "pick" ? () => setStartOpen(true) : undefined} />
  );
  const heldBtn = !asking && holds.some((h) => h.locationId === locationId) && (
    <button type="button" className="btn btn-warning" data-pos-key="held" aria-expanded={showHeld} onClick={() => setShowHeld(!showHeld)}>
      <i className="bi bi-pause-circle me-1"></i>Held sales ({holds.filter((h) => h.locationId === locationId).length})<KeyHint action="held" />
    </button>
  );
  const heldCard = showHeld && (
    <div className="card mb-2"><div className="card-body">
      <h2 className="h6">Held sales at {here?.name}</h2>
      {holds.filter((h) => h.locationId === locationId).length === 0 && <div className="text-muted">Nothing on hold.</div>}
      <ul className="list-unstyled mb-0">
        {holds.filter((h) => h.locationId === locationId).map((h) => (
          <li key={h.id} className="d-flex justify-content-between align-items-center py-1 border-bottom">
            <span>{h.label}<span className="small text-muted"> · {new Date(h.at).toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit" })}</span></span>
            <span className="text-nowrap">
              <button type="button" className="btn btn-success btn-sm me-1" onClick={() => resumeHold(h)}>Resume</button>
              <button type="button" className="btn btn-outline-danger btn-sm" onClick={() => { const rest = holds.filter((x) => x.id !== h.id); setHolds(rest); saveHolds(rest); }}>Delete</button>
            </span>
          </li>
        ))}
      </ul>
    </div></div>
  );
  // "Check the order": every line, the store and who is buying, before the pay step.
  // Owner (2026-11-22): on Check each sack line says where its stock comes from, with the stores' counts.
  const fromStores = (() => {
    const sell = locations.find((l) => l.id === locationId);
    const rest = fromChoices.filter((l) => l.id !== locationId);
    const list = sell ? [sell, ...rest] : rest;
    // The owner (2026-11-30): Bahay Tindahan (the big stock) first, then the selling store and the rest.
    return ownerLogin ? bigStockFirst(list) : list;
  })();
  const movable = (i: number) => { const it = byId.get(cart[i]?.productId ?? ""); return !!it && it.tracked && !it.loose && cart[i]!.mode !== "PESO"; };
  const showFrom = mustChoose && fromStores.length > 1;
  // The owner must choose, on Check, the store every sack comes from (nothing is chosen for them).
  const pickFrom = showFrom && ownerLogin;
  const fromOf = (l: CartLine) => (pickFrom && !l.fromPicked && !l.sourceLocationId ? "" : l.sourceLocationId ?? locationId);
  const fromFor = (idx: number): FromChoice | undefined => {
    if (!showFrom || !movable(idx)) return undefined;
    const it = byId.get(cart[idx]!.productId)!;
    const need = computed[idx]!.units;
    return {
      value: fromOf(cart[idx]!),
      options: fromStores.map((l) => { const n = it.stock[l.id] ?? 0; return { id: l.id, code: l.code ?? l.name, name: l.name, count: `${n} left`, enough: n >= need }; }),
      onPick: (id) => setCart(cart.map((x, j) => (j === idx ? { ...x, sourceLocationId: id === locationId ? null : id, fromPicked: true } : x))),
    };
  };
  const allFrom: FromChoice | null = (() => {
    const idxs = cart.map((_, i) => i).filter(movable);
    if (!showFrom || idxs.length < (pickFrom ? 1 : 2)) return null;
    const vals = new Set(idxs.map((i) => fromOf(cart[i]!)));
    return {
      value: vals.size === 1 ? [...vals][0]! : "",
      options: fromStores.map((l) => {
        const ok = idxs.every((i) => (byId.get(cart[i]!.productId)?.stock[l.id] ?? 0) >= computed[i]!.units);
        return { id: l.id, code: l.code ?? l.name, name: l.name, count: ok ? "has all" : "short", enough: ok };
      }),
      onPick: (id) => setCart(cart.map((x, i) => (idxs.includes(i) ? { ...x, sourceLocationId: id === locationId ? null : id, fromPicked: true } : x))),
    };
  })();
  const checkCard = step === "check" && (
    <OrderCheck wide={wide} allFrom={allFrom} sellingId={locationId} mustPickFrom={pickFrom} storeName={saleStore ? `${saleStore.code ? `${saleStore.code} · ` : ""}${saleStore.name}` : null} who={whoTagged}
      totalMinor={total} itemsText={`${cartCount} ${cartCount === 1 ? "item" : "items"}`} goLabel={`Correct — Pay ${peso(total)}`}
      onBack={() => setStep("pick")} onGo={() => { if (!pay) setPay("cash"); setStep("pay"); }}
      note={offline ? "No internet: the sale is saved on this tablet and sent later." : null} beforeTotal={<><div className="sale-extras">{codeRow(true)}{seniorRow(true)}</div>{sukiRow}</>}
      lines={priced.map((l, idx) => {
        const it = byId.get(l.productId);
        const c = computed[idx]!;
        const unit = l.price ?? it?.priceMinor ?? 0;
        const sackish = !!it?.gramsPerUnit;
        const n = Number(l.value) || 0;
        const notes: CheckLine["notes"] = [];
        if (promoAt[idx] != null) notes.push({ text: "Promo price", tone: "success" });
        else if (listAt[idx] != null) notes.push({ text: `${byList!.level} price · usual ${shortPeso(it?.priceMinor ?? 0)}`, tone: "success" });
        else if (l.price !== undefined && it && l.price !== it.priceMinor) notes.push({ text: `New price · usual ${peso(it.priceMinor)}`, tone: "warning" });
        if (it && isBelowCost(unit, it.floorMinor)) notes.push({ text: "Below cost", tone: "danger" });
        if (l.sourceLocationId && !fromFor(idx)) notes.push({ text: `From ${ownerLogin ? locations.find((x) => x.id === l.sourceLocationId)?.name ?? code(l.sourceLocationId) : code(l.sourceLocationId)}`, tone: "info" });
        // Main store selling a consignment store's rice: that store's profit comes off what it owes (booked when the sale is saved).
        const src = l.sourceLocationId ? locations.find((x) => x.id === l.sourceLocationId) : undefined;
        if (src?.consignment && saleStore?.isMain) notes.push({ text: `${src.name}'s profit comes off what it owes`, tone: "info" });
        const orig = cart[idx]!;
        const edit = orig.mode !== "PESO";
        return {
          key: `${idx}-${l.productId}`, name: it?.name ?? "Item", totalMinor: c.totalMinor, notes, from: fromFor(idx),
          // Change it right here: − / + (one sack or one kilo), the trash can, and Price (the same price card as while picking).
          qty: l.mode === "PIECE" ? l.value : kg(c.grams ?? 0), unitWord: l.mode === "KILO" ? "half kilo" : sackish ? "sack" : "piece",
          canMinus: edit && (l.mode === "PIECE" ? n > 1 : (c.grams ?? 0) > 500),
          onMinus: edit ? () => bump(idx, -1) : undefined, onPlus: edit ? () => bump(idx, 1) : undefined,
          onRemove: () => setCart(cart.filter((_, j) => j !== idx)), onPrice: () => startEdit(orig, idx),
          qtyText: l.mode === "PIECE" ? `${n} ${sackish ? (n === 1 ? "sack" : "sacks") : (n === 1 ? "piece" : "pieces")}` : l.mode === "KILO" ? kg(c.grams ?? 0) : `₱${l.value} worth`,
          eachText: l.mode === "PESO" ? `${peso(unit)} per kilo` : `${peso(unit)} ${l.mode === "KILO" ? "per kilo" : sackish ? "per sack" : "each"}`,
        };
      })} />
  );
  // The store chips are locked during a sale, so the pay step does without them.
  const storeBar = step === "pick" && !newItem && (
    <StoreBar inline size="md" label="Selling at" locations={sellPlaces} value={locationId} homeLocationId={homeLocationId} locked={cart.length > 0}
      lockedNote="To switch store, hold or clear this sale first." onPick={(id) => { reset(); void loadCatalog(id); }} />
  );
  const errAlert = error && <div ref={errRef} className="alert alert-danger py-2" role="alert">{error}</div>;
  const dayBlocked = dayState === "blocked" && !asking;
  const dayBar = !asking && step === "pick" && !newItem && !editing && !checking && !opening && (
    <DayBar locationId={locationId} storeName={storeName} heldCount={holds.length} onState={setDayState} compact={!wide} />
  );
  // A login whose store is the warehouse: say why there is nothing to sell, and where to go instead.
  const noSellHere = saleStore?.type === "WAREHOUSE" && !startCard && (
    <div className="alert alert-warning" role="alert">
      <div className="fw-semibold"><i className="bi bi-box-seam me-1" aria-hidden="true"></i>{saleStore.name} is the warehouse: it does not sell.</div>
      <div>To send rice to a store, use <strong>Move stock</strong>.{homeLocationId !== saleStore.id && " To sell, choose a store."}</div>
    </div>
  );
  const pickArea = startCard || noSellHere || (dayBlocked ? null : finder);
  const emptyStrip = !wide && cart.length === 0 && !startCard && !noSellHere && voice.can && (
    <div className={`vk vk-cart-strip vk-empty-strip${fit ? "" : " vk-stick"}`}><span>This sale · no items yet</span>{voice.speak(fit ? "title" : "cart")}</div>
  );
  // "Cash in" / "Expense". Sideways they share the line with the store and the customer (not a row of their own),
  // so the sale below keeps that height for its lines.
  const drawerBtns = step === "pick" && !newItem && !editing && !checking && !opening && !!locationId && (!mustChoose || storeKnown) && !dayBlocked
    && <DrawerMoneyButtons onOpen={setDrawer} />;
  // PC only (hidden on touch screens by desktop.css): the list of keyboard shortcuts, also the "?" key.
  const keysBtn = keysCfg.on && step === "pick" && (
    <button type="button" className="btn btn-outline-dark pos-keys-btn" aria-label="Keyboard shortcuts" title="Keyboard shortcuts (?)" onClick={() => setKeysHelp(true)}>
      <i className="bi bi-keyboard" aria-hidden="true"></i><KeyHint action="help" />
    </button>
  );
  // Sideways, the steps sit above the sale; they step aside while the number pad needs the whole column.
  const stepsRow = !(sideBySide && (editing || checking || opening)) && (
    <div className="d-flex flex-wrap align-items-center gap-2 mb-2">
      <Steps className="mb-0 me-auto" items={mustChoose ? OWNER_STEPS : STEPS} current={(step === "pay" ? 2 : step === "check" ? 1 : 0) + (mustChoose ? (asking ? 0 : 1) : 0)} />
      {heldBtn}
      {!sideBySide && keysBtn}
      {step === "pick" && !newItem && !editing && !checking && !opening && kiloItems.length > 0 && (
        <button type="button" className="btn btn-outline-success open-sacks-btn" data-pos-key="openSacks" onClick={() => setOpening({ kiloId: null, addAfter: false })}>
          <i className="bi bi-box-arrow-up me-1" aria-hidden="true"></i>Open sacks<KeyHint action="openSacks" />
        </button>
      )}
      {!sideBySide && drawerBtns}
      {!sideBySide && step === "pick" && !newItem && !editing && !checking && !opening && (mustChoose ? chosenRow : customerSelect)}
    </div>
  );
  const drawerModal = drawer && <DrawerMoney kind={drawer} locationId={locationId} placeName={here?.name ?? storeName} onClose={() => setDrawer(null)} />;
  return (
    <PosKeysContext.Provider value={keysCfg}>
    <div ref={(el) => { fitRef.current = el; keysRoot(el); }} className={`sell-screen tone-sell sell-fit${keysCfg.on ? " pos-keys-on" : ""}`}>
      <h1 className="visually-hidden">POS</h1>
      {voice.overlays}
      {voice.floating}
      {drawerModal}
      {keysHelpModal}
      {sideBySide ? (
        <div className="fit-row">
          <div className="fit-col fit-main">
            {heldCard}
            {errAlert}
            {dayBar}
            {pickArea}
          </div>
          <div className="fit-col fit-side">
            {stepsRow}
            {!editing && !checking && !opening && (mustChoose
              ? (chosenRow || drawerBtns) && <div className="side-who-row mb-2">{chosenRow && drawerBtns && locationId
                ? <ChosenRow store={locations.find((l) => l.id === locationId)} who={whoTagged} compact onChange={cart.length === 0 && step === "pick" ? () => setStartOpen(true) : undefined} />
                : chosenRow}{keysBtn}{drawerBtns && <span className="side-drawer-btns">{drawerBtns}</span>}</div>
              : <>{customerSelect}{(drawerBtns || keysBtn) && <div className="side-who-row mb-2">{keysBtn}{drawerBtns && <span className="side-drawer-btns">{drawerBtns}</span>}</div>}</>)}
            {/* Sideways the store buttons sit here, on the empty side, so the price list on the left has the whole
                height. They only work before a sale starts anyway; during a sale its title names the store. */}
            {openCard || quickCount || editCard || cartCard || (
              <>
                {!mustChoose && storeBar}
                <div className="card"><div className="card-body text-center text-muted py-4"><i className="bi bi-hand-index fs-1 d-block mb-2" aria-hidden="true"></i>{asking ? "First choose the store and who is buying (on the left)." : dayBlocked ? `${saleStore?.name || "This store"} is closed for today. No more sales until the day is opened again.` : "Tap a product to start a sale."}</div></div>
              </>
            )}
          </div>
        </div>
      ) : (
        <div className="fit-col">
          {/* While the price card is open (or a count is asked), the steps and the store buttons step aside, so
              the pad, the reason and Save fit without scrolling. Both are back as soon as it is closed. */}
          {!(editing || checking || opening || orderBig) && stepsRow}
          {!(editing || checking || opening || orderBig) && cart.length === 0 && !mustChoose && storeBar}
          {heldCard}
          {errAlert}
          {step === "pick" && !newItem && !editing && !checking && !opening && <>{!orderBig && dayBar}{!orderBig && pickArea}{cartCard}{emptyStrip}</>}
          {step === "pick" && !newItem && (editing || checking || opening) && <div className="fit-scroll">{openCard || quickCount || editCard}</div>}
          {step === "pick" && newItem && <div className="fit-scroll"><NewItemForm locationId={locationId} onCancel={() => setNewItem(false)} onDone={async () => { setNewItem(false); await loadCatalog(locationId); }} /></div>}

          {step === "check" && (editing || checking || opening) ? <div className="fit-scroll">{openCard || quickCount || editCard}</div> : !editing && !checking && !opening && checkCard}
          {step === "pay" && (
            <div className="fit-scroll">
          <div className="sale-card fit-pay mx-auto w-100" style={{ maxWidth: padSide ? 920 : 560 }}>
            <div className="card-body">
             {/* Two columns on a tablet: what and how on the left, the number pad (or the signature) on the right. */}
             <div className="row g-3">
             <div className={padSide ? "col-md-6" : "col-12"}>
              <div className="text-center mb-1 pay-head">
                <div className="text-muted">Customer pays</div>
                <div className="big-amount">{peso(total)}</div>
                {codeMinor > 0 && codeRow(false)}
                {seniorMinor > 0 && seniorRow(false)}
                {suki > 0 && sukiRow}
              </div>
              <div className="d-flex align-items-center justify-content-between gap-2 mb-1">
                <span className="fw-semibold">How are they paying?</span>
                {!allPay && <button type="button" className="btn btn-link px-1 text-nowrap" onClick={() => setMorePay(true)}>Other ways</button>}
              </div>
              <div className="d-grid gap-2 mb-3" style={{ gridTemplateColumns: "repeat(3, minmax(0, 1fr))" }} role="group" aria-label="How are they paying?">
                {(["cash", "gcash", "utang", ...(allPay ? ["maya", "bank", "split"] : [])] as Pay[]).map((p) => (
                  <button key={p} type="button" className={`btn btn-lg px-2 pay-way ${pay === p ? "btn-dark" : "btn-outline-dark"}`} aria-pressed={pay === p} data-pos-key={PAY_KEY[p]} onClick={() => setPay(p)}>
                    <i className={`bi ${PAY_ICON[p]}`} aria-hidden="true"></i>{PAY_LABEL[p]}{PAY_KEY[p] && <KeyHint action={PAY_KEY[p]} below />}
                  </button>
                ))}
              </div>

              {pay === "cash" && !drawerShut && (
                <div className="quick-cash mb-2" role="group" aria-label="Quick cash amounts">
                  {quickCash(total).map((m) => (
                    <button key={m} type="button" className={`btn btn-lg ${tendered && toMinor(tendered) === m ? "btn-dark" : "btn-outline-dark"}`} data-pos-key={m === total ? "exact" : undefined} onClick={() => setTendered(String(m / 100))}>
                      {m === total ? <>Exact<KeyHint action="exact" /></> : m % 100 === 0 ? peso(m).replace(/\.00$/, "") : peso(m)}
                    </button>
                  ))}
                </div>
              )}
              {asksCashTo && (
                <div className="cash-to mb-3">
                  <div className="fw-semibold mb-1" id="bt-cashto">Who keeps the cash?</div>
                  <div className="d-grid gap-2" style={{ gridTemplateColumns: "1fr 1fr" }} role="group" aria-labelledby="bt-cashto">
                    <button type="button" className={`btn btn-lg px-2 ${cashTo === "drawer" ? "btn-dark" : "btn-outline-dark"}`} aria-pressed={cashTo === "drawer"} data-pos-key="toDrawer" onClick={() => setCashTo("drawer")}>
                      <i className="bi bi-inbox me-1" aria-hidden="true"></i>{saleStore?.code || saleStore?.name || "Store"} drawer<KeyHint action="toDrawer" />
                    </button>
                    <button type="button" className={`btn btn-lg px-2 ${cashTo === "owner" ? "btn-dark" : "btn-outline-dark"}`} aria-pressed={cashTo === "owner"} data-pos-key="toOwner" onClick={() => setCashTo("owner")}>
                      <i className="bi bi-person-check me-1" aria-hidden="true"></i>I keep it (owner)<KeyHint action="toOwner" />
                    </button>
                  </div>
                  {cashTo === "owner" && <div className="small mt-1">The store&apos;s Close day will not expect this cash in its drawer. It shows on the Z-read as the owner&apos;s sale.</div>}
                </div>
              )}
              {needsRef(pay as Pay) && (
                <>
                  <label className="form-label" htmlFor="bt-ref">{pay === "maya" ? "Maya" : pay === "bank" ? "Bank transfer" : "GCash"} reference no.</label>
                  <input id="bt-ref" className="form-control form-control-lg" inputMode="numeric" value={reference} onChange={(e) => setReference(e.target.value.replace(/\s/g, "").slice(0, 40))} />
                </>
              )}
              {pay === "utang" && (
                <>
                  <label className="form-label mb-1" htmlFor="bt-cust">Customer</label>
                  <div className="d-flex gap-2 mb-2">
                    <select id="bt-cust" className="form-select" style={{ minWidth: 0 }} disabled={!!priceCustomer} value={customerId} onChange={(e) => pickCreditCustomer(e.target.value)}>
                      <option value="">Choose…</option>
                      {alphabetical(customers.filter((c) => c.creditApproved)).map((c) => <option key={c.id} value={c.id}>{nameWithTown(c, c.phone ?? "—")}{tagWords(c, !!hubPrices)} — owes {peso(c.creditBalanceMinor)} · {creditStatusWords(c.creditStatus).label}</option>)}
                    </select>
                    {!newCust && <button type="button" className="btn btn-outline-success flex-shrink-0" disabled={offline} onClick={() => setNewCust(true)}>+ New customer{offline && <> · <i className="bi bi-lock"></i> {NEEDS_NET}</>}</button>}
                  </div>
                  {customer && (
                    <>
                      <p className="mb-2">Owes after this sale: <strong>{peso(customer.creditBalanceMinor + total)}</strong>{customer.creditUnlimited && <span className="text-muted"> · no credit limit</span>}</p>
                      {overLimit && (
                        <div className="alert alert-danger py-2">Over the credit limit ({peso(customer.creditLimitMinor)}). The customer must pay some of the balance first — use the Credit screen — then can buy on credit again.</div>
                      )}
                    </>
                  )}
                </>
              )}
             </div>
             {padSide && (
               <div className="col-md-6">
                 {pay === "cash" && drawerShut && (
                   <OpenDrawer locationId={locationId || undefined} onOpened={() => { setDrawerOpen(true); setError(null); }} />
                 )}
                 {/* One pad at a time: the cash pad shows once the drawer is open. */}
                 {pay === "cash" && !drawerShut && (
                   <>
                     <NumPad value={tendered} onChange={setTendered} decimals={2} label="Cash received" unit="₱" />
                     {tendered && <div className={`mt-2 text-center change-due ${change < 0 ? "text-danger" : "text-success"}`} aria-live="polite">{change < 0 ? `Short ${peso(-change)}` : `Change to give ${peso(change)}`}</div>}
                   </>
                 )}
                 {/* A split: the parts go on the right, beside the amount and the ways to pay. */}
                 {pay === "split" && (
                   <>
                     <div className="small text-muted mb-2">Part of the sale in each way. The parts must add up to {peso(total)}.</div>
                     {parts.map((x, i) => (
                       <div key={i} className="row g-2 mb-2 align-items-end">
                         <div className="col-5">
                           <select className="form-select" aria-label="Way to pay" value={x.method} onChange={(e) => setParts(parts.map((y, j) => (j === i ? { ...y, method: e.target.value as SplitPart["method"] } : y)))}>
                             <option value="cash">Cash</option><option value="gcash">GCash</option><option value="maya">Maya</option><option value="bank">Bank transfer</option>
                           </select>
                         </div>
                         <div className="col-7">
                           <input className="form-control" inputMode="decimal" placeholder="₱ amount" aria-label="Amount" value={x.amount} onChange={(e) => setParts(parts.map((y, j) => (j === i ? { ...y, amount: e.target.value.replace(/[^\d.]/g, "").slice(0, 10) } : y)))} />
                         </div>
                         {x.method !== "cash" && (
                           <div className="col-12">
                             <input className="form-control" inputMode="numeric" placeholder={`${x.method === "gcash" ? "GCash" : x.method === "maya" ? "Maya" : "Bank"} reference no.`} aria-label="Reference number" value={x.reference} onChange={(e) => setParts(parts.map((y, j) => (j === i ? { ...y, reference: e.target.value.replace(/\s/g, "").slice(0, 40) } : y)))} />
                           </div>
                         )}
                       </div>
                     ))}
                     <div className="d-flex gap-2 align-items-center">
                       {parts.length < 4 && <button type="button" className="btn btn-outline-dark btn-sm" onClick={() => setParts([...parts, { method: "cash", amount: "", reference: "" }])}>+ Add a part</button>}
                       {parts.length > 2 && <button type="button" className="btn btn-outline-dark btn-sm" onClick={() => setParts(parts.slice(0, -1))}>Remove last</button>}
                       {(() => { const left = total - parts.reduce((s, x) => s + toMinor(x.amount || "0"), 0); return <span className={`ms-auto fw-semibold ${left === 0 ? "text-success" : "text-danger"}`}>{left === 0 ? "Fully paid" : left > 0 ? `${peso(left)} left` : `${peso(-left)} too much`}</span>; })()}
                     </div>
                   </>
                 )}
                 {/* The new-customer form takes the signature's place on the right, where there is room for it. */}
                 {pay === "utang" && (newCust ? (
                   <QuickCustomer locationId={locationId} onCancel={() => setNewCust(false)} onAdded={async (id) => {
                     const res = await fetch(`${API_URL}/admin/customers`, { headers: adminHeaders() });
                     if (res.ok) setCustomers(((await res.json()).customers ?? []) as Customer[]);
                     setCustomerId(id); setCustomerSig(null); setNewCust(false);
                   }} />
                 ) : customer ? (
                   <>
                     <div className="fw-semibold">Signature of {customer.name ?? "the customer"}</div>
                     <SignaturePad key={customerId} onSignature={setCustomerSig} />
                   </>
                 ) : (
                   <div className="h-100 d-flex align-items-center justify-content-center text-center text-muted border rounded-3 p-3" style={{ minHeight: "7rem" }}>Choose the customer, then they sign here.</div>
                 ))}
               </div>
             )}
             </div>

              {(allPay || paper) && <div className="form-check form-switch mt-3">
                <input className="form-check-input" type="checkbox" id="bt-paper" checked={paper} onChange={(e) => setPaper(e.target.checked)} />
                <label className="form-check-label" htmlFor="bt-paper">From a paper slip (type in the slip)</label>
              </div>}
              {paper && (
                <div className="border rounded p-2 mt-2">
                  <div className="row g-2">
                    <div className="col-5">
                      <label className="form-label" htmlFor="bt-slip">Slip number</label>
                      <input id="bt-slip" className="form-control form-control-lg" value={slipNo} onChange={(e) => setSlipNo(e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 20))} />
                    </div>
                    <div className="col-7">
                      <label className="form-label" htmlFor="bt-time">Date and time on the slip</label>
                      <input id="bt-time" type="datetime-local" className="form-control form-control-lg" value={slipTime} onChange={(e) => setSlipTime(e.target.value)} />
                    </div>
                  </div>
                  <label className="form-label mt-2" htmlFor="bt-photo">Photo of the slip</label>
                  <input id="bt-photo" type="file" accept="image/*" capture="environment" className="form-control"
                    onChange={async (e) => { const f = e.target.files?.[0]; if (!f) return; try { setSlipPhoto(await photoToJpeg(f)); } catch (err) { setError(err instanceof Error ? err.message : "Could not read the photo"); } }} />
                  {slipPhoto && <img src={slipPhoto} alt="Photo of the slip" className="img-fluid mt-2 border" style={{ maxHeight: 160 }} />}
                  <div className="fw-semibold mt-2">Your signature (staff)</div>
                  <SignaturePad onSignature={setStaffSig} />
                </div>
              )}

              <div className="d-flex gap-2 mt-2 pos-actions">
                <button type="button" className="btn btn-outline-dark btn-lg" data-pos-esc disabled={busy} onClick={() => setStep("check")}>Back<KeyHint text="Esc" /></button>
                <button type="button" className="btn btn-success btn-lg flex-fill py-3 fw-bold sale-pay" data-pos-key="next" data-pos-enter disabled={!canSubmit} onClick={() => void submit()}>{busy ? "Please wait…" : <>Finish sale<KeyHint action="next" /></>}</button>
              </div>
              {whyNot && <div className="text-center fw-semibold mt-1 finish-why" role="status">{whyNot}</div>}
            </div>
          </div>
            </div>
          )}
        </div>
      )}
    </div>
    </PosKeysContext.Provider>
  );
}

/** Cash needs an open cash drawer. Staff open it right here instead of going to POS. */
export function OpenDrawer({ onOpened, locationId }: { onOpened: () => void; /** The store whose drawer opens: each store has its own. */ locationId?: string }) {
  const [float, setFloat] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const offline = useOffline();
  const open = async () => {
    setBusy(true); setError(null);
    const res = await fetch(`${API_URL}/admin/registers/open`, {
      method: "POST", headers: { "Content-Type": "application/json", ...adminHeaders() },
      body: JSON.stringify({ openingFloatMinor: toMinor(float), ...(locationId ? { locationId } : {}) }),
    }).catch(() => null);
    const d = (await res?.json().catch(() => null)) as ApiBody | null;
    setBusy(false);
    // Someone else opened it a moment ago — that is fine, cash can go in now.
    if (res && (res.ok || res.status === 409)) { toast("The cash drawer is open"); onOpened(); return; }
    setError(errText(d, "Could not open the cash drawer — try again"));
  };
  return (
    <div className="alert alert-warning">
      <div className="fw-semibold mb-2">The cash drawer is closed. Open it before taking cash.</div>
      {error && <div className="text-danger mb-2">{error}</div>}
      <NumPad value={float} onChange={setFloat} decimals={2} label="Cash in the drawer now (change fund)" unit="₱" />
      <button type="button" className="btn btn-success btn-lg w-100 mt-2" data-pos-enter disabled={busy || offline} onClick={() => void open()}>{offline ? <><i className="bi bi-lock me-1"></i>{NEEDS_NET} to open the drawer — use GCash or Credit, or connect</> : busy ? "Please wait…" : "Open the cash drawer"}</button>
    </div>
  );
}

/** Add a customer from the POS: name + mobile. On credit with no limit until the owner sets one. */
function QuickCustomer({ onCancel, onAdded, locationId }: { onCancel: () => void; onAdded: (storeCustomerId: string) => void | Promise<void>; /** The POS's store: the customer is tagged "made at" it. */ locationId?: string }) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setBusy(true); setError(null);
    const res = await fetch(`${API_URL}/admin/utang/customers`, { method: "POST", headers: { "Content-Type": "application/json", ...adminHeaders() }, body: JSON.stringify({ name: name.trim(), phone: phone.trim(), locationId: locationId || undefined, via: "POS" }) });
    const d = (await res.json().catch(() => null)) as ApiBody | null;
    setBusy(false);
    if (!res.ok) { setError(errText(d, "Could not add")); return; }
    toast(`Added: ${name.trim()}`);
    await onAdded(String(d?.id));
  };
  return (
    <div className="border rounded p-2 mb-2">
      <div className="fw-semibold mb-1">New customer</div>
      {error && <div className="alert alert-danger py-2">{error}</div>}
      <input className="form-control form-control-lg mb-2" aria-label="Customer name" placeholder="Name" value={name} onChange={(e) => setName(e.target.value.slice(0, 80))} />
      <input className="form-control form-control-lg mb-2" aria-label="Mobile number" placeholder="09xx xxx xxxx" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value.slice(0, 16))} />
      <div className="d-flex justify-content-between">
        <button type="button" className="btn btn-outline-dark" disabled={busy} onClick={onCancel}>Cancel</button>
        <button type="button" className="btn btn-success" disabled={busy || name.trim().length < 2 || phone.trim().length < 10} onClick={() => void save()}>{busy ? "Please wait…" : "Add customer"}</button>
      </div>
    </div>
  );
}

/** New item: name, sold as, weight, price, cost, what is on hand now — signed by staff. */
export function NewItemForm({ locationId, onCancel, onDone, preorder = false, via = "POS", start }: { locationId?: string; /** The screen it is made on: kept with the item ("Made at Lipa · Pre-order"). */ via?: "POS" | "PREORDER" | "STOCK_IN" | "PAPER"; /** Photo of paper: what is written on the line. The selling price then follows the cost until someone types one. */ start?: { name: string; kilos: string; cost: string }; onCancel: () => void; onDone: (created?: { productId: string; name: string; costMinor: number; priceMinor: number }) => void | Promise<void>; /** Pre-order / stock in: only the cost and the selling price; nothing is on hand yet, and no signature. */ preorder?: boolean }) {
  const [name, setName] = useState(start?.name ?? "");
  const [soldAs, setSoldAs] = useState<"SACK" | "KILO" | "PIECE">("SACK");
  const [kilosPerSack, setKilosPerSack] = useState(start?.kilos ?? "25");
  const [typedPrice, setPrice] = useState<string | null>(start ? null : "");
  const [cost, setCost] = useState(start?.cost ?? "");
  const profit = soldAs === "SACK" ? packMarkup(Number(kilosPerSack)) : null; // the owner's usual one
  const usual = typedPrice === null && profit && Number(cost) > 0 ? String(Math.ceil(Number(cost) + profit / 100)) : null;
  const price = typedPrice ?? usual ?? "";
  const [onHand, setOnHand] = useState("");
  const [noCount, setNoCount] = useState(false); // piece items only: sell any time, stock not counted
  const [sig, setSig] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const skipCount = noCount && soldAs === "PIECE";
  const ready = name.trim().length >= 2 && Number(price) > 0 && (preorder || (skipCount || Number(onHand) > 0) && !!sig) && (soldAs !== "SACK" || Number(kilosPerSack) > 0);

  const save = async () => {
    // The person typed both numbers here, so the popup may show them.
    let priceMinor = toMinor(price), costMinor = toMinor(cost);
    if (isBelowCost(priceMinor, costMinor)) {
      const pick = await askBelowCost({ name: name.trim(), priceMinor, costMinor, unit: soldAs === "KILO" ? "kilo" : soldAs === "SACK" ? "sack" : "piece", showCost: true, canChangeCost: true, proceed: "Save anyway" });
      if (!pick) return;
      if (pick.kind === "price") { priceMinor = pick.priceMinor; setPrice((priceMinor / 100).toFixed(2)); }
      if (pick.kind === "cost") { costMinor = pick.costMinor; setCost((costMinor / 100).toFixed(2)); }
    }
    setBusy(true); setError(null);
    const body = {
      name: name.trim(), soldAs, locationId, via,
      gramsPerSack: soldAs === "SACK" ? Math.round(Number(kilosPerSack) * 1000) : undefined,
      priceMinor, costMinor,
      ...(preorder ? { noOpeningStock: true } : {}),
      openingQty: preorder || skipCount ? 0 : soldAs === "KILO" ? Math.round(Number(onHand) * 1000) : Math.floor(Number(onHand)),
      trackStock: skipCount ? false : undefined,
      signatures: preorder ? [] : [{ signerKind: "STAFF", imagePng: sig }],
    };
    const res = await fetch(`${API_URL}/admin/benta/manual-item`, { method: "POST", headers: { "Content-Type": "application/json", ...adminHeaders() }, body: JSON.stringify(body) });
    const d = (await res.json().catch(() => null)) as ApiBody | null;
    setBusy(false);
    if (!res.ok) { setError(errText(d, "Could not add")); return; }
    toast(`Added: ${name.trim()}`);
    await onDone({ productId: String(d?.productId ?? ""), name: name.trim(), costMinor, priceMinor });
  };

  const num = (v: string) => v.replace(/[^\d.]/g, "").replace(/(\..*)\./g, "$1").slice(0, 10);
  return (
    <div className="card border-success" style={{ maxWidth: 520 }}>
      <div className="card-body">
        <h2 className="h5">New item</h2>
        {error && <div className="alert alert-danger py-2">{error}</div>}
        <label className="form-label" htmlFor="ni-name">Name</label>
        <input id="ni-name" className="form-control form-control-lg mb-2" value={name} onChange={(e) => setName(e.target.value.slice(0, 80))} />
        <div className="btn-group w-100 mb-2" role="group" aria-label="Sold as">
          {(["SACK", "KILO", "PIECE"] as const).map((s) => (
            <button key={s} type="button" className={`btn btn-lg ${soldAs === s ? "btn-dark" : "btn-outline-dark"}`} onClick={() => setSoldAs(s)}>{s === "SACK" ? "Sack" : s === "KILO" ? "Kilo" : "Piece"}</button>
          ))}
        </div>
        {soldAs === "SACK" && (
          <><label className="form-label" htmlFor="ni-kg">How many kilos in one sack</label>
            <input id="ni-kg" className="form-control form-control-lg mb-2" inputMode="decimal" value={kilosPerSack} onChange={(e) => setKilosPerSack(num(e.target.value))} /></>
        )}
        <div className="row g-2">
          <div className="col-6"><label className="form-label" htmlFor="ni-price">{preorder ? "Selling price" : "Price"}{soldAs === "KILO" ? " /kg" : ""} (₱)</label>
            <PesoInput id="ni-price" className="form-control form-control-lg" value={price} onChange={setPrice} placeholder="0.00" /></div>
          <div className="col-6"><label className="form-label" htmlFor="ni-cost">{preorder ? "Unit cost (what you pay)" : "Cost"}{soldAs === "KILO" ? " /kg" : ""} (₱)</label>
            <PesoInput id="ni-cost" className="form-control form-control-lg" value={cost} onChange={setCost} placeholder="0.00" /></div>
        </div>
        {usual && profit && <p className="mt-2 mb-0">The selling price is the cost + {peso(profit)}, the usual profit. You can change it.</p>}
        {soldAs === "PIECE" && !preorder && (
          <div className="form-check form-switch mt-2">
            <input className="form-check-input" type="checkbox" id="ni-nocount" checked={noCount} onChange={(e) => setNoCount(e.target.checked)} />
            <label className="form-check-label" htmlFor="ni-nocount">Don't count stock — sell it any time</label>
          </div>
        )}
        {!skipCount && !preorder && (<>
        <label className="form-label mt-2" htmlFor="ni-onhand">On hand now ({soldAs === "KILO" ? "kilos" : soldAs === "SACK" ? "sacks" : "pieces"})</label>
        <input id="ni-onhand" className="form-control form-control-lg mb-2" inputMode="decimal" value={onHand} onChange={(e) => setOnHand(num(e.target.value))} />
        </>)}
        {!preorder && (<><div className="fw-semibold">Your signature (staff)</div>
        <SignaturePad onSignature={setSig} /></>)}
        {preorder && <p className="small text-muted mt-2 mb-0">{via === "PAPER" ? "The new item goes into Products now. Its stock follows when you save the paper." : "Nothing is on hand yet. The new item goes straight into Products."}</p>}
        <div className="d-flex justify-content-between mt-3">
          <button type="button" className="btn btn-outline-dark btn-lg" disabled={busy} onClick={onCancel}>Back</button>
          <button type="button" className="btn btn-success btn-lg" disabled={!ready || busy} onClick={() => void save()}>{busy ? "Please wait…" : "Add"}</button>
        </div>
      </div>
    </div>
  );
}
