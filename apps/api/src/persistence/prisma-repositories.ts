// Prisma-backed implementations of the repository interfaces.
// Swap target for the in-memory repos once DATABASE_URL is live. Callers depend
// only on the interfaces, so no service changes are required.

import { mainLocationId } from "../domain/main-store.js";
import { PrismaClient, type Prisma } from "@prisma/client";
import type {
  StoreRecord,
  ProductRecord,
  ProductVariantRecord,
  AddonRecord,
  CartRecord,
  OrderRecord,
  StoreRepository,
  CatalogRepository,
  CartRepository,
  OrderRepository,
  OrderSequenceRepository,
  AtomicCheckoutEffects,
} from "./repositories.js";
import { OrderStatus, PaymentStatus } from "@prisma/client";
import { InsufficientStockError, holdAcrossLevels, untrackedIds } from "../domain/movements.js";
import { shelvesFor } from "../domain/sources.js";
import { UNLIMITED_STOCK, isTracked } from "../domain/stock-tracking.js";

// Module 4/5 hardening: the managed Postgres pooler can take several seconds to
// hand out a connection (cold start), while Prisma's interactive-transaction
// defaults are 5s timeout / 2s max wait — a cold first request then dies with
// P2028 ("Transaction already closed"). Raise both globally so every interactive
// transaction in the codebase inherits a budget that fits remote latency.
// connection_limit: 10 by default (DB_CONNECTION_LIMIT overrides it). It was 4 for the old
// Supabase session pooler (15-client cap; the documented EMAXCONNSESSION flakes). The Neon
// direct connection allows about 100, and with the database ~0.18 s away from the API every
// query holds its connection that long: with 4, a screen that asks 6 things at once (the
// counter list) waited for a second wave, and two screens opening together queued.
// Set DB_CONNECTION_LIMIT=4 again if the database is ever behind a small pooler.
// connect_timeout: the pooler intermittently refuses or delays a fresh connection
// (measured 11s, occasionally P1001 "can't reach database server"), which is well
// past Prisma's 10s default and surfaces as a 500 on a request that would have
// succeeded. 20s turns those into successful connections.
// pool_timeout: how long a query waits for a free connection before failing.
// Prisma's default is 10s, which this pooler regularly exceeds while Supabase's own
// components (Supavisor, PostgREST, pg_cron, pg_net, postgres_exporter) hold most of
// the 15-session cap — producing spurious "Timed out fetching a new connection".
// Both are engine URL parameters (seconds), not client options, in Prisma 6.
// NOTE: pgbouncer=true was tried here (operator decision 2026-10-13) and REVERTED — see
// PERF.md. This URL is the *session*-mode pooler (port 5432), where prepared statements are
// supported; disabling them cost 6-16x on every endpoint.
const DATABASE_URL = process.env.DATABASE_URL ?? "";
const CONNECTION_LIMIT = Number(process.env.DB_CONNECTION_LIMIT) || 10;
const pooledUrl = `${DATABASE_URL}${DATABASE_URL.includes("?") ? "&" : "?"}connection_limit=${CONNECTION_LIMIT}&connect_timeout=20&pool_timeout=30`;

export const prisma = new PrismaClient({
  transactionOptions: { timeout: 30_000, maxWait: 15_000 },
  datasources: { db: { url: pooledUrl } },
});

export const ORDER_SEQUENCE_KIND = "ORDER_SEQ";
export const CLAIM_TOKEN_TTL_DAYS = 30;

type StoreWithSettings = NonNullable<Awaited<ReturnType<PrismaClient["store"]["findUnique"]>>> & {
  settings: {
    allowGuestOrders: boolean;
    orderingPaused: boolean;
    closedStoreMessage: string | null;
    deliveryFeeMinor: number;
    deliveryEnabled: boolean;
    pickupEnabled: boolean;
    minOrderAmountMinor: number;
    // M4: VAT configuration travels with the store record so checkout never needs a second read.
    vatEnabled: boolean;
    vatRateBp: number;
    pricesIncludeVat: boolean;
    seniorPwdDiscountEnabled: boolean;
    orderNumberPrefix: string | null;
  } | null;
};

