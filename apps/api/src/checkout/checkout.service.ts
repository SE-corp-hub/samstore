// Checkout orchestration — the slice's core transaction path.
// Pure of HTTP; depends only on repository interfaces + domain functions.
// Invariants enforced here (per AGENTS.md):
//   • server-side validation only  • re-price before order creation
//   • no orders on empty cart      • canonical idempotency key → no duplicates
//   • claim token signed, single-use

import { orderPrefixAt } from "../domain/store-identity.js";
import type { CheckoutRequest, CheckoutResponse, ApiError } from "@sam-store/contracts";
import { validateCheckoutInput } from "../domain/checkout-validation.js";
import { revalidateCartLines, CartRevalidationError } from "../domain/cart.js";
import { computeOrderTotals, InvalidPriceInputError } from "../domain/pricing.js";
import { taxColumnsFor } from "../domain/tax-store.js";
import { normalizeIdempotencyKey, InvalidIdempotencyKeyError } from "../domain/idempotency.js";
import { formatOrderNumber } from "../domain/order-number.js";
import { InsufficientStockError } from "../domain/movements.js";
import { statutoryName, statutoryOff, validateStatutoryClaim, normalizeStatutoryId } from "../domain/statutory-discount.js";
import { statutoryUsed } from "../domain/statutory-week.js";
import { signClaimToken } from "../domain/claim-token.js";
import { fitDiscountParts, type DiscountPart } from "../domain/order-discounts.js";
import type {
  CartRepository,
  CatalogRepository,
  OrderRepository,
  OrderSequenceRepository,
  StoreRepository,
  OrderRecord,
} from "../persistence/repositories.js";
import { randomId } from "../persistence/repositories.js";
import { prisma } from "../persistence/prisma-repositories.js"; // P3b: DPA consent audit record (best-effort)
import { resolveDeliveryZone } from "../delivery/zones.js"; // P5a

export type CheckoutResult = { ok: true; value: CheckoutResponse } | { ok: false; error: ApiError };

/** Order/customer facts the voucher engine needs (the gateway adds first-order + per-customer counts). */
export interface VoucherValidationContext {
  subtotalMinor: number;
  orderTotalMinor: number;
  deliveryFeeMinor: number;
  storeCustomerId: string | null;
  productIds: string[];
}

/** Optional voucher integration (injected; null in tests that don't need it). P3a: v2 rules. */
export interface VoucherGateway {
  validate(storeId: string, code: string, ctx: VoucherValidationContext): Promise<
    { ok: true; discountMinor: number; voucherId: string; stackable: boolean } | { ok: false; message: string }
  >;
  redeem(orderId: string, storeId: string, voucherId: string, storeCustomerId: string | null): Promise<void>;
}

/** Optional loyalty integration. */
export interface LoyaltyGateway {
  ensureProfile(storeId: string, customerId: string): Promise<{ storeCustomerId: string }>;
  redeem(storeId: string, customerId: string, points: number, orderTotalMinor: number): Promise<
    { ok: true; discountMinor: number; storeCustomerId: string } | { ok: false; message: string }
  >;
  recordRedemption(orderId: string, storeId: string, customerId: string, storeCustomerId: string, points: number): Promise<void>;
}

/** Optional credit (utang) integration — approved customers pay on credit up to limit. */
export interface CreditGateway {
  check(storeId: string, storeCustomerId: string, amountMinor: number): Promise<
    { ok: true } | { ok: false; message: string }
  >;
  record(orderId: string, storeId: string, storeCustomerId: string, amountMinor: number): Promise<void>;
}

/** P1: PH address hierarchy — validate a full selection and snapshot its names. */
export interface AddressGateway {
  resolve(
    regionCode: string,
    provinceCode: string,
    cityCode: string,
    barangayCode: string,
  ): Promise<
    | { ok: true; names: { regionName: string; provinceName: string; cityName: string; barangayName: string } }
    | { ok: false; message: string }
  >;
}

/**
 * What a trusted caller (the hub door, behind its shared secret) may set that a shopper never can:
 * where the order was taken, a discount already agreed with the customer, and the delivery fee.
 */
