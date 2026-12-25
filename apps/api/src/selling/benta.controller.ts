// Rice Ops M5 — Benta routes for the store phones. Tenant-scoped via resolveTenant;
// location checks, prices, stock and signatures live in the service.

import { Body, Controller, Get, Headers, HttpException, HttpStatus, Param, Post, Query, Req, UseGuards, UseInterceptors } from "@nestjs/common";
import { IdempotencyInterceptor } from "../security/idempotency.interceptor.js";
import type { ApiError } from "@sam-store/contracts";
import { JwtAuthGuard, type AuthPrincipal } from "../auth/auth.guard.js";
import { requireUser, resolveTenant, TENANT_ROLES } from "../auth/tenant-context.js";
import { loadActor } from "../people/people.service.js";
import { badRequest, signaturesFrom } from "../people/signature-input.js";
import { BentaService, type BentaLineInput } from "./benta.service.js";
import { CustomerPriceService } from "./customer-price.service.js";
import { TruckService } from "./truck.service.js";
import { saveWithTruck } from "../papers/paper-save.js";
import { CounterDropService } from "../integrations/hub-drops.js";
import { prisma } from "../persistence/prisma-repositories.js";

function statusFor(error: ApiError): HttpStatus {
  switch (error.type) {
    case "validation": return HttpStatus.UNPROCESSABLE_ENTITY;
    case "not_found": return HttpStatus.NOT_FOUND;
    case "conflict": return HttpStatus.CONFLICT;
    case "forbidden": return HttpStatus.FORBIDDEN;
    case "unauthorized": return HttpStatus.UNAUTHORIZED;
    case "rate_limited": return HttpStatus.TOO_MANY_REQUESTS;
  }
}

type Req_ = Request & { user?: AuthPrincipal };
type R<T> = { ok: true; value: T } | { ok: false; error: ApiError };
const unwrap = <T>(r: R<T>): T => {
  if (!r.ok) throw new HttpException(r.error, statusFor(r.error));
  return r.value;
};
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const obj = (v: unknown): Record<string, unknown> | undefined => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);

function linesFrom(v: unknown): BentaLineInput[] {
  if (!Array.isArray(v)) badRequest("lines must be a list");
  return v.map((l) => {
    const x = obj(l);
    if (!x) badRequest("invalid line");
    return {
      productId: str(x.productId), quantity: x.quantity, kilos: x.kilos, grams: x.grams, amountMinor: x.amountMinor,
      sourceLocationId: str(x.sourceLocationId), unitPriceMinorOverride: x.unitPriceMinorOverride, priceOverrideReason: str(x.priceOverrideReason), shownPriceMinor: x.shownPriceMinor,
    };
  });
}

@Controller("admin")
@UseGuards(JwtAuthGuard)
@UseInterceptors(IdempotencyInterceptor)
export class BentaController {
  private readonly benta = new BentaService();
  private readonly customerPrices = new CustomerPriceService();
  private readonly trucks = new TruckService();
  private readonly drops = new CounterDropService(prisma);

  /** `roles`: who may call it; ADMIN (the counter logins) unless the route is stock work (STOCK adds the inventory login). */
  private async ctx(req: Req_, headerStoreId: string | undefined, roles: readonly string[] = TENANT_ROLES.ADMIN) {
    const user = req.user;
    requireUser(user);
    const { storeId, role } = await resolveTenant(user, headerStoreId, roles);
    return { storeId, actor: await loadActor(storeId, user.sub, role) };
  }

  /** GET /admin/benta/customer-prices?customerId= — a customer's special prices (counter staff may read them). */
  @Get("benta/customer-prices")
  async customerPriceList(@Req() req: Req_, @Query("customerId") customerId?: string, @Headers("x-store-id") h?: string) {
    const { storeId } = await this.ctx(req, h);
    return unwrap(await this.customerPrices.list(storeId, customerId));
  }

  /** GET /admin/benta/suki-card?customerId=&locationId= — { card } of a customer picked at the counter (null = none to show). */
  @Get("benta/suki-card")
  async sukiCard(@Req() req: Req_, @Query("customerId") customerId?: string, @Query("locationId") locationId?: string, @Headers("x-store-id") h?: string) {
    const { storeId, actor } = await this.ctx(req, h);
    return unwrap(await this.benta.sukiCard(storeId, actor, str(locationId), str(customerId)));
  }

