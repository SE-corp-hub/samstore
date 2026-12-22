// Public storefront service — the public link is the access control.
// Module 2 hardening:
//  - Requires BOTH the human-readable slug AND the high-entropy token for an ACTIVE
//    public link. A missing/wrong/revoked token returns null (→ 404) so we never
//    reveal whether a slug exists or that a token is merely wrong.
//  - Store status/paused handling preserved (closed-store shape stays stable).

import { prisma } from "../persistence/prisma-repositories.js";
import { PrismaCatalogRepository } from "../persistence/prisma-repositories.js";

export type PublicStorePayload =
  | { closed: true; store: Record<string, unknown> }
  | { closed: false; store: Record<string, unknown>; products: unknown[] };

export class PublicStoreService {
  private readonly catalog = new PrismaCatalogRepository();

  /** Resolve a store id by slug + token (same gate as getStore); null on any failure. */
  async resolveStoreId(slug: string, token?: string): Promise<string | null> {
    const cleanSlug = slug?.trim().toLowerCase() ?? "";
    if (!cleanSlug || !token) return null;
    const link = await prisma.publicStoreLink.findUnique({
      where: { slug: cleanSlug },
      select: { id: true, token: true, status: true, storeId: true },
    });
    if (!link || link.status !== "ACTIVE" || link.token !== token) return null;
    return link.storeId;
  }

  /**
   * Where to order instead when the web shop is closed: the Facebook Page of each store of this business that sells.
   * An unknown name and a business with no Page saved both answer an empty list, so nothing is given away.
   */
  async orderPages(slug: string): Promise<{ name: string; url: string }[]> {
    const places = await prisma.warehouse.findMany({
      where: { store: { slug: slug.trim().toLowerCase(), status: "ACTIVE" }, isActive: true, type: "STORE", facebookPageUrl: { not: null } },
      orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
      select: { name: true, facebookPageUrl: true },
    });
    return places.map((p) => ({ name: p.name, url: p.facebookPageUrl! }));
  }

  /**
   * Resolve a storefront by slug + link token. Returns null when the link is
   * unknown, revoked, inactive, or the token is missing/wrong (all → 404 at the
   * controller). The caller must not distinguish the failure mode.
   */
  async getStore(slug: string, token?: string): Promise<PublicStorePayload | null> {
    const cleanSlug = slug?.trim().toLowerCase() ?? "";
    if (!cleanSlug || !token) return null;

    const link = await prisma.publicStoreLink.findUnique({
      where: { slug: cleanSlug },
      include: { store: { include: { settings: true } } },
    });
    if (!link || link.status !== "ACTIVE") return null;
    if (link.token !== token) return null;

    const store = link.store;

    const base = {
      id: store.id,
      slug: store.slug,
      name: store.name,
      description: store.description,
      currencyCode: store.currencyCode,
      timezone: store.timezone,
      status: store.status,
      guestOrderingEnabled: store.settings?.allowGuestOrders ?? true,
      orderingPaused: store.settings?.orderingPaused ?? false,
      closedStoreMessage:
        store.status !== "ACTIVE"
          ? (store.settings?.closedStoreMessage ?? "This store is temporarily closed")
          : (store.settings?.closedStoreMessage ?? null),
      deliveryFeeMinor: store.settings?.deliveryFeeMinor ?? 0,
      deliveryEnabled: store.settings?.deliveryEnabled ?? true,
      pickupEnabled: store.settings?.pickupEnabled ?? false,
      minOrderAmountMinor: store.settings?.minOrderAmountMinor ?? 0,
      accentColor: store.accentColor,
      bannerText: store.bannerText,
      logoUrl: store.logoUrl,
    };

    if (!base.guestOrderingEnabled || base.orderingPaused) {
      return { closed: true, store: base };
    }

    // Not on the shop: an item still waiting for the owner's review, and one hidden at the main store, which sells here.
    const heldBack = new Set(
      (await prisma.product.findMany({
        where: { storeId: store.id, isActive: true, OR: [{ reviewStatus: "FOR_REVIEW" }, { hiddenAt: { some: { warehouse: { isDefault: true } } } }] },
        select: { id: true },
      })).map((p) => p.id),
    );
    const products = (await this.catalog.listActiveProducts(store.id)).filter((p) => !heldBack.has(p.id));
    const variants = await this.catalog.getVariantsByProductIds(store.id, products.map((p) => p.id));
    const byProduct = new Map<string, (typeof variants)[number][]>();
    for (const v of variants) {
      const list = byProduct.get(v.productId) ?? [];
      list.push(v);
      byProduct.set(v.productId, list);
    }
    // P3d: related/upsell links — targets must be ACTIVE same-store products; batch-loaded.
    const relations = await this.catalog.getProductRelations(store.id, products.map((p) => p.id), ["related", "upsell"]);
    const targetIds = [...new Set(relations.map((r) => r.targetProductId))];
    const activeTargets = new Map(
      (await this.catalog.getProductsByIds(store.id, targetIds))
        .filter((t) => t.isActive && !heldBack.has(t.id))
        .map((t) => [t.id, t]),
    );
    const linksByProduct = new Map<string, { kind: "related" | "upsell"; productId: string }[]>();
    for (const r of relations) {
      if (!activeTargets.has(r.targetProductId)) continue;
      const list = linksByProduct.get(r.sourceProductId) ?? [];
      list.push({ kind: r.kind, productId: r.targetProductId });
      linksByProduct.set(r.sourceProductId, list);
    }
    // Pictures taken in the store app (Products, Take photo) show in the shop too.
    const photoKeys = new Map(
      (await prisma.product.findMany({ where: { storeId: store.id, id: { in: products.map((p) => p.id) } }, select: { id: true, photoKey: true } }))
        .map((p) => [p.id, p.photoKey]),
    );
    const targetSummary = (id: string) => {
      const t = activeTargets.get(id)!;
      return { id: t.id, name: t.name, priceMinor: t.priceMinor, image: t.images[0] ?? null };
    };
    return {
      closed: false,
      store: base,
      products: await Promise.all(products.map(async (p) => {
        const pv = byProduct.get(p.id) ?? [];
        const addons = await this.catalog.getProductAddons(store.id, p.id);
        const links = (linksByProduct.get(p.id) ?? []).map((l) => ({ kind: l.kind, summary: targetSummary(l.productId) }));
        return {
          id: p.id,
          sku: p.sku,
          name: p.name,
          description: p.description,
          priceMinor: p.priceMinor,
          featured: p.featured,
          tags: p.tags,
          related: links.filter((l) => l.kind === "related").map((l) => l.summary),
          upsell: links.filter((l) => l.kind === "upsell").map((l) => l.summary),
          category: p.categoryName ? { id: "", name: p.categoryName, slug: "", sortOrder: 0 } : null,
          images: p.images.map((url, i) => ({ url, sortOrder: i })),
          photoKey: photoKeys.get(p.id) ?? null,
          availableQuantity: p.quantityOnHand - p.quantityReserved,
          variants: pv.map((v) => ({
            id: v.id,
            name: v.name,
            sku: v.sku,
            priceMinor: v.priceMinor,
            availableQuantity: v.quantityOnHand - v.quantityReserved,
          })),
          addons: addons.map((a) => ({
            id: a.id,
            name: a.name,
            required: a.required,
            options: a.options.map((o) => ({ id: o.id, name: o.name, priceMinor: o.priceMinor })),
          })),
        };
      })),
    };
  }
}
