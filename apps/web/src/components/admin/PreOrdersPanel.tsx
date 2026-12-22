"use client";

// Pre Order panel — dedicated sidebar tab (Sell group). Two lists and one screen:
// 'Waiting' (ON_HOLD pre-orders: change, delete, complete with cash or credit) and
// 'Done' (completed ones by date, with receipts), both under the on hold / sold totals.
// New and Change use one screen: 1 who, 2 tap items, 3 check amounts and prices → save.
// Backend contract (not live yet): GET /admin/pos/preorders?from=&to=,
// POST /admin/pos/preorder, POST /admin/pos/preorders/:id/finalize,
// POST /admin/pos/holds/:id/void, GET /admin/orders/:id + PATCH /admin/orders/:id/items.

import { tapGuard } from "../../lib/same-spot-tap";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { API_URL } from "../../config";
import { adminHeaders } from "../../lib/admin";
import { toast } from "../../lib/toast";
import ReceiptModal from "./ReceiptModal";
import { PesoInput } from "../NumberBoxes";
import { NewItemForm } from "./BentaPanel";
import { lastReason, reasonOk, ReasonButtons } from "./PriceReason";
import { askBelowCost, saveUnitCost } from "./BelowCostDialog";
import { isBelowCost, okKey, OWNER_COST_NOTE, ownsCostRole } from "../../lib/below-cost";
import { buildText, openTextApp } from "../../lib/text-message";
import { FIT, SELL_WIDE, useMediaQuery } from "../../lib/use-media-query";
import { useLinesCap } from "../../lib/use-lines-cap";
import { useFitHeight } from "../../lib/use-fit-height";
import { quickCash } from "../../lib/quick-cash";
import { peso } from "../../lib/number-format";
import ProductFinder from "./ProductFinder";
import PickTile from "./PickTile";
import StoreBar, { type StoreOption } from "./StoreBar";
import StartChoices, { ChosenRow, CustomerAreaFilter, CustomerListPick, NewCustomerChoice, sameName, useCustomerArea } from "./StartChoices";
import { areaLabel, byArea, customerArea, nameWithTown, storeArea, type Area } from "../../lib/customer-area";
import { noteUse, usedCounts } from "../../lib/product-find";
import { usePosKeys } from "../../lib/pos-keys";
import { newLineKey, useVoiceOrder } from "./VoiceOrder";
import type { CardContext, VoicePlan } from "../../lib/voice-card";
import { printSlip, type Slip } from "../../lib/slip-print";
import { preorderSaleReceipt } from "../../lib/sale-receipt";
import { getPrinterSettings } from "../../lib/printer-settings";
import { cachedGet, offlineRef, savedCopy, savedThenFresh, useOffline } from "../../lib/offlineCache";
import { heldSteps, QUEUE_EVENT, queuedSteps, sendStep } from "../../lib/offlineQueue";
import { takeOffShelf, waitingShelf } from "../../lib/offline-stock";
import { PROMO_OFF, PROMO_REASON, promoFrom, promoPrices, promoSacks, type QuotaPromo } from "../../lib/quota-promo";
import { levelSale, nextLevel, priceAtLevel, type LevelLine, type LevelPrices, type LevelRules } from "../../lib/price-levels";
import { pagePriceLevel, pagePriceReason } from "../../lib/page-price";
import PriceLevelNote, { tagWords } from "./PriceLevelNote";
import { newSaleKey } from "../../lib/saleKey";
import OrderCheck, { bigStockFirst, FromButtons, type CheckLine, type FromChoice } from "./OrderCheck";
import Steps from "./Steps";
import { rememberedStore, rememberStore } from "../../lib/owner-store";

const PREORDER_PATH = "/admin/pos/preorder";
/** Pre-orders saved on this tablet with no internet, not on the server yet (shown with Print only). */
const waitingHere = (): Preorder[] => queuedSteps().filter((s) => s.path === PREORDER_PATH && s.view).map((s) => s.view as Preorder);
const FINALIZE_PATH = /^\/admin\/pos\/preorders\/[^/]+\/finalize$/;
/** Pre-orders completed on this tablet with no internet: shown under Done until they upload. */
const doneHere = (): Preorder[] => queuedSteps().filter((s) => FINALIZE_PATH.test(s.path) && s.view).map((s) => s.view as Preorder);

interface Preorder {
  id: string; orderNumber: string; customerName: string; storeCustomerId: string | null;
  status: string; totalMinor: number; createdAt: string; dueAt: string | null;
  /** The store the pre-order belongs to (its price, its shelf, its sale). Old ones have none. */
  locationId?: string | null; locationName?: string | null;
  items: { productId: string; productName: string; unitPriceMinor: number; quantity: number; lineTotalMinor: number; variantId?: string | null; variantName?: string | null; priceOverridden?: boolean }[];
  /** Completed on this tablet, not uploaded yet: how it was paid. */
  paidBy?: "cash" | "credit"; changeMinor?: number; tenderedMinor?: number | null; completedAt?: string;
}
interface PosProduct {
  id: string; name: string; sku: string; priceMinor: number; photoKey?: string | null;
  availableQuantity: number; category: { name: string } | null;
  /** false = removed from Products (kept only for old orders): not offered for a new pre-order. */
  isActive?: boolean;
  /** Kilo rice (sold per kilo): a pre-order counts whole items, so it is not offered here yet. */
  soldByWeight?: boolean;
  /** 2026-11-30: the stores where it is hidden (Products → Where it sells): not offered at those stores. */
  hiddenAtIds?: string[];
}
interface PosCustomer { id: string; name: string | null; email: string | null; phone: string | null; address?: string | null; addedAt?: { id: string; name: string } | null; /** "Reseller" or "Suki" in SE Corp Hub: gets the Special price. */ hubTag?: string | null }
interface CartLine { product: PosProduct; quantity: number; variantId?: string | null; /** The store the rice is taken from (owner, 2026-11-30); empty = the pre-order's own store. */ from?: string | null; /** The owner chose `from` on Check. */ fromPicked?: boolean; /** What is typed in the price box, kept while typing. */ priceText?: string; /** Manual price (centavos each) when it differs from the list price. */ price?: number; reason?: string; /** Voice ordering: the line's own key, so "isa pa" names this line (2026-12-19). */ vid?: string }
/** The owner's steps on a new pre-order (2026-11-30), like POS with Save in place of Pay. */
const OWNER_PRE_STEPS = ["Customer", "Items", "Check", "Save", "Done"];
const unitOf = (l: CartLine) => l.price ?? l.product.priceMinor;
const priceMissingReason = (l: CartLine) => l.price !== undefined && l.price !== l.product.priceMinor && !reasonOk(l.reason) && !pagePriceLevel(l.reason);

const toPesos = peso;
const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
/** "1 Nov 2026" rather than 2026-11-01: a date the owner reads at a glance. */
const fmtDate = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString("en-PH", { day: "numeric", month: "short", year: "numeric" });
// The sleeping beta server (or a slow one) makes the web's /backend proxy answer a plain
// "Internal Server Error" page after 30 s. Reading that as JSON showed "Unexpected token".
const readJson = (res: Response) => res.json().catch(() => null);
const SLOW_SERVER = "The server took too long to answer (it may have been asleep). Check the Waiting list before you save again: the pre-order may already be there.";

/** Finger-drawn signature pad: 300×120 white canvas, black 3px round-cap strokes.
    Pointer events with touch fallback; exports via canvas.toDataURL("image/png"). */
function SignaturePad({ onSignature }: { onSignature: (dataUrl: string | null) => void }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const hasInkRef = useRef(false);
  const preppedRef = useRef(false);
  const supportsPointer = typeof window !== "undefined" && "PointerEvent" in window;

  const coords = (x: number, y: number) => {
    const c = canvasRef.current;
    if (!c) return { x: 0, y: 0 };
    const r = c.getBoundingClientRect();
    return { x: (x - r.left) * (c.width / r.width), y: (y - r.top) * (c.height / r.height) };
  };

  const setup = () => {
    const c = canvasRef.current;
    if (!c) return null;
    const ctx = c.getContext("2d");
    if (!ctx) return null;
    if (!preppedRef.current) {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.strokeStyle = "#000000";
      ctx.lineWidth = 3;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      preppedRef.current = true;
    }
    return ctx;
  };

  const beginStroke = (x: number, y: number) => {
    const ctx = setup();
    if (!ctx) return;
    const p = coords(x, y);
    ctx.fillStyle = "#000000";
    ctx.beginPath();
    ctx.arc(p.x, p.y, 1.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    drawingRef.current = true;
    hasInkRef.current = true;
  };

  const moveStroke = (x: number, y: number) => {
    if (!drawingRef.current) return;
    const ctx = setup();
    if (!ctx) return;
    const p = coords(x, y);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
  };

  const endStroke = () => {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    const c = canvasRef.current;
    if (c && hasInkRef.current) onSignature(c.toDataURL("image/png"));
  };

  const clearPad = () => {
    drawingRef.current = false;
    const c = canvasRef.current;
    const ctx = c && c.getContext("2d");
    if (c && ctx) {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, c.width, c.height);
    }
    preppedRef.current = false;
    hasInkRef.current = false;
    onSignature(null);
  };

  return (
    <div>
      <canvas
        ref={canvasRef}
        width={300}
        height={120}
        className="border rounded d-block w-100"
        style={{ touchAction: "none", userSelect: "none", backgroundColor: "#fff" }}
        onPointerDown={(e) => { if (supportsPointer) { e.preventDefault(); beginStroke(e.clientX, e.clientY); } }}
        onPointerMove={(e) => { if (supportsPointer) moveStroke(e.clientX, e.clientY); }}
        onPointerUp={() => { if (supportsPointer) endStroke(); }}
        onPointerCancel={() => { if (supportsPointer) endStroke(); }}
        onTouchStart={(e) => { if (supportsPointer) return; const t = e.touches[0]; if (t) beginStroke(t.clientX, t.clientY); }}
        onTouchMove={(e) => { if (supportsPointer) return; if (e.cancelable) e.preventDefault(); const t = e.touches[0]; if (t) moveStroke(t.clientX, t.clientY); }}
        onTouchEnd={() => { if (supportsPointer) return; endStroke(); }}
      />
      <button type="button" className="btn btn-sm btn-outline-dark mt-1" onClick={clearPad}>
        <i className="bi bi-eraser me-1"></i>Clear
      </button>
    </div>
  );
}


/** A numbered circle that starts each part of the pre-order screen (1 who, 2 items, 3 check). */
const Num = ({ n }: { n: number }) => (
  <span aria-hidden="true" className="step-num">{n}</span>
);