export class PrismaStoreRepository implements StoreRepository {
  private static toRecord(s: StoreWithSettings | null): StoreRecord | null {
    if (!s) return null;
    const settings = s.settings;
    return {
      id: s.id,
      slug: s.slug,
      name: s.name,
      description: s.description,
      currencyCode: s.currencyCode,
      timezone: s.timezone,
      status: s.status,
      guestOrderingEnabled: settings?.allowGuestOrders ?? true,
      orderingPaused: settings?.orderingPaused ?? false,
      closedStoreMessage: settings?.closedStoreMessage ?? null,
      deliveryFeeMinor: settings?.deliveryFeeMinor ?? 0,
      deliveryEnabled: settings?.deliveryEnabled ?? true,
      pickupEnabled: settings?.pickupEnabled ?? false,
      minOrderAmountMinor: settings?.minOrderAmountMinor ?? 0,
      vatEnabled: settings?.vatEnabled ?? true,
      vatRateBp: settings?.vatRateBp ?? 1200,
      pricesIncludeVat: settings?.pricesIncludeVat ?? true,
      seniorPwdDiscountEnabled: settings?.seniorPwdDiscountEnabled ?? false,
      orderNumberPrefix: settings?.orderNumberPrefix ?? null,
      accentColor: s.accentColor,
      bannerText: s.bannerText,
      logoUrl: s.logoUrl,
    };
  }

  async findBySlug(slug: string): Promise<StoreRecord | null> {
    const s = await prisma.store.findUnique({
      where: { slug },
      include: { settings: true },
    });
    return PrismaStoreRepository.toRecord(s);
  }

  async findById(id: string): Promise<StoreRecord | null> {
    const s = await prisma.store.findUnique({
      where: { id },
      include: { settings: true },
    });
    return PrismaStoreRepository.toRecord(s);
  }
}

export class PrismaCatalogRepository implements CatalogRepository {
  private static toRecord(
    p: Awaited<ReturnType<PrismaClient["product"]["findFirst"]>> & {
      category: { name: string } | null;
      images: { url: string; sortOrder: number }[];
      stockLevels: { quantityOnHand: number; quantityReserved: number }[];
    },
  ): ProductRecord {
    // Track stock off: an unlimited shelf, so every "enough stock?" check passes and nothing is reserved.
    const tracked = isTracked(p);
    const onHand = tracked ? p.stockLevels.reduce((s, l) => s + l.quantityOnHand, 0) : UNLIMITED_STOCK;
    const reserved = tracked ? p.stockLevels.reduce((s, l) => s + l.quantityReserved, 0) : 0;
    return {
      id: p.id,
      storeId: p.storeId,
      sku: p.sku,
      name: p.name,
      description: p.description,
      priceMinor: p.priceMinor,
      isActive: p.isActive,
      categoryName: p.category?.name ?? null,
      images: p.images.map((i) => i.url),
      quantityOnHand: onHand,
      quantityReserved: reserved,
      featured: p.featured,
      tags: p.tags,
    };
  }

  async listActiveProducts(storeId: string): Promise<ProductRecord[]> {
    const rows = await prisma.product.findMany({
      where: { storeId, isActive: true },
      include: {
        category: { select: { name: true } },
        images: { orderBy: { sortOrder: "asc" }, select: { url: true, sortOrder: true } },
        stockLevels: { select: { quantityOnHand: true, quantityReserved: true } },
      },
    });
    return rows.map(PrismaCatalogRepository.toRecord);
  }

  async getProductsByIds(storeId: string, ids: string[]): Promise<ProductRecord[]> {
    const rows = await prisma.product.findMany({
      where: { storeId, id: { in: ids } },
      include: {
        category: { select: { name: true } },
        images: { orderBy: { sortOrder: "asc" }, select: { url: true, sortOrder: true } },
        stockLevels: { select: { quantityOnHand: true, quantityReserved: true } },
      },
    });
    return rows.map(PrismaCatalogRepository.toRecord);
  }

  async getProductById(id: string): Promise<ProductRecord | null> {
    const row = await prisma.product.findUnique({
      where: { id },
      include: {
        category: { select: { name: true } },
        images: { orderBy: { sortOrder: "asc" }, select: { url: true, sortOrder: true } },
        stockLevels: { select: { quantityOnHand: true, quantityReserved: true } },
      },
    });
    return row ? PrismaCatalogRepository.toRecord(row) : null;
  }

