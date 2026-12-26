// The hub door: SE Corp Hub takes an order on a Facebook Page (chat, order form, comment, Live) and hands it
// here, so it lands in this store's Orders like any other. Framework-free, like CheckoutService, which does the
// real work: the door only finds the store and its items, builds the cart, and says where the order came from.
// Prices are this store's own; the hub may pass a discount and a delivery fee it already agreed with the customer.

import { createHash, timingSafeEqual } from "node:crypto";
import type { ApiError, CheckoutResponse } from "@sam-store/contracts";
import type { CheckoutService, TrustedOrderExtras } from "../checkout/checkout.service.js";
import type { CartRepository, CatalogRepository, StoreRepository } from "../persistence/repositories.js";
import { randomId } from "../persistence/repositories.js";
import { checkDto, HUB_ORDER_DTO } from "../security/validate.js";
import type { ChangedBuys, HubBuys } from "./hub-buys.js";
import type { HubShelf } from "./hub-extras.js";
import { type HubListIn, type HubSpecialsIn, readHubLists, readHubSpecials } from "./hub-prices.js";
import type { HubTap, HubTapApplier } from "./hub-taps.js";
import { readTruckMove, type HubTruckApplier, type HubTruckMove } from "./hub-truck.js";
import { type HubShort, type HubShortAnswer, type HubShortApplier, readShort } from "./hub-shorts.js";
import { type HubPay, type HubPayApplier, readPay } from "./hub-pays.js";
import { DROPS_MAX, type HubDrop, type HubDrops, type HubDropTap, NO_DROPS, readDropTap } from "./hub-drops.js";
import type { HubCheckAnswer, HubCheckAsk } from "./hub-promo-check.js";
import { type AskHubCode, readHubCode } from "./hub-code.js";
import { type AskHubCard, type HubRewardNews, readHubCard } from "./hub-suki.js";
import { type DiscountPart, readDiscountParts } from "../domain/order-discounts.js";

/** What this Sam Store understands of the hub link; sent on every call (see syncWithHub). */
export const HUB_LINK_VERSION = 11;

export const HUB_CHANNELS = ["messenger", "order_form", "comment", "live", "agent", "counter"] as const;

export interface HubOrderRequest {
  storeSlug: string;
  /** The hub's own key for this order: the same key again returns the same order. */
  idempotencyKey: string;
  /** The hub's order reference, shown to staff, e.g. "#1001". */
  externalRef?: string;
  channel: (typeof HUB_CHANNELS)[number];
  /** The selling page's name, e.g. "Samrice". */
  pageName: string;
  customerName: string;
  customerPhone: string;
  deliveryType?: "delivery" | "pickup";
  address?: string;
  landmark?: string;
  notes?: string;
  /** Each item by SKU, or by its exact name (case does not matter). */
  /** unitPriceMinor: the price each the customer was told on the Page; the order is placed at that price. */
  items: { sku?: string; name?: string; quantity: number; unitPriceMinor?: number }[];
  discountMinor?: number;
  deliveryFeeMinor?: number;
  /** The Sam Store location that sells for this Page (its code, e.g. "S2"): stock is held there first. */
  locationCode?: string;
  /** How the customer said they will pay on the Page. GCash is shown to staff on the order. */
  paymentMethod?: "cod" | "gcash";
  /** This store's own id for the customer (StoreCustomer.id), when the hub knows it: the order goes under them. */
  customerRef?: string;
  /** Why the hub changed a price on this order before it came here, and who did: kept on each changed line. */
  priceReason?: string;
  priceBy?: string;
  /** The hub's price level the order got (by its sacks, or for a Reseller or Suki). Left out for Retail. */
  priceLevel?: HubPriceLevel;
  /** What discountMinor is made of, by name: the promo code, the bulk discount, a suki reward … */
  discounts?: DiscountPart[];
  /** Items given free with the order. `quantity` is pieces, or kilos for a per-kilo item. */
  freeItems?: { sku: string; name: string; quantity: number; why: string }[];
}

/** The price levels the owner sets on the hub's Prices page, under Retail (which is this store's own price). */
export const HUB_PRICE_LEVELS = ["Wholesale", "Wholesale discount", "Special"] as const;
export type HubPriceLevel = (typeof HUB_PRICE_LEVELS)[number];

/** What the hub needs to know about one of the store's items, besides its price and stock. */
export interface HubItemAbout {
  /** Why no Page may offer it now: hidden at the Page's own store (Products, "Shows at"), or waiting for the owner's review. */
  held?: HubHeldWhy;
  /** The lowest price the owner set for it. Left out when none is set (its cost is the limit here then, which is not said). */
  floorMinor?: number;
  /** What one piece weighs, in grams, where the sack size is set. */
  grams?: number;
  /** The last change of the price sent: who and why, for the hub's price history. */
  priced?: { minor: number; why: string; by: string };
}
export type HubHeldWhy = "hidden" | "review";

/** One item of the list the hub copies. */
export interface HubProduct {
  sku: string;
  name: string;
  category: string | null;
  priceMinor: number;
  available: number;
  costMinor?: number;
  floorMinor?: number;
  grams?: number;
  /** Who set this price and why, when it was changed lately. */
  priceWhy?: string;
  priceBy?: string;
}

/** A promo running today, as the hub words it for the store's staff. */
export interface HubPromo {
  name: string;
  /** What it gives, e.g. "₱50 off every sack with the code RICE50". */
  gives: string;
  /** Its rules in a few words, or "". */
  rules: string;
  /** "Until Dec 31", or "". */
  until: string;
  /** The code to type, for a promo that needs one. */
  code?: string;
  /** It works at the counter here too, not only on Page orders. */
  counter?: true;
}

/** What the door does after an order is placed: put it under its customer, and mark the lines sold at another price. */
export interface PlacedInfo {
  customerRef?: string;
  customerName: string;
  customerPhone: string;
  address?: string;
  /** Lines the Page sold at another price than this store's price at that moment. */
  repriced: { productId: string; catalogUnitPriceMinor: number; level?: HubPriceLevel }[];
  priceReason?: string;
  priceBy?: string;
}

/** A price change on one of this store's hub orders, asked for in the hub by the owner or a manager. */
export interface HubPriceChange {
  orderNumber: string;
  items: { sku?: string; name?: string; unitPriceMinor: number }[];
  reason: string;
  by: string;
  /** Who asked, as the hub knows them: "owner", or "manager" (a Business lead there). Both change prices as a manager does here. */
  role: string;
}

/** One selling day of the store, or of one of its locations (`location` = its code), for the hub's owner. */
export interface HubDay {
  day: string;
  location: string;
  /** Sales less what was taken back. */
  salesMinor: number;
  costMinor: number;
  expensesMinor: number;
  profitMinor: number;
  orders: number;
  /** Units sold with no cost on record (counted at 0, so the profit reads too high). */
  noCostUnits: number;
  /** The part of the sales that came through the hub, so the two sides can be compared. */
  hubSalesMinor: number;
  hubOrders: number;
  /**
   * The day split for the hub's Sales numbers (29 Nov 2026): by way of selling (`channel`: counter, shop, agent, hub)
   * and by item (`rice`: the item's name; the hub adds them up by kind of rice). An older hub reads past it.
   */
  parts?: HubDayPart[];
}

export interface HubDayPart {
  kind: "channel" | "rice";
  name: string;
  salesMinor: number;
  costMinor: number;
}