  /** POST /admin/benta/statutory-used — { id } → { usedMinor }: what this senior citizen or PWD got off this week. A POST, so the ID stays out of the address and the logs. */
  @Post("benta/statutory-used")
  async statutoryUsed(@Req() req: Req_, @Body() body: Record<string, unknown>, @Headers("x-store-id") h?: string) {
    const { storeId } = await this.ctx(req, h);
    return unwrap(await this.benta.statutoryUsed(storeId, str(body?.id)));
  }

  /**
   * GET /admin/benta/promo-code?code=&locationId=&customerId=&phone=&sumMinor=&sacks= — is this promo code good for the
   * sale on the screen? { code } with what it gives, or { why } in words for the staff (needPhone: ask for a mobile number).
   */
  @Get("benta/promo-code")
  async promoCode(@Req() req: Req_, @Query() q: Record<string, unknown>, @Headers("x-store-id") h?: string) {
    const { storeId, actor } = await this.ctx(req, h);
    return unwrap(await this.benta.promoCode(storeId, actor, { code: str(q.code), locationId: str(q.locationId), customerId: str(q.customerId), phone: str(q.phone), sumMinor: Number(q.sumMinor), sacks: Number(q.sacks) }));
  }

  /** POST /admin/benta/customer-prices — { customerId, productId, priceMinor } (owner/manager). */
  @Post("benta/customer-prices")
  async customerPriceSet(@Req() req: Req_, @Body() body: Record<string, unknown>, @Headers("x-store-id") h?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId } = await resolveTenant(user, h, TENANT_ROLES.OWNER_MANAGER);
    return unwrap(await this.customerPrices.set(storeId, user.sub, { customerId: str(body?.customerId), productId: str(body?.productId), priceMinor: body?.priceMinor }));
  }

  /** POST /admin/benta/customer-prices/:id/remove (owner/manager). */
  @Post("benta/customer-prices/:id/remove")
  async customerPriceRemove(@Req() req: Req_, @Param("id") id: string, @Headers("x-store-id") h?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId } = await resolveTenant(user, h, TENANT_ROLES.OWNER_MANAGER);
    return unwrap(await this.customerPrices.remove(storeId, user.sub, id));
  }

  /** GET /admin/benta/catalog?locationId= — products with this location's price and stock everywhere, most-sold first. */
  @Get("benta/catalog")
  async catalog(@Req() req: Req_, @Query("locationId") locationId?: string, @Headers("x-store-id") h?: string) {
    const { storeId, actor } = await this.ctx(req, h, TENANT_ROLES.STOCK);
    return unwrap(await this.benta.catalog(storeId, actor, locationId));
  }

  /**
   * POST /admin/benta — { idempotencyKey, locationId?, lines:[{productId, quantity | kilos | grams | amountMinor, sourceLocationId?}],
   * payment:{method:"cash"|"gcash"|"maya"|"bank"|"split"|"utang", tenderedMinor?, reference?, tenders?:[{method,amountMinor,reference?}] (split)}, customerId?, customerName?, signatures?, paperSlip?:{slipNo, occurredAt}, soldAt? }
   * soldAt: when the tablet made the sale (a sale that waited with no signal keeps its real time, up to 3 days).
   * The same idempotencyKey always returns the same sale (replayed: true).
   */
  /** POST /admin/benta/from-count/:countId — { lineIds? }: a posted count's shortages become one walk-in cash sale (staff at their own store, or owner/manager). */
  @Post("benta/from-count/:countId")
  async fromCount(@Req() req: Req_, @Param("countId") countId: string, @Body() body: Record<string, unknown>, @Headers("x-store-id") h?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId, role } = await resolveTenant(user, h, TENANT_ROLES.ADMIN);
    const lineIds = Array.isArray(body?.lineIds) ? (body.lineIds as unknown[]).filter((x): x is string => typeof x === "string") : undefined;
    return unwrap(await this.benta.sellCountShorts(storeId, await loadActor(storeId, user.sub, role), countId, lineIds));
  }

  /** GET /admin/benta/:orderId/delivery — where a counter sale's delivery stands (integrations/hub-drops.ts). */
  @Get("benta/:orderId/delivery")
  async delivery(@Req() req: Req_, @Param("orderId") orderId: string, @Headers("x-store-id") h?: string) {
    const { storeId } = await this.ctx(req, h);
    return unwrap(await this.drops.view(storeId, orderId));
  }

  /** POST /admin/benta/:orderId/delivery — send a finished counter sale for delivery: { name?, phone?, address, note? }. */
  @Post("benta/:orderId/delivery")
  async sendForDelivery(@Req() req: Req_, @Param("orderId") orderId: string, @Body() body: Record<string, unknown>, @Headers("x-store-id") h?: string) {
    const { storeId, actor } = await this.ctx(req, h);
    return unwrap(await this.drops.send(storeId, actor.userId, orderId, { name: str(body?.name), phone: str(body?.phone), address: str(body?.address), note: str(body?.note) }));
  }

  /** POST /admin/benta/:orderId/delivery/cancel — take it off the delivery list. */
  @Post("benta/:orderId/delivery/cancel")
  async cancelDelivery(@Req() req: Req_, @Param("orderId") orderId: string, @Headers("x-store-id") h?: string) {
    const { storeId, actor } = await this.ctx(req, h);
    return unwrap(await this.drops.takeBack(storeId, actor.userId, orderId));
  }

  @Post("benta")
  async sell(@Req() req: Req_, @Body() body: Record<string, unknown>, @Headers("x-store-id") h?: string, @Headers("idempotency-key") headerKey?: string) {
    const { storeId, actor } = await this.ctx(req, h);
    const pay = obj(body?.payment) ?? {};
    const paper = obj(body?.paperSlip);
    return unwrap(await this.benta.sell(storeId, actor, {
      idempotencyKey: body?.idempotencyKey ?? headerKey, locationId: str(body?.locationId), lines: linesFrom(body?.lines),
      payment: {
        method: str(pay.method), tenderedMinor: pay.tenderedMinor, reference: str(pay.reference),
        tenders: Array.isArray(pay.tenders) ? (pay.tenders as unknown[]).map((t) => { const o = obj(t) ?? {}; return { method: str(o.method), amountMinor: o.amountMinor, tenderedMinor: o.tenderedMinor, reference: str(o.reference) }; }) : undefined,
      },
      customerId: str(body?.customerId), customerName: str(body?.customerName),
      newCustomerName: str(body?.newCustomerName), newCustomerPhone: str(body?.newCustomerPhone), newCustomerAddress: str(body?.newCustomerAddress), signatures: signaturesFrom(body?.signatures),
      paperSlip: paper ? { slipNo: paper.slipNo, occurredAt: paper.occurredAt } : undefined,
      soldAt: body?.soldAt, cashToOwner: body?.cashToOwner === true, sukiOffMinor: body?.sukiOffMinor, promoCode: obj(body?.promoCode), statutory: obj(body?.statutory),
    }));
  }

  /** POST /admin/benta/manual-item — Bagong item: { name, soldAs:"SACK"|"KILO"|"PIECE", gramsPerSack?, priceMinor, costMinor, openingQty, locationId?, signatures } */
  @Post("benta/manual-item")
  async manualItem(@Req() req: Req_, @Body() body: Record<string, unknown>, @Headers("x-store-id") h?: string) {
    const { storeId, actor } = await this.ctx(req, h);
    return unwrap(await this.benta.manualItem(storeId, actor, {
      name: body?.name, soldAs: body?.soldAs, gramsPerSack: body?.gramsPerSack, priceMinor: body?.priceMinor, costMinor: body?.costMinor,
      openingQty: body?.openingQty, locationId: str(body?.locationId), signatures: signaturesFrom(body?.signatures),
      trackStock: body?.trackStock === false ? false : undefined,
      noOpeningStock: body?.noOpeningStock === true ? true : undefined,
      via: body?.via,
    }));
  }

  /** POST /admin/stock-in — Manual na pasok: { locationId?, supplierName?, note?, purchaseOrderId? (cost then comes from the order), lines:[{productId, quantity, unitCostMinor?}], signatures } */
  @Post("stock-in")
  async stockIn(@Req() req: Req_, @Body() body: Record<string, unknown>, @Headers("x-store-id") h?: string) {
    const { storeId, actor } = await this.ctx(req, h, TENANT_ROLES.STOCK);
    const raw: unknown = body?.lines;
    if (!Array.isArray(raw)) badRequest("lines must be a list");
    const lines = (raw as unknown[]).map((l) => { const x = obj(l) ?? {}; return { productId: str(x.productId), quantity: x.quantity, unitCostMinor: x.unitCostMinor }; });
    return unwrap(await this.benta.stockIn(storeId, actor, {
      locationId: str(body?.locationId), supplierName: str(body?.supplierName), note: str(body?.note), purchaseOrderId: str(body?.purchaseOrderId), lines, signatures: signaturesFrom(body?.signatures),
    }));
  }

  /** POST /admin/stock-in/:id/undo — the same day, owner or the store's manager, while all of its rice is still there. */
  @Post("stock-in/:id/undo")
  async undoStockIn(@Req() req: Req_, @Param("id") id: string, @Headers("x-store-id") h?: string) {
    const { storeId, actor } = await this.ctx(req, h);
    return unwrap(await this.benta.undoStockIn(storeId, actor, id));
  }

  /**
   * POST /admin/truck — a truck delivery in one save (owner/manager): { locationId (the store doing it), unloadLocationId?,
   * purchaseOrderId?, supplierName?, note?, lines:[{productId, good, damaged?, unitCostMinor?}], preorders:[orderId],
   * shelves:[{locationId, productId, quantity}], signatures, paperId? (it came from a photo of paper) }. Refused unless pre-orders + shelves = good sacks, per rice.
   */
  @Post("truck")
  async truck(@Req() req: Req_, @Body() body: Record<string, unknown>, @Headers("x-store-id") h?: string) {
    const { storeId, actor } = await this.ctx(req, h);
    const list = (v: unknown) => (Array.isArray(v) ? (v as unknown[]).map((x) => obj(x) ?? {}) : []);
    const paperId = str(body?.paperId);
    const run = () => this.trucks.finish(storeId, actor, {
      locationId: str(body?.locationId), unloadLocationId: str(body?.unloadLocationId), purchaseOrderId: str(body?.purchaseOrderId),
      supplierName: str(body?.supplierName), note: str(body?.note),
      lines: list(body?.lines).map((x) => ({ productId: str(x.productId), good: x.good, damaged: x.damaged })),
      preorders: Array.isArray(body?.preorders) ? (body.preorders as unknown[]).filter((x): x is string => typeof x === "string") : [],
      shelves: list(body?.shelves).map((x) => ({ locationId: str(x.locationId), productId: str(x.productId), quantity: x.quantity })),
      signatures: signaturesFrom(body?.signatures),
    });
    return unwrap(paperId ? await saveWithTruck(storeId, actor, paperId, run) : await run());
  }

  /** GET /admin/trucks — the trucks of the last 60 days with their sheets (owner/manager). */
  @Get("trucks")
  async trucksList(@Req() req: Req_, @Headers("x-store-id") h?: string) {
    const { storeId, actor } = await this.ctx(req, h);
    return unwrap(await this.trucks.list(storeId, actor));
  }

  /** GET /admin/stock-in?locationId= — recent manual stock-ins at a location (for the receipt button). */
  @Get("stock-in")
  async stockInList(@Req() req: Req_, @Query("locationId") locationId?: string, @Headers("x-store-id") h?: string) {
    const { storeId, actor } = await this.ctx(req, h, TENANT_ROLES.STOCK);
    return unwrap(await this.benta.stockInList(storeId, actor, locationId));
  }

  /** GET /admin/products/review — Susuriin: manual items waiting for the owner. */
  @Get("products/review")
  async review(@Req() req: Req_, @Headers("x-store-id") h?: string) {
    const { storeId } = await this.ctx(req, h);
    return { storeId, products: await this.benta.reviewList(storeId) };
  }

  /** POST /admin/products/:id/merge — { intoProductId } (owner/manager). */
  @Post("products/:id/merge")
  async merge(@Req() req: Req_, @Param("id") id: string, @Body() body: Record<string, unknown>, @Headers("x-store-id") h?: string) {
    const { storeId, actor } = await this.ctx(req, h);
    return unwrap(await this.benta.merge(storeId, actor, id, str(body?.intoProductId)));
  }
}