  async getVariantById(id: string): Promise<ProductVariantRecord | null> {
    const v = await prisma.productVariant.findUnique({ where: { id } });
    if (!v) return null;
    return {
      id: v.id,
      productId: v.productId,
      name: v.name,
      sku: v.sku,
      priceMinor: v.priceMinor,
      isActive: v.isActive,
      quantityOnHand: v.quantityOnHand,
      quantityReserved: v.quantityReserved,
    };
  }

  async getVariantsByIds(storeId: string, ids: string[]): Promise<ProductVariantRecord[]> {
    if (ids.length === 0) return [];
    const rows = await prisma.productVariant.findMany({
      where: { storeId, id: { in: ids } },
    });
    return rows.map((v) => ({
      id: v.id,
      productId: v.productId,
      name: v.name,
      sku: v.sku,
      priceMinor: v.priceMinor,
      isActive: v.isActive,
      quantityOnHand: v.quantityOnHand,
      quantityReserved: v.quantityReserved,
    }));
  }

  async getVariantsByProductIds(storeId: string, productIds: string[]): Promise<ProductVariantRecord[]> {
    if (productIds.length === 0) return [];
    const rows = await prisma.productVariant.findMany({
      where: { storeId, productId: { in: productIds }, isActive: true },
    });
    return rows.map((v) => ({
      id: v.id,
      productId: v.productId,
      name: v.name,
      sku: v.sku,
      priceMinor: v.priceMinor,
      isActive: v.isActive,
      quantityOnHand: v.quantityOnHand,
      quantityReserved: v.quantityReserved,
    }));
  }

  async getProductAddons(storeId: string, productId: string): Promise<AddonRecord[]> {
    const rows = await prisma.productAddon.findMany({
      where: { storeId, productId },
      orderBy: { sortOrder: "asc" },
      include: { options: { where: { isActive: true }, orderBy: { sortOrder: "asc" } } },
    });
    return rows.map((a) => ({
      id: a.id,
      name: a.name,
      required: a.required,
      options: a.options.map((o) => ({ id: o.id, name: o.name, priceMinor: o.priceMinor, isActive: o.isActive })),
    }));
  }

  async getProductRelations(storeId: string, sourceProductIds: string[], kinds: ("related" | "upsell")[]): Promise<{ sourceProductId: string; kind: "related" | "upsell"; targetProductId: string }[]> {
    if (sourceProductIds.length === 0) return [];
    const rows = await prisma.productRelation.findMany({
      where: { storeId, sourceProductId: { in: sourceProductIds }, kind: { in: kinds } },
      orderBy: [{ sourceProductId: "asc" }, { sortOrder: "asc" }],
      select: { sourceProductId: true, kind: true, targetProductId: true },
    });
    return rows.map((r) => ({ sourceProductId: r.sourceProductId, kind: r.kind as "related" | "upsell", targetProductId: r.targetProductId }));
  }
}

export class PrismaCartRepository implements CartRepository {
  async findByToken(token: string): Promise<CartRecord | null> {
    const c = await prisma.cart.findUnique({
      where: { token },
      include: { items: true },
    });
    if (!c) return null;
    return {
      id: c.id,
      storeId: c.storeId ?? "",
      token: c.token,
      status: c.status,
      expiresAt: c.expiresAt,
      lines: c.items.map((i) => ({
        lineId: i.id,
        productId: i.productId,
        variantId: i.variantId === "" ? null : i.variantId,
        addonKey: i.addonKey === "" ? null : i.addonKey,
        addons: (i.addons as unknown[] | null) ?? null,
        addonsTotalMinor: i.addonsTotalMinor,
        quantity: i.quantity,
        unitPriceMinor: i.unitPriceMinor,
      })),
    };
  }

  async create(cart: CartRecord): Promise<CartRecord> {
    await prisma.cart.create({
      data: {
        id: cart.id,
        storeId: cart.storeId || null,
        token: cart.token,
        status: cart.status,
        expiresAt: cart.expiresAt ?? null,
      },
    });
    return cart;
  }