/** The parts of the hub link that need this store's database; each has a harmless default for tests. */
export interface HubExtras {
  /** The ids of the store's per-kilo items: the hub sells whole sacks and packs only. */
  kiloIds: (storeId: string) => Promise<Set<string>>;
  /**
   * What one of each product costs the store, by product id (the latest buying cost; a location's own shelf cost
   * where the store counts cost per location). Products with no cost yet are left out. For the hub owner's
   * "You earn per sack": the hub shows it to owners only.
   */
  costs: (storeId: string, locationId: string | null) => Promise<Map<string, number>>;
  /**
   * By product id, what else the hub should know of the store's items: whether a Page may offer them, the owner's
   * lowest price, the sack size, and who changed the price last. Items with nothing to say are left out.
   */
  about: (storeId: string, locationId: string | null) => Promise<Map<string, HubItemAbout>>;
  afterPlace: (storeId: string, orderNumber: string, info: PlacedInfo) => Promise<void>;
  /** Null when the price is changed (or already was), else why not, in words staff read in the hub. */
  change: (storeId: string, change: HubPriceChange) => Promise<string | null>;
  /** The last `count` Manila days, today first: the whole store (location "") and each of its locations. */
  days: (storeId: string, count: number, now: Date) => Promise<HubDay[]>;
  /** What each customer bought here (not through the hub), for the hub's customer cards (integrations/hub-buys.ts). */
  buys: ChangedBuys;
  /** The hub's price list for the counter, and who gets its Special price (integrations/hub-prices.ts). */
  lists: (lists: HubListIn[]) => Promise<void>;
  specials: (stores: HubSpecialsIn[]) => Promise<void>;
  /** What became of the sales that took a suki reward, by the sale's key, in the linked stores (integrations/hub-suki.ts). */
  rewards: (keys: string[], stores: string[]) => Promise<HubRewardNews[]>;
  /** The same for the sales that used a promo code (integrations/hub-code.ts). */
  codes: (keys: string[], stores: string[]) => Promise<HubRewardNews[]>;
  /** Puts the unpaid part of a delivery on the customer's credit when the hub says the customer owes it (hub-shorts.ts). */
  short: HubShortApplier;
  /** Money news about an order from the hub: the delivery fee, a GCash screenshot, Money received, cash at the door (hub-pays.ts). */
  pay: HubPayApplier;
  /** Counter sales that still have to be brought to the customer, for the hub's Deliveries list (hub-drops.ts). */
  drops: HubDrops;
}
const NO_EXTRAS: HubExtras = {
  kiloIds: async () => new Set(),
  costs: async () => new Map(),
  about: async () => new Map(),
  afterPlace: async () => {},
  change: async () => "This Sam Store cannot take price changes from the hub yet",
  days: async () => [],
  buys: async () => [],
  lists: async () => {},
  specials: async () => {},
  rewards: async () => [],
  codes: async () => [],
  short: async () => ({ error: "This Sam Store cannot take a delivery short yet" }),
  pay: async () => "This Sam Store cannot take money news from the hub yet",
  drops: NO_DROPS,
};

/** Where a hub order stands in Sam Store now: the hub follows it, since orders are changed here, not there. */
export interface HubOrderUpdate {
  orderNumber: string;
  status: string;
  deliveryType: string;
  totalMinor: number;
  deliveryFeeMinor: number;
  discountMinor: number;
  /** What discountMinor is made of, for an order that has it by name: the hub keeps the same parts. */
  discounts?: DiscountPart[];
  /** PENDING | COLLECTED | … : whether the money is in, so the hub can show "Paid". */
  paymentStatus?: string;
  /** What the order's items cost this store (frozen with the sale once handed over, else today's cost). Null when
   *  an item has no cost on record. The hub shows profit to the owner only. */
  costMinor?: number | null;
  /** Why it was cancelled or the delivery failed, as staff typed it. */
  reason?: string | null;
  items: { name: string; sku?: string; quantity: number; unitPriceMinor: number }[];
  /** Rice held for it on another place's shelf, so the hub tells the delivery team where to pick it up; [] when
   *  none (or it has left), left out when the order names no selling location. */
  shelves?: HubShelf[];
}
/** One of the store's customers as the hub keeps it: details, utang and points, and when any of it last changed. */
export interface HubCustomer {
  id: string;
  changedAt: string;
  name: string;
  phone: string;
  address: string;
  /** What the customer owes on utang now (0 when nothing). */
  utangMinor: number;
  points: number;
  /** The code of the location the customer was added at (S1, S3 …), or "" when not known: the hub files a new
   * customer under the business that sells from that location. */
  location: string;
}
/** The store's customers changed after a point (time, then id), oldest change first, at most `limit`. */
export type ChangedCustomers = (storeId: string, after: { at: string; id: string }, limit: number) => Promise<HubCustomer[]>;

/** The store's hub orders placed or changed since a time, newest changes included. */
export type RecentHubOrders = (storeId: string, since: Date) => Promise<HubOrderUpdate[]>;

export type HubOrderResult = { ok: true; value: CheckoutResponse } | { ok: false; error: ApiError };