export interface TrustedOrderExtras {
  source: string;
  sourceChannel?: string | null;
  sourcePage?: string | null;
  externalRef?: string | null;
  discountMinor?: number;
  /** What that discount is made of, by name. Left out: it is kept as a plain "Discount". */
  discounts?: DiscountPart[];
  /** Items given free with the order (₱0): each is its own line, and comes off the stock with the rest. */
  gifts?: { productId: string; productName: string; sku: string; quantity: number; note: string; kilo: boolean }[];
  deliveryFeeMinor?: number;
  /** The location that sells it: its stock is held first (the hub link names it, e.g. S2). */
  sellingLocationId?: string | null;
  /** Price each by product id, already settled by the caller (the selling location's price, or the price the
   *  customer was told on the Page). A product not listed keeps the store's price. */
  unitPrices?: Record<string, number>;
  /** The customer said on the Page they pay by GCash: the order is marked GCash and waits in Payment review
   *  until staff confirm the money came in. */
  gcash?: boolean;
}

/** DI token — explicit, so dependency resolution doesn't rely on emitDecoratorMetadata. */
export const CHECKOUT_SERVICE = Symbol("CHECKOUT_SERVICE");

export class CheckoutService {
  constructor(
    private readonly stores: StoreRepository,
    private readonly catalog: CatalogRepository,
    private readonly carts: CartRepository,
    private readonly orders: OrderRepository,
    private readonly sequences: OrderSequenceRepository,
    private readonly claimSecret: string,
    private readonly onOrderPlaced?: (order: OrderRecord) => Promise<void>,
    private readonly voucher?: VoucherGateway,
    private readonly loyalty?: LoyaltyGateway,
    private readonly resolveCustomer?: (customerToken: string) => Promise<string | null>,
    private readonly credit?: CreditGateway,
    private readonly address?: AddressGateway,
  ) {}