  async addItem(cartId: string, storeId: string, productId: string, quantity: number, unitPriceMinor: number, opts?: {
    variantId?: string | null;
    addonKey?: string | null;
    addons?: unknown[] | null;
    addonsTotalMinor?: number;
  }): Promise<void> {
    // A single atomic upsert on the (cartId, productId, variantId, addonKey) unique key.
    // The previous find-then-create raced: two quick adds of the same product (double-tap,
    // two tabs) made the second create violate the constraint → P2002 → HTTP 500.
    const variantId = opts?.variantId ?? "";
    const addonKey = opts?.addonKey ?? "";
    await prisma.cartItem.upsert({
      where: { cartId_productId_variantId_addonKey: { cartId, productId, variantId, addonKey } },
      update: { quantity: { increment: quantity } },
      create: {
        cartId,
        storeId,
        productId,
        variantId,
        addonKey,
        addons: (opts?.addons as object[] | null) ?? undefined,
        addonsTotalMinor: opts?.addonsTotalMinor ?? 0,
        quantity,
        unitPriceMinor,
      },
    });
  }

  async updateItemQuantity(lineId: string, quantity: number): Promise<void> {
    await prisma.cartItem.update({ where: { id: lineId }, data: { quantity } });
  }

  async removeItem(lineId: string): Promise<void> {
    await prisma.cartItem.deleteMany({ where: { id: lineId } });
  }

  async save(cart: CartRecord): Promise<void> {
    // Replace line items + status atomically (status transition e.g. OPEN → CONVERTED).
    await prisma.$transaction(async (tx) => {
      await tx.cart.update({
        where: { id: cart.id },
        data: { status: cart.status, ...(cart.storeId ? { storeId: cart.storeId } : {}) },
      });
      await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
      if (cart.lines.length > 0) {
        await tx.cartItem.createMany({
          data: cart.lines.map((l) => ({
            cartId: cart.id,
            storeId: cart.storeId,
            productId: l.productId,
            variantId: l.variantId ?? "",
            addonKey: l.addonKey ?? "",
            addons: l.addons as object[] | undefined,
            addonsTotalMinor: l.addonsTotalMinor ?? 0,
            quantity: l.quantity,
            unitPriceMinor: l.unitPriceMinor,
          })),
        });
      }
    }, { timeout: 30_000 }); // remote managed Postgres: a cold pooler connection can exceed the 5s default
  }
}

export class PrismaOrderSequenceRepository implements OrderSequenceRepository {
  async nextOrderSequence(storeId: string, db?: unknown): Promise<number> {
    const counter = await ((db as Prisma.TransactionClient | undefined) ?? prisma).storeCounter.upsert({
      where: { storeId_kind: { storeId, kind: ORDER_SEQUENCE_KIND } },
      update: { value: { increment: 1 } },
      create: { storeId, kind: ORDER_SEQUENCE_KIND, value: 1 },
    });
    return counter.value;
  }
}