export default function PreOrdersPanel({ onNavigate }: { onNavigate?: (tab: string) => void }) {
  const [subTab, setSubTab] = useState<"list" | "finalize" | "build">("list");
  const [preFrom, setPreFrom] = useState(localToday());
  const [preTo, setPreTo] = useState(localToday());
  const [preorders, setPreorders] = useState<Preorder[]>([]);
  const [here, setHere] = useState<Preorder[]>([]); // saved on this tablet, waiting for the internet
  const [doneLocal, setDoneLocal] = useState<Preorder[]>([]); // completed on this tablet, waiting for the internet
  const [localReceipt, setLocalReceipt] = useState<Slip | null>(null);
  const offline = useOffline(); // change / delete need the internet (complete works offline)
  // F7 = Speak on a PC (Settings → Keyboard shortcuts on); the tablet has no keys.
  const posKeys = usePosKeys();
  const [preLoading, setPreLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [receiptOrder, setReceiptOrder] = useState<string | null>(null);
  const [lastFinalizedOrderId, setLastFinalizedOrderId] = useState<string | null>(null);
  /** The receipt of the pre-order just completed online: "Print receipt" prints it in one tap. */
  const [doneReceipt, setDoneReceipt] = useState<Slip | null>(null);
  // Changing a waiting pre-order opens the same screen as a new one, with its lines loaded.
  const [editingPre, setEditingPre] = useState<{ id: string; orderNumber: string; customerName: string; customerId: string | null; locationName?: string | null } | null>(null);
  // Delete/void modal
  const [confirmVoid, setConfirmVoid] = useState<{ id: string; orderNumber: string } | null>(null);
  const [voidReason, setVoidReason] = useState("");
  // Finalize modal
  const [finalizeTarget, setFinalizeTarget] = useState<{ id: string; orderNumber: string; customerName: string; storeCustomerId: string | null; totalMinor: number; createdAt: string; dueAt: string | null } | null>(null);
  const [finalizePay, setFinalizePay] = useState<"cash" | "credit">("cash");
  const [finalizeTendered, setFinalizeTendered] = useState("");
  // After a credit finalize: what the "Text customer" button needs.
  const [finalizedInfo, setFinalizedInfo] = useState<{ orderNumber: string; totalMinor: number; customerName: string; storeCustomerId: string | null; phone: string | null; balanceMinor: number | null } | null>(null);
  const [finalizedPhone, setFinalizedPhone] = useState("");
  const [storeName, setStoreName] = useState("");
  const [finalizeStart, setFinalizeStart] = useState("");
  const [finalizeDue, setFinalizeDue] = useState("");
  const [finalizeSig, setFinalizeSig] = useState<string | null>(null);
  const [finalizeSigError, setFinalizeSigError] = useState(false);
  const [finalizeBusy, setFinalizeBusy] = useState(false);
  const [finalizeError, setFinalizeError] = useState<string | null>(null);

  // New / change pre-order screen
  const [rawProducts, setRawProducts] = useState<PosProduct[]>([]);
  // The store this pre-order is taken at: its own prices and its own shelf (the server decides the same way).
  const [locations, setLocations] = useState<StoreOption[]>([]);
  const [locationId, setLocationId] = useState("");
  const [homeLocationId, setHomeLocationId] = useState<string | null>(null);
  const [isOwner, setIsOwner] = useState(() => ["OWNER", "MANAGER", "PLATFORM_ADMIN"].includes(savedCopy<{ role?: string }>("/admin/me/rice")?.role ?? ""));
  // The OWNER login only (2026-11-30): steps bar, choose where each rice comes from on Check, Done card.
  const [ownerLogin, setOwnerLogin] = useState(() => savedCopy<{ role?: string }>("/admin/me/rice")?.role === "OWNER");
  /** Every place the rice may come from (stores and the warehouse) and the selling store's take-rice-from rule. */
  const [allLocs, setAllLocs] = useState<(StoreOption & { consignment?: boolean; isMain?: boolean })[]>([]);
  const [takeFrom, setTakeFrom] = useState<string[] | null>(null);
  /** The pre-order just saved (owner's Done card). */
  const [savedPre, setSavedPre] = useState<{ orderNumber: string; customerName: string; totalMinor: number; queued: boolean } | null>(null);
  // Owner: "Start a pre-order" asks the store and the customer first; both start empty for every new pre-order.
  const [storePicked, setStorePicked] = useState(false);
  /** Every store's count of each tracked rice (owner's Check: which store has this order). */
  const [stockAll, setStockAll] = useState<Map<string, Record<string, number>>>(new Map());
  const [movingStore, setMovingStore] = useState(false);
  const [startOpen, setStartOpen] = useState(true);
  const [atStore, setAtStore] = useState<{ price: Map<string, number>; stock: Map<string, number> }>({ price: new Map(), stock: new Map() });
  const locRef = useRef<string | undefined>(undefined);
  const catalogAsk = useRef(0); // only the latest store asked for may fill the screen
  /** The products at this store's price, with this store's count. */
  const buildProducts = useMemo(
    // Kilo rice is sold at the counter (POS) only for now: a pre-order counts whole sacks and packs.
    // Hidden at this store (Products → Where it sells): not offered here.
    () => rawProducts.filter((p) => p.isActive !== false && !p.soldByWeight && !(locationId && p.hiddenAtIds?.includes(locationId))).map((p) => ({ ...p, group: p.category?.name ?? null, priceMinor: atStore.price.get(p.id) ?? p.priceMinor, shelf: atStore.stock.has(p.id) ? atStore.stock.get(p.id)! : null })),
    [rawProducts, atStore, locationId],
  );
  // Unit cost per product (from the counter list, saved for offline) and whether this login may see it.
  const [floors, setFloors] = useState<Map<string, { floorMinor: number; lowestMinor?: number; ownShelfCost: boolean; unit: string }>>(new Map());
  const [seesCost, setSeesCost] = useState(false);
  const keptBelow = useRef(new Set<string>()); // below-cost prices someone chose to keep
  const sameSpot = useMemo(() => tapGuard(), []); // two quick taps on one spot = the same rice, even when the list moved
  const [buildCustomers, setBuildCustomers] = useState<PosCustomer[]>([]);
  const [buildCart, setBuildCart] = useState<CartLine[]>([]);
  const [newItemOpen, setNewItemOpen] = useState(false);
  const [buildCustomerId, setBuildCustomerId] = useState("");
  const [buildNewName, setBuildNewName] = useState("");
  // "All · Lipa · Bauan" above the customer list (same as POS): starts on the town of the store the pre-order is at
  // (2026-11-22), for every new pre-order; the owner's own choice of store first.
  const orderTown = isOwner && !homeLocationId && !storePicked && locations.length > 1 ? null : storeArea(locations.find((l) => l.id === locationId)?.name);
  const [area, setArea] = useCustomerArea(orderTown, buildCart.length === 0 && !buildCustomerId && !buildNewName.trim());
  const [buildNewPhone, setBuildNewPhone] = useState("");
  /** The town chosen for the new name on the start card ("Lipa"/"Bauan"/""), only for the name it was chosen with. */
  const [buildNewTown, setBuildNewTown] = useState<{ name: string; town: string } | null>(null);
  const [buildBusy, setBuildBusy] = useState(false);
  // Hide item prices: each store's own switch ("This store" in Settings), else the business's.
  const [hideRule, setHideRule] = useState<{ business: boolean; byStore: Record<string, { hidePricePreOrder?: boolean }> }>({ business: false, byStore: {} });
  const [promo, setPromo] = useState<QuotaPromo>(PROMO_OFF); // quota promo (Settings), from the saved price list
  // SE Corp Hub's price list, where this store uses it (then there is no quota promo), and what it needs of each item.
  const [hubPrices, setHubPrices] = useState<LevelRules | null>(null);
  const hubPricesRef = useRef<LevelRules | null>(null);
  const [levelInfo, setLevelInfo] = useState<Map<string, { loose: boolean; gramsPerUnit: number | null; levels?: LevelPrices }>>(new Map());
  const [promoInfo, setPromoInfo] = useState<Map<string, { categoryId: string | null; isSack: boolean }>>(new Map());
  const wide = useMediaQuery(SELL_WIDE);
  // Tablet or PC: the screen is exactly the space between the bars (no page scroll); the list and the products scroll in their own boxes.
  const fit = useMediaQuery(FIT);
  // Upright on the tablet each order line is one row (name, − n +, price, amount), and a long order can take the
  // whole screen ("See whole order"); "Back to price list" brings the list back.
  const upright = fit && !wide;
  const lineOneRow = useMediaQuery("(min-width: 760px)") && upright;
  const [orderBigOn, setOrderBig] = useState(false);
  // "Check the order": Save first shows the whole order on one card; its green button saves.
  const [checkOpen, setCheckOpen] = useState(false);
  useEffect(() => { if (checkOpen && buildCart.length === 0) setCheckOpen(false); }, [checkOpen, buildCart.length]);
  useEffect(() => { if (buildCart.length === 0) setOrderBig(false); }, [buildCart.length]);
  // Upright the order shows 3 lines (they scroll), so the price list keeps its room; "See order" shows them all.
  const linesRef = useLinesCap<HTMLDivElement>(upright && !orderBigOn, buildCart.length);
  const fitRef = useFitHeight<HTMLDivElement>(fit);

  /** ₱— when store hides per-product prices (subtotal/total still shown). */
  const hidePrice = hideRule.byStore[locationId]?.hidePricePreOrder ?? hideRule.business;
  const maybePrice = (minor: number) => (hidePrice ? "—" : toPesos(minor));
  /** "₱1,480": a whole price beside another one, where the centavos only take room. */
  const shortPrice = (minor: number) => maybePrice(minor).replace(/\.00$/, "");

  /** `first`: opening the screen shows the list saved on this tablet at once (later refreshes wait for the server, so a just-finished pre-order does not flash back). */
  const loadPreorders = useCallback(async (first = false) => {
    setPreLoading(true);
    try {
      // All pre-orders: every waiting one shows whatever its date; Done filters by date below.
      // Offline in the store: the list last saved on this tablet.
      const show = (d: { preorders?: Preorder[] }) => setPreorders(d.preorders ?? []);
      const d = first
        ? await savedThenFresh<{ preorders?: Preorder[] }>("/admin/pos/preorders", show)
        : await cachedGet<{ preorders?: Preorder[] }>("/admin/pos/preorders");
      if (!d) throw new Error("Failed to load pre-orders");
      show(d);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Load pre-orders failed");
    } finally { setPreLoading(false); }
  }, []);

  useEffect(() => { void loadPreorders(true); }, [loadPreorders]);
  // When a pre-order saved offline reaches the server, show the list from the server again.
  useEffect(() => {
    let count = waitingHere().length + doneHere().length;
    const refresh = () => {
      const now = waitingHere();
      const fin = doneHere();
      setHere(now);
      setDoneLocal(fin);
      if (now.length + fin.length < count) void loadPreorders();
      count = now.length + fin.length;
    };
    refresh();
    window.addEventListener(QUEUE_EVENT, refresh);
    return () => window.removeEventListener(QUEUE_EVENT, refresh);
  }, [loadPreorders]);

  /**
   * The lists the builder needs, each from the copy saved on this tablet first, then the server's.
   * `loc`: the store whose prices and counts to show (left out: the one on screen; none yet: the
   * login's own store, as the server picks it). Returns that store's prices.
   */
  const loadBuilder = useCallback(async (loc: string | undefined = locRef.current): Promise<Map<string, number> | null> => {
    type Cat = {
      location?: { id: string }; locations?: (StoreOption & { consignment?: boolean; isMain?: boolean })[]; takeFrom?: string[] | null; seesCost?: boolean; quotaPromo?: Parameters<typeof promoFrom>[0]; hubPrices?: LevelRules | null;
      products?: { id: string; priceMinor?: number; tracked?: boolean; stock?: Record<string, number>; floorMinor?: number; lowestMinor?: number; ownShelfCost?: boolean; loose?: boolean; gramsPerUnit?: number | null; categoryId?: string | null; levels?: LevelPrices }[];
    };
    const ask = ++catalogAsk.current;
    let prices: Map<string, number> | null = null;
    const showCatalog = (cat: Cat) => {
      if (ask !== catalogAsk.current || !cat?.products) return;
      const at = cat.location?.id ?? "";
      locRef.current = at || undefined;
      setLocationId(at);
      setLocations((cat.locations ?? []).filter((l) => l.type === "STORE" || l.id === at));
      setAllLocs((cat.locations ?? []).filter((l) => l.type !== "BUFFER"));
      setTakeFrom(Array.isArray(cat.takeFrom) ? cat.takeFrom : null);
      prices = new Map(cat.products.filter((x) => typeof x.priceMinor === "number").map((x) => [x.id, x.priceMinor!]));
      // Only the chosen store's free stock (never the total of all stores), less what waits on this tablet.
      const shelf = takeOffShelf(cat.products.filter((x) => x.tracked).map((x) => ({ ...x, stock: x.stock ?? {} })), waitingShelf([...queuedSteps(), ...heldSteps()], cat.products));
      setAtStore({ price: prices, stock: new Map(shelf.map((x) => [x.id, Math.max(0, x.stock[at] ?? 0)])) });
      setStockAll(new Map(shelf.map((x) => [x.id, x.stock])));
      setPromo(promoFrom(cat.quotaPromo));
      setHubPrices(hubPricesRef.current = cat.hubPrices ?? null);
      setLevelInfo(new Map(cat.products.map((x) => [x.id, { loose: !!x.loose, gramsPerUnit: x.gramsPerUnit ?? null, levels: x.levels }])));
      setPromoInfo(new Map(cat.products.map((x) => [x.id, { categoryId: x.categoryId ?? null, isSack: !x.loose && !!x.gramsPerUnit }])));
      setFloors(new Map(cat.products.map((x) => [x.id, { floorMinor: x.floorMinor ?? 0, lowestMinor: x.lowestMinor, ownShelfCost: !!x.ownShelfCost, unit: x.loose ? "kilo" : x.gramsPerUnit ? "sack" : "piece" }])));
      setSeesCost(cat.seesCost === true);
    };
    try {
      await Promise.all([
        savedThenFresh<{ products?: PosProduct[] }>("/admin/products", (p) => setRawProducts(p?.products ?? [])),
        savedThenFresh<{ customers?: PosCustomer[] }>("/admin/customers", (c) => setBuildCustomers(c?.customers ?? [])),
        savedThenFresh<{ settings?: { hidePricePreOrder?: boolean }; storeSwitches?: Record<string, { hidePricePreOrder?: boolean }>; name?: string }>("/admin/settings", (s) => {
          setHideRule({ business: Boolean(s?.settings?.hidePricePreOrder), byStore: s?.storeSwitches ?? {} });
          setStoreName(s?.name ?? "");
        }),
        savedThenFresh<Cat>(`/admin/benta/catalog${loc ? `?locationId=${encodeURIComponent(loc)}` : ""}`, showCatalog),
      ]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Load failed");
    }
    return prices;
  }, []);

  useEffect(() => {
    (async () => {
      // Ask for the price list right away, for the home store this tablet saved last time; correct it if that changed.
      const savedMe = savedCopy<{ homeLocationId?: string | null; role?: string }>("/admin/me/rice");
      const ownerLike = (role?: string) => ["OWNER", "MANAGER", "PLATFORM_ADMIN"].includes(role ?? "");
      // The owner (no home store): the store they last sold at on this tablet (2026-11-22).
      const guess = savedMe?.homeLocationId ?? (ownerLike(savedMe?.role) ? rememberedStore() ?? undefined : undefined);
      const first = loadBuilder(guess);
      const firstAsk = catalogAsk.current;
      const me = await cachedGet<{ homeLocationId?: string | null; role?: string }>("/admin/me/rice");
      setHomeLocationId(me?.homeLocationId ?? null);
      setIsOwner(["OWNER", "MANAGER", "PLATFORM_ADMIN"].includes(me?.role ?? ""));
      if (me) setOwnerLogin(me.role === "OWNER");
      await first;
      const ownerWant = me && !me.homeLocationId && ownerLike(me.role) ? rememberedStore() ?? undefined : undefined;
      const want = me?.homeLocationId ?? ownerWant;
      if (catalogAsk.current === firstAsk && want && want !== guess) await loadBuilder(want);
      if (ownerWant && locRef.current === ownerWant) setStorePicked(true);
    })().catch(() => setError("Could not load"));
  }, [loadBuilder]);
  const storeHere = locations.find((l) => l.id === locationId);
  /** The owner picks another store for a new pre-order: that store's prices and counts. */
  const pickStore = (id: string) => { setError(null); void loadBuilder(id); };


  const inRange = (p: Preorder) => (!preFrom || p.createdAt.slice(0, 10) >= preFrom) && (!preTo || p.createdAt.slice(0, 10) <= preTo);
  const drafts = preorders.filter((p) => p.status === "ON_HOLD" && !doneLocal.some((d) => d.id === p.id));
  const completed = preorders.filter((p) => p.status === "COMPLETED" && inRange(p));
  const todayStr = localToday();

  const clearBuild = () => {
    setBuildCart([]); setBuildCustomerId(""); setBuildNewName(""); setBuildNewPhone("");
    setNewItemOpen(false); setEditingPre(null); setCheckOpen(false); setSavedPre(null);
    // The next pre-order starts at the customer; the store from last time stays (Change on the start card).
    setStorePicked(!!locRef.current && rememberedStore() === locRef.current); setStartOpen(true);
  };
  // A new pre-order starts with nothing chosen (an order already started is kept as it was).
  const newPreorder = () => { if (editingPre || buildCart.length === 0) clearBuild(); setError(null); setSubTab("build"); };
  const backToList = () => { if (editingPre) clearBuild(); setNewItemOpen(false); setCheckOpen(false); setError(null); setSubTab("list"); };

  /** The catalog (or variant) price a line is compared against. */
  const catalogPriceFor = (productId: string, variantId?: string | null) => {
    const product = buildProducts.find((x) => x.id === productId);
    if (!product) return 0;
    if (!variantId) return product.priceMinor;
    const variant = (product as unknown as { variants?: { id: string; priceMinor: number }[] }).variants?.find((v) => v.id === variantId);
    return variant?.priceMinor ?? product.priceMinor;
  };

  const openPreEdit = async (p: Preorder) => {
    setError(null);
    // The pre-order keeps its own store's prices: show that store's list while it is changed.
    const own = p.locationId && p.locationId !== locRef.current ? await loadBuilder(p.locationId) : null;
    const d = await fetch(`${API_URL}/admin/orders/${p.id}`, { headers: adminHeaders() }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    if (!d?.items) { setError("Could not load pre-order items"); return; }
    const lines: CartLine[] = (d.items as { productId: string | null; productName: string; quantity: number; unitPriceMinor: number; variantId?: string | null; variantName?: string | null; priceOverrideReason?: string | null; sourceLocationId?: string | null }[]).map((i) => {
      const known = buildProducts.find((x) => x.id === i.productId);
      const list = known ? (!i.variantId && own?.has(known.id) ? own.get(known.id)! : catalogPriceFor(known.id, i.variantId)) : i.unitPriceMinor;
      const product: PosProduct = {
        ...(known ?? { id: i.productId ?? "", sku: "", availableQuantity: 0, category: null }),
        name: i.variantName ? `${i.productName} · ${i.variantName}` : i.productName,
        priceMinor: list,
      } as PosProduct;
      // A quota promo price is worked out again from the lines (it goes if the order drops under the sacks needed). So is
      // a price from the hub's list, while this store uses it; once it does not, the price the customer was told stays.
      const byItself = i.priceOverrideReason === PROMO_REASON || (!!hubPricesRef.current && !!pagePriceLevel(i.priceOverrideReason));
      const changed = i.unitPriceMinor !== list && !byItself;
      // A line taken from another store keeps that store when the pre-order is changed.
      return { product, quantity: i.quantity, variantId: i.variantId ?? null, price: changed ? i.unitPriceMinor : undefined, reason: changed ? i.priceOverrideReason ?? undefined : undefined, from: i.sourceLocationId ?? null, fromPicked: !!i.sourceLocationId };
    });
    clearBuild();
    setBuildCart(lines);
    setEditingPre({ id: p.id, orderNumber: p.orderNumber, customerName: p.customerName, customerId: p.storeCustomerId ?? null, locationName: p.locationName ?? null });
    setSubTab("build");
  };

  const doVoidPre = async () => {
    if (!confirmVoid) return;
    setError(null);
    try {
      const res = await fetch(`${API_URL}/admin/pos/holds/${confirmVoid.id}/void`, {
        method: "POST", headers: { "Content-Type": "application/json", ...adminHeaders() },
        body: JSON.stringify({ reason: voidReason.trim() || undefined }),
      });
      const d = await res.json();
      if (!res.ok) { setError(d?.message ?? "Void failed"); return; }
      setConfirmVoid(null);
      setVoidReason("");
      toast("Pre-order deleted — stock released");
      await loadPreorders();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Void failed");
    }
  };

  const openFinalize = (p: Preorder) => {
    setFinalizePay("cash"); setFinalizeTendered("");
    setFinalizeTarget({ id: p.id, orderNumber: p.orderNumber, customerName: p.customerName, storeCustomerId: p.storeCustomerId, totalMinor: p.totalMinor, createdAt: p.createdAt, dueAt: p.dueAt });
    setFinalizeStart(p.createdAt.slice(0, 10));
    setFinalizeDue(p.dueAt ? p.dueAt.slice(0, 10) : "");
    setFinalizeSig(null);
    setFinalizeSigError(false);
    setFinalizeError(null);
  };

  const finalizeCash = finalizeTendered ? Math.round(Number(finalizeTendered) * 100) : 0;
  const canFinalize = !!finalizeTarget && !finalizeBusy
    && (finalizePay === "credit" ? !!finalizeSig : finalizeCash >= finalizeTarget.totalMinor);

  const doFinalize = async () => {
    if (!finalizeTarget) return;
    if (finalizePay === "credit" && !finalizeSig) { setFinalizeSigError(true); return; }
    setFinalizeBusy(true); setFinalizeError(null);
    try {
      const target = finalizeTarget;
      const change = finalizePay === "cash" ? Math.max(0, finalizeCash - target.totalMinor) : 0;
      const base = preorders.find((p) => p.id === target.id);
      // Shown under Done while it waits on this tablet (never sent).
      const view: Preorder | undefined = base && { ...base, status: "COMPLETED", paidBy: finalizePay, changeMinor: change, tenderedMinor: finalizePay === "cash" && finalizeTendered ? finalizeCash : null, completedAt: new Date().toISOString() };
      const sent = await sendStep(`/admin/pos/preorders/${target.id}/finalize`, {
        paymentMethod: finalizePay,
        tenderedMinor: finalizePay === "cash" && finalizeTendered ? finalizeCash : undefined,
        signatureData: finalizeSig ?? undefined,
        startAt: finalizeStart ? new Date(finalizeStart).toISOString() : undefined,
        dueAt: finalizeDue ? new Date(finalizeDue).toISOString() : undefined,
        idempotencyKey: newSaleKey(),
        soldAt: new Date().toISOString(), // one that waits offline keeps its real time (a closed day never refuses it)
      }, `Complete pre-order ${target.customerName}`, view);
      if (sent.status === "queued") {
        // No internet: completed on this tablet, it moves to Done and uploads later (see the upload bar).
        setFinalizeTarget(null);
        setLastFinalizedOrderId(null);
        setDoneReceipt(null);
        const slip = view ? soldSlip(view) : null;
        setLocalReceipt(slip);
        // Like POS: "Print the receipt right after each sale" prints it now, offline too.
        if (slip && getPrinterSettings().autoPrint) printSlip(slip);
        setSubTab("finalize");
        return;
      }
      const d = (sent.data ?? {}) as { orderId?: string; orderNumber?: string; changeMinor?: number; message?: string; errors?: string[] };
      if (!sent.ok) { setFinalizeError(d.errors?.join(", ") ?? d.message ?? "Finalize failed"); return; }
      toast(finalizePay === "cash"
        ? `Sold — paid in cash${(d.changeMinor ?? 0) > 0 ? ` · change ${toPesos(d.changeMinor ?? 0)}` : ""} · ${d.orderNumber ?? target.orderNumber}`
        : `Sold — on credit · ${d.orderNumber ?? target.orderNumber}`);
      if (finalizePay === "credit") {
        // The customer's new balance and number, so staff can text them the transaction.
        const cs = await fetch(`${API_URL}/admin/customers`, { headers: adminHeaders() }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
        const c = ((cs?.customers ?? []) as { id: string; phone: string | null; creditBalanceMinor: number }[]).find((x) => x.id === target.storeCustomerId);
        setFinalizedInfo({ orderNumber: d.orderNumber ?? target.orderNumber, totalMinor: target.totalMinor, customerName: target.customerName, storeCustomerId: target.storeCustomerId, phone: c?.phone ?? null, balanceMinor: c ? c.creditBalanceMinor : null });
        setFinalizedPhone(c?.phone ?? "");
      }
      setFinalizeTarget(null);
      setLocalReceipt(null);
      setLastFinalizedOrderId(d.orderId ?? target.id);
      // The sales receipt from what is on screen (no second trip to the server), printed in one tap or right away.
      const slip = base ? preorderSaleReceipt(
        { ...base, orderNumber: d.orderNumber ?? target.orderNumber },
        { paidBy: finalizePay, tenderedMinor: finalizePay === "cash" && finalizeTendered ? finalizeCash : null, changeMinor: d.changeMinor ?? change },
        storeName || "SAM STORE",
      ) : null;
      setDoneReceipt(slip);
      if (slip && getPrinterSettings().autoPrint) printSlip(slip);
      await loadPreorders();
    } catch (e) {
      setFinalizeError(e instanceof Error ? e.message : "Finalize failed");
    } finally { setFinalizeBusy(false); }
  };

  // ── New / change pre-order ──
  // Quota promo: enough sacks of the chosen groups in this order and each is cheaper (sent as a price
  // change with the reason "Quota promo"). A typed price, or a variant, is left alone.
  const promoLines = buildCart.map((l) => {
    const info = promoInfo.get(l.product.id);
    return { categoryId: info?.categoryId, isSack: !!info?.isSack, quantity: l.quantity, listMinor: l.product.priceMinor, manualPrice: l.price !== undefined || !!l.variantId };
  });
  const promoAt = promoPrices(promoLines, promo);
  const sacksForPromo = promoSacks(promoLines, promo);
  // SE Corp Hub's price list: enough sacks, or a Reseller or Suki, and the lower price goes on by itself (as on POS).
  const buyerId = editingPre ? editingPre.customerId : buildCustomerId;
  const buyerTag = (hubPrices && buildCustomers.find((c) => c.id === buyerId)?.hubTag) || null;
  const levelLines: LevelLine[] = buildCart.map((l) => {
    const info = levelInfo.get(l.product.id);
    return { name: l.product.name, loose: !!info?.loose, gramsPerUnit: info?.gramsPerUnit ?? null, quantity: l.quantity, usualMinor: l.product.priceMinor, prices: info?.levels, fixed: l.price !== undefined || !!l.variantId };
  });
  const byList = hubPrices ? levelSale(hubPrices, levelLines, !!buyerTag) : null;
  const nextPrice = hubPrices ? nextLevel(hubPrices, levelLines, !!buyerTag) : null;
  const listAt = buildCart.map((_, i) => byList?.each[i] ?? null);
  const pricedCart: CartLine[] = buildCart.map((l, i) => (promoAt[i] != null ? { ...l, price: promoAt[i]!, reason: PROMO_REASON } : listAt[i] != null ? { ...l, price: listAt[i]!, reason: pagePriceReason(byList!.level) } : l));
  const buildSubtotal = pricedCart.reduce((s, l) => s + unitOf(l) * l.quantity, 0);
  const lineKey = (l: CartLine) => `${l.product.id}|${l.variantId ?? ""}`;
  // Voice ordering: every line gets its own key, so a spoken follow-up acts on the right one.
  useEffect(() => { if (buildCart.some((l) => !l.vid)) setBuildCart((c) => c.map((l) => (l.vid ? l : { ...l, vid: newLineKey() }))); }, [buildCart]);

  const addProduct = (product: PosProduct) => {
    setError(null);
    setBuildCart((c) => {
      const found = c.find((l) => l.product.id === product.id && !l.variantId);
      if (found) return c.map((l) => (l === found ? { ...l, quantity: l.quantity + 1 } : l));
      return [...c, { product, quantity: 1 }];
    });
  };
  const changeLine = (key: string, patch: (l: CartLine) => CartLine | null) =>
    setBuildCart((c) => c.flatMap((l) => (lineKey(l) === key ? (patch(l) ? [patch(l)!] : []) : [l])));
  const setQty = (l: CartLine, qty: number) => changeLine(lineKey(l), (x) => (qty <= 0 ? null : { ...x, quantity: qty }));
  const setLinePrice = (l: CartLine, v: string) => {
    const m = v === "" ? undefined : Math.round(Number(v) * 100);
    const same = m === undefined || m === l.product.priceMinor || m === listAt[buildCart.findIndex((x) => lineKey(x) === lineKey(l))];
    // A new price starts with a reason already chosen (the one picked last on this tablet), so Save works straight away.
    changeLine(lineKey(l), (x) => ({ ...x, priceText: v, price: same || !Number.isFinite(m) ? undefined : m, reason: same ? undefined : reasonOk(x.reason) ? x.reason : lastReason() }));
  };

  /** A line the owner takes from another store (not the pre-order's own). */
  const fromPart = (l: CartLine) => (l.from && l.from !== locationId && !l.variantId ? { sourceLocationId: l.from } : {});
  const ownerDone = ownerLogin && !homeLocationId;
  const ownerSteps = ownerDone && !editingPre && subTab === "build";
  const overridePart = (l: CartLine) => (l.price !== undefined && l.price !== l.product.priceMinor ? { unitPriceMinorOverride: l.price, priceOverrideReason: l.reason?.trim() } : {});

  const floorOf = (l: CartLine) => (l.variantId ? 0 : floors.get(l.product.id)?.floorMinor ?? 0);
  const lineBelow = (l: CartLine) => isBelowCost(unitOf(l), floorOf(l));

  /** Why the server did not save it. The hub's prices changed since this tablet read them: read them again, and show the order at the new ones. */
  const refused = (why: string) => {
    setError(why);
    if (!/prices changed/i.test(why)) return;
    void loadBuilder();
    void savedThenFresh<{ customers?: PosCustomer[] }>("/admin/customers", (c) => { if (c?.customers) setBuildCustomers(c.customers); });
  };

  /** Below cost: one popup per line before saving. False = stop (the person went back or is fixing a price). */
  const passesCost = async (): Promise<boolean> => {
    for (const [i, l] of pricedCart.entries()) {
      if (listAt[i] != null) continue; // a price from the hub's list is the owner's own: nothing to ask
      let floor = floorOf(l);
      const unit = unitOf(l);
      // A NEW pre-order by staff: a changed price may go down to the lowest price only (the server refuses lower).
      // (Changing an order keeps the prices already on it, so that is left to the server.)
      const low = !seesCost && !editingPre && !l.variantId && unit !== l.product.priceMinor ? floors.get(l.product.id)?.lowestMinor ?? floor : 0;
      const tooLow = low > 0 && unit < low;
      while (tooLow || (isBelowCost(unit, floor) && !keptBelow.current.has(okKey(l.product.id, unit, floor)))) {
        const pick = await askBelowCost({
          name: l.product.name, priceMinor: unit, costMinor: tooLow ? low : floor, noProceed: tooLow, unit: floors.get(l.product.id)?.unit, showCost: seesCost, proceed: "Save anyway",
          canChangeCost: !seesCost ? false : !ownsCostRole(savedCopy<{ role?: string }>("/admin/me/rice")?.role) ? OWNER_COST_NOTE : offline ? "Needs internet" : floors.get(l.product.id)?.ownShelfCost ? "This location has its own cost. Change it in Inventory." : true,
        });
        if (!pick) return false;
        if (pick.kind === "proceed") { keptBelow.current.add(okKey(l.product.id, unit, floor)); break; }
        if (pick.kind === "price") {
          setLinePrice(l, (pick.priceMinor / 100).toFixed(2));
          // A changed price still needs its reason; the same price as the list saves straight away next time.
          if (pick.priceMinor !== l.product.priceMinor && !reasonOk(l.reason)) setError(`Pick a reason for the new price of ${l.product.name}, then save.`);
          else toast("New price set. Check it, then tap Save again.");
          return false;
        }
        const err = await saveUnitCost(l.product.id, pick.costMinor);
        if (err) { setError(err); return false; }
        toast("Unit cost saved");
        floor = pick.costMinor;
        const saved = floor;
        setFloors((m) => new Map(m).set(l.product.id, { floorMinor: saved, ownShelfCost: false, unit: m.get(l.product.id)?.unit ?? "piece" }));
      }
    }
    return true;
  };

  // Save a new ON_HOLD pre-order, or the changed lines of the one being edited; then back to the list.
  const savePreorder = async () => {
    if (buildCart.length === 0) { setError("Tap at least one item."); return; }
    // The usual checks run again on the Check card's green button: a price may have been changed there.
    // (A below-cost price already kept is not asked again.)
    if (!(await passesCost())) return;
    if (buildCart.some(priceMissingReason)) { setError("Pick a reason for every price you changed."); return; }
    if (!checkOpen) {
      // First tap: the whole order on one card to read back to the customer.
      if (!editingPre && !buildCustomerId && !buildNewName.trim()) { setError("Choose a customer or type a new name."); return; }
      setError(null); setCheckOpen(true);
      return;
    }
    setBuildBusy(true); setError(null);
    try {
      let res: Response;
      if (editingPre) {
        if (typeof navigator !== "undefined" && navigator.onLine === false) { setError("Changing a pre-order needs the internet. Make a new one, or try again when the internet is back."); return; }
        res = await fetch(`${API_URL}/admin/pos/preorders/${editingPre.id}/items`, {
          method: "PATCH", headers: { "Content-Type": "application/json", ...adminHeaders() },
          body: JSON.stringify({ items: pricedCart.map((l) => ({ productId: l.product.id, variantId: l.variantId ?? undefined, quantity: l.quantity, ...overridePart(l), ...fromPart(l) })) }),
        });
      } else {
        // A new customer is made by the server with the pre-order, so this works with no internet too.
        const name = buildNewName.trim();
        if (!buildCustomerId && !name) { setError("Choose a customer or type a new name."); return; }
        const key = newSaleKey();
        // A new name's town: the one chosen on the start card, else the Lipa / Bauan button that is on (staff typing a name).
        const town = buildNewTown && buildNewTown.name === name ? buildNewTown.town : areaLabel(area as Area);
        const who = buildCustomerId ? { customerId: buildCustomerId } : { customerName: name, customerPhone: buildNewPhone.trim() || undefined, customerAddress: town || undefined };
        // startAt: a pre-order that waits with no internet keeps the time, and the prices, of when it was made.
        const body = { startAt: new Date().toISOString(), items: pricedCart.map((l) => ({ productId: l.product.id, quantity: l.quantity, ...overridePart(l), ...fromPart(l) })), ...who, idempotencyKey: key, ...(locationId ? { locationId } : {}) };
        const customerName = buildCustomerId ? (buildCustomers.find((c) => c.id === buildCustomerId)?.name ?? "") : name;
        const view: Preorder = {
          id: key, orderNumber: offlineRef(key), customerName, storeCustomerId: buildCustomerId || null, status: "ON_HOLD",
          totalMinor: pricedCart.reduce((t, l) => t + unitOf(l) * l.quantity, 0), createdAt: new Date().toISOString(), dueAt: null,
          locationId: locationId || null, locationName: storeHere?.name ?? null,
          items: pricedCart.map((l) => ({ productId: l.product.id, productName: l.product.name, unitPriceMinor: unitOf(l), quantity: l.quantity, lineTotalMinor: unitOf(l) * l.quantity })),
        };
        const sent = await sendStep(PREORDER_PATH, body, `Pre-order ${customerName}`, view);
        // The owner sees a Done card (like POS) with New pre-order and See waiting list.
        const done = ownerDone ? { customerName, totalMinor: view.totalMinor } : null;
        if (sent.status === "queued") {
          clearBuild();
          if (done) setSavedPre({ ...done, orderNumber: view.orderNumber, queued: true });
          else setSubTab("list");
          return;
        }
        if (!sent.ok) { refused(sent.data?.errors?.join(", ") ?? sent.data?.message ?? SLOW_SERVER); return; }
        toast(`Pre-order saved — ${String(sent.data?.orderNumber ?? "")}`);
        clearBuild();
        if (done) setSavedPre({ ...done, orderNumber: String(sent.data?.orderNumber ?? ""), queued: false });
        await Promise.all([loadPreorders(), loadBuilder()]);
        if (!done) setSubTab("list");
        return;
      }
      const data = await readJson(res);
      if (!data) { setError(SLOW_SERVER); await loadPreorders(); return; }
      if (!res.ok) { refused(data?.errors?.join(", ") ?? data?.message ?? "Could not save the pre-order"); return; }
      toast(`Saved — ${editingPre.orderNumber}`);
      clearBuild();
      await loadPreorders();
      setSubTab("list");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save the pre-order");
    } finally { setBuildBusy(false); }
  };


  /**
   * Items WITH their quantity ("3 × Dinorado") instead of a bare count, so staff can
   * see what a pre-order holds without opening it. The first `max` lines show and the
   * rest collapse behind "+N more" (full list in the tooltip).
   */
  const itemLines = (p: Preorder, max = 3) => (
    <>
      {p.items.slice(0, max).map((it) => (
        <div key={`${it.productId}|${it.variantId ?? ""}`}>
          <span className="fw-semibold">{it.quantity} ×</span> {it.productName}
          {it.variantName ? <span className="text-muted"> · {it.variantName}</span> : null}
        </div>
      ))}
      {p.items.length > max && (
        <div className="text-muted" title={p.items.map((i) => `${i.quantity} × ${i.productName}`).join("\n")}>
          +{p.items.length - max} more
        </div>
      )}
      {p.items.length === 0 && <span className="text-muted">no items</span>}
    </>
  );

  /** Every product across pre-orders: on hold = all waiting ones, sold = completed between the dates. */
  const holdSoldRows = () => {
    const map: Record<string, { productName: string; holdQty: number; soldQty: number }> = {};
    const doneIds = new Set(doneLocal.map((d) => d.id));
    for (const p of [...preorders.filter((x) => !doneIds.has(x.id)), ...doneLocal]) {
      const kind = p.status === "ON_HOLD" ? "hold" : p.status === "COMPLETED" && (doneIds.has(p.id) || inRange(p)) ? "sold" : null;
      if (!kind) continue;
      for (const it of p.items) {
        const e = map[it.productId] ?? (map[it.productId] = { productName: it.productName, holdQty: 0, soldQty: 0 });
        if (kind === "hold") e.holdQty += it.quantity; else e.soldQty += it.quantity;
      }
    }
    return Object.values(map).sort((a, b) => (b.holdQty + b.soldQty) - (a.holdQty + a.soldQty));
  };

  /** The dates the Done list and the "Sold" column follow. */
  const dateRow = (
    <div className="d-flex flex-wrap gap-2 align-items-center justify-content-center mb-3">
      <span className="fw-semibold">Sold from</span>
      <input aria-label="Sold from date" className="form-control" style={{ width: 170 }} type="date" value={preFrom} onChange={(e) => setPreFrom(e.target.value)} />
      <span className="fw-semibold">to</span>
      <input aria-label="Sold to date" className="form-control" style={{ width: 170 }} type="date" value={preTo} onChange={(e) => setPreTo(e.target.value)} />
    </div>
  );

  /** Totals by item, shown after the pre-orders themselves (the customers come first). */
  const summaryCard = (withDates: boolean) => {
    const rows = holdSoldRows();
    const hold = rows.reduce((s, r) => s + r.holdQty, 0);
    const sold = rows.reduce((s, r) => s + r.soldQty, 0);
    return (
      <div className="card mt-3">
        <div className="card-body">
          <h2 className="h5 text-center mb-2"><i className="bi bi-box-seam me-2" aria-hidden="true"></i>Totals by item: on hold and sold</h2>
          {withDates && dateRow}
          {rows.length === 0 ? (
            <p className="text-muted text-center mb-0">Nothing on hold, and nothing sold on these dates.</p>
          ) : (
            <table className="table align-middle mb-1" style={{ fontVariantNumeric: "tabular-nums" }}>
              <thead>
                <tr><th>Item</th><th className="text-center">On hold</th><th className="text-center">Sold</th></tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.productName}>
                    <td>{r.productName}</td>
                    <td className={`text-center fw-semibold ${r.holdQty > 0 ? "text-warning" : "text-muted"}`}>{r.holdQty}</td>
                    <td className={`text-center fw-semibold ${r.soldQty > 0 ? "text-success" : "text-muted"}`}>{r.soldQty}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="fw-bold"><td>Total</td><td className="text-center">{hold}</td><td className="text-center">{sold}</td></tr>
              </tfoot>
            </table>
          )}
          <div className="text-muted text-center">On hold = every waiting pre-order. Sold = completed between the dates{withDates ? " above" : " at the top"}.</div>
        </div>
      </div>
    );
  };

  /** A slip for the customer: what they ordered and what they will pay on pick-up. */
  const preorderSlip = (p: Preorder): Slip => ({
    storeName: storeName || "SAM STORE", title: "PRE-ORDER", reference: p.orderNumber, when: new Date(p.createdAt).toLocaleString("en-PH"),
    lines: [{ label: "Customer", value: p.customerName || "—" }, ...(p.dueAt ? [{ label: "Due", value: fmtDate(p.dueAt) }] : [])],
    rows: p.items.map((it) => {
      const name = it.variantName ? `${it.productName} · ${it.variantName}` : it.productName;
      // Prices hidden for pre-orders: item and quantity only (the total still shows).
      return hidePrice ? { name, qty: String(it.quantity) }
        : { name: `${it.quantity} × ${name}`, note: `@ ${toPesos(it.unitPriceMinor)}`, qty: toPesos(it.lineTotalMinor) };
    }),
    totals: [{ label: "Total", value: toPesos(p.totalMinor) }],
    footer: "Not paid yet. Pay when you pick up.",
  });

  /** The receipt for a pre-order completed on this tablet while offline. */
  const soldSlip = (p: Preorder): Slip => preorderSaleReceipt(p,
    { paidBy: p.paidBy ?? "cash", tenderedMinor: p.tenderedMinor, changeMinor: p.changeMinor, offline: true },
    storeName || "SAM STORE", new Date(p.completedAt ?? Date.now()));

  /** One pre-order as a card: who, what, how much, then the actions (Complete sale first). */
  const preCard = (p: Preorder, pastDue: boolean, local = false) => (
    <div className="col" key={p.id}>
      <div className={`card h-100 ${pastDue ? "border-danger" : ""}`}>
        <div className="card-body d-flex flex-column">
          <div className="d-flex flex-wrap justify-content-between align-items-baseline gap-2 mb-1">
            <div className="fw-bold fs-5" style={{ minWidth: 0, overflowWrap: "anywhere" }}>{p.customerName || "—"}</div>
            <div className="fw-bold fs-4 text-nowrap" style={{ fontVariantNumeric: "tabular-nums" }}>{maybePrice(p.totalMinor)}</div>
          </div>
          <div className="text-muted mb-1">{p.orderNumber} · {fmtDate(p.createdAt)}</div>
          {/* Which store it belongs to: shown to a login that sees more than one store. */}
          {p.locationName && !homeLocationId && <div className="fw-semibold mb-1"><i className="bi bi-shop me-1" aria-hidden="true"></i>{p.locationName}</div>}
          {p.dueAt && <div className={`mb-1 ${pastDue ? "text-danger fw-bold" : "text-muted"}`}>{pastDue && <span className="badge text-bg-danger me-2">Late</span>}Due {fmtDate(p.dueAt)}</div>}
          <div className="mb-3 flex-grow-1">{itemLines(p, 4)}</div>
          {local && p.status === "COMPLETED" && (
            <>
              <div className="text-warning mb-2"><i className="bi bi-wifi-off me-1" aria-hidden="true"></i>Completed on this tablet ({p.paidBy === "cash" ? "paid in cash" : "on credit"}). It uploads when the internet is back.</div>
              <button className="btn btn-outline-primary w-100" onClick={() => printSlip(soldSlip(p))}><i className="bi bi-printer me-1" aria-hidden="true"></i>Print receipt</button>
            </>
          )}
          {local && p.status !== "COMPLETED" && (
            <>
              <div className="text-warning mb-2"><i className="bi bi-wifi-off me-1" aria-hidden="true"></i>Saved on this tablet — it is sent when the internet is back. Complete, change or delete it after that.</div>
              <button className="btn btn-outline-primary w-100" onClick={() => printSlip(preorderSlip(p))}><i className="bi bi-printer me-1" aria-hidden="true"></i>Print</button>
            </>
          )}
          {!local && p.status === "ON_HOLD" && (
            <>
              <button className="btn btn-success btn-lg w-100 mb-2" onClick={() => openFinalize(p)}><i className="bi bi-check2-circle me-1" aria-hidden="true"></i>Complete sale</button>
              {/* Print · Change · Delete for every role (Move store taken off 2026-11-30, the user's ask). */}
              <div className="d-flex gap-2">
                <button className="btn btn-outline-primary flex-fill" onClick={() => printSlip(preorderSlip(p))}><i className="bi bi-printer me-1" aria-hidden="true"></i>Print</button>
                <button className="btn btn-outline-dark flex-fill" disabled={offline} onClick={() => void openPreEdit(p)}><i className="bi bi-pencil me-1" aria-hidden="true"></i>Change</button>
                <button className="btn btn-outline-danger flex-fill" disabled={offline} onClick={() => { setConfirmVoid({ id: p.id, orderNumber: p.orderNumber }); setVoidReason(""); }}><i className="bi bi-trash me-1" aria-hidden="true"></i>Delete</button>
              </div>
            </>
          )}
          {!local && p.status === "COMPLETED" && (
            <button className="btn btn-outline-primary w-100" disabled={offline} onClick={() => setReceiptOrder(p.id)}><i className="bi bi-receipt me-1" aria-hidden="true"></i>Receipt</button>
          )}
        </div>
      </div>
    </div>
  );

  const renderList = (done: boolean) => {
    if (preLoading) return <p className="text-muted text-center py-4">Loading pre-orders…</p>;
    const rows = done ? completed : drafts;
    const local = done ? doneLocal : here;
    return (
      <>
        {done && dateRow}
        {local.length > 0 && (
          <div className="row row-cols-1 row-cols-md-2 row-cols-xl-3 g-3 mb-3">
            {local.map((p) => preCard(p, false, true))}
          </div>
        )}
        {rows.length === 0 && local.length > 0 ? null : rows.length === 0 ? (
          <div className="text-muted text-center py-4">
            <i className={`${done ? "bi bi-check2-circle" : "bi bi-bag-check"} fs-1 d-block mb-2`} aria-hidden="true"></i>
            {done ? "No completed pre-orders on these dates." : "No pre-orders waiting."}
            {!done && <div className="mt-3"><button className="btn btn-success btn-lg" onClick={newPreorder}><i className="bi bi-plus-lg me-1"></i>New pre-order</button></div>}
          </div>
        ) : (
          <div className="row row-cols-1 row-cols-md-2 row-cols-xl-3 g-3">
            {rows.map((p) => preCard(p, p.status === "ON_HOLD" && !!p.dueAt && p.dueAt.slice(0, 10) < todayStr))}
          </div>
        )}
        {summaryCard(!done)}
      </>
    );
  };

  const mustChoose = isOwner && !homeLocationId && !editingPre;
  const storeKnown = storePicked || locations.length <= 1;
  const whoKnown = !!buildCustomerId || !!buildNewName.trim();
  const asking = mustChoose && subTab === "build" && !newItemOpen && buildCart.length === 0 && (startOpen || !storeKnown || !whoKnown);
  // ───────────── voice ordering (2026-12-19): like POS; a pre-order is always for someone, and kilo rice stays on POS ─────────────
  const preTown = (a: Area | null) => (a === "lipa" ? "Lipa" as const : a === "bauan" ? "Bauan" as const : null);
  const voiceCtx = (): CardContext => {
    const counts = usedCounts("preorder");
    const sellable = rawProducts.filter((p) => p.isActive !== false && !(locationId && p.hiddenAtIds?.includes(locationId)));
    return {
      screen: "preorder",
      // Kilo rice is listed too, so the card can say "kilo rice is not on Pre-order" in place of "not found".
      items: sellable.map((p) => ({ id: p.id, name: p.name, loose: !!p.soldByWeight, gramsPerUnit: levelInfo.get(p.id)?.gramsPerUnit ?? null, levels: levelInfo.get(p.id)?.levels, priceMinor: atStore.price.get(p.id) ?? p.priceMinor, stock: stockAll.get(p.id) ?? (atStore.stock.has(p.id) ? { [locationId]: atStore.stock.get(p.id)! } : {}), tracked: stockAll.has(p.id) || atStore.stock.has(p.id) })),
      lines: buildCart.map((l, i) => ({ key: l.vid ?? `i${i}`, productId: l.product.id, mode: "PIECE", value: String(l.quantity), sourceLocationId: l.from && l.from !== locationId ? l.from : null, price: l.price, reason: l.reason })),
      customers: buildCustomers.map((c) => ({ id: c.id, name: c.name, town: preTown(customerArea(c)) })),
      locations: allLocs.map((l) => ({ id: l.id, name: l.name, code: l.code ?? null, type: l.type ?? "STORE" })),
      here: locationId,
      fromIds: pickFrom ? fromStores.map((l) => l.id) : [locationId],
      who: buildCustomerId || (buildNewName.trim() ? "new" : ""),
      mustChooseWho: true,
      townHere: preTown(storeArea(storeHere?.name)) ?? "Bauan",
      soldCount: (id) => counts[id] ?? 0,
      whoFixed: editingPre ? editingPre.customerName : undefined,
      hidePrices: hidePrice,
      hubPrices,
      getsSpecial: (id) => !!buildCustomers.find((c) => c.id === id)?.hubTag,
    };
  };
  /** OK on the card: the plan goes in like taps. Prices are checked against cost on Save, as for a tapped price. */
  const voiceApply = async (plan: VoicePlan): Promise<string | null> => {
    if (plan.sellAt && plan.sellAt !== locationId) {
      if (buildCart.length) { toast("To change the store, clear the order first.", "danger"); return null; }
      if (mustChoose) startStore(plan.sellAt); else pickStore(plan.sellAt);
      return null;
    }
    let named = false;
    if (!editingPre && plan.customer?.kind === "id") { setBuildCustomerId(plan.customer.id); setBuildNewName(""); setBuildNewPhone(""); named = true; }
    else if (!editingPre && plan.customer?.kind === "new") {
      const { name, phone, town } = plan.customer;
      const known = buildCustomers.find((c) => sameName(c.name, name));
      if (known) { setBuildCustomerId(known.id); setBuildNewName(""); setBuildNewPhone(""); toast(`${known.name ?? name} is already on the list — chosen`); }
      else { setBuildCustomerId(""); setBuildNewName(name.trim()); setBuildNewPhone(phone.replace(/\D/g, "")); setBuildNewTown({ name: name.trim(), town }); }
      named = true;
    }
    const before = new Map(buildCart.filter((l) => l.vid).map((l) => [l.vid!, l]));
    let next: CartLine[] = [];
    for (const v of plan.lines) {
      const was = before.get(v.key);
      const product = was && was.product.id === v.productId ? was.product : buildProducts.find((x) => x.id === v.productId);
      if (!product) continue; // kilo rice or not sold at this store: the card already said so
      const qty = Math.max(1, Math.round(Number(v.value) || 1));
      const priceChanged = v.price !== was?.price;
      next.push({
        ...(was ?? {}), vid: v.key, product: was && was.product.id !== v.productId ? { ...product } : product, quantity: qty,
        variantId: was && was.product.id === v.productId ? was.variantId : null,
        from: v.sourceLocationId && v.sourceLocationId !== locationId ? v.sourceLocationId : null,
        // A store said or chosen on the card counts as the owner's choice on Check.
        fromPicked: !!was?.fromPicked || (v.sourceLocationId !== (was ? (was.from && was.from !== locationId ? was.from : null) : null)),
        price: v.price, reason: v.price !== undefined ? v.reason ?? (reasonOk(was?.reason) ? was!.reason : lastReason()) : undefined,
        priceText: priceChanged ? undefined : was?.priceText,
      });
      if (!was) noteUse("preorder", product.id);
    }
    if (plan.clear) next = [];
    setBuildCart(next);
    setError(null);
    if (mustChoose && next.length && (named || buildCustomerId || buildNewName.trim())) { setStorePicked(true); setStartOpen(false); }
    if (plan.goCheck && next.length) await savePreorder();
    const added = next.filter((l) => !before.has(l.vid!)).length;
    return plan.clear ? "Order cleared" : added && !before.size ? `Added to the order: ${added} ${added === 1 ? "line" : "lines"}` : "Order changed";
  };
  const voice = useVoiceOrder<{ cart: CartLine[]; id: string; name: string; phone: string; town: { name: string; town: string } | null }>({
    screen: "preorder", locationId, placeName: storeHere?.name ?? "",
    hidden: subTab !== "build" || !locationId || !!savedPre || checkOpen || newItemOpen || (mustChoose && !storeKnown),
    keys: posKeys.on,
    customers: buildCustomers.map((c) => ({ id: c.id, name: c.name, town: areaLabel(customerArea(c)) || null })).sort((a, b) => (a.name ?? "").localeCompare(b.name ?? "")),
    getCtx: voiceCtx,
    getCustomer: () => ({ customerId: editingPre ? null : buildCustomerId || null, newCustomerName: editingPre ? null : buildNewName.trim() || null }),
    snapshot: () => ({ cart: buildCart, id: buildCustomerId, name: buildNewName, phone: buildNewPhone, town: buildNewTown }),
    restore: (snap) => { setBuildCart(snap.cart); setBuildCustomerId(snap.id); setBuildNewName(snap.name); setBuildNewPhone(snap.phone); setBuildNewTown(snap.town); },
    apply: voiceApply,
  });

  const inOrder = (productId: string) => buildCart.filter((l) => l.product.id === productId).reduce((s, l) => s + l.quantity, 0);
  const itemsInOrder = buildCart.reduce((s, l) => s + l.quantity, 0);
  const needsCustomer = !editingPre && !buildCustomerId && !buildNewName.trim();
  const reasonMissing = buildCart.some(priceMissingReason);
  const canSave = buildCart.length > 0 && !needsCustomer && !reasonMissing && !buildBusy;
  const saveHint = buildCart.length === 0 ? "Tap the items the customer wants (part 2)."
    : needsCustomer ? "Choose the customer or type a new name (part 1)."
    : reasonMissing ? "Pick a reason for each changed price (part 3)." : null;
  const saveLabel = buildBusy ? "Saving…" : editingPre ? "Save changes" : "Save pre-order";

  // Part 1 in two short rows (the customer; or a new name and mobile). Sideways it sits above the order on the
  // right (as the customer does on POS), so the price list on the left gets the whole height.
  // Upright on the tablet it is ONE row (1 · customer · or a new name · mobile), so the price list keeps half the screen.
  const whoOneRow = lineOneRow;
  const newCustomerInputs = (
    <>
      <input className="form-control" style={whoOneRow ? { flex: "1 1 8rem" } : { flex: "2 1 10rem", maxWidth: "18rem" }} aria-label="New customer's name" placeholder={wide || whoOneRow ? "Or new: name" : "Name"} value={buildNewName} onChange={(e) => setBuildNewName(e.target.value)} />
      <input className="form-control" style={whoOneRow ? { flex: "1 1 8rem" } : { flex: "1 1 9rem", maxWidth: "14rem" }} inputMode="tel" aria-label="New customer's mobile number" placeholder={whoOneRow ? "Mobile" : "Mobile (optional)"} value={buildNewPhone} onChange={(e) => setBuildNewPhone(e.target.value)} />
    </>
  );
  const customerSection = (
    <section aria-labelledby="po-who">
      <div className="d-flex flex-wrap align-items-center gap-2 mb-2">
        <h2 id="po-who" className="h5 mb-0 d-flex align-items-center text-nowrap"><Num n={1} />{whoOneRow ? <span className="visually-hidden">Who is it for?</span> : "Who is it for?"}</h2>
        {editingPre ? (
          <div className="fs-5 fw-semibold">{editingPre.customerName || "—"}</div>
        ) : (<>
          {!buildCustomerId && <CustomerAreaFilter compact customers={buildCustomers} area={area} onArea={setArea} />}
          <select aria-label="Customer" className="form-select" style={whoOneRow ? { flex: "2 1 12rem" } : { flex: "1 1 14rem", maxWidth: "26rem" }} value={buildCustomerId} onChange={(e) => { setBuildCustomerId(e.target.value); if (e.target.value) { setBuildNewName(""); setBuildNewPhone(""); } }}>
            <option value="">{whoOneRow ? "Who is it for? Choose…" : "Choose a customer…"}</option>
            {byArea(buildCustomers, area, buildCustomerId).map((c) => <option key={c.id} value={c.id}>{nameWithTown(c, c.email ?? c.phone ?? "Customer")}{tagWords(c, !!hubPrices)}</option>)}
          </select>
        </>)}
        {whoOneRow && !editingPre && !buildCustomerId && newCustomerInputs}
      </div>
      {!whoOneRow && !editingPre && !buildCustomerId && (
        <div className="d-flex flex-wrap align-items-center gap-2 mb-2" style={{ paddingLeft: wide ? 0 : "2.5rem" }}>
          {!wide && <span className="text-muted text-nowrap">or a new customer:</span>}
          {newCustomerInputs}
        </div>
      )}
    </section>
  );

  // Part 2: the heading sits in the product bar with the search box; the products scroll in their own box.
  const itemsLead = <h2 id="po-items" className="h5 mb-0 d-flex align-items-center text-nowrap me-1">{!ownerSteps && <Num n={2} />}Tap items to add</h2>;
  const pickSection = newItemOpen ? (
    <div className="fit-scroll">
      {itemsLead}
      <div className="mt-2"><NewItemForm preorder via="PREORDER" locationId={locationId || undefined} onCancel={() => setNewItemOpen(false)} onDone={async () => { setNewItemOpen(false); await loadBuilder(); }} /></div>
    </div>
  ) : (
    <>
      {buildProducts.length === 0 && <p className="text-muted text-center py-2 mb-0">Loading products…</p>}
      <ProductFinder list="preorder" items={buildProducts} colClass="col-6 col-md-3" fit={fit} lead={itemsLead}
        footer={(
          <div className="text-center mb-2">
            <button type="button" className="btn btn-outline-primary" disabled={offline} onClick={() => setNewItemOpen(true)}>+ New item (not on the list yet){offline && " · Needs internet"}</button>
          </div>
        )}
        renderTile={(p, view) => {
          const n = inOrder(p.id);
          return (
            <PickTile layout={view === "list" ? "row" : "tile"} name={p.name} photoKey={p.photoKey} price={maybePrice(byList && !levelInfo.get(p.id)?.loose ? priceAtLevel(p.priceMinor, levelInfo.get(p.id)?.levels, byList.level) : p.priceMinor)} countText={n > 0 ? `${n} in order` : undefined}
              stock={p.shelf === null ? undefined : p.shelf <= 0 ? (view === "list" ? "No stock yet" : "None in stock yet") : `${p.shelf} in stock`}
              ariaLabel={`Add ${p.name}${n > 0 ? `, ${n} in this order` : ""}`} onClick={() => { const q = buildProducts.find((x) => x.id === sameSpot(p.id)) ?? p; noteUse("preorder", q.id); addProduct(q); }} />
          );
        }} />
    </>
  );

  // Part 3: the order. Its lines scroll; the total and Save stay in view.
  const orderBig = orderBigOn && upright && buildCart.length > 0;
  const orderSection = (
    <section className={`sale-card fit-card${upright ? " fit-bottom" : ""}${orderBig ? " order-big" : ""} mb-2`} aria-labelledby="po-check">
      <div className="card-body">
        <div className="d-flex flex-wrap align-items-center gap-2 mb-2">
          {/* The owner's steps are Customer · Items · Check · Save (2026-11-22): this card is the order so far, the check comes on Save. */}
          <h2 id="po-check" className="h5 mb-0 d-flex align-items-center">{isOwner && !homeLocationId && !editingPre ? <><i className="bi bi-basket me-2" aria-hidden="true"></i>This order</> : <><Num n={3} />Check the order</>}</h2>
          <PriceLevelNote sale={byList} next={nextPrice} />
          {/* Speak (2026-12-19): on the order's title row sideways and upright; a phone has it above Save. */}
          {(wide || fit) && !asking && voice.speak("title")}
          {upright && (orderBig || buildCart.length > 3) && (
            <button type="button" className={`btn btn-outline-dark order-big-toggle${voice.can ? "" : " ms-auto"}`} onClick={() => setOrderBig(!orderBig)}>
              {orderBig
                ? <><i className="bi bi-list-ul me-1" aria-hidden="true"></i>Back to price list</>
                : <><i className="bi bi-arrows-expand me-1" aria-hidden="true"></i>See order</>}
            </button>
          )}
        </div>
        {buildCart.length === 0 && <p className="text-muted text-center py-2 mb-0">Nothing yet. Tap items {wide ? "on the left" : "above"} (part 2).</p>}
        <div ref={linesRef} className="sale-lines">
        {buildCart.map((l, idx) => {
          const changed = l.price !== undefined && l.price !== l.product.priceMinor;
          const onPromo = promoAt[idx] != null;
          const nameCell = (
            <div className="fw-semibold po-line-name">{l.product.name}{onPromo && <span className="badge text-bg-success ms-1">promo</span>}
              {listAt[idx] != null && <span className="text-muted fw-normal small text-nowrap"> · usual {shortPrice(l.product.priceMinor)}</span>}
              {changed && (lineOneRow
                ? <div className="text-muted fw-normal small">usual {toPesos(l.product.priceMinor)}</div>
                : <span className="text-muted fw-normal text-nowrap"> · usual {toPesos(l.product.priceMinor)}</span>)}</div>
          );
          const amountCell = <div className="fw-bold text-end text-nowrap flex-shrink-0 po-line-amount" style={{ fontVariantNumeric: "tabular-nums" }}>{maybePrice(unitOf(pricedCart[idx]!) * l.quantity)}</div>;
          const qtyCell = (
            <div className="d-flex align-items-center gap-1" role="group" aria-label={`How many ${l.product.name}`}>
              <button type="button" className={`btn qty-btn ${l.quantity === 1 ? "btn-outline-danger" : "btn-outline-dark"}`}
                aria-label={l.quantity === 1 ? `Remove ${l.product.name}` : `One less ${l.product.name}`} onClick={() => setQty(l, l.quantity - 1)}>
                {l.quantity === 1 ? <i className="bi bi-trash" aria-hidden="true"></i> : "−"}
              </button>
              <span className="qty-num" aria-live="polite">{l.quantity}</span>
              <button type="button" className="btn btn-outline-dark qty-btn" aria-label={`One more ${l.product.name}`} onClick={() => setQty(l, l.quantity + 1)}>+</button>
            </div>
          );
          // The price is always open here: change it right on the line.
          const priceCell = (
            <label className="d-flex align-items-center gap-2 mb-0">
              <span className="text-muted">{lineOneRow ? "Each" : "Price each"}</span>
              <PesoInput className={`form-control ${changed ? "border-warning bg-warning-subtle" : ""}`} style={{ width: lineOneRow ? 116 : 130 }} aria-label={`Price each of ${l.product.name}`}
                value={l.priceText ?? (unitOf(pricedCart[idx]!) / 100).toFixed(2)} placeholder={(l.product.priceMinor / 100).toFixed(2)} onChange={(v) => setLinePrice(l, v)} />
            </label>
          );
          return (
            <div key={lineKey(l)} className={`border-bottom ${lineOneRow ? "py-1" : "py-2"}`}>
              {lineOneRow ? (
                // Upright tablet: one row per line, so a long order shows twice as many lines.
                <div className="po-line-row">
                  {nameCell}{qtyCell}{priceCell}{amountCell}
                </div>
              ) : (
                <>
                  <div className="d-flex justify-content-between align-items-baseline gap-2">
                    {nameCell}{amountCell}
                  </div>
                  <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mt-2">
                    {qtyCell}{priceCell}
                  </div>
                </>
              )}
              {lineBelow(pricedCart[idx]!) && (
                <div className="small text-danger fw-semibold mt-1" role="status">
                  <i className="bi bi-exclamation-triangle-fill me-1" aria-hidden="true"></i>
                  {seesCost ? `Below the unit cost of ${toPesos(floorOf(l))}` : "Below cost: check with the owner"}
                </div>
              )}
              {/* A price from the hub's list from before this store stopped using it: it stays, and nobody has to say why. */}
              {changed && pagePriceLevel(l.reason) && <div className="small text-muted mt-1">{pagePriceLevel(l.reason)}, set in SE Corp Hub.</div>}
              {/* A changed price: the reason as three buttons in one row, one already chosen (no drop-down to open). */}
              {changed && !pagePriceLevel(l.reason) && (
                <div className="mt-2">
                  <ReasonButtons value={reasonOk(l.reason) ? l.reason! : ""} onChange={(v) => changeLine(lineKey(l), (x) => ({ ...x, reason: v }))} />
                </div>
              )}
            </div>
          );
        })}
        </div>
        <div className="sale-total">
          <span className="label">Total · {itemsInOrder} item{itemsInOrder === 1 ? "" : "s"}
            {promo.on && sacksForPromo > 0 && (promoAt.some((x) => x != null)
              ? <span className="badge text-bg-success ms-2">Promo −{toPesos(promo.offMinor)} each</span>
              : <span className="text-muted fw-normal small ms-2">· {promo.minSacks - sacksForPromo} more for the promo</span>)}
          </span><span className="amount">{maybePrice(buildSubtotal)}</span>
        </div>
        {(wide || fit) && (
          <div className="pos-actions mt-2">
            {/* Upright, what is still missing is written on the grey Save button itself (no extra row), so the
                price list keeps half the screen. Sideways it is a line under the button. */}
            <button className="btn btn-success btn-lg w-100 py-2 fw-bold" disabled={!canSave} onClick={savePreorder}>
              {upright && saveHint && buildCart.length > 0 && !canSave
                ? <span className="fw-semibold">{saveHint}</span>
                : <><i className="bi bi-bag-check me-1"></i>{saveLabel}</>}
            </button>
            {/* An empty order already says "Nothing yet. Tap items…" above: not twice. */}
            {!upright && saveHint && buildCart.length > 0 && <div className="text-center text-muted mt-1">{saveHint}</div>}
          </div>
        )}
      </div>
    </section>
  );

  // Owner: "Start a pre-order" (which store, who it is for) takes the price list's place until both are answered.
  const startStore = (id: string) => {
    setStorePicked(true); setError(null); rememberStore(id);
    if (buildCustomerId || buildNewName.trim()) setStartOpen(false);
    if (id !== locationId) void loadBuilder(id);
  };
  const whoName = buildCustomerId ? (buildCustomers.find((c) => c.id === buildCustomerId)?.name ?? "Customer") : buildNewName.trim() || "—";
  const startCard = asking && (
    <StartChoices title="Start a pre-order" storeQuestion="Pre-order at which store?" locations={locations} storeId={storeKnown ? locationId : ""} onStore={startStore}
      whoQuestion="Who is it for?" whoDone={whoKnown} ready={storeKnown && whoKnown} goLabel="Tap the rice" onGo={() => { setStorePicked(true); setStartOpen(false); }} foldStore={storeKnown && locations.length > 1}>
      {storeKnown && voice.can && <>{voice.speak("start", "Speak the order")}<p className="text-muted mb-2">Customer and rice in one go, or tap below.</p></>}
      <div className="start-choices">
        {buildCustomers.length > 0 && (
          <CustomerListPick customers={buildCustomers} area={area} onArea={setArea}>
            <select aria-label="Customer" className={`form-select form-select-lg start-cust${buildCustomerId ? " chosen" : ""}`} value={buildCustomerId}
              onChange={(e) => { setBuildCustomerId(e.target.value); if (e.target.value) { setBuildNewName(""); setBuildNewPhone(""); if (storeKnown) setStartOpen(false); } }}>
              <option value="">Choose a customer…</option>
              {byArea(buildCustomers, area, buildCustomerId).map((c) => <option key={c.id} value={c.id}>{nameWithTown(c, c.email ?? c.phone ?? "Customer")}{tagWords(c, !!hubPrices)}</option>)}
            </select>
          </CustomerListPick>
        )}
        {/* Not on the list: the name (and mobile, if any) goes with the pre-order, and the server adds the customer — with no internet too. */}
        <NewCustomerChoice defaultTown={area} chosenName={!buildCustomerId && buildNewName.trim() ? buildNewName.trim() : undefined} onAdd={async (name, phone, town) => {
          const known = buildCustomers.find((c) => sameName(c.name, name));
          if (known) { setBuildCustomerId(known.id); setBuildNewName(""); setBuildNewPhone(""); toast(`${known.name ?? name} is already on the list — chosen`); }
          else { setBuildCustomerId(""); setBuildNewName(name); setBuildNewPhone(phone); setBuildNewTown({ name, town }); }
          if (storeKnown) setStartOpen(false);
          return null;
        }} />
      </div>
    </StartChoices>
  );
  // After choosing: one line naming the store and the customer in place of part 1; Change goes back while the order is empty.
  const chosenSection = mustChoose && !asking && (
    <div className="mb-2"><ChosenRow store={storeHere} who={`${whoName}${tagWords({ hubTag: buyerTag }, !!buyerTag)}`} compact={!wide} onChange={buildCart.length === 0 ? () => setStartOpen(true) : undefined} /></div>
  );
  const whoSection = mustChoose ? chosenSection : customerSection;

  // Owner's Check (2026-11-22): where the rice is set aside, with how much of this order each store has. Another store
  // brings its own prices for the lines without a price typed in.
  const moveOrderStore = async (id: string) => {
    if (id === locationId || movingStore) return;
    setMovingStore(true);
    try {
      const prices = await loadBuilder(id);
      rememberStore(id);
      if (prices) setBuildCart((c) => c.map((l) => (l.price !== undefined ? l : { ...l, product: { ...l.product, priceMinor: prices.get(l.product.id) ?? l.product.priceMinor } })));
    } finally { setMovingStore(false); }
  };
  const tracked = buildCart.filter((l) => stockAll.has(l.product.id));
  // The OWNER (2026-11-30): like POS, every sack is taken from a store the owner chooses on Check (nothing pre-chosen;
  // Bahay Tindahan first). The order keeps its own store and prices.
  const fromStores = (() => {
    const sell = allLocs.find((l) => l.id === locationId);
    const allowed = takeFrom ? takeFrom.map((id) => allLocs.find((l) => l.id === id)).filter((l): l is (typeof allLocs)[number] => !!l) : allLocs;
    const rest = allowed.filter((l) => l.id !== locationId);
    return bigStockFirst(sell ? [sell, ...rest] : rest);
  })();
  const pickFrom = mustChoose && ownerLogin && fromStores.length > 1;
  const movableLine = (l: CartLine) => stockAll.has(l.product.id) && !l.variantId;
  const fromOfLine = (l: CartLine) => (l.fromPicked || (l.from && l.from !== locationId) ? l.from || locationId : "");
  const setFrom = (keys: string[], id: string) =>
    setBuildCart((c) => c.map((l) => (keys.includes(lineKey(l)) ? { ...l, from: id === locationId ? null : id, fromPicked: true } : l)));
  const fromForLine = (l: CartLine): FromChoice | undefined => {
    if (!pickFrom || !movableLine(l)) return undefined;
    const st = stockAll.get(l.product.id) ?? {};
    return {
      value: fromOfLine(l),
      options: fromStores.map((x) => { const n = Math.max(0, st[x.id] ?? 0); return { id: x.id, code: x.code ?? x.name, name: x.name, count: n >= l.quantity ? `${n} left` : `short, ${n} left`, enough: n >= l.quantity }; }),
      onPick: (id) => setFrom([lineKey(l)], id),
    };
  };
  const allFromPre: FromChoice | null = (() => {
    const lines = buildCart.filter(movableLine);
    if (!pickFrom || lines.length === 0) return null;
    const vals = new Set(lines.map(fromOfLine));
    return {
      value: vals.size === 1 ? [...vals][0]! : "",
      options: fromStores.map((x) => {
        const ok = lines.every((l) => (stockAll.get(l.product.id)?.[x.id] ?? 0) >= l.quantity);
        return { id: x.id, code: x.code ?? x.name, name: x.name, count: ok ? "has all" : "short", enough: ok };
      }),
      onPick: (id) => setFrom(lines.map(lineKey), id),
    };
  })();
  const storeSlot = mustChoose && !ownerLogin && locations.length > 1 && (
    <div className="check-order-store">
      <div className="check-from-title"><i className="bi bi-shop me-1" aria-hidden="true"></i>Rice set aside at:</div>
      <FromButtons anyStore label="Store that sets the rice aside" choice={{
        value: locationId,
        options: locations.map((st) => {
          const have = tracked.filter((l) => (stockAll.get(l.product.id)?.[st.id] ?? 0) >= l.quantity).length;
          const all = have === tracked.length;
          return { id: st.id, code: st.code ?? st.name, name: st.name, count: tracked.length === 0 ? "" : all ? "has all" : `${have} of ${tracked.length}`, enough: all };
        }),
        onPick: (id) => void moveOrderStore(id),
      }} />
      {locations.length > 1 && <div className="check-store-note">Another store uses its own prices.</div>}
    </div>
  );
  // Sideways: the products on the left; who it is for and the order on the right. Upright: the order under the products. A phone keeps a sticky Save bar.
  const checkCard = (
    <OrderCheck wide={wide} money={maybePrice} storeSlot={storeSlot || undefined} allFrom={allFromPre} sellingId={locationId} mustPickFrom={pickFrom} anyStore busy={buildBusy || movingStore} storeName={(editingPre ? editingPre.locationName : storeHere ? `${storeHere.code ? `${storeHere.code} · ` : ""}${storeHere.name}` : null) || null}
      who={`${editingPre ? editingPre.customerName || "—" : whoName}${tagWords({ hubTag: buyerTag }, !!buyerTag)}`} totalMinor={buildSubtotal} itemsText={`${itemsInOrder} item${itemsInOrder === 1 ? "" : "s"}`}
      goLabel={editingPre ? "Correct — Save changes" : "Correct — Save pre-order"}
      onBack={() => { setCheckOpen(false); setError(null); }} onGo={() => void savePreorder()}
      note={offline && !editingPre ? "No internet: saved on this tablet and sent later." : null}
      lines={pricedCart.map((l, idx) => {
        const unit = unitOf(l);
        const notes: CheckLine["notes"] = [];
        if (promoAt[idx] != null) notes.push({ text: "Promo price", tone: "success" });
        else if (listAt[idx] != null) notes.push({ text: `${byList!.level} price · usual ${shortPrice(l.product.priceMinor)}`, tone: "success" });
        else if (l.price !== undefined && l.price !== l.product.priceMinor) notes.push({ text: `New price · usual ${maybePrice(l.product.priceMinor)}`, tone: "warning" });
        if (lineBelow(l)) notes.push({ text: "Below cost", tone: "danger" });
        const orig = buildCart[idx]!;
        // Bogs and Lucy (main) taking Bahay Tindahan's rice: Bahay Tindahan's profit comes off what it owes (booked on Complete sale).
        const src = orig.from ? allLocs.find((x) => x.id === orig.from) : undefined;
        if (src?.consignment && allLocs.find((x) => x.id === locationId)?.isMain) notes.push({ text: `${src.name}'s profit comes off what it owes`, tone: "info" });
        if (orig.from && !fromForLine(orig)) notes.push({ text: `From ${src?.name ?? "another store"}`, tone: "info" });
        const changed = orig.price !== undefined && orig.price !== orig.product.priceMinor;
        return {
          key: lineKey(l), name: l.product.name, qtyText: String(l.quantity), eachText: `${maybePrice(unit)} each`, totalMinor: unit * l.quantity, notes, from: fromForLine(orig),
          // Change it right here: − / +, the trash can, and Price opens the price box with its reason under the line.
          qty: l.quantity, unitWord: "", canMinus: l.quantity > 1,
          onMinus: () => setQty(orig, orig.quantity - 1), onPlus: () => setQty(orig, orig.quantity + 1), onRemove: () => setQty(orig, 0),
          priceEditor: hidePrice ? undefined : (
            <div>
              <label className="d-flex align-items-center gap-2 mb-0">
                <span className="fw-semibold">Price each</span>
                <PesoInput className={`form-control form-control-lg ${changed ? "border-warning bg-warning-subtle" : ""}`} style={{ width: 160 }} aria-label={`Price each of ${l.product.name}`}
                  value={orig.priceText ?? (unit / 100).toFixed(2)} placeholder={(orig.product.priceMinor / 100).toFixed(2)} onChange={(v) => setLinePrice(orig, v)} />
                <span className="text-muted">usual {toPesos(orig.product.priceMinor)}</span>
              </label>
              {changed && <div className="mt-2"><ReasonButtons value={reasonOk(orig.reason) ? orig.reason! : ""} onChange={(v) => changeLine(lineKey(orig), (x) => ({ ...x, reason: v }))} /></div>}
            </div>
          ),
        };
      })} />
  );
  const doneCard = savedPre && (
    <section className="sale-card fit-card po-done text-center" aria-labelledby="po-done-title">
      <div className="card-body">
        <div className="po-done-icon" aria-hidden="true"><i className="bi bi-check-circle-fill"></i></div>
        <h2 id="po-done-title" className="h3 fw-bold mb-1">Pre-order saved</h2>
        <div className="fs-4 mb-1">{savedPre.orderNumber}{savedPre.customerName ? ` · ${savedPre.customerName}` : ""}</div>
        <div className="sale-total justify-content-center mb-2"><span className="amount">{maybePrice(savedPre.totalMinor)}</span></div>
        {savedPre.queued && <div className="check-note mb-2">No internet: saved on this tablet and sent later.</div>}
        <div className="d-flex flex-wrap justify-content-center gap-2">
          <button type="button" className="btn btn-success btn-lg fw-bold" onClick={() => { clearBuild(); setError(null); }}><i className="bi bi-plus-lg me-1" aria-hidden="true"></i>New pre-order</button>
          <button type="button" className="btn btn-outline-dark btn-lg" onClick={() => { setSavedPre(null); setSubTab("list"); }}><i className="bi bi-hourglass-split me-1" aria-hidden="true"></i>See waiting list</button>
        </div>
      </div>
    </section>
  );
  const renderBuild = () => savedPre ? <div className="fit-col">{doneCard}</div> : checkOpen ? <div className="fit-col">{checkCard}</div> : wide ? (
    <div className="fit-row">
      <div className="fit-col fit-main">{startCard || pickSection}</div>
      <div className="fit-col fit-side">{whoSection}{orderSection}</div>
    </div>
  ) : (
    <div className="fit-col">
      {whoSection}
      {startCard || (!orderBig && pickSection)}
      {!asking && orderSection}
      {!fit && (
        <div className="position-sticky bottom-0 sticky-above-bar sale-card shadow p-2 mb-2" style={{ zIndex: 5 }}>
          {!asking && voice.speak("cart")}
          <div className="d-flex align-items-center gap-2">
            <div className="text-nowrap" style={{ fontVariantNumeric: "tabular-nums" }}>
              <div className="fw-bold fs-4">{maybePrice(buildSubtotal)}</div>
              <div className="text-muted">{itemsInOrder} item{itemsInOrder === 1 ? "" : "s"}</div>
            </div>
            <button className="btn btn-success btn-lg flex-fill fw-bold" disabled={!canSave} onClick={savePreorder}>
              <i className="bi bi-bag-check me-1"></i>{saveLabel}
            </button>
          </div>
          {saveHint && <div className="text-center text-muted small mt-1">{saveHint}</div>}
        </div>
      )}
    </div>
  );

  // An owner or manager with more than one store picks where a new pre-order belongs.
  // The owner chooses it on "Start a pre-order" instead (nothing pre-chosen there).
  const storeChoice = subTab === "build" && !editingPre && !homeLocationId && locations.length > 1 && !mustChoose;
  // Upright too, once the order has items (the store is locked then): the badge on the title frees a row for the order.
  const storeOnTitle = storeChoice && (wide || (fit && buildCart.length > 0));
  return (
    <div ref={fitRef} className="sell-screen tone-sell sell-fit">
      {/* One row: the title, Waiting / Done, and the one green button. */}
      <div className="d-flex flex-wrap align-items-center gap-2 mb-2">
        <h1 className={`h4 mb-0 me-1${ownerSteps ? " visually-hidden" : ""}`}>{subTab !== "build" ? "Pre-order" : editingPre ? `Change ${editingPre.orderNumber}` : "New pre-order"}</h1>
        {/* The owner (2026-11-30): the same steps bar as POS, with Save in place of Pay. */}
        {ownerSteps && <Steps className="mb-0 me-auto steps-po" items={OWNER_PRE_STEPS} current={savedPre ? 4 : checkOpen ? 2 : asking ? 0 : 1} />}
        {/* Which store this pre-order belongs to. A login tied to one store, or a pre-order being changed, cannot switch. */}
        {subTab === "build" && (editingPre ? editingPre.locationName : homeLocationId ? storeHere?.name : null) && (
          <span className="badge text-bg-dark fs-6"><i className="bi bi-shop me-1" aria-hidden="true"></i>{editingPre ? editingPre.locationName : storeHere?.name}</span>
        )}
        {/* Sideways the store buttons sit on this line (the price list below gets their row). They only work
            before the first item anyway: once the order has items, the line just names the store. */}
        {storeOnTitle && (buildCart.length > 0
          ? <span className="badge text-bg-dark fs-6"><i className="bi bi-shop me-1" aria-hidden="true"></i>{storeHere?.code ? `${storeHere.code} · ` : ""}{storeHere?.name}</span>
          : <StoreBar inline flush size="md" label="at" locations={locations} value={locationId} homeLocationId={null} onPick={pickStore} />)}
        {subTab !== "build" && (
          <div className="btn-group" role="group" aria-label="Pre-order list">
            <button type="button" className={`btn ${subTab === "list" ? "btn-dark" : "btn-outline-dark"}`} aria-pressed={subTab === "list"} onClick={() => setSubTab("list")}><i className="bi bi-hourglass-split me-1" aria-hidden="true"></i>Waiting ({drafts.length + here.length})</button>
            <button type="button" className={`btn ${subTab === "finalize" ? "btn-dark" : "btn-outline-dark"}`} aria-pressed={subTab === "finalize"} onClick={() => setSubTab("finalize")}><i className="bi bi-check2-circle me-1" aria-hidden="true"></i>Done</button>
          </div>
        )}
        {subTab === "build" ? (
          <button className="btn btn-outline-dark ms-auto" onClick={backToList}>
            <i className="bi bi-arrow-left me-1"></i>{editingPre ? "Cancel" : "Back to list"}
          </button>
        ) : (
          <button className="btn btn-success ms-auto" onClick={newPreorder}><i className="bi bi-plus-lg me-1"></i>New pre-order</button>
        )}
      </div>

      {voice.overlays}
      {voice.floating}

      {storeChoice && !storeOnTitle && (
        <StoreBar inline size="md" label="Pre-order at" locations={locations} value={locationId} homeLocationId={null} onPick={pickStore}
          locked={buildCart.length > 0} lockedNote="To change the store, clear the order first." />
      )}

      {localReceipt && doneLocal.length > 0 && subTab !== "build" && (
        <div className="alert alert-warning d-flex flex-wrap align-items-center justify-content-center gap-2">
          <span><i className="bi bi-wifi-off me-1" aria-hidden="true"></i>Sale completed on this tablet. It uploads when the internet is back.</span>
          <button className="btn btn-outline-primary" onClick={() => printSlip(localReceipt)}><i className="bi bi-printer me-1" aria-hidden="true"></i>Print receipt</button>
          <button className="btn btn-outline-dark" onClick={() => setLocalReceipt(null)}>Close</button>
        </div>
      )}
      {lastFinalizedOrderId && subTab !== "build" && (
        <div className="alert alert-success d-flex flex-wrap align-items-center justify-content-center gap-2">
          <span>Sale completed.</span>
          <button className="btn btn-outline-primary" onClick={() => {
            if (doneReceipt) { printSlip(doneReceipt); return; }
            setReceiptOrder(lastFinalizedOrderId); setLastFinalizedOrderId(null);
          }}>
            <i className="bi bi-printer me-1" aria-hidden="true"></i>Print receipt
          </button>
          {doneReceipt && (
            <button className="btn btn-outline-dark" onClick={() => { setLastFinalizedOrderId(null); setDoneReceipt(null); }}>Close</button>
          )}
        </div>
      )}

      {error && <div className="alert alert-danger py-2" role="alert">{error}</div>}
      {receiptOrder && <ReceiptModal orderId={receiptOrder} onClose={() => setReceiptOrder(null)} />}

      {subTab === "build" ? renderBuild() : <div className="fit-scroll">{renderList(subTab === "finalize")}</div>}

      {/* Delete pre-order confirm */}
      {confirmVoid && (
        <>
          <div className="modal fade show d-block" tabIndex={-1}>
            <div className="modal-dialog modal-dialog-centered">
              <div className="modal-content">
                <div className="modal-header">
                  <h5 className="modal-title">Delete {confirmVoid.orderNumber}?</h5>
                  <button type="button" className="btn-close" aria-label="Close" onClick={() => setConfirmVoid(null)}></button>
                </div>
                <div className="modal-body">
                  <p>This cancels the pre-order and puts the items back in stock.</p>
                  <textarea className="form-control" rows={2} aria-label="Reason (optional)" placeholder="Reason (optional)" value={voidReason} onChange={(e) => setVoidReason(e.target.value)}></textarea>
                </div>
                <div className="modal-footer">
                  <button className="btn btn-outline-dark btn-lg" onClick={() => setConfirmVoid(null)}>Keep it</button>
                  <button className="btn btn-danger btn-lg" onClick={doVoidPre}>Delete</button>
                </div>
              </div>
            </div>
          </div>
          <div className="modal-backdrop fade show"></div>
        </>
      )}

      {/* After a credit sale: text the customer */}
      {finalizedInfo && (
        <>
          <div className="modal fade show d-block" tabIndex={-1}>
            <div className="modal-dialog modal-dialog-centered">
              <div className="modal-content">
                <div className="modal-header">
                  <h5 className="modal-title">Charged to credit</h5>
                  <button type="button" className="btn-close" aria-label="Close" onClick={() => setFinalizedInfo(null)}></button>
                </div>
                <div className="modal-body">
                  <div className="alert alert-success py-2">{finalizedInfo.orderNumber} — {toPesos(finalizedInfo.totalMinor)} on {finalizedInfo.customerName || "the customer"}'s credit.</div>
                  {!finalizedInfo.phone && (
                    <input className="form-control form-control-lg mb-2" inputMode="tel" aria-label="Mobile number" placeholder="Mobile number (09…)" value={finalizedPhone} onChange={(e) => setFinalizedPhone(e.target.value)} />
                  )}
                  <button type="button" className="btn btn-primary btn-lg w-100" onClick={() => {
                    const text = buildText("preorder_credit", { storeName: storeName || "SAM STORE", customerName: finalizedInfo.customerName, reference: finalizedInfo.orderNumber, totalMinor: finalizedInfo.totalMinor, balanceMinor: finalizedInfo.balanceMinor ?? finalizedInfo.totalMinor });
                    const phone = finalizedInfo.phone || finalizedPhone;
                    if (!openTextApp({ phone, text, template: "preorder_credit", storeCustomerId: finalizedInfo.storeCustomerId, documentType: "PRE_ORDER" })) { toast("That is not a mobile number", "danger"); return; }
                    if (!finalizedInfo.phone && finalizedInfo.storeCustomerId) void fetch(`${API_URL}/admin/customers/${finalizedInfo.storeCustomerId}`, { method: "PATCH", headers: { "Content-Type": "application/json", ...adminHeaders() }, body: JSON.stringify({ phone }) }).catch(() => {});
                  }}><i className="bi bi-chat-dots me-1"></i>Text the customer this transaction</button>
                </div>
                <div className="modal-footer"><button className="btn btn-outline-dark btn-lg" onClick={() => setFinalizedInfo(null)}>Close</button></div>
              </div>
            </div>
          </div>
          <div className="modal-backdrop fade show"></div>
        </>
      )}

      {/* Complete sale: cash (with quick amounts) or credit (with signature) */}
      {finalizeTarget && (
        <>
          <div className="modal fade show d-block" tabIndex={-1}>
            <div className="modal-dialog modal-dialog-centered modal-dialog-scrollable modal-fit">
              <div className="modal-content sell-screen">
                <div className="modal-header">
                  <h5 className="modal-title">Complete sale · {finalizeTarget.customerName || finalizeTarget.orderNumber}</h5>
                  <button type="button" className="btn-close" aria-label="Close" onClick={() => setFinalizeTarget(null)}></button>
                </div>
                <div className="modal-body">
                  {finalizeError && <div className="alert alert-danger py-2">{finalizeError}</div>}
                  {/* Two columns on a tablet, so the whole pop-up fits sideways: what and how on the left, the cash or the signature on the right. */}
                  <div className="row g-3">
                    <div className="col-md-6">
                      <div className="text-center mb-2">
                        <div className="text-muted">Customer pays</div>
                        <div className="big-amount">{toPesos(finalizeTarget.totalMinor)}</div>
                      </div>
                      <div className="text-center fw-semibold mb-2">How are they paying?</div>
                      <div className="d-grid gap-2 mb-3" style={{ gridTemplateColumns: "1fr 1fr" }} role="group" aria-label="How are they paying?">
                        <button type="button" className={`btn btn-lg px-2 ${finalizePay === "cash" ? "btn-dark" : "btn-outline-dark"}`} aria-pressed={finalizePay === "cash"} onClick={() => setFinalizePay("cash")}><i className="bi bi-cash me-1"></i>Cash</button>
                        <button type="button" className={`btn btn-lg px-2 ${finalizePay === "credit" ? "btn-dark" : "btn-outline-dark"}`} aria-pressed={finalizePay === "credit"} onClick={() => setFinalizePay("credit")}><i className="bi bi-journal-text me-1"></i>Credit (utang)</button>
                      </div>
                      {finalizePay === "cash" ? (
                        <div className="d-flex flex-wrap justify-content-center gap-2" role="group" aria-label="Quick cash amounts">
                          {quickCash(finalizeTarget.totalMinor).map((m) => (
                            <button key={m} type="button" className={`btn btn-lg ${finalizeCash === m ? "btn-dark" : "btn-outline-dark"}`} onClick={() => setFinalizeTendered(String(m / 100))}>
                              {m === finalizeTarget.totalMinor ? "Exact" : toPesos(m)}
                            </button>
                          ))}
                        </div>
                      ) : (
                        <div className="row g-2">
                          <div className="col-6">
                            <label className="form-label" htmlFor="fin-start">Start date</label>
                            <input id="fin-start" className="form-control" type="date" value={finalizeStart} onChange={(e) => setFinalizeStart(e.target.value)} />
                          </div>
                          <div className="col-6">
                            <label className="form-label" htmlFor="fin-due">Pay by</label>
                            <input id="fin-due" className="form-control" type="date" value={finalizeDue} onChange={(e) => setFinalizeDue(e.target.value)} />
                          </div>
                        </div>
                      )}
                    </div>
                    <div className="col-md-6">
                      {finalizePay === "cash" ? (
                        <>
                          <label className="form-label w-100 text-center" htmlFor="fin-cash">or type the cash received</label>
                          <PesoInput id="fin-cash" className="form-control form-control-lg text-center" value={finalizeTendered} onChange={setFinalizeTendered} placeholder="0.00" />
                          {finalizeTendered && (
                            <div className={`mt-2 text-center change-due ${finalizeCash < finalizeTarget.totalMinor ? "text-danger" : "text-success"}`} aria-live="polite">
                              {finalizeCash < finalizeTarget.totalMinor ? `Short ${toPesos(finalizeTarget.totalMinor - finalizeCash)}` : `Change to give ${toPesos(finalizeCash - finalizeTarget.totalMinor)}`}
                            </div>
                          )}
                        </>
                      ) : (
                        <>
                          <div className="fw-semibold mb-1">Customer signs here</div>
                          <SignaturePad onSignature={(d) => { setFinalizeSig(d); if (d) setFinalizeSigError(false); }} />
                          {finalizeSigError && <div className="text-danger">Signature needed — please sign above.</div>}
                        </>
                      )}
                    </div>
                  </div>
                </div>
                <div className="modal-footer d-flex gap-2">
                  <button className="btn btn-outline-dark btn-lg" onClick={() => setFinalizeTarget(null)}>Back</button>
                  <button className="btn btn-success btn-lg flex-fill fw-bold sale-pay" disabled={!canFinalize} onClick={doFinalize}>
                    {finalizeBusy ? "Please wait…" : "Finish sale"}
                  </button>
                </div>
                {!canFinalize && !finalizeBusy && (
                  <div className="text-center text-muted pb-2">{finalizePay === "cash" ? "Tap Exact or enter the cash received first." : "The customer signs first."}</div>
                )}
              </div>
            </div>
          </div>
          <div className="modal-backdrop fade show"></div>
        </>
      )}
    </div>
  );
}