  async checkout(request: CheckoutRequest, trusted?: TrustedOrderExtras): Promise<CheckoutResult> {
    // 1. Server-side validation (never trust the client)
    const validation = validateCheckoutInput(request);
    if (!validation.ok) {
      return { ok: false, error: { type: "validation", errors: validation.errors } };
    }

    // 1b. P3b DPA consent gate: an order cannot be placed without the privacy consent.
    if (request.consentGranted !== true) {
      return {
        ok: false,
        error: { type: "validation", errors: ["Privacy consent is required to place an order"] },
      };
    }

    // 2. Canonical idempotency key — checked BEFORE cart/order state so a retry
    //    after a successful checkout returns the SAME order instead of an error.
    let canonicalKey: string;
    try {
      canonicalKey = normalizeIdempotencyKey(request.idempotencyKey);
    } catch (e) {
      if (e instanceof InvalidIdempotencyKeyError) {
        return { ok: false, error: { type: "validation", errors: [e.message] } };
      }
      throw e;
    }
    const existing = await this.orders.findByIdempotencyKey(canonicalKey);
    if (existing) {
      // Idempotent retry must be bound to the same cart, or the claim token would leak
      // to whoever reuses a key. Mismatch → hard conflict, never a response.
      if (existing.cartToken !== request.cartToken) {
        return {
          ok: false,
          error: { type: "conflict", message: "idempotencyKey was already used for a different cart" },
        };
      }
      return { ok: true, value: this.toResponse(existing) };
    }

    // 3. Load the guest cart
    const cart = await this.carts.findByToken(request.cartToken);
    if (!cart) {
      return { ok: false, error: { type: "not_found", message: "Cart not found" } };
    }
    if (cart.status !== "OPEN") {
      return { ok: false, error: { type: "conflict", message: "Cart is no longer open" } };
    }

    // 4. Store must accept guest orders right now
    const store = await this.stores.findById(cart.storeId);
    if (!store) {
      return { ok: false, error: { type: "not_found", message: "Store not found" } };
    }
    if (store.status !== "ACTIVE") {
      return { ok: false, error: { type: "conflict", message: "This store is not accepting orders right now" } };
    }
    // The hub's orders come from the store's own Facebook Pages, not the public shop link: switching the shop link
    // off must not turn them away. Pausing all ordering still does.
    if (store.orderingPaused || (!store.guestOrderingEnabled && !trusted)) {
      return {
        ok: false,
        error: {
          type: "conflict",
          message: store.closedStoreMessage ?? "Store is not accepting orders right now",
        },
      };
    }

    // 4b. Optional customer account: resolve token → customer, ensure per-store profile.
    let customerId: string | null = null;
    let storeCustomerId: string | null = null;
    if (request.customerToken) {
      if (!this.resolveCustomer) {
        return { ok: false, error: { type: "unauthorized", message: "Customer accounts are unavailable" } };
      }
      customerId = await this.resolveCustomer(request.customerToken);
      if (!customerId) {
        return { ok: false, error: { type: "unauthorized", message: "Invalid customer token" } };
      }
      if (!this.loyalty) {
        return { ok: false, error: { type: "conflict", message: "Loyalty is unavailable" } };
      }
      const profile = await this.loyalty.ensureProfile(store.id, customerId);
      storeCustomerId = profile.storeCustomerId;
    }

    // 5. Re-price against live catalog (inventory + price changes)
    const freshProducts = await this.catalog.getProductsByIds(
      cart.storeId,
      cart.lines.map((l) => l.productId),
    );
    // P2a: variant pricing + survival — a line prices from its variant's current price.
    const variantIds = cart.lines.map((l) => l.variantId).filter((v): v is string => !!v);
    const freshVariants = await this.catalog.getVariantsByIds(cart.storeId, variantIds);
    const freshVariantsMap = new Map(freshVariants.map((v) => [v.id, { id: v.id, productId: v.productId, priceMinor: v.priceMinor, isActive: v.isActive }]));
    // P3c: live add-on groups — each line's add-ons are re-priced from the CURRENT
    // option prices; options that vanished/were deactivated are dropped (never a stale total).
    const freshAddonGroups = (await Promise.all(
      cart.lines.map((l) => this.catalog.getProductAddons(cart.storeId, l.productId)),
    )).flat();
    const freshAddonsMap = new Map<string, { addonId: string; name: string; priceMinor: number }>();
    for (const group of freshAddonGroups) {
      for (const option of group.options) {
        if (option.isActive) {
          freshAddonsMap.set(option.id, { addonId: group.id, name: option.name, priceMinor: option.priceMinor });
        }
      }
    }
    let revalidated;
    try {
      revalidated = revalidateCartLines(
        cart.lines,
        new Map(
          freshProducts.map((p) => [p.id, { id: p.id, priceMinor: trusted?.unitPrices?.[p.id] ?? p.priceMinor, isActive: p.isActive }]),
        ),
        freshVariantsMap,
        freshAddonsMap,
      );
    } catch (e) {
      if (e instanceof CartRevalidationError) {
        return { ok: false, error: { type: "validation", errors: ["Cart is empty"] } };
      }
      throw e;
    }

    if (revalidated.lines.length === 0) {
      return { ok: false, error: { type: "conflict", message: "All cart items are unavailable" } };
    }
    if (revalidated.priceChanges.length > 0) {
      // Prices were updated; totals below are computed on the NEW prices. The storefront
      // surfaces revalidated.priceChanges to the customer (AGENTS.md: explain changes).
    }

    // 5b. Delivery type (U5): pickup = no fee + no address required.
    const deliveryType = request.deliveryType ?? "delivery";

    // 5c. P1 PH address: all-or-nothing codes, chain-validated, NAMES snapshotted.
    //     Adding ONLY the street line (no codes) keeps the legacy free-text path.
    const phCodes: Array<keyof CheckoutRequest> = ["regionCode", "provinceCode", "cityCode", "barangayCode"];
    const presentCodes = phCodes.filter((c) => {
      const v = request[c];
      return typeof v === "string" && v.trim().length > 0;
    });
    let phAddress: { regionName: string; provinceName: string; cityName: string; barangayName: string } | null =
      null;
    if (presentCodes.length > 0) {
      if (deliveryType !== "delivery") {
        return { ok: false, error: { type: "validation", errors: ["Address codes are only accepted for delivery orders"] } };
      }
      if (presentCodes.length !== 4) {
        return {
          ok: false,
          error: {
            type: "validation",
            errors: ["Complete the full address (region, province, city/municipality, barangay)"],
          },
        };
      }
      if (!this.address) {
        return { ok: false, error: { type: "validation", errors: ["PH address lookup is unavailable right now"] } };
      }
      const resolved = await this.address.resolve(
        request.regionCode!.trim(),
        request.provinceCode!.trim(),
        request.cityCode!.trim(),
        request.barangayCode!.trim(),
      );
      if (!resolved.ok) {
        return { ok: false, error: { type: "validation", errors: [resolved.message] } };
      }
      phAddress = resolved.names;
    }

    // 5d. P5a delivery zones: when the store prices by zone, the fee + ETA come from
    //     the matched zone; an unmatched delivery address is OUT OF COVERAGE.
    let deliveryFee = deliveryType === "pickup" ? 0 : store.deliveryFeeMinor;
    let deliveryZoneName: string | null = null;
    let etaMinutes: number | null = null;
    // A trusted caller (the hub) already agreed the fee with the customer: no zone lookup.
    if (trusted?.deliveryFeeMinor !== undefined && deliveryType === "delivery") deliveryFee = trusted.deliveryFeeMinor;
    else if (deliveryType === "delivery") {
      const zones = await prisma.deliveryZone.findMany({
        where: { storeId: store.id, isActive: true },
        orderBy: { sortOrder: "asc" },
      });
      if (zones.length > 0) {
        const resolved = resolveDeliveryZone(
          zones,
          typeof request.cityCode === "string" ? request.cityCode.trim() : null,
          typeof request.barangayCode === "string" ? request.barangayCode.trim() : null,
        );
        if (!resolved.resolved) {
          return {
            ok: false,
            error: { type: "conflict", message: "This delivery address is outside our coverage area" },
          };
        }
        deliveryFee = resolved.zone.feeMinor;
        deliveryZoneName = resolved.zone.name;
        etaMinutes = resolved.zone.etaMinutes;
      }
    }

    // 6. Server-authoritative totals
    let totals;
    try {
      totals = computeOrderTotals({
        lines: revalidated.lines,
        deliveryFeeMinor: deliveryFee,
      });
    } catch (e) {
      if (e instanceof InvalidPriceInputError) {
        return { ok: false, error: { type: "conflict", message: e.message } };
      }
      throw e;
    }

    // The minimum is for the shop link; the hub's Page already agreed the order with the customer.
    if (!trusted && store.minOrderAmountMinor > 0 && totals.totalMinor < store.minOrderAmountMinor) {
      return {
        ok: false,
        error: { type: "conflict", message: "Total is below the store's minimum order amount" },
      };
    }

    // 6b. Voucher (optional, P3a v2): validate against the order context, then apply.
    let discountMinor = 0;
    const parts: DiscountPart[] = [];
    let voucherId: string | null = null;
    let voucherStackable = true;
    if (request.voucherCode && this.voucher) {
      const voucherResult = await this.voucher.validate(store.id, request.voucherCode, {
        subtotalMinor: totals.subtotalMinor,
        orderTotalMinor: totals.totalMinor,
        deliveryFeeMinor: totals.deliveryFeeMinor,
        storeCustomerId,
        productIds: revalidated.lines.map((l) => l.productId).filter((x): x is string => !!x),
      });
      if (!voucherResult.ok) {
        return { ok: false, error: { type: "conflict", message: voucherResult.message } };
      }
      discountMinor = Math.min(voucherResult.discountMinor, totals.totalMinor);
      parts.push({ kind: "voucher", name: `Voucher ${request.voucherCode.toUpperCase()}`, amountMinor: discountMinor });
      voucherId = voucherResult.voucherId;
      voucherStackable = voucherResult.stackable;
    }

    // 6c. Loyalty redemption (optional): points → discount. A NON-stackable voucher
    //     cannot be combined with points (P3a stackability rule).
    let loyaltyPoints = 0;
    if (request.loyaltyPoints && customerId && this.loyalty) {
      if (voucherId && !voucherStackable) {
        return {
          ok: false,
          error: { type: "conflict", message: "This voucher cannot be combined with loyalty points" },
        };
      }
      const remaining = totals.totalMinor - discountMinor;
      const redeemResult = await this.loyalty.redeem(store.id, customerId, request.loyaltyPoints, remaining);
      if (!redeemResult.ok) {
        return { ok: false, error: { type: "conflict", message: redeemResult.message } };
      }
      loyaltyPoints = request.loyaltyPoints;
      discountMinor += redeemResult.discountMinor;
      parts.push({ kind: "points", name: "Loyalty points", amountMinor: redeemResult.discountMinor });
    }

    // 6c-2. Senior citizen / PWD discount: 5% of the SUBTOTAL (delivery fee excluded), at most ₱125 a week, and never
    // on top of a voucher: the bigger one counts (domain/statutory-discount.ts). Points are the customer's own.
    let statutory: { type: "senior" | "pwd"; id: string; name: string } | null = null;
    if (request.statutoryType) {
      if (!store.seniorPwdDiscountEnabled) {
        return {
          ok: false,
          error: { type: "conflict", message: "This store does not accept statutory discounts" },
        };
      }
      const statutoryErrors = validateStatutoryClaim({
        statutoryType: request.statutoryType,
        statutoryId: request.statutoryId,
        statutoryName: request.statutoryName,
      });
      if (statutoryErrors.length > 0) {
        return { ok: false, error: { type: "validation", errors: statutoryErrors } };
      }
      const voucherMinor = parts.filter((p) => p.kind === "voucher").reduce((sum, p) => sum + p.amountMinor, 0);
      const all = { totalMinor: totals.subtotalMinor, unitMinor: 0, regularUnitMinor: 0, units: 1, loose: false }; // this shop sells at the regular price
      const claim = statutoryOff([all], await statutoryUsed(prisma, store.id, request.statutoryId!), voucherMinor);
      const applied = Math.min(claim, Math.max(0, totals.subtotalMinor - discountMinor));
      discountMinor += applied;
      if (applied > 0) parts.push({ kind: request.statutoryType, name: statutoryName(request.statutoryType), amountMinor: applied });
      statutory = {
        type: request.statutoryType,
        id: normalizeStatutoryId(request.statutoryId!),
        name: request.statutoryName!.trim(),
      };
    }
    // 6c2. A trusted caller's agreed discount comes off last, never below zero.
    if (trusted?.discountMinor) {
      const applied = Math.min(trusted.discountMinor, totals.totalMinor - discountMinor);
      discountMinor += applied;
      parts.push(...fitDiscountParts(trusted.discounts ?? [], applied));
    }
    const finalTotal = totals.totalMinor - discountMinor;

    // 6d. Payment method: credit requires an approved customer within limit.
    const paymentMethod = request.paymentMethod ?? "cod";
    if (paymentMethod === "credit") {
      if (!storeCustomerId) {
        return { ok: false, error: { type: "validation", errors: ["Credit checkout requires a customer account"] } };
      }
      if (!this.credit) {
        return { ok: false, error: { type: "conflict", message: "Credit is unavailable" } };
      }
      const creditCheck = await this.credit.check(store.id, storeCustomerId, finalTotal);
      if (!creditCheck.ok) {
        return { ok: false, error: { type: "conflict", message: creditCheck.message } };
      }
    }

    // 7. Order number from store-scoped sequence
    const seq = await this.sequences.nextOrderSequence(store.id);
    const orderNumber = formatOrderNumber(store.slug, seq, { prefix: await orderPrefixAt(prisma, store.id, trusted?.sellingLocationId, store.orderNumberPrefix) });

    // 8. Immutable line items (names/SKUs snapshot at purchase time)
    const items: OrderRecord["items"] = revalidated.lines.map((line) => {
      const product = freshProducts.find((p) => p.id === line.productId);
      const variant = line.variantId ? freshVariants.find((v) => v.id === line.variantId) : null;
      const unit = line.unitPriceMinor;
      const addonsTotal = line.addonsTotalMinor ?? 0;
      return {
        productId: product?.id ?? null,
        productName: product?.name ?? "Unknown product",
        sku: variant?.sku ?? product?.sku ?? "UNKNOWN",
        // P2a: variant + add-ons frozen with the sale
        variantId: line.variantId ?? null,
        variantName: variant?.name ?? null,
        addons: line.addons ?? [],
        unitPriceMinor: unit,
        quantity: line.quantity,
        lineTotalMinor: (unit + addonsTotal) * line.quantity,
      };
    });
    for (const g of trusted?.gifts ?? []) {
      items.push({
        productId: g.productId, productName: g.productName, sku: g.sku, variantId: null, variantName: null, addons: [],
        unitPriceMinor: 0, quantity: g.quantity, lineTotalMinor: 0, giftNote: g.note,
        ...(g.kilo ? { soldBy: "KILO", grams: g.quantity } : {}),
      });
    }

    // 9. Persist order with immutable snapshot + claim token (persisted so an
    //    idempotent retry after a lost response can return the SAME token).
    const id = randomId();
    const claimToken = signClaimToken(id, this.claimSecret);
    const order: OrderRecord = {
      id,
      orderNumber,
      storeId: store.id,
      status: "RECEIVED",
      ...(trusted
        ? {
            source: trusted.source,
            sourceChannel: trusted.sourceChannel ?? null,
            sourcePage: trusted.sourcePage ?? null,
            externalRef: trusted.externalRef ?? null,
            sellingLocationId: trusted.sellingLocationId ?? null,
          }
        : {}),
      currencyCode: store.currencyCode,
      deliveryType,
      subtotalMinor: totals.subtotalMinor,
      deliveryFeeMinor: totals.deliveryFeeMinor,
      discountMinor: discountMinor, // voucher discount (0 when none)
      discountParts: fitDiscountParts(parts, discountMinor),
      totalMinor: finalTotal,
      // M4: VAT frozen with the sale — the discount already came off the VATable base, and the
      // delivery fee is excluded from it (decision 2).
      ...(await taxColumnsFor(
        store.id,
        revalidated.lines.map((l: any) => ({ productId: l.productId ?? null, lineTotalMinor: (l.unitPriceMinor + (l.addonsTotalMinor ?? 0)) * l.quantity })),
        { discountMinor, deliveryFeeMinor: totals.deliveryFeeMinor, settingsOverride: store },
      )),
      snapshot: {
        lines: revalidated.lines,
        items,
        priceChanges: revalidated.priceChanges,
        ...(deliveryZoneName ? { deliveryZone: { name: deliveryZoneName, etaMinutes } } : {}),
        ...(revalidated.addonPriceChanges.length > 0 ? { addonPriceChanges: revalidated.addonPriceChanges } : {}),
        ...(revalidated.removedAddonOptionIds.length > 0 ? { removedAddonOptionIds: revalidated.removedAddonOptionIds } : {}),
        store: { slug: store.slug, name: store.name },
        paymentMethod: trusted?.gcash ? "gcash" : paymentMethod,
        deliveryType,
        ...(phAddress ? { phAddress } : {}),
        ...(statutory ? { statutory: { type: statutory.type, id: statutory.id, name: statutory.name } } : {}),
        ...(request.voucherCode ? { voucherCode: request.voucherCode.toUpperCase(), discountMinor } : {}),
        ...(loyaltyPoints > 0 ? { loyaltyPointsRedeemed: loyaltyPoints } : {}),
      },
      paymentMethod: trusted?.gcash ? "gcash" : paymentMethod,
      // RECEIVED = "said paid, to be checked": it shows in Payment review until staff confirm it.
      paymentStatus: trusted?.gcash ? "RECEIVED" : "PENDING",
      idempotencyKey: canonicalKey,
      cartToken: cart.token,
      customerName: request.customerName.trim(),
      customerPhone: request.customerPhone.trim(),
      deliveryAddressLine1: request.deliveryAddressLine1?.trim() ?? "",
      deliveryAddressLine2: request.deliveryAddressLine2?.trim() ?? null,
      landmark: request.landmark?.trim() ?? null,
      deliverySchedule: request.deliverySchedule?.trim() ?? null,
      // P1: PH address codes + frozen name snapshot (null when legacy free-text only).
      deliveryRegionCode: phAddress ? request.regionCode!.trim() : null,
      deliveryProvinceCode: phAddress ? request.provinceCode!.trim() : null,
      deliveryCityCode: phAddress ? request.cityCode!.trim() : null,
      deliveryBarangayCode: phAddress ? request.barangayCode!.trim() : null,
      deliveryRegionName: phAddress?.regionName ?? null,
      deliveryProvinceName: phAddress?.provinceName ?? null,
      deliveryCityName: phAddress?.cityName ?? null,
      deliveryBarangayName: phAddress?.barangayName ?? null,
      deliveryZoneName,
      etaMinutes,
      statutoryType: statutory?.type ?? null,
      statutoryId: statutory?.id ?? null,
      statutoryName: statutory?.name ?? null,
      notes: request.notes?.trim() ?? null,
      claimToken,
      items,
      storeCustomerId,
      createdAt: new Date(),
    };
    let created: OrderRecord;
    if (this.orders.createAtomic) {
      // Module 5: order + stock reserve + cart conversion + voucher/loyalty/credit
      // writes all commit in ONE database transaction — no partial outcomes.
      try {
        created = await this.orders.createAtomic(order, {
          cart: { token: cart.token, storeId: cart.storeId },
          stockReservations: items.map((i) => ({ productId: i.productId ?? "", variantId: i.variantId ?? null, quantity: i.quantity })),
          ...(trusted?.sellingLocationId ? { preferWarehouseId: trusted.sellingLocationId } : {}),
          ...(voucherId ? { voucherRedemption: { voucherId, storeCustomerId } } : {}),
          ...(loyaltyPoints > 0 && customerId && storeCustomerId
            ? { loyalty: { customerId, storeCustomerId, points: loyaltyPoints } }
            : {}),
          ...(paymentMethod === "credit" && storeCustomerId
            ? { credit: { storeCustomerId, amountMinor: finalTotal } }
            : {}),
        });
      } catch (e) {
        // P2002 = unique violation on idempotencyKey from a CONCURRENT same-key
        // request. The other request already committed — return its order.
        if ((e as { code?: string }).code === "P2002") {
          const existing = await this.orders.findByIdempotencyKey(canonicalKey);
          if (existing && existing.cartToken === request.cartToken) {
            return { ok: true, value: this.toResponse(existing) };
          }
        }
        // M6: the atomic tx throws these when a row-lock re-check fails under
        // concurrency — surface as a clean conflict, never a 500.
        const msg = e instanceof Error ? e.message : "";
        if (msg.includes("Voucher redemption limit") || msg.includes("Insufficient loyalty") || msg.includes("Credit limit") || msg.includes("Credit customer not found")) {
          return { ok: false, error: { type: "conflict", message: msg } };
        }
        // Module 4 fix: the guarded reservation write rejected because availability
        // (onHand - reserved) dropped below the requested quantity mid-flight.
        // This is the "two buyers, one last unit" loser path — a clean conflict.
        if (e instanceof InsufficientStockError) {
          const line = items.find((i) => i.productId === e.productId);
          const label = line?.productName ?? "An item";
          return {
            ok: false,
            error: {
              type: "conflict",
              message: `${label} just went out of stock — please review your cart and try again.`,
            },
          };
        }
        throw e;
      }
    } else {
      // Legacy path (kept for repositories without the atomic primitive).
      created = await this.orders.create(order);
      await this.carts.save({ ...cart, status: "CONVERTED" });
      if (voucherId) {
        await this.voucher!.redeem(created.id, store.id, voucherId, storeCustomerId);
      }
      if (loyaltyPoints > 0 && customerId && storeCustomerId && this.loyalty) {
        await this.loyalty.recordRedemption(created.id, store.id, customerId, storeCustomerId, loyaltyPoints);
      }
      if (paymentMethod === "credit" && storeCustomerId && this.credit) {
        await this.credit.record(created.id, store.id, storeCustomerId, finalTotal);
      }
    }

    // 10. Notification outbox: the event row is written INSIDE createAtomic's
    //     transaction (see PrismaOrderRepository.createAtomic step 6), so a
    //     committed order always has its event and there is no post-commit
    //     enqueue that could be lost. Nothing to do here.
    if (this.onOrderPlaced) {
      await this.onOrderPlaced(created);
    }

    // 10b. P3b DPA consent — record an auditable ConsentRecord for customer accounts
    //     (guests have no identity; the checkbox gate still applies).
    if (customerId) {
      try {
        await prisma.consentRecord.create({
          data: {
            customerId,
            scope: "dpv1",
            channel: "web",
            granted: true,
            version: "2026.09",
            recordedBy: customerId,
          },
        });
      } catch { /* best-effort audit trail — never fail a committed order */ }
    }

    return {
      ok: true,
      value: {
        orderId: created.id,
        orderNumber: created.orderNumber,
        status: "RECEIVED",
        totalMinor: created.totalMinor,
        currencyCode: created.currencyCode,
        claimToken: created.claimToken!,
      },
    };
  }

  private toResponse(order: OrderRecord): CheckoutResponse {
    return {
      orderId: order.id,
      orderNumber: order.orderNumber,
      status: order.status as CheckoutResponse["status"],
      totalMinor: order.totalMinor,
      currencyCode: order.currencyCode,
      claimToken: order.claimToken ?? "",
    };
  }
}