export class PrismaOrderRepository implements OrderRepository {
  private static toRecord(
    o: Awaited<ReturnType<PrismaClient["order"]["findFirst"]>> & {
      items: {
        productId: string | null;
        productName: string;
        sku: string;
        unitPriceMinor: number;
        quantity: number;
        lineTotalMinor: number;
      }[];
      claimTokens: { token: string; usedAt: Date | null }[];
    },
  ): OrderRecord {
    const liveClaim = o.claimTokens
      .filter((t) => !t.usedAt)
      .sort((a, b) => (a.token < b.token ? -1 : 1))[0];
    return {
      id: o.id,
      orderNumber: o.orderNumber,
      storeId: o.storeId,
      status: o.status,
      currencyCode: o.currencyCode,
      subtotalMinor: o.subtotalMinor,
      deliveryFeeMinor: o.deliveryFeeMinor,
      discountMinor: o.discountMinor,
      totalMinor: o.totalMinor,
      snapshot: o.snapshot,
      paymentMethod: o.paymentMethod,
      paymentStatus: o.paymentStatus,
      idempotencyKey: o.idempotencyKey ?? "",
      cartToken: o.cartToken,
      customerName: o.customerName,
      customerPhone: o.customerPhone,
      deliveryAddressLine1: o.deliveryAddressLine1,
      deliveryAddressLine2: o.deliveryAddressLine2,
      landmark: o.landmark,
      deliverySchedule: o.deliverySchedule,
      notes: o.notes,
      claimToken: liveClaim?.token ?? null,
      storeCustomerId: o.storeCustomerId ?? null,
      // P1: PH address snapshot round-trips with the order.
      deliveryRegionCode: o.deliveryRegionCode ?? null,
      deliveryProvinceCode: o.deliveryProvinceCode ?? null,
      deliveryCityCode: o.deliveryCityCode ?? null,
      deliveryBarangayCode: o.deliveryBarangayCode ?? null,
      deliveryRegionName: o.deliveryRegionName ?? null,
      deliveryProvinceName: o.deliveryProvinceName ?? null,
      deliveryCityName: o.deliveryCityName ?? null,
      deliveryBarangayName: o.deliveryBarangayName ?? null,
      deliveryZoneName: o.deliveryZoneName ?? null,
      etaMinutes: o.etaMinutes ?? null,
      statutoryType: o.statutoryType ?? null,
      statutoryId: o.statutoryId ?? null,
      statutoryName: o.statutoryName ?? null,
      items: o.items,
      createdAt: o.createdAt,
    };
  }

  async create(order: OrderRecord): Promise<OrderRecord> {
    const created = await prisma.$transaction(async (tx) => {
      const o = await tx.order.create({
        data: {
          id: order.id,
          orderNumber: order.orderNumber,
          storeId: order.storeId,
          status: order.status as OrderStatus,
          source: order.source ?? "online",
          sourceChannel: order.sourceChannel ?? null,
          sourcePage: order.sourcePage ?? null,
          externalRef: order.externalRef ?? null,
          sellingLocationId: order.sellingLocationId ?? null,
          currencyCode: order.currencyCode,
          deliveryType: order.deliveryType ?? "delivery",
          fulfillmentType: order.deliveryType === "pickup" ? "PICKUP" : "DELIVERY", // M3: explicit
          subtotalMinor: order.subtotalMinor,
          deliveryFeeMinor: order.deliveryFeeMinor,
          discountMinor: order.discountMinor,
          ...(order.discountParts?.length ? { discountParts: order.discountParts as object[] } : {}),
          totalMinor: order.totalMinor,
          // M4: the tax breakdown travels with the order into the DB (not just the domain record).
          vatableMinor: order.vatableMinor ?? 0,
          vatMinor: order.vatMinor ?? 0,
          vatExemptMinor: order.vatExemptMinor ?? 0,
          vatRateBp: order.vatRateBp ?? 0,
          snapshot: order.snapshot as object,
          paymentMethod: order.paymentMethod,
          paymentStatus: order.paymentStatus as PaymentStatus,
          idempotencyKey: order.idempotencyKey,
          cartToken: order.cartToken,
          customerName: order.customerName,
          customerPhone: order.customerPhone,
          deliveryAddressLine1: order.deliveryAddressLine1,
          deliveryAddressLine2: order.deliveryAddressLine2,
          landmark: order.landmark,
          deliverySchedule: order.deliverySchedule,
          notes: order.notes,
          // P1: PH address codes + frozen name snapshot round-trip with the order.
          deliveryRegionCode: order.deliveryRegionCode ?? undefined,
          deliveryProvinceCode: order.deliveryProvinceCode ?? undefined,
          deliveryCityCode: order.deliveryCityCode ?? undefined,
          deliveryBarangayCode: order.deliveryBarangayCode ?? undefined,
          deliveryRegionName: order.deliveryRegionName ?? undefined,
          deliveryProvinceName: order.deliveryProvinceName ?? undefined,
          deliveryCityName: order.deliveryCityName ?? undefined,
          deliveryBarangayName: order.deliveryBarangayName ?? undefined,
          deliveryZoneName: order.deliveryZoneName ?? undefined,
          etaMinutes: order.etaMinutes ?? undefined,
          statutoryType: order.statutoryType ?? undefined,
          statutoryId: order.statutoryId ?? undefined,
          statutoryName: order.statutoryName ?? undefined,
          storeCustomerId: order.storeCustomerId ?? undefined,
        },
      });

      if (order.items.length > 0) {
        await tx.orderItem.createMany({
          data: order.items.map((i) => ({
            orderId: o.id,
            storeId: order.storeId,
            productId: i.productId,
            productName: i.productName,
            sku: i.sku,
            variantId: i.variantId ?? null,
            variantName: i.variantName ?? null,
            addons: i.addons as object[] | undefined,
            unitPriceMinor: i.unitPriceMinor,
            quantity: i.quantity,
            lineTotalMinor: i.lineTotalMinor,
            soldBy: i.soldBy ?? null,
            grams: i.grams ?? null,
            giftNote: i.giftNote ?? null,
          })),
        });
      }

      await tx.orderStatusHistory.create({
        data: {
          orderId: o.id,
          storeId: order.storeId,
          toStatus: order.status as OrderStatus,
          actorType: "system",
        },
      });

      if (order.claimToken) {
        await tx.orderClaimToken.create({
          data: {
            orderId: o.id,
            storeId: order.storeId,
            token: order.claimToken,
            expiresAt: new Date(Date.now() + CLAIM_TOKEN_TTL_DAYS * 86_400_000),
          },
        });
      }

      return o;
    });

    return {
      ...order,
      id: created.id,
    };
  }