/** True only for the configured secret, compared in constant time. An unset or short secret keeps the door shut. */
export function hubSecretOk(given: string | undefined, expected: string | undefined): boolean {
  if (!given || !expected || expected.length < 32) return false;
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

const peso = (minor: number) => `₱${(minor / 100).toLocaleString("en-PH", { minimumFractionDigits: minor % 100 ? 2 : 0 })}`;
const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

/**
 * What staff are told when a hub order goes under the owner's lowest prices: each line priced under its own, else the
 * whole order once its discounts come off. The order is taken all the same: the customer was told the price.
 */
export function underLowest(lines: { name: string; quantity: number; unitPriceMinor: number; floorMinor?: number }[], discountMinor: number): string[] {
  const low = lines.filter((l) => l.floorMinor && l.unitPriceMinor < l.floorMinor);
  if (low.length) return low.map((l) => `${l.name}: ${peso(l.unitPriceMinor)} is under the lowest price (${peso(l.floorMinor!)}).`);
  // The discount comes off every item by its share of the order: only the items with a lowest price are looked at.
  const sum = (list: typeof lines, each: (l: (typeof lines)[number]) => number) => list.reduce((t, l) => t + l.quantity * each(l), 0);
  const kept = lines.filter((l) => l.floorMinor);
  const total = sum(lines, (l) => l.unitPriceMinor);
  const share = total > 0 ? Math.round((discountMinor * sum(kept, (l) => l.unitPriceMinor)) / total) : 0;
  const under = share - sum(kept, (l) => l.unitPriceMinor - l.floorMinor!);
  return kept.length && under > 0 ? [`The discount brings this order ${peso(under)} under the lowest prices.`] : [];
}

const giveByHand = (name: string, why: string) => `FREE ITEM, give by hand: ${name} (${why}).`;

export const HUB_ORDER_SERVICE = Symbol("HUB_ORDER_SERVICE");

export class HubOrderService {
  constructor(
    private readonly stores: StoreRepository,
    private readonly catalog: CatalogRepository,
    private readonly carts: CartRepository,
    private readonly checkout: CheckoutService,
    private readonly recent: RecentHubOrders = async () => [],
    /** A location's id from its code (S1, S2 …) in this store, or null. */
    private readonly locate: (storeId: string, code: string) => Promise<string | null> = async () => null,
    /** A location's own selling prices by product id (products without one sell at the store's price). */
    private readonly pricesAt: (storeId: string, locationId: string) => Promise<Map<string, number>> = async () => new Map(),
    /**
     * What a store can still sell of each product: the free stock on its own shelf and on the places it may take
     * rice from (null location = the main store). Null when the store has no take-rice-from rule yet.
     */
    private readonly freeFor: (storeId: string, locationId: string | null) => Promise<Map<string, number> | null> = async () => null,
    /** The store's customers that changed after a point, for the hub's Customers list: this store owns their details. */
    private readonly changedCustomers: ChangedCustomers = async () => [],
    /** Moves one of the store's hub orders on a delivery tap from the hub (integrations/hub-taps.ts). */
    private readonly applyTap: HubTapApplier = async () => "This Sam Store cannot take delivery taps yet",
    /** Moves a truck's sacks in this store's stock when the hub says so (integrations/hub-truck.ts). */
    private readonly applyTruck: HubTruckApplier = async () => "This Sam Store cannot move truck stock yet",
    extras: Partial<HubExtras> = {},
  ) {
    this.extras = { ...NO_EXTRAS, ...extras };
  }
  private readonly extras: HubExtras;

  /** A price change the hub asks for on one of this store's hub orders. */
  async change(storeSlug: string, change: HubPriceChange): Promise<string | null> {
    const store = await this.stores.findBySlug(storeSlug);
    return store ? this.extras.change(store.id, change) : "Store not found";
  }

  /** Keeps the hub's price lists for the counter (every linked Page's, whichever store it sells from). */
  async priceLists(lists: HubListIn[]): Promise<void> {
    await this.extras.lists(lists);
  }

  /** Keeps who is a Reseller or a Suki in the hub. */
  async specials(stores: HubSpecialsIn[]): Promise<void> {
    await this.extras.specials(stores);
  }

  /** What became of the sales that took a suki reward, by key: only orders of these stores are looked at. */
  async rewards(keys: string[], storeSlugs: string[]): Promise<HubRewardNews[]> {
    return this.extras.rewards(keys, storeSlugs);
  }

  /** What became of the sales that used a promo code, by key. */
  async codes(keys: string[], storeSlugs: string[]): Promise<HubRewardNews[]> {
    return this.extras.codes(keys, storeSlugs);
  }

  /** The store's last selling days (sales, cost, expenses, profit), for the hub's owner. */
  async days(storeSlug: string, count: number, now = new Date()): Promise<HubDay[]> {
    const store = await this.stores.findBySlug(storeSlug);
    return store ? this.extras.days(store.id, Math.min(35, Math.max(1, count)), now) : [];
  }

  /**
   * A truck move from the hub (a confirmed load, or a closed day): null when the stock is moved, or was already,
   * else why not, in words staff read on the truck's sheet in the hub.
   */
  async truck(storeSlug: string, move: HubTruckMove): Promise<string | null> {
    const store = await this.stores.findBySlug(storeSlug);
    return store ? this.applyTruck(store.id, move) : "Store not found";
  }

  /**
   * A delivery paid short that the hub's owner put on the customer: the unpaid part goes on their credit here, once.
   * "later" when the order is not delivered here yet, so the hub offers it again.
   */
  async short(storeSlug: string, short: HubShort): Promise<HubShortAnswer> {
    const store = await this.stores.findBySlug(storeSlug);
    return store ? this.extras.short(store.id, short) : { error: "Store not found" };
  }

  /**
   * Money news from the hub about one of this store's hub orders (the delivery fee, a GCash screenshot, Money
   * received, cash at the door): null when the order is changed, else why not, in words staff read in the hub.
   */
  async pay(storeSlug: string, pay: HubPay): Promise<string | null> {
    const store = await this.stores.findBySlug(storeSlug);
    return store ? this.extras.pay(store.id, pay) : "Store not found";
  }

  /** Counter sales of a store still to be brought to the customer, and the ones the hub has not heard of (hub-drops.ts). */
  async drops(storeSlug: string): Promise<{ drops: HubDrop[]; fresh: string[] }> {
    const store = await this.stores.findBySlug(storeSlug);
    return store ? this.extras.drops.open(store.id) : { drops: [], fresh: [] };
  }

  /** The hub has these counter deliveries on its list now. */
  async dropsSent(storeSlug: string, orderNumbers: string[]): Promise<void> {
    const store = await this.stores.findBySlug(storeSlug);
    if (store) await this.extras.drops.sent(store.id, orderNumbers);
  }

  /** A Delivered or Not delivered tap from the hub on a counter delivery: null when kept, else why not. */
  async dropTap(storeSlug: string, tap: HubDropTap): Promise<string | null> {
    const store = await this.stores.findBySlug(storeSlug);
    return store ? this.extras.drops.tap(store.id, tap) : "Store not found";
  }

  /**
   * A tap from the hub's Deliveries page (On the way, Delivered) on one of this store's hub orders: null when the
   * order is there now, else why not, in words the delivery person reads in the hub.
   */
  async tap(storeSlug: string, tap: HubTap): Promise<string | null> {
    const store = await this.stores.findBySlug(storeSlug);
    return store ? this.applyTap(store.id, tap) : "Store not found";
  }

  /** The store's per-kilo items, for the hub's "free item with the first order": the Page never sells them. */
  async kiloItems(storeSlug: string): Promise<{ sku: string; name: string }[]> {
    const store = await this.stores.findBySlug(storeSlug);
    if (!store) return [];
    const [kilo, about] = [await this.extras.kiloIds(store.id), await this.extras.about(store.id, null)];
    return (await this.catalog.listActiveProducts(store.id)).filter((p) => kilo.has(p.id) && !about.get(p.id)?.held).map((p) => ({ sku: p.sku, name: p.name }));
  }

  /** Up to 200 customers whose own orders here changed after the hub's last copy, oldest change first. */
  async buys(storeSlug: string, after: { at: string; id: string }): Promise<HubBuys[]> {
    const store = await this.stores.findBySlug(storeSlug);
    return store ? this.extras.buys(store.id, after, 200) : [];
  }

  /** Up to 200 of the store's customers changed after the hub's last copy, oldest change first. */
  async customers(storeSlug: string, after: { at: string; id: string }): Promise<HubCustomer[]> {
    const store = await this.stores.findBySlug(storeSlug);
    return store ? this.changedCustomers(store.id, after, 200) : [];
  }

  /** The store's hub orders from the last few days as they are now, for the hub to follow. */
  async updates(storeSlug: string, now = Date.now()): Promise<HubOrderUpdate[]> {
    const store = await this.stores.findBySlug(storeSlug);
    return store ? this.recent(store.id, new Date(now - 3 * 86_400_000)) : [];
  }

  /** The items a Page may offer (see `goods`), or null for a store that is not here. */
  async products(storeSlug: string, locationCode?: string): Promise<HubProduct[] | null> {
    return (await this.goods(storeSlug, locationCode))?.products ?? null;
  }

  /**
   * The store's active items with what can still be sold, for the hub to copy: Sam Store owns names and prices.
   * `held`: active items no Page may offer now, with why, so the hub can say it beside the item.
   */
  async goods(storeSlug: string, locationCode?: string): Promise<{ products: HubProduct[]; held: { sku: string; name: string; why: HubHeldWhy }[] } | null> {
    const store = await this.stores.findBySlug(storeSlug);
    if (!store) return null;
    // The selling price is the linked location's own price where it has one (Menu > Prices), else the store's.
    const loc = locationCode ? await this.locate(store.id, locationCode) : null;
    const own = loc ? await this.pricesAt(store.id, loc) : new Map<string, number>();
    // The Page may only promise rice its store can take: its own shelf and the places on its list.
    const free = await this.freeFor(store.id, loc);
    // Per-kilo rice is weighed at the counter: the Page sells whole sacks and packs only, so it is not offered there.
    const kilo = await this.extras.kiloIds(store.id);
    // What each one costs, where known, so the hub can show its owner what a sack earns. Never shown to staff there.
    const costs = await this.extras.costs(store.id, loc);
    const about = await this.extras.about(store.id, loc);
    const products: HubProduct[] = [];
    const held: { sku: string; name: string; why: HubHeldWhy }[] = [];
    for (const p of await this.catalog.listActiveProducts(store.id)) {
      if (kilo.has(p.id)) continue;
      const a = about.get(p.id);
      if (a?.held) {
        held.push({ sku: p.sku, name: p.name, why: a.held });
        continue;
      }
      const priceMinor = own.get(p.id) ?? p.priceMinor;
      const priced = a?.priced?.minor === priceMinor ? a.priced : undefined;
      products.push({
        sku: p.sku,
        name: p.name,
        category: p.categoryName,
        priceMinor,
        available: free ? free.get(p.id) ?? 0 : Math.max(0, p.quantityOnHand - p.quantityReserved),
        ...(costs.get(p.id) ? { costMinor: costs.get(p.id) } : {}),
        ...(a?.floorMinor ? { floorMinor: a.floorMinor } : {}),
        ...(a?.grams ? { grams: a.grams } : {}),
        ...(priced?.why ? { priceWhy: priced.why } : {}),
        ...(priced?.by ? { priceBy: priced.by } : {}),
      });
    }
    return { products, held };
  }

  async place(req: HubOrderRequest): Promise<HubOrderResult> {
    const store = await this.stores.findBySlug(req.storeSlug);
    if (!store) return { ok: false, error: { type: "not_found", message: "Store not found" } };

    // Only this store's active items can match, so another store's SKU is simply unknown here.
    const products = await this.catalog.listActiveProducts(store.id);
    const sellingLocationId = req.locationCode ? await this.locate(store.id, req.locationCode) : null;
    const own = sellingLocationId ? await this.pricesAt(store.id, sellingLocationId) : new Map<string, number>();
    const lines: { productId: string; quantity: number; unitPriceMinor: number }[] = [];
    const unknown: string[] = [];
    // Where the Page told the customer another price than the store's price now (a price changed in between, or
    // a wholesale price): the order keeps the customer's price, and staff see both on the order.
    const told: string[] = [];
    const repriced: PlacedInfo["repriced"] = [];
    const kilo = await this.extras.kiloIds(store.id);
    const about = await this.extras.about(store.id, sellingLocationId);
    const perKilo: string[] = [];
    for (const item of req.items) {
      // The item's code first: a name can be changed here, a code is not.
      const p =
        (item.sku ? products.find((x) => norm(x.sku) === norm(item.sku!)) : undefined) ??
        (item.name ? products.find((x) => norm(x.name) === norm(item.name!)) : undefined);
      if (!p) unknown.push(item.name ?? item.sku ?? "?");
      else if (kilo.has(p.id)) perKilo.push(p.name);
      else {
        const ours = own.get(p.id) ?? p.priceMinor;
        const price = item.unitPriceMinor && item.unitPriceMinor > 0 ? item.unitPriceMinor : ours;
        const same = lines.find((l) => l.productId === p.id);
        if (same) same.quantity += item.quantity;
        else {
          lines.push({ productId: p.id, quantity: item.quantity, unitPriceMinor: price });
          if (price !== ours) {
            // A lower price from the hub's own price list says so on its line. Any other difference is told to staff.
            const level = price < ours && !req.priceReason ? req.priceLevel : undefined;
            if (!level) told.push(`${p.name}: Page price ${peso(price)}, store price now ${peso(ours)}.`);
            repriced.push({ productId: p.id, catalogUnitPriceMinor: ours, ...(level ? { level } : {}) });
          }
          // The Page stops offering a held item, but an order that was already in is kept: the customer was told so.
          const why = about.get(p.id)?.held;
          if (why) told.push(why === "hidden" ? `${p.name} is hidden at this store now.` : `${p.name} still waits for the owner's review.`);
        }
      }
    }
    if (unknown.length > 0 || perKilo.length > 0) {
      return {
        ok: false,
        error: {
          type: "validation",
          errors: [
            ...unknown.map((n) => `"${n}" is not an active item in this store`),
            // A per-kilo line counts grams here, and the Page counts pieces: taking it would hold 2 grams for "2".
            ...perKilo.map((n) => `"${n}" is sold per kilo, which the Page cannot order. Take this order at the counter in Sam Store`),
          ],
        },
      };
    }

    told.push(...underLowest(lines.map((l) => ({ ...l, name: products.find((p) => p.id === l.productId)!.name, floorMinor: about.get(l.productId)?.floorMinor })), req.discountMinor ?? 0));

    // The cart's token comes from the key, so a retry finds the same cart and checkout returns the same order.
    const cartToken = `hub-${createHash("sha256").update(`${store.id}:${req.idempotencyKey}`).digest("hex")}`;
    const cart =
      (await this.carts.findByToken(cartToken)) ??
      (await this.carts.create({ id: randomId(), storeId: store.id, token: cartToken, status: "OPEN", lines: [] }));
    // Stock is checked before checkout, which takes an order number first: a refusal here costs no number, so an
    // order the hub offers again every few seconds can't eat through the order numbers while it waits for stock.
    // Skipped once placed (the cart became the order): checkout hands back that same order, whose own hold counts.
    const short: string[] = [];
    const reach = cart.status === "OPEN" ? await this.freeFor(store.id, sellingLocationId) : null;
    for (const l of cart.status === "OPEN" ? lines : []) {
      const p = products.find((x) => x.id === l.productId)!;
      const free = reach ? reach.get(p.id) ?? 0 : p.quantityOnHand - p.quantityReserved;
      if (free < l.quantity) short.push(`Not enough "${p.name}": needs ${l.quantity}, ${Math.max(0, free)} left ${reach ? "where this store may take rice from" : "in all locations"}`);
    }
    if (cart.status === "OPEN" && short.length > 0) return { ok: false, error: { type: "validation", errors: short } };

    if (cart.status === "OPEN") {
      // The cart follows the order as the hub has it NOW: an earlier try that was refused (no stock) may have left
      // other quantities or items behind, and the customer may have changed the order in the hub since.
      for (const x of cart.lines) {
        const want = lines.find((l) => l.productId === x.productId && !x.variantId);
        if (!x.lineId) continue;
        if (!want) await this.carts.removeItem(x.lineId);
        else if (want.quantity !== x.quantity) await this.carts.updateItemQuantity(x.lineId, want.quantity);
      }
      for (const l of lines) {
        if (!cart.lines.some((x) => x.productId === l.productId && !x.variantId)) {
          await this.carts.addItem(cart.id, store.id, l.productId, l.quantity, l.unitPriceMinor);
        }
      }
    }

    // A free item is its own line at ₱0 and comes off the stock. One that cannot be put on the order never holds the
    // order back: the customer was promised it, so staff are told to give it by hand.
    const gifts: NonNullable<TrustedOrderExtras["gifts"]> = [];
    const byHand: string[] = [];
    for (const f of cart.status === "OPEN" ? req.freeItems ?? [] : []) {
      const p = products.find((x) => norm(x.sku) === norm(f.sku));
      const quantity = p && kilo.has(p.id) ? f.quantity * 1000 : f.quantity;
      const sold = lines.find((l) => l.productId === p?.id)?.quantity ?? 0;
      const free = p ? (reach ? reach.get(p.id) ?? 0 : p.quantityOnHand - p.quantityReserved) - sold : 0;
      if (p && !about.get(p.id)?.held && free >= quantity) gifts.push({ productId: p.id, productName: p.name, sku: p.sku, quantity, note: f.why, kilo: kilo.has(p.id) });
      else byHand.push(giveByHand(f.name, p && !about.get(p.id)?.held ? "out of stock" : "not sold here now"));
    }
    const pickup = req.deliveryType === "pickup";
    const send = (gifts: NonNullable<TrustedOrderExtras["gifts"]>, byHand: string[]) => this.checkout.checkout(
      {
        cartToken,
        idempotencyKey: `hub:${store.id}:${req.idempotencyKey}`.slice(0, 128),
        customerName: req.customerName,
        customerPhone: req.customerPhone,
        // The customer gave these details to the hub's Page to place this very order.
        consentGranted: true,
        deliveryType: pickup ? "pickup" : "delivery",
        ...(req.address ? { deliveryAddressLine1: req.address } : {}),
        ...(req.landmark ? { landmark: req.landmark } : {}),
        // What staff must do by hand comes first, so a long note never cuts it off.
        ...(byHand.length + told.length || req.notes ? { notes: [...byHand, req.notes && told.length ? req.notes.trim().replace(/([^.!?])$/, "$1.") : (req.notes ?? ""), ...told].filter(Boolean).join(" ").slice(0, 500) } : {}),
      },
      {
        source: "hub",
        sourceChannel: req.channel,
        sourcePage: req.pageName,
        externalRef: req.externalRef ?? null,
        ...(req.discountMinor ? { discountMinor: req.discountMinor } : {}),
        ...(req.discounts ? { discounts: req.discounts } : {}),
        ...(gifts.length ? { gifts } : {}),
        ...(req.deliveryFeeMinor !== undefined ? { deliveryFeeMinor: req.deliveryFeeMinor } : {}),
        ...(sellingLocationId ? { sellingLocationId } : {}),
        unitPrices: Object.fromEntries(lines.map((l) => [l.productId, l.unitPriceMinor])),
        ...(req.paymentMethod === "gcash" ? { gcash: true } : {}),
      },
    );
    let placed = await send(gifts, byHand);
    // Refused with a free item on it (the last one was taken a moment ago): the order goes in without it.
    if (!placed.ok && gifts.length) placed = await send([], [...byHand, ...gifts.map((g) => giveByHand(g.productName, "out of stock"))]);
    // The order is in. It is then put under its customer and its changed prices are marked. If that misses (the
    // database blinked), the hub is told to offer the order again: checkout hands back this same order, and the
    // step is tried again, so no hub order is left without its customer.
    if (placed.ok) {
      try {
        await this.extras.afterPlace(store.id, placed.value.orderNumber, {
          ...(req.customerRef ? { customerRef: req.customerRef } : {}),
          customerName: req.customerName,
          customerPhone: req.customerPhone,
          ...(req.address ? { address: req.address } : {}),
          repriced,
          ...(req.priceReason ? { priceReason: req.priceReason } : {}),
          ...(req.priceBy ? { priceBy: req.priceBy } : {}),
        });
      } catch (e) {
        console.warn(`[sam-store] hub order ${placed.value.orderNumber}: ${e instanceof Error ? e.message : String(e)}`);
        return { ok: false, error: { type: "validation", errors: [`Sam Store took this order as ${placed.value.orderNumber} but could not finish saving it. It tries again by itself in a few seconds`] } };
      }
    }
    return placed;
  }
}

/** One Facebook order the hub offered that this store could not take, and why: staff see these in Orders. */
export interface StuckHubOrder {
  store: string;
  key: string;
  ref: string;
  page: string;
  customer: string;
  items: string;
  error: string;
  since: string;
}

/**
 * How the hub link stands, for the Orders screen: kept in memory, since every beat rebuilds it from the hub's own
 * list (a restart just waits for the next beat, a few seconds).
 */
export interface HubLinkState {
  on: boolean;
  lastTryAt: string | null;
  lastOkAt: string | null;
  lastError: string | null;
  stuck: StuckHubOrder[];
}
const link: HubLinkState = { on: false, lastTryAt: null, lastOkAt: null, lastError: null, stuck: [] };

/** The link's state as one store sees it (only its own stuck orders). */
export function hubLinkStatus(storeSlug: string): HubLinkState {
  return { ...link, stuck: link.stuck.filter((o) => o.store === storeSlug) };
}

/** The promos running today at each linked store, as the hub last listed them (kept in memory, like the link's state). */
let promos: { store: string; location: string; page: string; list: HubPromo[] }[] = [];
let promosAt: string | null = null;
/** Promos change a few times a week, and the hub reads many tables to list them: every five minutes is often enough. */
const PROMOS_EVERY_MS = 270_000;

/** The mark of the price lists saved last, sent back so the hub answers with them only when they changed. Asked again in full after a restart. */
let pricesMark = "";

/**
 * Saves the prices for the counter, and who gets the Special price, when the hub sent them. The orders in the same
 * answer matter more: when this fails it is only written down, and asked for again on the next full beat.
 */
async function keepPrices(hub: HubOrderService, got: { prices?: unknown; specials?: unknown }): Promise<void> {
  try {
    const prices = got.prices as { mark?: unknown; lists?: unknown } | undefined;
    const lists = readHubLists(prices?.lists);
    if (lists) {
      await hub.priceLists(lists);
      pricesMark = typeof prices?.mark === "string" ? prices.mark.slice(0, 60) : "";
    }
    const specials = readHubSpecials(got.specials);
    if (specials) await hub.specials(specials);
  } catch (e) {
    pricesMark = "";
    console.warn(`[sam-store] hub prices: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** Today's promos for one store's staff: its Pages, each with the location that sells for it. `at` null = not heard yet. */
export function hubPromosToday(storeSlug: string): { on: boolean; at: string | null; pages: { location: string; page: string; list: HubPromo[] }[] } {
  return { on: link.on, at: promosAt, pages: promos.filter((p) => p.store === storeSlug).map(({ location, page, list }) => ({ location, page, list })) };
}

/** Is a promo code running at the business that sells from this location ("S1")? Then the counter offers a place to type it. */
export function hubTakesCodes(storeSlug: string, location: string | null): boolean {
  const mine = promos.filter((p) => p.store === storeSlug);
  const here = (location && mine.find((p) => p.location.toLowerCase() === location.toLowerCase())) || mine.find((p) => !p.location);
  return link.on && !!here?.list.some((x) => x.code);
}

/** The promos the hub sent, read with care: one that is not a promo is left out. */
function readPromos(v: unknown): typeof promos {
  const str = (x: unknown, max: number) => (typeof x === "string" ? x.trim().slice(0, max) : "");
  return (Array.isArray(v) ? (v as Record<string, unknown>[]) : []).slice(0, 40).map((p) => ({
    store: str(p?.store, 120),
    location: str(p?.location, 20),
    page: str(p?.page, 120),
    list: (Array.isArray(p?.list) ? (p.list as Record<string, unknown>[]) : []).slice(0, 60)
      .map((x) => ({
        name: str(x?.name, 120), gives: str(x?.gives, 200), rules: str(x?.rules, 200), until: str(x?.until, 60),
        ...(str(x?.code, 20) ? { code: str(x?.code, 20) } : {}), ...(x?.counter === true ? { counter: true as const } : {}),
      }))
      .filter((x) => x.name && x.gives),
  })).filter((p) => p.store);
}

/** Plain words for why the hub couldn't be reached, for the owner. */
function linkError(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  if (/401/.test(m)) return "The hub refused the secret. HUB_ORDER_SECRET in Render must match SAMSTORE_ORDER_SECRET in the hub.";
  if (/404/.test(m)) return "The hub's link is off. Set SAMSTORE_ORDER_SECRET and SAMSTORE_STORES in the hub.";
  if (/timeout|abort/i.test(m)) return "The hub took too long to answer. It tries again in a few seconds.";
  return `Couldn't reach the hub (${m.slice(0, 120)}). It tries again in a few seconds.`;
}

/** The list of open counter deliveries as the hub last took it; "" after a restart, so it is sent once again. */
let dropsSentMark = "";

/**
 * Sam Store calls the hub, never the other way: Render's guard (Cloudflare) answers the hub's calls with 429, and
 * calls out of Render are not blocked. Each beat fetches the hub's waiting orders, places them (the same key gives
 * the same order back, so a lost answer is safe), says what became of each, and sends the linked stores' items and
 * how their hub orders stand now (step, items, total, paid), so an order changed here shows changed in the hub too.
 * The hub's delivery team taps On the way and Delivered in the hub: those taps come with the waiting orders, move
 * the order here, and the hub then follows it like any other change. A tap we can't act on goes back with why.
 */
export async function syncWithHub(
  hub: HubOrderService,
  hubUrl: string,
  secret: string,
  send = fetch,
  /** full: false = a quick beat — only ask for waiting orders, and answer the hub only when some came. */
  opts: { full?: boolean } = {},
): Promise<void> {
  const door = `${hubUrl.replace(/\/+$/, "")}/api/samstore`;
  // x-samstore-link: what this Sam Store understands, so a newer hub never sends an older Sam Store a field it
  // would refuse (the order check turns away keys it does not know). 2 = customer reference, price reason,
  // price changes from the hub, selling days. 4 = the price level's name on an order. 5 = each discount by name, free
  // items, and today's promos (asked for on a full beat, every five minutes). 6 = the price list for the counter
  // (asked for on every full beat, sent only when it changed), and with the promos who gets the Special price. 7 = the
  // suki card at the counter (askHubCard), and what became of the sales that took its reward. 8 = promo codes at the
  // counter, the same way (askHubCode). 9 = a delivery paid short goes on the customer's credit here when the hub's owner
  // says the customer owes it (hub-shorts.ts). 10 = a counter sale that is brought to the customer goes on the hub's
  // Deliveries list (hub-drops.ts): the hub says it takes them by sending `dropTaps`, we send the open ones in `drops`.
  // 11 = money news about an order (hub-pays.ts): the delivery fee typed in the hub, a GCash screenshot, Money
  // received and cash at the door come in `pays`, and each one is answered in `pays`.
  const headers = { "x-hub-secret": secret, "content-type": "application/json", "x-samstore-link": String(HUB_LINK_VERSION) };
  link.lastTryAt = new Date().toISOString();
  try {
    const full = opts.full !== false;
    const askPromos = full && (!promosAt || Date.now() - Date.parse(promosAt) >= PROMOS_EVERY_MS);
    const asks = [...(full ? [`prices=${encodeURIComponent(pricesMark)}`] : []), ...(askPromos ? ["promos=1"] : [])];
    const res = await send(asks.length ? `${door}?${asks.join("&")}` : door, { headers, signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`hub answered ${res.status}`);
    const got = (await res.json()) as { stores?: unknown; orders?: unknown; taps?: unknown; truck?: unknown; promos?: unknown; prices?: unknown; specials?: unknown };
    if (Array.isArray(got.promos)) {
      promos = readPromos(got.promos);
      promosAt = new Date().toISOString();
    }
    await keepPrices(hub, got);
    const offered = Array.isArray(got.orders) ? got.orders.slice(0, 50) : [];
    // Delivery taps the hub is holding for orders that live here (see hub-taps.ts).
    const tapped = Array.isArray(got.taps) ? got.taps.slice(0, 50) : [];
    // Truck moves the hub is holding for this store's stock (see hub-truck.ts).
    const trucks = Array.isArray(got.truck) ? got.truck.slice(0, 20) : [];
    // Price changes the owner or a manager asked for in the hub, on orders that live here.
    const asked = Array.isArray((got as { changes?: unknown }).changes) ? (got as { changes: unknown[] }).changes.slice(0, 50) : [];
    // Deliveries paid short that the customer owes, for the customer's credit here (see hub-shorts.ts).
    const shorts = Array.isArray((got as { shorts?: unknown }).shorts) ? (got as { shorts: unknown[] }).shorts.slice(0, 50) : [];
    // Taps from the hub's Deliveries list on counter sales it delivers for us (see hub-drops.ts). Only a hub that
    // takes counter deliveries sends the list, even when it is empty.
    // Money news about orders that live here: the fee, a GCash screenshot, Money received, cash at the door (see hub-pays.ts).
    const pays = Array.isArray((got as { pays?: unknown }).pays) ? (got as { pays: unknown[] }).pays.slice(0, 50) : [];
    const takesDrops = Array.isArray((got as { dropTaps?: unknown }).dropTaps);
    const dropTaps = takesDrops ? (got as { dropTaps: unknown[] }).dropTaps.slice(0, 50) : [];
    // Quick beat with nothing waiting: no answer, so the hub's copy of items and orders is not rewritten every 15 s.
    if (opts.full === false && offered.length === 0 && tapped.length === 0 && trucks.length === 0 && asked.length === 0 && shorts.length === 0 && pays.length === 0 && dropTaps.length === 0) {
      link.stuck = [];
      link.lastOkAt = new Date().toISOString();
      link.lastError = null;
      return;
    }
    const results: { key: string; orderNumber?: string; totalMinor?: number; error?: string }[] = [];
    const stuck: StuckHubOrder[] = [];
    for (const o of offered) {
      const raw = (o ?? {}) as Record<string, unknown>;
      const key = String(raw.idempotencyKey ?? "").slice(0, 60);
      const fail = (error: string) => {
        results.push({ key, error });
        const items = Array.isArray(raw.items) ? raw.items : [];
        stuck.push({
          store: String(raw.storeSlug ?? ""),
          key,
          ref: String(raw.externalRef ?? key).slice(0, 64),
          page: String(raw.pageName ?? "").slice(0, 120),
          customer: String(raw.customerName ?? "").slice(0, 120),
          items: items
            .map((i: Record<string, unknown>) => `${Number(i?.quantity) || 0} × ${String(i?.name ?? i?.sku ?? "?")}`)
            .join(", ")
            .slice(0, 300),
          error,
          since: link.stuck.find((x) => x.key === key)?.since ?? new Date().toISOString(),
        });
      };
      const dto = checkDto<HubOrderRequest>(o, HUB_ORDER_DTO);
      if (!dto.ok) {
        fail(dto.errors.join("; "));
        continue;
      }
      try {
        const r = await hub.place(dto.value);
        if (r.ok) results.push({ key, orderNumber: r.value.orderNumber, totalMinor: r.value.totalMinor });
        else fail("errors" in r.error ? r.error.errors.join("; ") : r.error.message);
      } catch (e) {
        fail(e instanceof Error ? e.message : "Sam Store couldn't place it");
      }
    }
    link.stuck = stuck;
    // Money news comes before the taps: a GCash order paid in cash at the door becomes cash on delivery first, so the
    // Delivered tap in this very answer keeps the cash. And before `updates` is built, so the same answer shows the
    // hub the order with its new fee and payment. Each one is answered: done, or why not. One that crashed is left
    // alone, and the hub offers it again.
    const payAnswers: ({ id: number; ok: true } | { id: number; error: string })[] = [];
    for (const p of pays) {
      const id = (p as { id?: unknown } | null)?.id;
      if (typeof id !== "number" || !Number.isSafeInteger(id)) continue;
      const read = readPay(p);
      if (!read) {
        payAnswers.push({ id, error: "Sam Store could not read this money news" });
        continue;
      }
      try {
        const error = await hub.pay(read.store, read.pay);
        payAnswers.push(error ? { id, error: error.slice(0, 300) } : { id, ok: true });
      } catch (e) {
        console.warn(`[sam-store] hub money news ${id}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    // Taps come before `updates` is built, so the same answer tells the hub where each order stands now. A tap we
    // can't act on goes back with the reason; one that crashed is left alone, and the hub offers it again.
    const refusedTaps: { id: number; error: string }[] = [];
    for (const t of tapped) {
      const raw = (t ?? {}) as Record<string, unknown>;
      const id = raw.id;
      if (typeof id !== "number" || !Number.isSafeInteger(id)) continue;
      const status = raw.status;
      if (typeof raw.store !== "string" || typeof raw.orderNumber !== "string" || !raw.orderNumber || (status !== "CONFIRMED" && status !== "OUT_FOR_DELIVERY" && status !== "DELIVERED")) {
        refusedTaps.push({ id, error: "Sam Store could not read this tap" });
        continue;
      }
      const cash = raw.cashMinor;
      try {
        const error = await hub.tap(raw.store.slice(0, 120), {
          orderNumber: raw.orderNumber.slice(0, 64),
          status,
          ...(typeof raw.at === "string" ? { at: raw.at.slice(0, 40) } : {}),
          ...(typeof raw.by === "string" && raw.by.trim() ? { by: raw.by.trim().slice(0, 60) } : {}),
          ...(typeof cash === "number" && Number.isSafeInteger(cash) && cash >= 0 ? { cashMinor: cash } : {}),
        });
        if (error) refusedTaps.push({ id, error: error.slice(0, 300) });
      } catch (e) {
        console.warn(`[sam-store] hub tap ${id}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    // Price changes come before `updates` is built too: the same answer shows the hub the order at its new price.
    // Each one is answered: done, or why not. One that crashed is left alone, and the hub offers it again.
    const changeAnswers: ({ id: number; ok: true } | { id: number; error: string })[] = [];
    for (const c of asked) {
      const raw = (c ?? {}) as Record<string, unknown>;
      const id = raw.id;
      if (typeof id !== "number" || !Number.isSafeInteger(id)) continue;
      const items = (Array.isArray(raw.items) ? raw.items.slice(0, 50) : [])
        .map((i: Record<string, unknown>) => ({
          ...(typeof i?.sku === "string" && i.sku ? { sku: i.sku.slice(0, 64) } : {}),
          ...(typeof i?.name === "string" && i.name ? { name: i.name.slice(0, 200) } : {}),
          unitPriceMinor: i?.unitPriceMinor as number,
        }))
        .filter((i) => (i.sku || i.name) && Number.isSafeInteger(i.unitPriceMinor) && i.unitPriceMinor > 0 && i.unitPriceMinor <= 100_000_000);
      const reason = typeof raw.reason === "string" ? raw.reason.trim().slice(0, 120) : "";
      if (typeof raw.store !== "string" || typeof raw.orderNumber !== "string" || !raw.orderNumber || items.length === 0 || !reason) {
        changeAnswers.push({ id, error: "Sam Store could not read this price change" });
        continue;
      }
      try {
        const error = await hub.change(raw.store.slice(0, 120), {
          orderNumber: raw.orderNumber.slice(0, 64),
          items,
          reason,
          by: typeof raw.by === "string" && raw.by.trim() ? raw.by.trim().slice(0, 60) : "the hub",
          role: raw.role === "owner" ? "owner" : "manager",
        });
        changeAnswers.push(error ? { id, error: error.slice(0, 300) } : { id, ok: true });
      } catch (e) {
        console.warn(`[sam-store] hub price change ${id}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    // Truck moves come before `products` is built, so the same answer carries the stock as the move left it. Each
    // one is answered: done, or why not. One that crashed is left alone, and the hub offers it again.
    const truckAnswers: ({ id: number; ok: true } | { id: number; error: string })[] = [];
    for (const t of trucks) {
      const id = (t as { id?: unknown } | null)?.id;
      if (typeof id !== "number" || !Number.isSafeInteger(id)) continue;
      const read = readTruckMove(t);
      if (!read) {
        truckAnswers.push({ id, error: "Sam Store could not read this truck move" });
        continue;
      }
      try {
        const error = await hub.truck(read.store, read.move);
        truckAnswers.push(error ? { id, error: error.slice(0, 300) } : { id, ok: true });
      } catch (e) {
        console.warn(`[sam-store] hub truck move ${id}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    // Shorts come after the taps (the Delivered tap of the same order may be in this very answer) and before
    // `customers` is built, so the same answer can show the hub the customer's new credit. Each one is answered: done,
    // or why not. One that must wait, or that crashed, is left alone, and the hub offers it again.
    const shortAnswers: ({ id: number; ok: true } | { id: number; error: string })[] = [];
    for (const s of shorts) {
      const id = (s as { id?: unknown } | null)?.id;
      if (typeof id !== "number" || !Number.isSafeInteger(id)) continue;
      const read = readShort(s);
      if (!read) {
        shortAnswers.push({ id, error: "Sam Store could not read this short" });
        continue;
      }
      try {
        const r = await hub.short(read.store, read.short);
        if (r === "done") shortAnswers.push({ id, ok: true });
        else if (r !== "later") shortAnswers.push({ id, error: r.error.slice(0, 300) });
      } catch (e) {
        console.warn(`[sam-store] hub short ${id}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    // Each tap on a counter delivery is answered: kept, or why not. One that crashed is left alone and offered again.
    const dropTapAnswers: ({ id: number; ok: true } | { id: number; error: string })[] = [];
    for (const t of dropTaps) {
      const id = (t as { id?: unknown } | null)?.id;
      if (typeof id !== "number" || !Number.isSafeInteger(id)) continue;
      const read = readDropTap(t);
      if (!read) {
        dropTapAnswers.push({ id, error: "Sam Store could not read this tap" });
        continue;
      }
      try {
        const error = await hub.dropTap(read.store, read.tap);
        dropTapAnswers.push(error ? { id, error: error.slice(0, 300) } : { id, ok: true });
      } catch (e) {
        console.warn(`[sam-store] hub counter delivery tap ${id}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    const products = [];
    const updates = [];
    const stores = Array.isArray(got.stores) ? got.stores.filter((s): s is string => typeof s === "string").slice(0, 20) : [];
    // links: each store with the location that sells for a Page ("S2"), so its own selling prices are the ones sent.
    const links = (Array.isArray((got as { links?: unknown }).links) ? ((got as { links: unknown[] }).links as Record<string, unknown>[]) : stores.map((store): Record<string, unknown> => ({ store })))
      .map((l) => ({ store: String(l?.store ?? ""), location: typeof l?.location === "string" ? l.location.slice(0, 20) : "" }))
      .filter((l) => l.store)
      .slice(0, 40);
    for (const l of links) {
      const goods = await hub.goods(l.store, l.location || undefined);
      products.push({ store: l.store, ...(l.location ? { location: l.location } : {}), products: goods?.products ?? [], ...(goods?.held.length ? { held: goods.held } : {}) });
    }
    for (const store of stores) updates.push(...(await hub.updates(store)).map((u) => ({ store, ...u })));
    const kilos = [];
    for (const store of stores) kilos.push({ store, items: await hub.kiloItems(store) });
    // Customers: only a hub that asks (it says where its copy stands) gets them, oldest change first.
    const customers = [];
    const after = Array.isArray((got as { customersAfter?: unknown }).customersAfter) ? ((got as { customersAfter: unknown[] }).customersAfter as Record<string, unknown>[]) : [];
    for (const a of after.slice(0, 20)) {
      const store = typeof a?.store === "string" ? a.store : "";
      if (!store) continue;
      const at = typeof a.at === "string" ? a.at : "";
      const id = typeof a.id === "string" ? a.id : "";
      customers.push(...(await hub.customers(store, { at, id })).map((c) => ({ store, ...c })));
    }
    // What each customer bought here: only a hub that asks (Sales CRM, 27 Nov 2026) gets it, oldest change first.
    // The customers come first in the same answer, so the hub knows each buyer before their line reaches it.
    const buys = [];
    const buysAfter = Array.isArray((got as { buysAfter?: unknown }).buysAfter) ? ((got as { buysAfter: unknown[] }).buysAfter as Record<string, unknown>[]) : [];
    for (const a of buysAfter.slice(0, 20)) {
      const store = typeof a?.store === "string" ? a.store : "";
      if (!store) continue;
      const at = typeof a.at === "string" ? a.at : "";
      const id = typeof a.id === "string" ? a.id : "";
      buys.push(...(await hub.buys(store, { at, id })).map((b) => ({ store, ...b })));
    }
    // Selling days (sales, cost, expenses, profit): only when the hub asks, since it is a report, not a beat.
    const days = [];
    const wanted = (got as { daysWanted?: unknown }).daysWanted;
    if (typeof wanted === "number" && wanted > 0) {
      for (const store of stores) days.push(...(await hub.days(store, wanted)).map((d) => ({ store, ...d })));
    }
    // Suki rewards given at a counter here: what became of each sale. On a full beat only, like everything that can wait.
    // The same for promo codes.
    const sales = got as { rewardsAsked?: unknown; codesAsked?: unknown };
    const keysOf = (v: unknown) => (Array.isArray(v) ? v : []).filter((k): k is string => typeof k === "string" && !!k).slice(0, 200);
    const [rewardKeys, codeKeys] = [keysOf(sales.rewardsAsked), keysOf(sales.codesAsked)];
    const rewards = rewardKeys.length ? await hub.rewards(rewardKeys, stores) : [];
    const codes = codeKeys.length ? await hub.codes(codeKeys, stores) : [];
    // Counter deliveries: the whole open list, after the taps (a Delivered in this very beat is not open any more). On
    // a full beat only, and only when the list changed since the hub last took it or the hub has not heard of one.
    let drops: (HubDrop & { store: string })[] | null = null;
    const fresh: { store: string; numbers: string[] }[] = [];
    let dropsMark = dropsSentMark;
    if (takesDrops && full) {
      const all: (HubDrop & { store: string })[] = [];
      for (const store of stores) {
        const mine = await hub.drops(store);
        all.push(...mine.drops.map((d) => ({ store, ...d })));
        if (mine.fresh.length) fresh.push({ store, numbers: mine.fresh });
      }
      dropsMark = `${door}|${JSON.stringify(all)}`;
      if (fresh.length || dropsMark !== dropsSentMark) drops = all;
    }
    const answer = await send(door, {
      method: "POST",
      headers,
      body: JSON.stringify({ results, products, kilos, updates: updates.slice(0, 200), ...(dropTapAnswers.length ? { dropTaps: dropTapAnswers } : {}), ...(drops ? { drops: drops.slice(0, DROPS_MAX), dropsWhole: drops.length <= DROPS_MAX } : {}), ...(customers.length ? { customers } : {}), ...(buys.length ? { buys } : {}), ...(rewards.length ? { rewards } : {}), ...(codes.length ? { codes } : {}), ...(refusedTaps.length ? { taps: refusedTaps } : {}), ...(truckAnswers.length ? { truck: truckAnswers } : {}), ...(shortAnswers.length ? { shorts: shortAnswers } : {}), ...(payAnswers.length ? { pays: payAnswers } : {}), ...(changeAnswers.length ? { changes: changeAnswers } : {}), ...(days.length ? { days } : {}) }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!answer.ok) throw new Error(`hub answered ${answer.status}`);
    // The hub kept all of it (it answers 500 when any part failed): the counter deliveries are on its list.
    if (drops) {
      for (const f of fresh) await hub.dropsSent(f.store, f.numbers);
      dropsSentMark = dropsMark;
    }
    link.lastOkAt = new Date().toISOString();
    link.lastError = null;
  } catch (e) {
    link.lastError = linkError(e);
    throw e;
  }
}

/**
 * Asks the hub what a changed order should cost now (hub-promo-check.ts). Someone waits on the screen for the save, so
 * it is given 4 seconds. Null when the link is off, the hub does not answer, or it is an older hub.
 */
export async function askHubCheck(ask: HubCheckAsk, send = fetch): Promise<HubCheckAnswer | null> {
  const got = (await askHub({ check: ask }, send)) as { check?: unknown } | null;
  return got && readHubCheck(got.check);
}

/** Asks the hub about a customer's suki card at the counter (hub-suki.ts). Someone waits for this answer too. */
export const askHubCard: AskHubCard = async (ask) => readHubCard(await askHub({ card: ask }));

/** Asks the hub about a promo code at the counter (hub-code.ts), the same way. */
export const askHubCode: AskHubCode = async (ask) => readHubCode(await askHub({ code: ask }));

/** One question to the hub outside the beat. Null when the link is off or the hub said no. */
async function askHub(body: object, send = fetch): Promise<unknown> {
  if (!linkTo) return null;
  const res = await send(`${linkTo.hubUrl.replace(/\/+$/, "")}/api/samstore`, {
    method: "POST",
    headers: { "x-hub-secret": linkTo.secret, "content-type": "application/json", "x-samstore-link": String(HUB_LINK_VERSION) },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(4_000),
  });
  return res.ok ? await res.json() : null;
}

/** The hub's answer to a check, or null when it is not one (an older hub, or an order it does not know). */
export function readHubCheck(v: unknown): HubCheckAnswer | null {
  const c = v as { level?: unknown; items?: unknown; discounts?: unknown; why?: unknown } | null;
  if (!c || typeof c !== "object" || !Array.isArray(c.items) || !Array.isArray(c.discounts)) return null;
  const items = (c.items as Record<string, unknown>[]).map((i) => ({ sku: String(i?.sku ?? ""), name: String(i?.name ?? ""), unitPriceMinor: i?.unitPriceMinor as number }));
  if (items.some((i) => !Number.isSafeInteger(i.unitPriceMinor) || i.unitPriceMinor <= 0 || i.unitPriceMinor > 100_000_000)) return null;
  return {
    level: typeof c.level === "string" ? c.level.slice(0, 40) : "",
    items,
    discounts: readDiscountParts(c.discounts).map((d) => ({ ...d, name: d.name.slice(0, 80) })),
    why: (Array.isArray(c.why) ? c.why : []).filter((w): w is string => typeof w === "string" && !!w.trim()).map((w) => w.trim().slice(0, 200)),
  };
}

/** Where the hub is, once the link is on: for a question outside the beat. */
let linkTo: { hubUrl: string; secret: string } | null = null;
let runBeat: ((full: boolean) => Promise<void>) | null = null;

/**
 * Starts the hub beat: every `everyMs` ask for waiting orders, and once a minute (or when orders came) send items
 * and how the hub orders stand. A slow hub never stacks beats on top of each other.
 */
export function startHubSync(hub: HubOrderService, hubUrl: string, secret: string, everyMs: number): void {
  link.on = true;
  linkTo = { hubUrl, secret };
  const fullEvery = Math.max(1, Math.round(60_000 / everyMs));
  let n = 0;
  let running: Promise<void> | null = null;
  runBeat = (full) => {
    if (running) return running;
    running = syncWithHub(hub, hubUrl, secret, fetch, { full })
      .catch((e: Error) => console.warn(`[sam-store] hub sync: ${e.message}`))
      .finally(() => { running = null; });
    return running;
  };
  const beat = () => void runBeat?.(n++ % fullEvery === 0);
  setTimeout(beat, 5_000).unref?.();
  setInterval(beat, everyMs).unref?.();
}

/**
 * Something the hub copies just changed here (a selling price, stock, an order's step): send it in a few seconds
 * instead of waiting for the minute. Many changes in a row make one send.
 */
let nudge: ReturnType<typeof setTimeout> | null = null;
export function hubNudge(delayMs = 3_000): void {
  if (!runBeat || nudge) return;
  nudge = setTimeout(() => {
    nudge = null;
    void runBeat?.(true);
  }, delayMs);
  nudge.unref?.();
}

/** "Check now" on the Orders screen: one full beat right away (or the one already running). False when off. */
export async function hubSyncNow(): Promise<boolean> {
  if (!runBeat) return false;
  await runBeat(true);
  return true;
}