  /** Module 5 — checkout order + ALL side effects in ONE transaction (no partial outcomes). */
  async createAtomic(order: OrderRecord, effects: AtomicCheckoutEffects): Promise<OrderRecord> {
    const created = await prisma.$transaction(async (tx) => {
      const o = await tx.order.create({
        data: {
          id: order.id,
          orderNumber: order.orderNumber,
          storeId: order.storeId,
          status: order.status as OrderStatus,
          source: order.source ?? "online",
          sourceChannel: order.sourceChannel ?? null,
          sourcePage: order.sourcePage ?? null,
          externalRef: order.externalRef ?? null,
          sellingLocationId: order.sellingLocationId ?? null,
          currencyCode: order.currencyCode,
          deliveryType: order.deliveryType ?? "delivery",
          fulfillmentType: order.deliveryType === "pickup" ? "PICKUP" : "DELIVERY",
          subtotalMinor: order.subtotalMinor,
          deliveryFeeMinor: order.deliveryFeeMinor,
          discountMinor: order.discountMinor,
          ...(order.discountParts?.length ? { discountParts: order.discountParts as object[] } : {}),
          totalMinor: order.totalMinor,
          // M4: the tax breakdown travels with the order into the DB (not just the domain record).
          vatableMinor: order.vatableMinor ?? 0,
          vatMinor: order.vatMinor ?? 0,
          vatExemptMinor: order.vatExemptMinor ?? 0,
          vatRateBp: order.vatRateBp ?? 0,
          snapshot: order.snapshot as object,
          paymentMethod: order.paymentMethod,
          paymentStatus: order.paymentStatus as PaymentStatus,
          idempotencyKey: order.idempotencyKey,
          cartToken: order.cartToken,
          customerName: order.customerName,
          customerPhone: order.customerPhone,
          deliveryAddressLine1: order.deliveryAddressLine1,
          deliveryAddressLine2: order.deliveryAddressLine2,
          landmark: order.landmark,
          deliverySchedule: order.deliverySchedule,
          notes: order.notes,
          // P1: PH address codes + frozen name snapshot round-trip with the order.
          deliveryRegionCode: order.deliveryRegionCode ?? undefined,
          deliveryProvinceCode: order.deliveryProvinceCode ?? undefined,
          deliveryCityCode: order.deliveryCityCode ?? undefined,
          deliveryBarangayCode: order.deliveryBarangayCode ?? undefined,
          deliveryRegionName: order.deliveryRegionName ?? undefined,
          deliveryProvinceName: order.deliveryProvinceName ?? undefined,
          deliveryCityName: order.deliveryCityName ?? undefined,
          deliveryBarangayName: order.deliveryBarangayName ?? undefined,
          deliveryZoneName: order.deliveryZoneName ?? undefined,
          etaMinutes: order.etaMinutes ?? undefined,
          statutoryType: order.statutoryType ?? undefined,
          statutoryId: order.statutoryId ?? undefined,
          statutoryName: order.statutoryName ?? undefined,
          storeCustomerId: order.storeCustomerId ?? undefined,
        },
      });

      if (order.items.length > 0) {
        await tx.orderItem.createMany({
          data: order.items.map((i) => ({
            orderId: o.id,
            storeId: order.storeId,
            productId: i.productId,
            productName: i.productName,
            sku: i.sku,
            variantId: i.variantId ?? null,
            variantName: i.variantName ?? null,
            addons: i.addons as object[] | undefined,
            unitPriceMinor: i.unitPriceMinor,
            quantity: i.quantity,
            lineTotalMinor: i.lineTotalMinor,
            soldBy: i.soldBy ?? null,
            grams: i.grams ?? null,
            giftNote: i.giftNote ?? null,
          })),
        });
      }

      await tx.orderStatusHistory.create({
        data: {
          orderId: o.id,
          storeId: order.storeId,
          toStatus: order.status as OrderStatus,
          actorType: "system",
        },
      });

      if (order.claimToken) {
        await tx.orderClaimToken.create({
          data: { orderId: o.id, storeId: order.storeId, token: order.claimToken, expiresAt: new Date(Date.now() + CLAIM_TOKEN_TTL_DAYS * 86_400_000) },
        });
      }

      // 1) Reserve stock — CONDITIONAL WRITE at the database boundary. The guard
      //    (`available = quantityOnHand - quantityReserved >= qty`) is what makes
      //    "two buyers, one last unit" safe: the loser's UPDATE matches 0 rows and
      //    the whole transaction rolls back. Variant rows (P2a) reserve the variant's
      //    own counters + a movement carrying variantId; plain products use StockLevel.
      const untracked = await untrackedIds(tx, order.storeId, (effects.stockReservations ?? []).map((r) => r.productId));
      // An order that names no store is the main store's: its shelf is tried first, like a named store's is.
      const preferWarehouseId = effects.preferWarehouseId
        ?? (await mainLocationId(tx, order.storeId))
        ?? null;
      // Its take-rice-from rule: its own shelf, then the places it may take from, in order (null = no rule yet).
      const shelves = await shelvesFor(tx, order.storeId, preferWarehouseId);
      for (const r of effects.stockReservations ?? []) {
        if (r.quantity <= 0) continue;
        if (untracked.has(r.productId)) continue; // Track stock off — nothing is held
        if (r.variantId) {
          const rows = await tx.$executeRawUnsafe(
            'UPDATE "ProductVariant" SET "quantityReserved" = "quantityReserved" + $2 WHERE "id" = $1 AND ("quantityOnHand" - "quantityReserved") >= $2',
            r.variantId,
            r.quantity,
          );
          if (rows === 1) {
            const fresh = await tx.productVariant.findUnique({ where: { id: r.variantId }, select: { quantityReserved: true } });
            await tx.stockMovement.create({
              data: { storeId: order.storeId, productId: r.productId, variantId: r.variantId, delta: r.quantity, type: "RESERVE", orderId: o.id, createdBy: "checkout", balanceAfter: fresh?.quantityReserved ?? null },
            });
          } else {
            throw new InsufficientStockError(r.productId, r.quantity);
          }
          continue;
        }
        // The named location first (a hub order's own store), then the others. When no single location has
        // enough, the hold is split across locations, so an order the shelves can fill together is never refused.
        const remaining = await holdAcrossLevels(tx, {
          storeId: order.storeId,
          productId: r.productId,
          quantity: r.quantity,
          prefer: preferWarehouseId,
          shelves,
          orderId: o.id,
          actorId: "checkout",
        });
        if (remaining > 0) {
          throw new InsufficientStockError(r.productId, remaining);
        }
      }
      // 2) Convert the cart (guarded to OPEN — a concurrent retry is a no-op here)
      if (effects.cart) {
        await tx.cart.updateMany({
          where: { token: effects.cart.token, storeId: effects.cart.storeId, status: "OPEN" },
          data: { status: "CONVERTED" },
        });
      }

      // 3) Voucher redemption row (GUAURDED atomic counter — single UPDATE, safe under
      // the transaction pooler; two concurrent checkouts CANNOT both pass the limit)
      if (effects.voucherRedemption) {
        const consumed = await tx.$executeRawUnsafe(
          'UPDATE "Voucher" SET "usedCount" = "usedCount" + 1 WHERE "id" = $1 AND ("maxRedemptions" IS NULL OR "usedCount" < "maxRedemptions")',
          effects.voucherRedemption.voucherId,
        );
        if (consumed === 0) throw new Error("Voucher redemption limit reached");
        await tx.voucherRedemption.create({
          data: { voucherId: effects.voucherRedemption.voucherId, storeId: order.storeId, orderId: o.id, storeCustomerId: effects.voucherRedemption.storeCustomerId ?? null },
        });
      }

      // 4) Loyalty: guarded atomic deduction (single UPDATE) + ledger entry
      if (effects.loyalty) {
        const consumed = await tx.$executeRawUnsafe(
          'UPDATE "StoreCustomer" SET "loyaltyBalancePoints" = "loyaltyBalancePoints" - $2 WHERE "id" = $1 AND "loyaltyBalancePoints" >= $2',
          effects.loyalty.storeCustomerId,
          effects.loyalty.points,
        );
        if (consumed === 0) throw new Error("Insufficient loyalty points");
        const sc = await tx.storeCustomer.findUnique({ where: { id: effects.loyalty.storeCustomerId } });
        await tx.loyaltyEntry.create({
          data: {
            storeId: order.storeId,
            customerId: effects.loyalty.customerId,
            storeCustomerId: effects.loyalty.storeCustomerId,
            type: "REDEEM",
            points: -effects.loyalty.points,
            balanceAfter: sc?.loyaltyBalancePoints ?? 0,
            orderId: o.id,
            description: "checkout redemption",
          },
        });
      }

      // 5) Credit purchase: guarded atomic balance increment (single UPDATE) + ledger entry
      if (effects.credit) {
        const consumed = await tx.$executeRawUnsafe(
          'UPDATE "StoreCustomer" SET "creditBalanceMinor" = "creditBalanceMinor" + $2 WHERE "id" = $1 AND ("creditLimitMinor" IS NULL OR "creditLimitMinor" <= 0 OR "creditBalanceMinor" + $2 <= "creditLimitMinor")',
          effects.credit.storeCustomerId,
          effects.credit.amountMinor,
        );
        if (consumed === 0) throw new Error("Credit limit exceeded");
        const sc = await tx.storeCustomer.findUnique({ where: { id: effects.credit.storeCustomerId } });
        if (!sc) throw new Error("Credit customer not found");
        await tx.creditEntry.create({
          data: {
            storeId: order.storeId,
            storeCustomerId: sc.id,
            orderId: o.id,
            type: "purchase",
            amountMinor: effects.credit.amountMinor,
            startAt: new Date(),
            dueAt: new Date(Date.now() + 30 * 86_400_000),
            createdBy: "checkout",
          },
        });
      }

      // 6) Outbox (Module 9 fix): the notification event is written INSIDE this
      //    transaction, so a committed order ALWAYS has its event — there is no
      //    crash window where the order exists but the notification was never
      //    enqueued. The worker drains it asynchronously with retries.
      await tx.outboxEvent.create({
        data: {
          storeId: order.storeId,
          aggregateType: "order",
          aggregateId: o.id,
          eventType: "order.received",
          payload: {
            orderNumber: o.orderNumber,
            psid: null,
            text: `Order ${o.orderNumber} received — total ${(order.totalMinor / 100).toFixed(2)} ${order.currencyCode}.`,
          } as object,
        },
      });

      return o;
    }, { timeout: 30_000 });

    return { ...order, id: created.id };
  }

  async findByIdempotencyKey(key: string): Promise<OrderRecord | null> {
    const o = await prisma.order.findUnique({
      where: { idempotencyKey: key },
      include: {
        items: true,
        claimTokens: { select: { token: true, usedAt: true } },
      },
    });
    return o ? PrismaOrderRepository.toRecord(o) : null;
  }

  async markClaimTokenUsed(orderId: string, token: string): Promise<void> {
    await prisma.orderClaimToken.updateMany({
      where: { orderId, token },
      data: { usedAt: new Date() },
    });
  }
}