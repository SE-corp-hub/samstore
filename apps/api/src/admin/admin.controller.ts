import { summarizeOrderItems, OPEN_ITEM_STATUSES } from "../domain/order-items-summary.js";
import { addedAtStore, addedTagReader } from "../domain/added-where.js";
import { currentWall, isCounterLogin, orderWall, wallKey } from "../auth/wall.js";
import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpException,
  HttpStatus,
  Inject,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import { redactCost, seesCost } from "../domain/cost-redact.js";
import { ownsProducts, productEditRefusal } from "../domain/product-edit-rights.js";
import { cleanIds, deleteCheck, deleteProducts, hideRefusal, restoreProducts, setHiddenAt } from "./product-hide-delete.js";
import { canSetLocationLock, cleanScreenIds, isOneStoreLogin, lockPinMatches, newLockSecret, readFeatureLock, readLocationLocks, writeFeatureLock, type LocationLock } from "../domain/feature-lock.js";
import { verifyPassword } from "../auth/auth.domain.js";
import { isOwnerSide, requireOwner } from "../auth/owner-only.js";
import { Prisma } from "@prisma/client";
import type { ApiError, PosHoldItemsRequest } from "@sam-store/contracts";
import { JwtAuthGuard, type AuthPrincipal } from "../auth/auth.guard.js";
import { requireUser, resolveTenant, TENANT_ROLES } from "../auth/tenant-context.js";
import { prisma } from "../persistence/prisma-repositories.js";
import { cacheGet, cacheSet, cacheBust, cacheKey } from "../persistence/ttl-cache.js";
import { AUTH_SERVICE, AuthService } from "../auth/auth.service.js";
import { ProductAdminService } from "./product-admin.service.js";
import { OrderAdminService, type OrderEditLine } from "./order-admin.service.js";
import { POS_SERVICE, type PosService } from "../pos/pos.service.js";
import { StoreSettingsService } from "./store-settings.service.js";
import { rotateStoreLinkToken, revokeStoreLink } from "./store-settings.service.js";
import { agentLoginOpen, setAgentLogin } from "../auth/agent-login.js";
import { VoucherAdminService } from "./voucher-admin.service.js";
import { StoreAdminService } from "./store-admin.service.js";
import { AnalyticsService } from "./analytics.service.js";
import { TeamService } from "./team.service.js";
import { WarehouseService } from "./warehouse.service.js";
import { canManageLocation, isHeadOf, loadActor, locationRefusal, onlyStoreOf, seesAllStores, teamRefusal } from "../people/people.service.js";
import { mergeSwitches, switchesAt, SWITCH_KEYS } from "../day/store-switches.js";
import { signaturesFrom } from "../people/signature-input.js";
import { LoyaltyService } from "../loyalty/loyalty.service.js";
import { CartRecoveryService } from "../cart/recovery.service.js";
import { PrivacyRetentionService } from "../privacy/retention.service.js";
import { NOTIFICATIONS_SERVICE, type NotificationsService } from "../notifications/notifications.service.js";
import { type OrderState, ORDER_STATES } from "../domain/order-state.js";
import { askHubCheck, hubLinkStatus, hubPromosToday, hubSyncNow } from "../integrations/hub-orders.service.js";
import { checkPromos, decidePromos } from "../integrations/hub-promo-check.js";

/**
 * Refuse a product change this login may not make (the owner sets up products; a manager changes the name,
 * the picture and adds new rice). 2026-11-23: with the owner's switch "Managers have full access to
 * Products" on, a manager may make every change. Returns true when the login has the owner's full rights.
 */
async function refuseProductEdit(storeId: string, role: string | undefined, what: Parameters<typeof productEditRefusal>[1], body?: Record<string, unknown> | null): Promise<boolean> {
  if (ownsProducts(role)) return true;
  const managerFull = role === "MANAGER"
    && !!(await prisma.storeSettings.findUnique({ where: { storeId }, select: { managersFullProducts: true } }))?.managersFullProducts;
  const why = productEditRefusal(role, what, body, managerFull);
  if (why) throw new HttpException({ type: "forbidden", message: why }, HttpStatus.FORBIDDEN);
  return managerFull;
}

function statusFor(error: ApiError): HttpStatus {
  switch (error.type) {
    case "unauthorized": return HttpStatus.UNAUTHORIZED;
    case "forbidden": return HttpStatus.FORBIDDEN;
    case "validation": return HttpStatus.UNPROCESSABLE_ENTITY;
    case "not_found": return HttpStatus.NOT_FOUND;
    case "conflict": return HttpStatus.CONFLICT;
    case "rate_limited": return HttpStatus.TOO_MANY_REQUESTS;
  }
}

// Admin endpoints — JWT-protected, tenant-scoped via the ACTIVE per-store
// membership role (NOT the global JWT role). See ../auth/tenant-context.ts.

@Controller("admin")
@UseGuards(JwtAuthGuard)
export class AdminController {
  private readonly productsAdmin = new ProductAdminService();
  private readonly ordersAdmin: OrderAdminService;
  private readonly settingsAdmin = new StoreSettingsService();
  private readonly vouchersAdmin = new VoucherAdminService();
  private readonly storesAdmin = new StoreAdminService();
  private readonly analytics = new AnalyticsService();
  private readonly team = new TeamService();
  private readonly warehouses = new WarehouseService();
  private readonly loyalty = new LoyaltyService();
  private readonly cartsRecovery = new CartRecoveryService();
  private readonly privacyRetention = new PrivacyRetentionService();

  constructor(
    @Inject(AUTH_SERVICE) private readonly auth: AuthService,
    @Inject(NOTIFICATIONS_SERVICE) notifications: NotificationsService,
    @Inject(POS_SERVICE) private readonly pos: PosService,
  ) {
    this.ordersAdmin = new OrderAdminService(notifications);
  }

  /**
   * GET /admin/me — current user summary (no tenant resolution).
   */
  @Get("me")
  async me(@Req() req: Request & { user?: AuthPrincipal }) {
    const user = req.user;
    requireUser(user);
    if (!user) throw new HttpException({ type: "unauthorized", message: "Not authenticated" }, HttpStatus.UNAUTHORIZED);
    const saved = await prisma.user.findUnique({ where: { id: user.sub }, select: { name: true, email: true, phone: true } });
    return { id: user.sub, email: saved?.email ?? user.email, name: saved?.name ?? null, phone: saved?.phone ?? null, role: user.role, storeId: user.storeId ?? null };
  }

  /** GET /admin/stores/mine — the user's stores (for the switcher). */
  @Get("stores/mine")
  async myStores(@Req() req: Request & { user?: AuthPrincipal }) {
    const user = req.user;
    requireUser(user);
    if (!user) throw new HttpException({ type: "unauthorized", message: "Not authenticated" }, HttpStatus.UNAUTHORIZED);
    const memberships = await prisma.userStore.findMany({
      where: { userId: user.sub, status: "ACTIVE" },
      include: { store: { select: { id: true, name: true, slug: true } } },
    });
    // A Sales agent whose sign-in is closed reaches nothing there (auth/agent-login.ts): the screen says so.
    const open = await Promise.all(memberships.map((m) => m.role !== "SALES_AGENT" || agentLoginOpen(m.storeId)));
    return {
      stores: memberships.filter((_, i) => open[i]).map((m) => ({ id: m.store.id, name: m.store.name, slug: m.store.slug, role: m.role })),
      ...(open.includes(false) ? { agentLoginClosed: true } : {}),
    };
      }

      // ─────────────────────────────── v6: store status & data (platform admin) ───────────────────────────────

      /** Platform admin only — cross-store management routes. */
            private requirePlatformAdmin(user: AuthPrincipal | undefined): asserts user is AuthPrincipal {
              if (!user) throw new HttpException({ type: "unauthorized", message: "Not authenticated" }, HttpStatus.UNAUTHORIZED);
              if (user.role !== "PLATFORM_ADMIN") {
                throw new HttpException({ type: "forbidden", message: "Platform admin only" }, HttpStatus.FORBIDDEN);
              }
            }

      /** A1 — PATCH /admin/stores/:id/status — suspend/reinstate/archive/close a store (audited). */
      @Patch("stores/:id/status")
      async setStoreStatus(
        @Req() req: Request & { user?: AuthPrincipal },
        @Param("id") id: string,
        @Body() body: { status: string; reason?: string },
      ) {
        const user = req.user;
    requireUser(user);
        this.requirePlatformAdmin(user);
        const result = await this.storesAdmin.setStatus(id, null, body.status, body.reason, user.sub);
        if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
        return result.value;
      }

      /** C — GET /admin/stores/:id/summary — per-store data summary (platform admin). */
      @Get("stores/:id/summary")
      async storeSummary(@Req() req: Request & { user?: AuthPrincipal }, @Param("id") id: string) {
        const user = req.user;
    requireUser(user);
        this.requirePlatformAdmin(user);
        return { ...(await this.storesAdmin.getDataSummary(id)), storeId: id };
      }

      /** C — GET /admin/stores/:id/probe — cross-store isolation probe (platform admin). */
      @Get("stores/:id/probe")
      async storeProbe(
        @Req() req: Request & { user?: AuthPrincipal },
        @Param("id") id: string,
        @Headers("authorization") authHeader?: string,
      ) {
        const user = req.user;
    requireUser(user);
        this.requirePlatformAdmin(user);
        const token = authHeader?.startsWith("Bearer ") ? authHeader.slice(7) : "";
        return { ...(await this.storesAdmin.isolationProbe(id, token)), storeId: id };
      }

      // ─────────────────────────────── v6: store access & user management ───────────────────────────────

  /**
   * User-management surface (B1–B3, A3): platform admin OR that store's ACTIVE OWNER.
   * Unknown store → 404 (no enumeration); anyone else → 403.
   */
  private async requireStoreManager(user: AuthPrincipal | undefined, storeId: string): Promise<void> {
      if (!user) throw new HttpException({ type: "unauthorized", message: "Not authenticated" }, HttpStatus.UNAUTHORIZED);
      const store = await prisma.store.findUnique({ where: { id: storeId }, select: { id: true } });
      if (!store) throw new HttpException({ type: "not_found", message: "Store not found" }, HttpStatus.NOT_FOUND);
      if (user.role === "PLATFORM_ADMIN") return;
      const m = await prisma.userStore.findUnique({ where: { userId_storeId: { userId: user.sub, storeId } } });
      if (m && m.status === "ACTIVE" && m.role === "OWNER") return;
      throw new HttpException({ type: "forbidden", message: "Platform admin or store owner only" }, HttpStatus.FORBIDDEN);
    }

  /** B1 — GET /admin/stores/:id/users — members directory for a store. */
  @Get("stores/:id/users")
  async storeUsers(@Req() req: Request & { user?: AuthPrincipal }, @Param("id") storeId: string) {
    const user = req.user;
    requireUser(user);
    await this.requireStoreManager(user, storeId);
    const rows = await prisma.userStore.findMany({
      where: { storeId },
      include: { user: { select: { id: true, email: true, name: true, role: true, mustChangePassword: true } } },
      orderBy: { createdAt: "asc" },
    });
    return {
          members: rows.map((m) => ({
            userId: m.user.id,
            email: m.user.email,
            name: m.user.name,
            role: m.role,
            status: m.status,
            mustChangePassword: m.user.mustChangePassword,
            joinedAt: m.createdAt,
          })),
          storeId,
        };
      }

      /** POST /admin/stores/:id/users — PLATFORM_ADMIN (or that store's owner) adds a user to a store.
       *  Reuses the team-invite logic (creates user + temp password + membership). */
      @Post("stores/:id/users")
      async addStoreUser(
        @Req() req: Request & { user?: AuthPrincipal },
        @Param("id") storeId: string,
        @Body() body: { email: string; name?: string; role?: string },
      ) {
        const user = req.user;
    requireUser(user);
        await this.requireStoreManager(user, storeId);
        const result = await this.team.invite(storeId, body?.email ?? "", body?.name ?? null, body?.role ?? "STAFF", null, undefined, user.sub);
        if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
        return result.value;
      }

  /** B2 — PATCH /admin/stores/:id/users/:userId/role — change a member's role. */
  @Patch("stores/:id/users/:userId/role")
  async changeStoreUserRole(
    @Req() req: Request & { user?: AuthPrincipal },
    @Param("id") storeId: string,
    @Param("userId") userId: string,
    @Body() body: { role: string },
  ) {
    const user = req.user;
    requireUser(user);
    await this.requireStoreManager(user, storeId);
    if (userId === user.sub) {
      throw new HttpException({ type: "forbidden", message: "Cannot change your own membership role" }, HttpStatus.FORBIDDEN);
    }
    const result = await this.auth.changeRole({ storeId, userId, role: body.role });
    if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
    return result.value;
  }

  /**
   * B3 — POST /admin/stores/:id/users/:userId/reset-password — reset a member's
   * password. Returns the temp password exactly once; the user must change it on
   * next login. Records a PasswordResetHistory audit row.
   */
  @Post("stores/:id/users/:userId/reset-password")
    async resetStoreUserPassword(
      @Req() req: Request & { user?: AuthPrincipal },
      @Param("id") storeId: string,
      @Param("userId") userId: string,
      @Body() body: { newPassword?: string },
    ) {
      const user = req.user;
    requireUser(user);
      // Access rule (operator decision 2026-09-08): platform admin may reset ONLY the
      // store's OWNER account. The store's owner resets their own team via /admin/team/... 
      if (user.role === "PLATFORM_ADMIN") {
        const target = await prisma.userStore.findUnique({ where: { userId_storeId: { userId, storeId } }, include: { user: { select: { id: true } } } });
        if (!target) throw new HttpException({ type: "not_found", message: "Member not part of this store" }, HttpStatus.NOT_FOUND);
        if (target.role !== "OWNER") {
          throw new HttpException({ type: "forbidden", message: "Platform admin can only reset a store owner's password. The owner resets their own team." }, HttpStatus.FORBIDDEN);
        }
        if (target.userId === user.sub) {
          throw new HttpException({ type: "forbidden", message: "Use your own password change to update your credentials" }, HttpStatus.FORBIDDEN);
        }
      } else {
        // Store owner path: must be that store's OWNER (requireStoreManager already limits to OWNER/platform).
        await this.requireStoreManager(user, storeId);
        if (user.sub === userId) {
          throw new HttpException({ type: "forbidden", message: "Use your own password change to update your credentials" }, HttpStatus.FORBIDDEN);
        }
      }
      const result = await this.auth.resetPassword({ userId, storeId, resetBy: user.sub, newPassword: body.newPassword, byPlatformAdmin: user.role === "PLATFORM_ADMIN" });
      if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
      return result.value;
    }

  /**
   * B3 must-change flow — POST /admin/auth/change-password — the user proves the
   * current (temp) password, sets a new one, and receives a fresh token.
   */
  @Post("auth/change-password")
    async changePassword(
      @Req() req: Request & { user?: AuthPrincipal },
      @Body() body: { email?: string; currentPassword: string; newPassword: string },
    ) {
      // The must-change user has NO token (login returns 403 + mustChangePassword).
      // Proving the current password IS the authentication here — no token required.
      const email = (req.user?.email ?? body.email ?? "").trim().toLowerCase();
      const result = await this.auth.changePassword({
        email,
        currentPassword: body.currentPassword ?? "",
        newPassword: body.newPassword ?? "",
      });
      if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
      return result.value;
    }

  /** PATCH /admin/auth/profile — logged-in user edits their own profile (name/email). */
  @Patch("auth/profile")
  async updateOwnProfile(
    @Req() req: Request & { user?: AuthPrincipal },
    @Body() body: { email?: string; name?: string | null },
  ) {
    const user = req.user;
    requireUser(user);
    if (!user) throw new HttpException({ type: "unauthorized", message: "Not authenticated" }, HttpStatus.UNAUTHORIZED);
    const result = await this.auth.updateProfile({
      userId: user.sub,
      email: typeof body?.email === "string" ? body.email : null,
      name: typeof body?.name === "string" ? body.name : null,
    });
    if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
    return result.value;
  }

  /** A3 — PATCH /admin/stores/:id/users/:userId/access — per-user access within a store. */
  @Patch("stores/:id/users/:userId/access")
  async setStoreUserAccess(
    @Req() req: Request & { user?: AuthPrincipal },
    @Param("id") storeId: string,
    @Param("userId") userId: string,
    @Body() body: { status: "ACTIVE" | "DEACTIVATED" },
  ) {
    const user = req.user;
    requireUser(user);
    await this.requireStoreManager(user, storeId);
    if (body.status !== "ACTIVE" && body.status !== "DEACTIVATED") {
      throw new HttpException({ type: "validation", errors: ["status must be ACTIVE or DEACTIVATED"] }, HttpStatus.UNPROCESSABLE_ENTITY);
    }
    const result = await this.auth.setUserAccess({ storeId, userId, status: body.status });
    if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
    return result.value;
  }

  /** GET /admin/stores — all stores (platform admin only). */
  @Get("stores")
  async listStores(@Req() req: Request & { user?: AuthPrincipal }) {
    const user = req.user;
        requireUser(user);
        if (user.role !== "PLATFORM_ADMIN") {
      throw new HttpException({ type: "forbidden", message: "Platform admin only" }, HttpStatus.FORBIDDEN);
    }
    return { stores: await this.storesAdmin.listAll() };
  }

  /** POST /admin/stores — create a store + bind owner (platform admin only). */
  @Post("stores")
  async createStore(
    @Req() req: Request & { user?: AuthPrincipal },
    @Body() body: { name: string; slug: string; currencyCode?: string; timezone?: string; ownerEmail: string; ownerPhone: string },
  ) {
    const user = req.user;
        requireUser(user);
        if (user.role !== "PLATFORM_ADMIN") {
      throw new HttpException({ type: "forbidden", message: "Platform admin only" }, HttpStatus.FORBIDDEN);
    }
    const result = await this.storesAdmin.create(body);
    if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
    return result.value;
  }

  /** POST /admin/users — create a user and optionally bind them to a store (platform admin only). */
  @Post("users")
  @HttpCode(HttpStatus.CREATED)
  async createPlatformUser(
    @Req() req: Request & { user?: AuthPrincipal },
    @Body() body: { name?: string | null; email: string; phone?: string | null; storeId?: string | null; role: string },
  ) {
    const user = req.user;
    requireUser(user);
    this.requirePlatformAdmin(user);
    const result = await this.auth.createPlatformUser({
      name: body?.name ?? null,
      email: body?.email ?? "",
      phone: body?.phone ?? null,
      storeId: body?.storeId ?? null,
      role: body?.role ?? "",
      actorId: user.sub,
    });
    if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
    return result.value;
  }

  /** GET /admin/orders — list orders (tenant-scoped). Filters (V1): status, from, to, customer, source, payment, fulfillment. */
    @Get("orders")
    async orders(
      @Req() req: Request & { user?: AuthPrincipal },
      @Query("status") status?: string,
      @Query("from") from?: string,
      @Query("to") to?: string,
      @Query("customer") customer?: string,
      @Query("source") source?: string,
      @Query("payment") payment?: string,
      @Query("fulfillment") fulfillment?: string,
      @Headers("x-store-id") headerStoreId?: string,
      /** One store's orders (owner/manager store buttons): a location id, or "none" = no store named yet. */
      @Query("location") location?: string,
    ) {
      const user = req.user;
    requireUser(user);
          const { storeId } = await resolveTenant(user, headerStoreId, TENANT_ROLES.VIEW);
          // Date hardening: non-parseable dates → 422 (never 500).
          for (const [key, val] of [["from", from], ["to", to]] as const) {
            if (val !== undefined && Number.isNaN(Date.parse(val))) {
              throw new HttpException({ type: "validation", errors: [`${key} must be an ISO date`] }, HttpStatus.UNPROCESSABLE_ENTITY);
            }
          }
          const cacheKeyStr = cacheKey("orders", storeId, wallKey(), status ?? "", from ?? "", to ?? "", customer ?? "", source ?? "", payment ?? "", fulfillment ?? "", location ?? "");
                  const hit = await cacheGet<unknown[]>(cacheKeyStr);
                  if (hit) return { orders: hit, storeId };
                  // Step 6: a store login lists its own store's orders only.
                  const where: Record<string, unknown> = { storeId, AND: [orderWall()] };
              if (status) {
                // Validate against the OrderStatus enum — invalid values → empty result, never a 500.
                const statuses = status.split(",").filter((s) => ORDER_STATES.includes(s as OrderState));
                if (statuses.length === 0) return { orders: [], storeId };
                where.status = { in: statuses };
              }
      if (from || to) {
        where.createdAt = {};
        if (from) (where.createdAt as Record<string, unknown>).gte = new Date(from);
        if (to) (where.createdAt as Record<string, unknown>).lte = new Date(to);
      }
      if (customer) {
            where.OR = [
              { customerName: { contains: customer, mode: "insensitive" } },
              { customerPhone: { contains: customer, mode: "insensitive" } },
              { orderNumber: { contains: customer, mode: "insensitive" } },
            ];
          }
          // Source / payment / fulfillment facets (V2 pipeline filters).
                    if (source) where.source = source; // online | pos | PRE_ORDER
                    if (payment) where.paymentMethod = payment; // cod | credit
                    // M8: the fulfillment facet now filters the EXPLICIT fulfillmentType enum.
                    if (fulfillment) where.fulfillmentType = fulfillment === "pickup" ? "PICKUP" : "DELIVERY";
                    if (location) where.sellingLocationId = location === "none" ? null : location;
      const list = await prisma.order.findMany({
            where,
            orderBy: { createdAt: "desc" },
            take: 200,
            select: {
                        id: true, orderNumber: true, status: true, totalMinor: true, currencyCode: true,
                        customerName: true, customerPhone: true, createdAt: true, paymentStatus: true, source: true,
                        deliveryType: true, deliveryAddressLine1: true, fulfillmentType: true,
                        // SE Corp Hub orders: the channel, the selling page and the hub's own number (row label).
                        sourceChannel: true, sourcePage: true, externalRef: true, updatedAt: true,
                        // Which store the order belongs to (null: none named yet): the store tag on the row.
                        sellingLocationId: true,
                        // What to pack, on the row: name and how many (no money, so it stays small).
                        items: { select: { productName: true, quantity: true, soldBy: true, giftNote: true } }, // soldBy: kilo rice is grams, shown in kg
                                                // signatureData (a picture, often 10+ KB) only comes with one order (GET orders/:id):
                                                // up to 200 of them made every list load slow and filled the tablet's saved copies.
                                                paymentMethod: true, signatureAt: true, promoCheck: true,
                      },
          }).then((rows) => rows.map(({ promoCheck, ...o }) => ({ ...o, checkDiscount: promoCheck !== null }))); // the row shows a mark; the details say what
          await cacheSet(cacheKeyStr, list, 5_000);
                  return { orders: list, storeId };
            }

          /** GET /admin/orders/counts — per-status order counts (for tab badges). Cached 5s.
                        Accepts the SAME range/customer filters as the list so badges match the visible rows. */
                    @Get("orders/counts")
                    async orderCounts(@Req() req: Request & { user?: AuthPrincipal }, @Query("status") status?: string, @Query("from") from?: string, @Query("to") to?: string, @Query("customer") customer?: string, @Query("source") source?: string, @Query("payment") payment?: string, @Query("fulfillment") fulfillment?: string, @Headers("x-store-id") headerStoreId?: string, @Query("location") location?: string) {
                                          const user = req.user;
    requireUser(user);
                                          const { storeId } = await resolveTenant(user, headerStoreId, TENANT_ROLES.VIEW);
                                          for (const [key, val] of [["from", from], ["to", to]] as const) {
                                            if (val !== undefined && Number.isNaN(Date.parse(val))) {
                                              throw new HttpException({ type: "validation", errors: [`${key} must be an ISO date`] }, HttpStatus.UNPROCESSABLE_ENTITY);
                                            }
                                          }
                                          const key = cacheKey("orders-counts", storeId, wallKey(), status ?? "", from ?? "", to ?? "", customer ?? "", source ?? "", payment ?? "", fulfillment ?? "", location ?? "");
                                          const hit = await cacheGet<{ counts: Record<string, number>; byLocation: Record<string, number> }>(key);
                                          if (hit && typeof hit === "object" && "byLocation" in hit) return { ...hit, storeId };
                                          const where: Record<string, unknown> = { storeId, AND: [orderWall()] };
                                          if (from || to) {
                                            where.createdAt = {};
                                            if (from) (where.createdAt as Record<string, unknown>).gte = new Date(from);
                                            if (to) (where.createdAt as Record<string, unknown>).lte = new Date(to);
                                          }
                                          if (customer) {
                                            where.OR = [
                                              { customerName: { contains: customer, mode: "insensitive" } },
                                              { customerPhone: { contains: customer, mode: "insensitive" } },
                                              { orderNumber: { contains: customer, mode: "insensitive" } },
                                            ];
                                          }
                                          if (source) where.source = source;
                                                                                                          if (payment) where.paymentMethod = payment;
                                                                                                          if (fulfillment) where.fulfillmentType = fulfillment === "pickup" ? "PICKUP" : "DELIVERY"; // M8
                                                                if (status) {
                                                                  const statuses = status.split(",").filter((s) => ORDER_STATES.includes(s as OrderState));
                                                                  if (statuses.length === 0) return { counts: {}, storeId };
                                                                  where.status = { in: statuses };
                                                                }
                                                                // Store buttons: how many orders each store has ("none" = no store named yet), with the same
                                                                // day and filters as the list, so the numbers match what the owner sees.
                                                                const byLocationWhere = { ...where };
                                                                if (location) where.sellingLocationId = location === "none" ? null : location;
                                                                const [groups, places] = await Promise.all([
                                                                  prisma.order.groupBy({ by: ["status"], where, _count: { _all: true } }),
                                                                  prisma.order.groupBy({ by: ["sellingLocationId"], where: byLocationWhere as never, _count: { _all: true } }),
                                                                ]);
                                          const counts: Record<string, number> = {};
                                          for (const g of groups) counts[g.status] = g._count._all;
                                          const byLocation: Record<string, number> = {};
                                          for (const g of places) byLocation[g.sellingLocationId ?? "none"] = g._count._all;
                                          await cacheSet(key, { counts, byLocation }, 5_000);
                                          return { counts, byLocation, storeId };
                                        }

  /**
   * GET /admin/hub/status — how the SE Corp Hub link stands for this store: on or off, when it last worked, why
   * it failed, and the Facebook orders the hub offered that this store could not take (with the reason), so staff
   * can fix them here (add stock, fix an item's name) instead of finding out from the hub.
   */
  @Get("hub/status")
  async hubStatus(@Req() req: Request & { user?: AuthPrincipal }, @Headers("x-store-id") headerStoreId?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId } = await resolveTenant(user, headerStoreId, TENANT_ROLES.VIEW);
    const store = await prisma.store.findUnique({ where: { id: storeId }, select: { slug: true } });
    return hubLinkStatus(store?.slug ?? "");
  }

  /** POST /admin/hub/check — "Check now": one hub beat right away (after a fix), then the fresh status. */
  @Post("hub/check")
  @HttpCode(200)
  async hubCheck(@Req() req: Request & { user?: AuthPrincipal }, @Headers("x-store-id") headerStoreId?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId } = await resolveTenant(user, headerStoreId, TENANT_ROLES.VIEW);
    await hubSyncNow();
    const store = await prisma.store.findUnique({ where: { id: storeId }, select: { slug: true } });
    return hubLinkStatus(store?.slug ?? "");
  }

  /**
   * GET /admin/hub/promos — the promos running today on the stores' Facebook Pages, so the counter can answer a
   * customer who asks. From SE Corp Hub's last beat (kept in memory); each Page with the store that sells for it.
   */
  @Get("hub/promos")
  async hubPromos(@Req() req: Request & { user?: AuthPrincipal }, @Headers("x-store-id") headerStoreId?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId } = await resolveTenant(user, headerStoreId, TENANT_ROLES.VIEW);
    const store = await prisma.store.findUnique({ where: { id: storeId }, select: { slug: true } });
    const today = hubPromosToday(store?.slug ?? "");
    const places = await prisma.warehouse.findMany({ where: { storeId, isActive: true }, select: { id: true, code: true, name: true } });
    return {
      ...today,
      pages: today.pages.map(({ location, ...p }) => {
        const at = location ? places.find((w) => w.code?.toLowerCase() === location.toLowerCase()) : undefined;
        return { ...p, locationId: at?.id ?? null, store: at?.name ?? null };
      }),
    };
  }

  /**
   * GET /admin/orders/pulse?since=<ISO> — live order updates without refreshing the app. The tablet asks every
   * few seconds while the screen is on: orders placed or changed after `since` (oldest first, at most 20), and
   * `at`, the time to ask from next. Without `since` it only answers `at` (where to start). One small query,
   * kept for 3 s so several screens share it, and dropped by every order write (the "orders" cache namespace).
   */
  @Get("orders/pulse")
  async ordersPulse(@Req() req: Request & { user?: AuthPrincipal }, @Query("since") since?: string, @Headers("x-store-id") headerStoreId?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId } = await resolveTenant(user, headerStoreId, TENANT_ROLES.VIEW);
    const from = since && !Number.isNaN(Date.parse(since)) ? new Date(since) : null;
    const key = cacheKey("orders", storeId, "pulse", wallKey(), from?.toISOString() ?? "");
    const hit = await cacheGet<{ at: string | null; orders: unknown[] }>(key);
    if (hit) return { ...hit, storeId };
    let value: { at: string | null; orders: { updatedAt: Date }[] };
    if (!from) {
      const last = await prisma.order.findFirst({ where: { storeId, AND: [orderWall()] }, orderBy: { updatedAt: "desc" }, select: { updatedAt: true } });
      value = { at: (last?.updatedAt ?? new Date()).toISOString(), orders: [] };
    } else {
      const orders = await prisma.order.findMany({
        where: { storeId, updatedAt: { gt: from }, AND: [orderWall()] },
        orderBy: { updatedAt: "asc" },
        take: 20,
        select: {
          id: true, orderNumber: true, status: true, source: true, sourceChannel: true, sourcePage: true, externalRef: true,
          customerName: true, totalMinor: true, deliveryType: true, createdAt: true, updatedAt: true,
        },
      });
      value = { at: (orders.at(-1)?.updatedAt ?? from).toISOString(), orders };
    }
    await cacheSet(key, value, 3_000);
    return { ...value, storeId };
  }

  /**
   * GET /admin/orders/items — "Items in orders": every product in the matching orders, counted per stage
   * (to receive, in progress, out for delivery, done, cancelled/failed) with the orders that hold it.
   * Same filters as the list. `openAnyDay=1` (the "Today" view): orders still in progress count from every
   * day, done and cancelled ones only for the dates given, exactly like the Orders tabs.
   */
  @Get("orders/items")
  async orderItemsSummary(@Req() req: Request & { user?: AuthPrincipal }, @Query("from") from?: string, @Query("to") to?: string, @Query("openAnyDay") openAnyDay?: string, @Query("customer") customer?: string, @Query("source") source?: string, @Query("payment") payment?: string, @Query("fulfillment") fulfillment?: string, @Headers("x-store-id") headerStoreId?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId } = await resolveTenant(user, headerStoreId, TENANT_ROLES.VIEW);
    for (const [k, val] of [["from", from], ["to", to]] as const) {
      if (val !== undefined && Number.isNaN(Date.parse(val))) {
        throw new HttpException({ type: "validation", errors: [`${k} must be an ISO date`] }, HttpStatus.UNPROCESSABLE_ENTITY);
      }
    }
    const anyDay = openAnyDay === "1" || openAnyDay === "true";
    const key = cacheKey("orders", storeId, "items", wallKey(), from ?? "", to ?? "", anyDay ? "1" : "", customer ?? "", source ?? "", payment ?? "", fulfillment ?? "");
    const hit = await cacheGet<unknown>(key);
    if (hit) return { ...(hit as object), storeId };
    const and: Record<string, unknown>[] = [{ storeId }, orderWall()];
    if (customer) {
      and.push({ OR: [
        { customerName: { contains: customer, mode: "insensitive" } },
        { customerPhone: { contains: customer, mode: "insensitive" } },
        { orderNumber: { contains: customer, mode: "insensitive" } },
      ] });
    }
    if (source) and.push({ source });
    if (payment) and.push({ paymentMethod: payment });
    if (fulfillment) and.push({ fulfillmentType: fulfillment === "pickup" ? "PICKUP" : "DELIVERY" });
    const dates: Record<string, Date> = {};
    if (from) dates.gte = new Date(from);
    if (to) dates.lte = new Date(to);
    if (Object.keys(dates).length > 0) {
      and.push(anyDay ? { OR: [{ status: { in: OPEN_ITEM_STATUSES } }, { createdAt: dates }] } : { createdAt: dates });
    }
    const rows = await prisma.orderItem.findMany({
      where: { storeId, order: { AND: and } },
      take: 5000,
      select: {
        productId: true, productName: true, quantity: true,
        order: { select: { id: true, orderNumber: true, customerName: true, status: true, createdAt: true } },
      },
    });
    const value = summarizeOrderItems(rows);
    await cacheSet(key, value, 5_000);
    return { ...value, storeId };
  }

          /** GET /admin/orders/:id — full detail (items + history). */
  @Get("orders/:id")
  async orderDetail(@Req() req: Request & { user?: AuthPrincipal }, @Param("id") id: string, @Headers("x-store-id") headerStoreId?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId } = await resolveTenant(user, headerStoreId, TENANT_ROLES.VIEW);
    const detail = await this.ordersAdmin.detail(storeId, id);
    if (!detail) throw new HttpException({ type: "not_found", message: "Order not found" }, HttpStatus.NOT_FOUND);
    return detail;
  }

  /** PATCH /admin/orders/:id/status — transition with reason for manual overrides. */
  @Patch("orders/:id/status")
  async transitionOrder(
    @Req() req: Request & { user?: AuthPrincipal },
    @Param("id") id: string,
    @Body() body: { toStatus: OrderState; reason?: string },
    @Headers("x-store-id") headerStoreId?: string,
  ) {
    const user = req.user;
    requireUser(user);
        const ctx = await resolveTenant(user, headerStoreId, TENANT_ROLES.VIEW);
        const storeId = ctx.storeId;
        // Role-based transition permissions: sales agents may only move delivery states.
        const AGENT_ALLOWED = ["OUT_FOR_DELIVERY", "DELIVERED", "FAILED_DELIVERY"];
        if (ctx.role === "SALES_AGENT" && !AGENT_ALLOWED.includes(body.toStatus)) {
          throw new HttpException(
            { type: "forbidden", message: "Sales agents may only update delivery states" },
            HttpStatus.FORBIDDEN,
          );
        }
        const result = await this.ordersAdmin.transition(storeId, id, body.toStatus, body.reason, {
          type: ctx.role,
          id: user.sub,
        });
    if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
    return { ...result.value, storeId };
  }

  /** GET /admin/products — tenant-scoped product list with stock. Filters: search, categoryId, minPrice, maxPrice, active. */
  @Get("products")
  async listProducts(
    @Req() req: Request & { user?: AuthPrincipal },
    @Query("search") search?: string,
    @Query("categoryId") categoryId?: string,
    @Query("minPrice") minPrice?: string,
    @Query("maxPrice") maxPrice?: string,
    @Query("active") active?: string,
    @Headers("x-store-id") headerStoreId?: string,
    @Query("deleted") deletedQ?: string,
  ) {
    const user = req.user;
    requireUser(user);
        const { storeId, role } = await resolveTenant(user, headerStoreId, TENANT_ROLES.STOCK);
        // 2026-11-30 Products → Deleted: the deleted rice (whoever may delete may see them, to bring them back).
        const deleted = deletedQ === "1" || deletedQ === "true";
        if (deleted) await refuseProductEdit(storeId, role, "owner-only");
        const unfiltered = !search && !categoryId && minPrice === undefined && maxPrice === undefined && active === undefined && !deleted;
        const shownTo = <T,>(items: T): T => (seesCost(role) ? items : redactCost(items));
        // 2026-11-22: a store login's stock numbers are its own store's (wallKey: its own saved answer).
        const onlyLocationId = currentWall()?.locationId;
        if (unfiltered) {
          const hit = await cacheGet<unknown[]>(cacheKey("products", storeId, wallKey()));
          if (hit) return { products: shownTo(hit), storeId };
        }
        const items = await this.productsAdmin.listFiltered(storeId, {
          onlyLocationId,
          search,
          categoryId,
          minPriceMinor: minPrice ? Math.round(parseFloat(minPrice) * 100) : undefined,
          maxPriceMinor: maxPrice ? Math.round(parseFloat(maxPrice) * 100) : undefined,
          active: active === undefined ? undefined : active === "true",
          deleted,
        });
        if (unfiltered) await cacheSet(cacheKey("products", storeId, wallKey()), items, 30_000);
        return { products: shownTo(items), storeId };
  }

  /** GET /admin/products/categories — store categories. */
  @Get("products/categories")
  async listCategories(@Req() req: Request & { user?: AuthPrincipal }, @Headers("x-store-id") headerStoreId?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId } = await resolveTenant(user, headerStoreId, TENANT_ROLES.ADMIN);
    return { categories: await this.productsAdmin.listCategories(storeId) };
  }

  /** POST /admin/products — create product. */
  @Post("products")
  async createProduct(
    @Req() req: Request & { user?: AuthPrincipal },
    @Body() body: { name: string; sku: string; priceMinor: number; costMinor?: number; stock?: number; categorySlug?: string; categoryName?: string; stockBaseUnit?: string | null; stockBaseQuantity?: number | null; stockConversionFamily?: string | null; description?: string; barcode?: string | null; unit?: string | null; soldByWeight?: boolean; trackStock?: boolean; featured?: boolean; tags?: string[]; reorderThreshold?: number; stockLocationId?: string | null },
    @Headers("x-store-id") headerStoreId?: string,
  ) {
    const user = req.user;
    requireUser(user);
    const { storeId, role } = await resolveTenant(user, headerStoreId, TENANT_ROLES.ADMIN);
    await refuseProductEdit(storeId, role, "add");
    // Made on Products: at the store its opening stock goes to, else the login's own store.
    const maker = await loadActor(storeId, user.sub, role);
    // 2026-11-22: a manager's new rice and its opening stock are at their own store, never another.
    if (!seesAllStores(maker)) {
      const notHere = locationRefusal(maker, body?.stockLocationId || maker.homeLocationId);
      if (notHere) throw new HttpException({ type: "forbidden", message: notHere }, HttpStatus.FORBIDDEN);
      body = { ...body, stockLocationId: maker.homeLocationId };
    }
    const placeAt = await addedAtStore(storeId, maker, body?.stockLocationId ?? null);
    const result = await this.productsAdmin.create(storeId, body, user.sub, { locationId: placeAt, userId: user.sub, via: "PRODUCTS" });
        if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
        await cacheBust(cacheKey("products", storeId));
        await cacheBust(cacheKey("inventory", storeId));
        return result.value;
  }

  /** PATCH /admin/products/:id — update product + stock. */
  @Patch("products/:id")
  async updateProduct(
    @Req() req: Request & { user?: AuthPrincipal },
    @Param("id") id: string,
    @Body() body: Partial<{ name: string; sku: string; priceMinor: number; costMinor: number; stock?: number; categorySlug?: string; stockBaseUnit?: string | null; stockBaseQuantity?: number | null; stockConversionFamily?: string | null; description?: string; isActive?: boolean; barcode?: string | null; unit?: string | null; soldByWeight?: boolean; trackStock?: boolean; featured?: boolean; tags?: string[]; relatedProductIds?: string[]; upsellProductIds?: string[]; reorderThreshold?: number }>,
    @Headers("x-store-id") headerStoreId?: string,
    @Headers("x-changed-by") changedBy?: string,
  ) {
    const user = req.user;
    requireUser(user);
    const { storeId, role } = await resolveTenant(user, headerStoreId, TENANT_ROLES.ADMIN);
    const fullRights = await refuseProductEdit(storeId, role, "edit", body);
    // A price or cost saved from a voice card says so in its history (the same rights and checks as tapping).
    const result = await this.productsAdmin.update(storeId, id, body, user.sub, changedBy === "voice" ? { reason: "by voice" } : {});
        if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
        // The owner saving a counter-made item on its form has looked at it: its "Check" goes away.
        if (fullRights) await this.productsAdmin.markChecked(storeId, id, user.sub);
        await cacheBust(cacheKey("products", storeId));
        await cacheBust(cacheKey("inventory", storeId));
        return result.value;
      }

  /** POST /admin/products/:id/checked — the owner confirms a counter-made "New item" (its cost and price look right). */
  @Post("products/:id/checked")
  async productChecked(@Req() req: Request & { user?: AuthPrincipal }, @Param("id") id: string, @Headers("x-store-id") headerStoreId?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId, role } = await resolveTenant(user, headerStoreId, TENANT_ROLES.ADMIN);
    await refuseProductEdit(storeId, role, "owner-only");
    const done = await this.productsAdmin.markChecked(storeId, id, user.sub);
    await cacheBust(cacheKey("products", storeId));
    return { id, checked: true, changed: done };
  }

  /** GET /admin/products/:id/price-history — every cost and price change, newest first. */
  @Get("products/:id/price-history")
  async productPriceHistory(@Req() req: Request & { user?: AuthPrincipal }, @Param("id") id: string, @Headers("x-store-id") headerStoreId?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId, role } = await resolveTenant(user, headerStoreId, TENANT_ROLES.ADMIN);
    const result = await this.productsAdmin.priceHistory(storeId, id);
    if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
    // Staff see price changes, never cost changes.
    return seesCost(role) ? result.value : { rows: result.value.rows.filter((r) => r.field !== "COST") };
  }

  /** PUT /admin/products/:id/photo — body { dataUrl }: the product's picture (shrunk on the tablet first). */
  @Put("products/:id/photo")
  async setProductPhoto(@Req() req: Request & { user?: AuthPrincipal }, @Param("id") id: string, @Body() body: { dataUrl?: string }, @Headers("x-store-id") headerStoreId?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId, role } = await resolveTenant(user, headerStoreId, TENANT_ROLES.ADMIN);
    await refuseProductEdit(storeId, role, "price-or-photo");
    const result = await this.productsAdmin.setPhoto(storeId, id, body?.dataUrl);
    if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
    await cacheBust(cacheKey("products", storeId));
    await cacheBust(cacheKey("inventory", storeId));
    return result.value;
  }

  /** DELETE /admin/products/:id/photo — take the picture off. */
  @Delete("products/:id/photo")
  async removeProductPhoto(@Req() req: Request & { user?: AuthPrincipal }, @Param("id") id: string, @Headers("x-store-id") headerStoreId?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId, role } = await resolveTenant(user, headerStoreId, TENANT_ROLES.ADMIN);
    await refuseProductEdit(storeId, role, "price-or-photo");
    const result = await this.productsAdmin.removePhoto(storeId, id);
    if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
    await cacheBust(cacheKey("products", storeId));
    await cacheBust(cacheKey("inventory", storeId));
    return result.value;
  }

  /**
   * 2026-11-30 Products → Delete. POST /admin/products/delete-check { productIds } says which may go and
   * why not (stock left at a store, open orders); POST /admin/products/delete { productIds } deletes the
   * ones that may; POST /admin/products/restore { productIds } brings them back. Owner (or a manager with
   * full Products access).
   */
  @Post("products/delete-check")
  async productDeleteCheck(@Req() req: Request & { user?: AuthPrincipal }, @Body() body: { productIds?: unknown }, @Headers("x-store-id") headerStoreId?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId, role } = await resolveTenant(user, headerStoreId, TENANT_ROLES.ADMIN);
    await refuseProductEdit(storeId, role, "owner-only");
    const r = await deleteCheck(storeId, body?.productIds);
    if (!r.ok) throw new HttpException({ type: "validation", message: r.message, errors: [r.message] }, HttpStatus.UNPROCESSABLE_ENTITY);
    return { products: r.value };
  }

  @Post("products/delete")
  async productsDelete(@Req() req: Request & { user?: AuthPrincipal }, @Body() body: { productIds?: unknown }, @Headers("x-store-id") headerStoreId?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId, role } = await resolveTenant(user, headerStoreId, TENANT_ROLES.ADMIN);
    await refuseProductEdit(storeId, role, "owner-only");
    const r = await deleteProducts(storeId, user.sub, body?.productIds);
    if (!r.ok) throw new HttpException({ type: "validation", message: r.message, errors: [r.message] }, HttpStatus.UNPROCESSABLE_ENTITY);
    await cacheBust(cacheKey("products", storeId));
    await cacheBust(cacheKey("inventory", storeId));
    return r.value;
  }

  @Post("products/restore")
  async productsRestore(@Req() req: Request & { user?: AuthPrincipal }, @Body() body: { productIds?: unknown }, @Headers("x-store-id") headerStoreId?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId, role } = await resolveTenant(user, headerStoreId, TENANT_ROLES.ADMIN);
    await refuseProductEdit(storeId, role, "owner-only");
    const r = await restoreProducts(storeId, body?.productIds);
    if (!r.ok) throw new HttpException({ type: "validation", message: r.message, errors: [r.message] }, HttpStatus.UNPROCESSABLE_ENTITY);
    await cacheBust(cacheKey("products", storeId));
    await cacheBust(cacheKey("inventory", storeId));
    return r.value;
  }

  /**
   * 2026-11-30 POST /admin/products/hide-at { productIds, warehouseIds, hide }: hide (or show again) rice at
   * chosen stores. Owner: any store. A manager: only their own store. Heads and counters: refused.
   */
  @Post("products/hide-at")
  async productsHideAt(@Req() req: Request & { user?: AuthPrincipal }, @Body() body: { productIds?: unknown; warehouseIds?: unknown; hide?: unknown }, @Headers("x-store-id") headerStoreId?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId, role } = await resolveTenant(user, headerStoreId, TENANT_ROLES.ADMIN);
    if (typeof body?.hide !== "boolean") throw new HttpException({ type: "validation", message: "hide must be true or false", errors: ["hide must be true or false"] }, HttpStatus.UNPROCESSABLE_ENTITY);
    const why = hideRefusal(role, currentWall()?.locationId ?? null, cleanIds(body?.warehouseIds));
    if (why) throw new HttpException({ type: "forbidden", message: why }, HttpStatus.FORBIDDEN);
    const r = await setHiddenAt(storeId, user.sub, body?.productIds, body?.warehouseIds, body.hide);
    if (!r.ok) throw new HttpException({ type: "validation", message: r.message, errors: [r.message] }, HttpStatus.UNPROCESSABLE_ENTITY);
    await cacheBust(cacheKey("products", storeId));
    await cacheBust(cacheKey("inventory", storeId));
    return r.value;
  }

  /** DELETE /admin/products/:id — delete one rice (the same check as Products → Delete). */
  @Delete("products/:id")
  async removeProduct(@Req() req: Request & { user?: AuthPrincipal }, @Param("id") id: string, @Headers("x-store-id") headerStoreId?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId, role } = await resolveTenant(user, headerStoreId, TENANT_ROLES.ADMIN);
    await refuseProductEdit(storeId, role, "owner-only");
    const r = await deleteProducts(storeId, user.sub, [id]);
    if (!r.ok) throw new HttpException({ type: "not_found", message: r.message }, HttpStatus.NOT_FOUND);
    if (r.value.kept.length > 0) throw new HttpException({ type: "conflict", message: r.value.kept[0]!.blocks.join(" "), errors: r.value.kept[0]!.blocks }, HttpStatus.CONFLICT);
    await cacheBust(cacheKey("products", storeId));
    await cacheBust(cacheKey("inventory", storeId));
    return { id };
  }

  /** POST /admin/products/:id/kilo-item — body { on }: "Also sell per kilo" on a sack rice (makes / hides its kilo item). */
  @Post("products/:id/kilo-item")
  async setKiloItem(@Req() req: Request & { user?: AuthPrincipal }, @Param("id") id: string, @Body() body: { on?: unknown; force?: unknown }, @Headers("x-store-id") headerStoreId?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId, role } = await resolveTenant(user, headerStoreId, TENANT_ROLES.ADMIN);
    await refuseProductEdit(storeId, role, "owner-only");
    if (typeof body?.on !== "boolean") throw new HttpException({ type: "validation", errors: ["on must be true or false"] }, HttpStatus.BAD_REQUEST);
    const result = await this.productsAdmin.setKiloItem(storeId, id, body.on, body.force === true);
    if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
    await cacheBust(cacheKey("products", storeId));
    await cacheBust(cacheKey("inventory", storeId));
    return result.value;
  }

  /** PUT /admin/products/:id/rack-sacks — body { sackIds }: the sacks that can fill this kilo rice (a display rack). */
  @Put("products/:id/rack-sacks")
  async setRackSacks(@Req() req: Request & { user?: AuthPrincipal }, @Param("id") id: string, @Body() body: { sackIds?: unknown }, @Headers("x-store-id") headerStoreId?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId, role } = await resolveTenant(user, headerStoreId, TENANT_ROLES.ADMIN);
    await refuseProductEdit(storeId, role, "owner-only");
    const result = await this.productsAdmin.setRackSacks(storeId, id, body?.sackIds);
    if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
    await cacheBust(cacheKey("products", storeId));
    return result.value;
  }

  // ─────────────────────────────── Variants + add-ons (P2c admin) ───────────────────────────────

  /** POST /admin/products/:id/variants — create a variant on a product. */
  @Post("products/:id/variants")
  async addVariant(@Req() req: Request & { user?: AuthPrincipal }, @Param("id") id: string, @Body() body: { name: string; sku: string; priceMinor: number; costMinor?: number; stockBaseQuantity?: number; quantityOnHand?: number }, @Headers("x-store-id") headerStoreId?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId, role } = await resolveTenant(user, headerStoreId, TENANT_ROLES.ADMIN);
    await refuseProductEdit(storeId, role, "owner-only");
    const result = await this.productsAdmin.addVariant(storeId, id, body, user.sub);
    if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
    await cacheBust(cacheKey("products", storeId));
    await cacheBust(cacheKey("inventory", storeId));
    return result.value;
  }

  /** PATCH /admin/products/variants/:variantId — update a variant (incl. set on-hand stock). */
  @Patch("products/variants/:variantId")
  async updateVariant(@Req() req: Request & { user?: AuthPrincipal }, @Param("variantId") variantId: string, @Body() body: Partial<{ name: string; sku: string; priceMinor: number; costMinor: number; stockBaseQuantity: number | null; isActive: boolean; quantityOnHand: number }>, @Headers("x-store-id") headerStoreId?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId, role } = await resolveTenant(user, headerStoreId, TENANT_ROLES.ADMIN);
    await refuseProductEdit(storeId, role, "owner-only");
    const result = await this.productsAdmin.updateVariant(storeId, variantId, body);
    if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
    await cacheBust(cacheKey("products", storeId));
    await cacheBust(cacheKey("inventory", storeId));
    return result.value;
  }

  /** DELETE /admin/products/variants/:variantId — delete a variant (refused while reserved). */
  @Delete("products/variants/:variantId")
  async deleteVariant(@Req() req: Request & { user?: AuthPrincipal }, @Param("variantId") variantId: string, @Headers("x-store-id") headerStoreId?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId, role } = await resolveTenant(user, headerStoreId, TENANT_ROLES.ADMIN);
    await refuseProductEdit(storeId, role, "owner-only");
    const result = await this.productsAdmin.deleteVariant(storeId, variantId);
    if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
    await cacheBust(cacheKey("products", storeId));
    await cacheBust(cacheKey("inventory", storeId));
    return result.value;
  }

  /** POST /admin/products/:id/addons — create an add-on group with options. */
  @Post("products/:id/addons")
  async addAddon(@Req() req: Request & { user?: AuthPrincipal }, @Param("id") id: string, @Body() body: { name: string; required?: boolean; options?: { name: string; priceMinor: number }[] }, @Headers("x-store-id") headerStoreId?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId, role } = await resolveTenant(user, headerStoreId, TENANT_ROLES.ADMIN);
    await refuseProductEdit(storeId, role, "owner-only");
    const result = await this.productsAdmin.addAddon(storeId, id, body);
    if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
    await cacheBust(cacheKey("products", storeId));
    return result.value;
  }

  /** PATCH /admin/products/addons/options/:optionId — update an add-on option. */
  @Patch("products/addons/options/:optionId")
  async updateAddonOption(@Req() req: Request & { user?: AuthPrincipal }, @Param("optionId") optionId: string, @Body() body: Partial<{ name: string; priceMinor: number; isActive: boolean }>, @Headers("x-store-id") headerStoreId?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId, role } = await resolveTenant(user, headerStoreId, TENANT_ROLES.ADMIN);
    await refuseProductEdit(storeId, role, "owner-only");
    const result = await this.productsAdmin.updateAddonOption(storeId, optionId, body);
    if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
    await cacheBust(cacheKey("products", storeId));
    return result.value;
  }

  /** PATCH /admin/products/addons/:addonId — update an add-on group (name / required). */
  @Patch("products/addons/:addonId")
  async updateAddon(@Req() req: Request & { user?: AuthPrincipal }, @Param("addonId") addonId: string, @Body() body: Partial<{ name: string; required: boolean }>, @Headers("x-store-id") headerStoreId?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId, role } = await resolveTenant(user, headerStoreId, TENANT_ROLES.ADMIN);
    await refuseProductEdit(storeId, role, "owner-only");
    const result = await this.productsAdmin.updateAddon(storeId, addonId, body);
    if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
    await cacheBust(cacheKey("products", storeId));
    return result.value;
  }

  /** POST /admin/products/addons/:addonId/options — add an option to an existing group. */
  @Post("products/addons/:addonId/options")
  async addAddonOption(@Req() req: Request & { user?: AuthPrincipal }, @Param("addonId") addonId: string, @Body() body: { name: string; priceMinor: number }, @Headers("x-store-id") headerStoreId?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId, role } = await resolveTenant(user, headerStoreId, TENANT_ROLES.ADMIN);
    await refuseProductEdit(storeId, role, "owner-only");
    const result = await this.productsAdmin.addAddonOption(storeId, addonId, body);
    if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
    await cacheBust(cacheKey("products", storeId));
    return result.value;
  }

  /** DELETE /admin/products/addons/:addonId — delete an add-on group (cascades options). */
  @Delete("products/addons/:addonId")
  async deleteAddon(@Req() req: Request & { user?: AuthPrincipal }, @Param("addonId") addonId: string, @Headers("x-store-id") headerStoreId?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId, role } = await resolveTenant(user, headerStoreId, TENANT_ROLES.ADMIN);
    await refuseProductEdit(storeId, role, "owner-only");
    const result = await this.productsAdmin.deleteAddon(storeId, addonId);
    if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
    await cacheBust(cacheKey("products", storeId));
    return result.value;
  }

  /** DELETE /admin/products/addons/options/:optionId — delete one option. */
  @Delete("products/addons/options/:optionId")
  async deleteAddonOption(@Req() req: Request & { user?: AuthPrincipal }, @Param("optionId") optionId: string, @Headers("x-store-id") headerStoreId?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId, role } = await resolveTenant(user, headerStoreId, TENANT_ROLES.ADMIN);
    await refuseProductEdit(storeId, role, "owner-only");
    const result = await this.productsAdmin.deleteAddonOption(storeId, optionId);
    if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
    await cacheBust(cacheKey("products", storeId));
    return result.value;
  }

  /** GET /admin/counter-settings — the few switches counter staff may change (today: the shift rule). */
  @Get("counter-settings")
  async getCounterSettings(@Req() req: Request & { user?: AuthPrincipal }, @Headers("x-store-id") headerStoreId?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId, role } = await resolveTenant(user, headerStoreId, TENANT_ROLES.ADMIN);
    // 2026-11-20: the drawer rule is each store's own. A login tied to one store reads its store's.
    const actor = await loadActor(storeId, user.sub, role);
    const sw = await switchesAt(prisma, storeId, actor.homeLocationId);
    // canChange: the screen shows the switch greyed for a counter login.
    const canChange = actor.homeLocationId ? canManageLocation(actor, actor.homeLocationId) : seesAllStores(actor);
    return { storeId, locationId: actor.homeLocationId, requireOpenShift: sw.requireOpenShift, canChange };
  }

  /** PATCH /admin/counter-settings — change a counter switch. Only the listed keys are accepted. */
  @Patch("counter-settings")
  async updateCounterSettings(
    @Req() req: Request & { user?: AuthPrincipal },
    @Body() body: { requireOpenShift?: boolean },
    @Headers("x-store-id") headerStoreId?: string,
  ) {
    const user = req.user;
    requireUser(user);
    const { storeId, role } = await resolveTenant(user, headerStoreId, TENANT_ROLES.ADMIN);
    if (typeof body?.requireOpenShift !== "boolean") throw new HttpException({ type: "validation", errors: ["requireOpenShift must be true or false"] }, HttpStatus.BAD_REQUEST);
    // A login tied to one store changes only its own store's rule; a login with no store, the business's.
    const actor = await loadActor(storeId, user.sub, role);
    // 2026-12-01: a cash rule is not for counter logins. Same people as Settings → This store:
    // the owner, and the manager or head of the store. With no store: the owner only.
    if (actor.homeLocationId ? !canManageLocation(actor, actor.homeLocationId) : !seesAllStores(actor)) {
      throw new HttpException({ type: "forbidden", message: "Only the owner, the manager or the store head can change this" }, HttpStatus.FORBIDDEN);
    }
    await prisma.auditLog.create({ data: { storeId, actorType: "USER", actorId: user.sub, action: "store.settings", entityType: actor.homeLocationId ? "Warehouse" : "Store", entityId: actor.homeLocationId ?? storeId, after: { requireOpenShift: body.requireOpenShift } } });
    if (actor.homeLocationId) {
      await prisma.warehouse.updateMany({ where: { id: actor.homeLocationId, storeId }, data: { requireOpenShift: body.requireOpenShift } });
    } else {
      await prisma.storeSettings.upsert({
        where: { storeId },
        update: { requireOpenShift: body.requireOpenShift },
        create: { storeId, requireOpenShift: body.requireOpenShift },
      });
    }
    await cacheBust(cacheKey("settings", storeId));
    return { storeId, locationId: actor.homeLocationId, requireOpenShift: body.requireOpenShift };
  }

  /**
   * GET /admin/store-settings — "This store" in Settings: each store's own switches and details,
   * only for the stores this login may change (owner and manager: all; a store head: their own).
   */
  @Get("store-settings")
  async getStoreOwnSettings(@Req() req: Request & { user?: AuthPrincipal }, @Headers("x-store-id") headerStoreId?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId, role } = await resolveTenant(user, headerStoreId, TENANT_ROLES.VIEW);
    const actor = await loadActor(storeId, user.sub, role);
    const [business, rows, store] = await Promise.all([
      prisma.storeSettings.findUnique({ where: { storeId }, select: { dayOpenClose: true, requireOpenShift: true, hidePricePreOrder: true, orderNumberPrefix: true } }),
      prisma.warehouse.findMany({
        where: { storeId, isActive: true },
        orderBy: [{ code: "asc" }, { name: "asc" }],
        select: {
          id: true, name: true, code: true, type: true, address: true, facebookPageUrl: true,
          receiptName: true, receiptHeader: true, receiptFooter: true, receiptContact: true, dailySalesTargetMinor: true,
          dayOpenClose: true, requireOpenShift: true, hidePricePreOrder: true, sellPerKilo: true, orderPrefix: true,
        },
      }),
      prisma.store.findUnique({ where: { id: storeId }, select: { slug: true } }),
    ]);
    // What a sale's number starts with when the store has no own start: the business's, else the
    // first 6 letters of the hidden business code (slug), e.g. "test-bigasan" → TESTBI-000123.
    const businessPrefix = business?.orderNumberPrefix ?? null;
    const slugPrefix = (store?.slug ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
    // Kilo rice still on each shelf: the screen warns before "Sell per kilo here" is turned off.
    const kiloLeft = await prisma.stockLevel.groupBy({
      by: ["warehouseId"],
      where: { storeId, warehouseId: { in: rows.map((r) => r.id) }, quantityOnHand: { gt: 0 }, product: { stockBaseUnit: "g", stockBaseQuantity: 1 } },
      _sum: { quantityOnHand: true },
    });
    const gramsLeft = new Map(kiloLeft.map((k) => [k.warehouseId, k._sum.quantityOnHand ?? 0]));
    const places = rows.filter((r) => canManageLocation(actor, r.id)).map((r) => ({
      id: r.id, name: r.name, code: r.code, type: r.type, sells: r.type !== "WAREHOUSE",
      ...mergeSwitches(business, r),
      sellPerKilo: r.type !== "WAREHOUSE" && r.sellPerKilo, kiloGramsLeft: gramsLeft.get(r.id) ?? 0,
      address: r.address, facebookPageUrl: r.facebookPageUrl, receiptName: r.receiptName, receiptHeader: r.receiptHeader,
      receiptFooter: r.receiptFooter, receiptContact: r.receiptContact, dailySalesTargetMinor: r.dailySalesTargetMinor,
      orderPrefix: r.orderPrefix,
    }));
    if (!places.length) throw new HttpException({ type: "forbidden", message: "Only the owner, a manager or the head of a store can change a store's settings" }, HttpStatus.FORBIDDEN);
    return { storeId, places, businessPrefix, slugPrefix };
  }

  /** PATCH /admin/store-settings/:locationId — save one store's own switches and details. */
  @Patch("store-settings/:locationId")
  async updateStoreOwnSettings(
    @Req() req: Request & { user?: AuthPrincipal },
    @Param("locationId") locationId: string,
    @Body() body: Record<string, unknown>,
    @Headers("x-store-id") headerStoreId?: string,
  ) {
    const user = req.user;
    requireUser(user);
    const { storeId, role } = await resolveTenant(user, headerStoreId, TENANT_ROLES.VIEW);
    const actor = await loadActor(storeId, user.sub, role);
    const place = await prisma.warehouse.findFirst({ where: { id: locationId, storeId }, select: { id: true, type: true } });
    if (!place) throw new HttpException({ type: "not_found", message: "That store was not found" }, HttpStatus.NOT_FOUND);
    if (!canManageLocation(actor, place.id)) throw new HttpException({ type: "forbidden", message: actor.homeLocationId === place.id ? "Only the owner, a manager or the store head can change this store's settings" : "You can change only your own store's settings" }, HttpStatus.FORBIDDEN);
    const errors: string[] = [];
    const switches: Record<string, boolean> = {};
    for (const k of SWITCH_KEYS) {
      if (body?.[k] === undefined) continue;
      if (typeof body[k] !== "boolean") errors.push(`${k} must be true or false`); else switches[k] = body[k] as boolean;
    }
    if (body?.sellPerKilo !== undefined) {
      if (typeof body.sellPerKilo !== "boolean") errors.push("sellPerKilo must be true or false");
      else if (place.type === "WAREHOUSE" && body.sellPerKilo) errors.push("The warehouse does not sell, so it cannot sell per kilo");
      else switches.sellPerKilo = body.sellPerKilo;
    }
    const text = (k: string) => (body?.[k] === null || typeof body?.[k] === "string" ? { [k]: body[k] as string | null } : {});
    const target = body?.dailySalesTargetMinor;
    if (target !== undefined && target !== null && !(typeof target === "number" && Number.isInteger(target) && target >= 0)) errors.push("Daily sales target must be 0 or more");
    if (errors.length) throw new HttpException({ type: "validation", errors }, HttpStatus.BAD_REQUEST);
    // The details go through the same checks as Menu → Locations.
    const details = {
      ...text("address"), ...text("receiptName"), ...text("receiptHeader"), ...text("receiptFooter"), ...text("receiptContact"), ...text("orderPrefix"),
      ...(body?.facebookPageUrl === null || typeof body?.facebookPageUrl === "string" ? { facebookPageUrl: body.facebookPageUrl as string | null } : {}),
      ...(target === null || typeof target === "number" ? { dailySalesTargetMinor: target as number | null } : {}),
    };
    if (Object.keys(details).length) {
      const result = await this.warehouses.update(storeId, place.id, details);
      if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
    }
    const before = await prisma.warehouse.findUnique({ where: { id: place.id }, select: { dayOpenClose: true, requireOpenShift: true, hidePricePreOrder: true } });
    if (Object.keys(switches).length) await prisma.warehouse.update({ where: { id: place.id }, data: switches });
    // A record of who changed a store's settings (turning Open day / Z-read off included).
    const changed = Object.fromEntries(Object.entries(switches).filter(([k, v]) => before?.[k as keyof typeof before] !== v));
    if (Object.keys(changed).length || Object.keys(details).length) {
      await prisma.auditLog.create({ data: {
        storeId, actorType: "USER", actorId: user.sub, action: "store.settings", entityType: "Warehouse", entityId: place.id,
        before: Object.keys(changed).length ? Object.fromEntries(Object.keys(changed).map((k) => [k, before?.[k as keyof typeof before] ?? null])) : undefined,
        after: { ...changed, ...(Object.keys(details).length ? { details: Object.keys(details) } : {}) },
      } });
    }
    await cacheBust(cacheKey("settings", storeId));
    return { storeId, locationId: place.id, ok: true };
  }

  /** GET /admin/settings — store + settings + public link. */
  @Get("settings")
  async getSettings(@Req() req: Request & { user?: AuthPrincipal }, @Headers("x-store-id") headerStoreId?: string) {
    const user = req.user;
    requireUser(user);
        const { storeId, role } = await resolveTenant(user, headerStoreId, TENANT_ROLES.STOCK);
        // 2026-12-01: the web shop link's secret code is the owner's; a counter login gets the settings without it.
        const counter = await isCounterLogin(storeId, user.sub, role);
        const forLogin = <T extends { publicLink?: { slug: string; status: string } | null }>(s: T) =>
          counter && s.publicLink ? { ...s, publicLink: { slug: s.publicLink.slug, status: s.publicLink.status } } : s;
        const hit = await cacheGet<{ publicLink?: { slug: string; status: string } | null }>(cacheKey("settings", storeId));
        if (hit) return { ...forLogin(hit), storeId };
        const settings = await this.settingsAdmin.get(storeId);
        if (!settings) throw new HttpException({ type: "not_found", message: "Store not found" }, HttpStatus.NOT_FOUND);
        await cacheSet(cacheKey("settings", storeId), settings, 60_000);
        return { ...forLogin(settings), storeId };
  }

  /** PATCH /admin/settings — update store settings. */
  @Patch("settings")
  async updateSettings(
    @Req() req: Request & { user?: AuthPrincipal },
    @Body() body: {
      allowGuestOrders?: boolean; orderingPaused?: boolean; closedStoreMessage?: string | null;
      minOrderAmountMinor?: number; deliveryFeeMinor?: number; deliveryEnabled?: boolean;
      pickupEnabled?: boolean; orderCutoff?: string | null; maxOpenOrdersPerCustomer?: number;
      seniorPwdDiscountEnabled?: boolean;
      messengerConnected?: boolean; messengerPageId?: string | null;
      loyaltyOn?: boolean; loyaltyPointsPerPeso?: number; loyaltyWelcomeBonusPoints?: number; loyaltyExpiryMonths?: number;
      orderNumberPrefix?: string | null;
      privacyRetentionDays?: number;
      quotaPromoEnabled?: boolean; quotaPromoMinSacks?: number; quotaPromoOffMinor?: number; quotaPromoCategoryIds?: string[];
      managersFullProducts?: boolean;
    },
    @Headers("x-store-id") headerStoreId?: string,
  ) {
    const user = req.user;
    requireUser(user);
    const { storeId, role } = await resolveTenant(user, headerStoreId, TENANT_ROLES.ADMIN);
    // These settings change every store at once (VAT, credit, quota promo, online shop, Messenger): the owner's.
    // A store's own switches are on PATCH /admin/store-settings/:locationId.
    requireOwner(role);
    const result = await this.settingsAdmin.update(storeId, body);
        if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
        await cacheBust(cacheKey("settings", storeId));
        return { ...result.value, storeId };
  }

  /** PATCH /admin/store-name — the owner renames the business (the name at the top of the menu). */
  @Patch("store-name")
  async renameStore(
    @Req() req: Request & { user?: AuthPrincipal },
    @Body() body: { name?: unknown },
    @Headers("x-store-id") headerStoreId?: string,
  ) {
    const user = req.user;
    requireUser(user);
    const { storeId, role } = await resolveTenant(user, headerStoreId, TENANT_ROLES.MANAGE);
    if (role !== "OWNER" && role !== "PLATFORM_ADMIN") throw new HttpException({ type: "forbidden", message: "Only the owner can change the business name" }, HttpStatus.FORBIDDEN);
    const result = await this.settingsAdmin.rename(storeId, typeof body?.name === "string" ? body.name : "", user!.sub);
    if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
    await cacheBust(cacheKey("settings", storeId));
    return { ...result.value, storeId };
  }

  /**
   * GET /admin/feature-lock — the PIN lock: which screens ask for the lock PIN, for the owner and
   * for staff, plus the salted hash the tablet checks the PIN against (so it works offline).
   */
  @Get("feature-lock")
  async getFeatureLock(@Req() req: Request & { user?: AuthPrincipal }, @Headers("x-store-id") headerStoreId?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId, role } = await resolveTenant(user, headerStoreId, TENANT_ROLES.VIEW_OR_STOCK);
    const row = await prisma.storeSettings.findUnique({ where: { storeId }, select: { featureLock: true } });
    const lock = readFeatureLock(row?.featureLock);
    const base = lock ? { storeId, on: true, ...lock } : { storeId, on: false, owner: [] as string[], staff: [] as string[] };
    // Each store's own lock: a login tied to one store gets only its store's lock; the stores this
    // login may set are listed with their names, for Settings → PIN lock.
    const actor = await loadActor(storeId, user.sub, role);
    const all = readLocationLocks(row?.featureLock);
    const oneStore = isOneStoreLogin(actor);
    const locations: Record<string, LocationLock> = {};
    for (const [id, l] of Object.entries(all)) if (!oneStore || id === actor.homeLocationId) locations[id] = l;
    const places = await prisma.warehouse.findMany({ where: { storeId, isActive: true }, select: { id: true, name: true }, orderBy: { name: "asc" } });
    return { ...base, locations, places: places.filter((p) => canSetLocationLock(actor, p.id)) };
  }

  /**
   * PUT /admin/feature-lock/location/:locationId — one store's own PIN lock (2026-11-20): a lock PIN
   * and the screens that ask for it at that store. The owner and a manager may set any store; the
   * head of a store only its own. Once that store has a lock, a manager or head needs its current
   * lock PIN, the owner's lock PIN, or their own password; the owner of the app can reset it with
   * no old PIN (the owner asked for this, for when a manager forgets the store PIN).
   */
  @Put("feature-lock/location/:locationId")
  async putLocationLock(
    @Req() req: Request & { user?: AuthPrincipal },
    @Param("locationId") locationId: string,
    @Body() body: { current?: unknown; newPin?: unknown; screens?: unknown; off?: unknown },
    @Headers("x-store-id") headerStoreId?: string,
  ) {
    const user = req.user;
    requireUser(user);
    const { storeId, role } = await resolveTenant(user, headerStoreId, TENANT_ROLES.VIEW);
    const actor = await loadActor(storeId, user.sub, role);
    const place = await prisma.warehouse.findFirst({ where: { id: locationId, storeId }, select: { id: true } });
    if (!place) throw new HttpException({ type: "not_found", message: "That store was not found" }, HttpStatus.NOT_FOUND);
    if (!canSetLocationLock(actor, locationId)) throw new HttpException({ type: "forbidden", message: "Only the owner, a manager or the head of this store can change its PIN lock" }, HttpStatus.FORBIDDEN);
    const row = await prisma.storeSettings.findUnique({ where: { storeId }, select: { featureLock: true } });
    const ownerLock = readFeatureLock(row?.featureLock);
    const locations = readLocationLocks(row?.featureLock);
    const existing = locations[locationId];
    const current = typeof body?.current === "string" ? body.current : "";
    // The owner (or platform admin) resets a store's PIN when its head forgot it: no old PIN needed.
    const ownerSignedIn = ["OWNER", "STORE_OWNER", "PLATFORM_ADMIN"].includes(actor.role);
    if (existing && !ownerSignedIn && !lockPinMatches(existing, current) && !(ownerLock && lockPinMatches(ownerLock, current))) {
      const me = await prisma.user.findUnique({ where: { id: user.sub }, select: { passwordHash: true } });
      const pwOk = !!current && !!me?.passwordHash && (await verifyPassword(current, me.passwordHash));
      if (!pwOk) throw new HttpException({ type: "unauthorized", message: "The current store PIN (or your password) is not right" }, HttpStatus.FORBIDDEN);
    }
    if (body?.off === true) {
      delete locations[locationId];
    } else {
      const newPin = typeof body?.newPin === "string" ? body.newPin : "";
      if (newPin && !/^\d{4}$/.test(newPin)) throw new HttpException({ type: "validation", errors: ["The store PIN must be 4 digits"] }, HttpStatus.BAD_REQUEST);
      if (!existing && !newPin) throw new HttpException({ type: "validation", errors: ["Choose a 4-digit store PIN first"] }, HttpStatus.BAD_REQUEST);
      const secret = newPin ? newLockSecret(newPin) : { salt: existing!.salt, hash: existing!.hash, iterations: existing!.iterations };
      locations[locationId] = { ...secret, screens: cleanScreenIds(body?.screens) ?? existing?.screens ?? [], updatedAt: new Date().toISOString() };
    }
    const json = writeFeatureLock(ownerLock, locations);
    const value = json ? (json as Prisma.InputJsonValue) : Prisma.DbNull;
    await prisma.storeSettings.upsert({ where: { storeId }, update: { featureLock: value }, create: { storeId, featureLock: value } });
    const mine = locations[locationId];
    return { storeId, locationId, on: !!mine, ...(mine ? { lock: mine } : {}) };
  }

  /**
   * PUT /admin/feature-lock — owner only. Set the lock PIN and the two screen lists, or turn the
   * lock off. Once a lock exists, every change needs the current lock PIN or the owner's password
   * (for a forgotten PIN).
   */
  @Put("feature-lock")
  async putFeatureLock(
    @Req() req: Request & { user?: AuthPrincipal },
    @Body() body: { current?: unknown; newPin?: unknown; owner?: unknown; staff?: unknown; off?: unknown },
    @Headers("x-store-id") headerStoreId?: string,
  ) {
    const user = req.user;
    requireUser(user);
    const { storeId, role } = await resolveTenant(user, headerStoreId, TENANT_ROLES.MANAGE);
    if (role !== "OWNER" && role !== "PLATFORM_ADMIN") throw new HttpException({ type: "forbidden", message: "Only the owner can change the PIN lock" }, HttpStatus.FORBIDDEN);
    const row = await prisma.storeSettings.findUnique({ where: { storeId }, select: { featureLock: true } });
    const existing = readFeatureLock(row?.featureLock);
    const current = typeof body?.current === "string" ? body.current : "";
    if (existing && !lockPinMatches(existing, current)) {
      const me = await prisma.user.findUnique({ where: { id: user!.sub }, select: { passwordHash: true } });
      const pwOk = !!current && !!me?.passwordHash && (await verifyPassword(current, me.passwordHash));
      if (!pwOk) throw new HttpException({ type: "unauthorized", message: "The current lock PIN (or your password) is not right" }, HttpStatus.FORBIDDEN);
    }
    if (body?.off === true) {
      // The stores' own locks stay when the owner turns their lock off.
      const keep = writeFeatureLock(null, readLocationLocks(row?.featureLock));
      const value = keep ? (keep as Prisma.InputJsonValue) : Prisma.DbNull;
      await prisma.storeSettings.upsert({ where: { storeId }, update: { featureLock: value }, create: { storeId, featureLock: value } });
      return { storeId, on: false, owner: [], staff: [] };
    }
    const newPin = typeof body?.newPin === "string" ? body.newPin : "";
    if (newPin && !/^\d{4}$/.test(newPin)) throw new HttpException({ type: "validation", errors: ["The lock PIN must be 4 digits"] }, HttpStatus.BAD_REQUEST);
    if (!existing && !newPin) throw new HttpException({ type: "validation", errors: ["Choose a 4-digit lock PIN first"] }, HttpStatus.BAD_REQUEST);
    const secret = newPin ? newLockSecret(newPin) : { salt: existing!.salt, hash: existing!.hash, iterations: existing!.iterations };
    const lock = {
      ...secret,
      owner: cleanScreenIds(body?.owner) ?? existing?.owner ?? [],
      staff: cleanScreenIds(body?.staff) ?? existing?.staff ?? [],
      updatedAt: new Date().toISOString(),
    };
    const json = writeFeatureLock(lock, readLocationLocks(row?.featureLock)) as Prisma.InputJsonValue;
    await prisma.storeSettings.upsert({ where: { storeId }, update: { featureLock: json }, create: { storeId, featureLock: json } });
    return { storeId, on: true, ...lock };
  }

  /** GET /admin/privacy/retention — dry-run preview. */
  @Get("privacy/retention")
  async retentionPreview(@Req() req: Request & { user?: AuthPrincipal }, @Headers("x-store-id") headerStoreId?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId } = await resolveTenant(user, headerStoreId, TENANT_ROLES.VIEW);
    const result = await this.privacyRetention.preview(storeId);
    if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
    return { storeId, ...result.value };
  }

  /** POST /admin/privacy/retention/purge — explicit, audited purge. */
  @Post("privacy/retention/purge")
  async retentionPurge(@Req() req: Request & { user?: AuthPrincipal }, @Headers("x-store-id") headerStoreId?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId, role } = await resolveTenant(user, headerStoreId, TENANT_ROLES.OWNER_MANAGER);
    requireOwner(role);
    const result = await this.privacyRetention.purge(storeId, user.sub);
    if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
    return result.value;
  }

  /** PATCH /admin/store-link — update store link branding (P8). */
  @Patch("store-link")
  async updateStoreLink(
    @Req() req: Request & { user?: AuthPrincipal },
    @Body() body: { accentColor?: string; bannerText?: string | null; shareMessage?: string | null; logoUrl?: string | null },
    @Headers("x-store-id") headerStoreId?: string,
  ) {
    const user = req.user;
    requireUser(user);
    const { storeId } = await resolveTenant(user, headerStoreId, TENANT_ROLES.MANAGE);
    const result = await this.settingsAdmin.updateLink(storeId, body);
    if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
    // The Store Link screen reads GET /admin/settings, kept for a minute: without this it went on showing the old link.
    await cacheBust(cacheKey("settings", storeId));
    return { ...result.value, storeId };
  }

  /** POST /admin/store-link/rotate — rotate the public-link access token (revokes old, reactivates). */
  @Post("store-link/rotate")
  async rotateStoreLink(@Req() req: Request & { user?: AuthPrincipal }, @Headers("x-store-id") headerStoreId?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId } = await resolveTenant(user, headerStoreId, TENANT_ROLES.MANAGE);
    const result = await rotateStoreLinkToken(storeId);
    if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
    // The Store Link screen reads GET /admin/settings, kept for a minute: without this it went on showing the old link.
    await cacheBust(cacheKey("settings", storeId));
    return { ...result.value, storeId };
  }

  /** POST /admin/store-link/revoke — revoke the public link (storefront 404s until rotated). */
  @Post("store-link/revoke")
  async revokeStoreLink(@Req() req: Request & { user?: AuthPrincipal }, @Headers("x-store-id") headerStoreId?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId } = await resolveTenant(user, headerStoreId, TENANT_ROLES.MANAGE);
    const result = await revokeStoreLink(storeId);
    if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
    // The Store Link screen reads GET /admin/settings, kept for a minute: without this it went on showing the old link.
    await cacheBust(cacheKey("settings", storeId));
    return { ...result.value, storeId };
  }

  /** POST /admin/agent-login — { on }: open or close the Sales agent sign-in (the owner; audited). */
  @Post("agent-login")
  async setAgentLogin(@Req() req: Request & { user?: AuthPrincipal }, @Body() body: { on?: unknown }, @Headers("x-store-id") headerStoreId?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId } = await resolveTenant(user, headerStoreId, TENANT_ROLES.MANAGE);
    if (typeof body?.on !== "boolean") throw new HttpException({ type: "validation", errors: ["Agent sign-in: open or closed"] }, HttpStatus.UNPROCESSABLE_ENTITY);
    const result = await setAgentLogin(storeId, user.sub, "USER", body.on);
    if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
    await cacheBust(cacheKey("settings", storeId));
    return { ...result.value, storeId };
  }

  /** GET /admin/vouchers — list store vouchers with redemption counts. */
  @Get("vouchers")
  async listVouchers(@Req() req: Request & { user?: AuthPrincipal }, @Headers("x-store-id") headerStoreId?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId } = await resolveTenant(user, headerStoreId, TENANT_ROLES.ADMIN);
    return { vouchers: await this.vouchersAdmin.list(storeId), storeId };
  }

  /** POST /admin/vouchers — create a voucher. */
  @Post("vouchers")
  async createVoucher(
    @Req() req: Request & { user?: AuthPrincipal },
    @Body() body: {
      code: string; discountMinor?: number; type?: "fixed" | "percent" | "free_delivery"; percentBp?: number;
      minOrderMinor?: number; maxRedemptions?: number | null; perCustomerLimit?: number | null;
      firstOrderOnly?: boolean; scopeType?: "all" | "product" | "category"; scopeSku?: string; scopeCategorySlug?: string;
      stackable?: boolean; startsAt?: string | null; expiresAt?: string | null; description?: string | null;
    },
    @Headers("x-store-id") headerStoreId?: string,
  ) {
    const user = req.user;
    requireUser(user);
    const { storeId } = await resolveTenant(user, headerStoreId, TENANT_ROLES.ADMIN);
    const result = await this.vouchersAdmin.create(storeId, {
      code: body.code,
      discountMinor: body.discountMinor,
      type: body.type,
      percentBp: body.percentBp,
      minOrderMinor: body.minOrderMinor,
      maxRedemptions: body.maxRedemptions,
      perCustomerLimit: body.perCustomerLimit,
      firstOrderOnly: body.firstOrderOnly,
      scopeType: body.scopeType,
      scopeSku: body.scopeSku,
      scopeCategorySlug: body.scopeCategorySlug,
      stackable: body.stackable,
      startsAt: body.startsAt ? new Date(body.startsAt) : null,
      expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
      description: body.description,
    });
    if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
    return result.value;
  }

  /** PATCH /admin/vouchers/:id — toggle active or edit discount. */
  @Patch("vouchers/:id")
  async updateVoucher(
    @Req() req: Request & { user?: AuthPrincipal },
    @Param("id") id: string,
    @Body() body: Partial<{ isActive: boolean; discountMinor: number; maxRedemptions: number | null; type: "fixed" | "percent" | "free_delivery"; percentBp: number; perCustomerLimit: number | null; firstOrderOnly: boolean; scopeType: "all" | "product" | "category"; scopeSku: string; scopeCategorySlug: string; stackable: boolean; minOrderMinor: number; description: string | null; startsAt: string | null; expiresAt: string | null }>,
    @Headers("x-store-id") headerStoreId?: string,
  ) {
    const user = req.user;
    requireUser(user);
    const { storeId } = await resolveTenant(user, headerStoreId, TENANT_ROLES.ADMIN);
    const { startsAt, expiresAt, ...rest } = body;
    const result = await this.vouchersAdmin.update(storeId, id, {
      ...rest,
      ...(startsAt !== undefined ? { startsAt: startsAt ? new Date(startsAt) : null } : {}),
      ...(expiresAt !== undefined ? { expiresAt: expiresAt ? new Date(expiresAt) : null } : {}),
    });
    if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
    return result.value;
  }

  /** GET /admin/customers — store customers. Filters: search, approvalStatus, onlyUtang. */
  @Get("customers")
  async listCustomers(
    @Req() req: Request & { user?: AuthPrincipal },
    @Query("search") search?: string,
    @Query("approvalStatus") approvalStatus?: string,
    @Query("onlyUtang") onlyUtang?: string,
    @Headers("x-store-id") headerStoreId?: string,
  ) {
    const user = req.user;
    requireUser(user);
    const { storeId } = await resolveTenant(user, headerStoreId, TENANT_ROLES.ADMIN);
    const customers = await this.loyalty.adminCustomers(storeId, {
      search,
      approvalStatus,
      onlyUtang: onlyUtang === "true",
    });
    const tagOf = await addedTagReader(storeId, customers);
    // 2026-11-21: A to Z by name (capitals and spaces ignored), the same order on every customer list.
    const az = (n: string | null | undefined) => (n ?? "").trim().toLowerCase();
    return {
      customers: customers.map((sc) => {
              const row = LoyaltyService.toAdminRow(sc);
              return { ...row, loyaltyPoints: sc.loyaltyBalancePoints, ...tagOf(sc) };
            }).sort((a, b) => az(a.name).localeCompare(az(b.name)) || az(a.phone).localeCompare(az(b.phone))),
      storeId,
    };
  }

  /** POST /admin/customers — create a customer (find-or-create global by phone/email, then store profile). */
  @Post("customers")
  async createCustomer(
    @Req() req: Request & { user?: AuthPrincipal },
    @Body() body: { name: string; phone?: string; email?: string; address?: string; creditApproved?: boolean; creditLimitMinor?: number; creditUnlimited?: boolean; locationId?: string },
    @Headers("x-store-id") headerStoreId?: string,
  ) {
    const user = req.user;
    requireUser(user);
    const { storeId, role } = await resolveTenant(user, headerStoreId, TENANT_ROLES.ADMIN);
    // Anyone on the counter can add a customer on credit (no limit); only the owner/manager sets a limit.
    if (body?.creditLimitMinor !== undefined && !(["OWNER", "STORE_OWNER", "MANAGER", "PLATFORM_ADMIN"] as string[]).includes(role)) {
      throw new HttpException({ type: "forbidden", message: "Only the owner or manager can set a credit limit" }, HttpStatus.FORBIDDEN);
    }
    // Kept with the customer: the store the screen is at (else the login's own store), who, and "Customers".
    const actor = await loadActor(storeId, user.sub, role);
    const where = { locationId: await addedAtStore(storeId, actor, typeof body?.locationId === "string" ? body.locationId : null), userId: user.sub, via: "CUSTOMERS" as const };
    const result = await this.loyalty.createCustomer(storeId, body, where);
    if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
    await cacheBust(cacheKey("customers", storeId));
    return { ...result.value, storeId };
  }

  /** GET /admin/customers/export.csv — customer list + balances (owner/manager). (Must precede customers/:id.) */
  @Get("customers/export.csv")
  async exportCustomersCsv(@Req() req: Request & { user?: AuthPrincipal }, @Headers("x-store-id") headerStoreId?: string, @Res() res?: any) {
    const user = req.user;
    requireUser(user);
    const { storeId } = await resolveTenant(user, headerStoreId, TENANT_ROLES.ADMIN);
    const customers = await this.loyalty.adminCustomers(storeId, {});
    const tagOf = await addedTagReader(storeId, customers);
    const rows = customers.map((sc) => ({
      name: sc.customer.name ?? "",
      email: sc.customer.email ?? "",
      phone: sc.customer.phone ?? "",
      approvalStatus: sc.approvalStatus,
      loyaltyPoints: sc.loyaltyBalancePoints,
      creditApproved: sc.creditApproved,
      creditLimitPesos: (sc.creditLimitMinor / 100).toFixed(2),
      utangBalancePesos: (sc.creditBalanceMinor / 100).toFixed(2),
      joinedAt: sc.createdAt.toISOString(),
      addedAt: tagOf(sc).addedAt?.name ?? "",
    }));
    const esc = (v: string | number | boolean) => {
      const s = String(v);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const header = ["name", "email", "phone", "approvalStatus", "loyaltyPoints", "creditApproved", "creditLimitPesos", "utangBalancePesos", "joinedAt", "addedAt"];
    const csv = [header.join(","), ...rows.map((r) => header.map((h) => esc(r[h as keyof typeof r])).join(","))].join("\n");
    res?.setHeader?.("Content-Type", "text/csv; charset=utf-8");
    res?.setHeader?.("Content-Disposition", `attachment; filename="customers-${new Date().toISOString().slice(0, 10)}.csv"`);
    return res?.send?.(csv) ?? csv;
  }

  /** GET /admin/customers/:id — full profile (orders, utang, loyalty). */
  @Get("customers/:id")
  async customerProfile(@Req() req: Request & { user?: AuthPrincipal }, @Param("id") id: string, @Headers("x-store-id") headerStoreId?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId } = await resolveTenant(user, headerStoreId, TENANT_ROLES.ADMIN);
    const profile = await this.loyalty.adminCustomerProfile(storeId, id);
    if (!profile) throw new HttpException({ type: "not_found", message: "Customer not found" }, HttpStatus.NOT_FOUND);
    return profile;
  }

  /** GET /admin/customers/:id/loyalty — ledger for one customer. */
  @Get("customers/:id/loyalty")
  async customerLoyalty(@Req() req: Request & { user?: AuthPrincipal }, @Param("id") id: string, @Headers("x-store-id") headerStoreId?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId } = await resolveTenant(user, headerStoreId, TENANT_ROLES.ADMIN);
    const sc = await prisma.storeCustomer.findFirst({ where: { id, storeId } });
    if (!sc) throw new HttpException({ type: "not_found", message: "Customer not found" }, HttpStatus.NOT_FOUND);
    const ledger = await this.loyalty.customerLedger(storeId, sc.customerId);
    return ledger;
  }

  /** PATCH /admin/customers/:id — update name/phone/email + credit limit. */
  @Patch("customers/:id")
  async updateCustomer(
    @Req() req: Request & { user?: AuthPrincipal },
    @Param("id") id: string,
    @Body() body: { name?: string; phone?: string; email?: string; address?: string; creditLimitMinor?: number; creditUnlimited?: boolean },
    @Headers("x-store-id") headerStoreId?: string,
  ) {
    const user = req.user;
    requireUser(user);
    const { storeId, role } = await resolveTenant(user, headerStoreId, TENANT_ROLES.ADMIN);
    if ((body?.creditLimitMinor !== undefined || body?.creditUnlimited !== undefined) && !(["OWNER", "STORE_OWNER", "MANAGER", "PLATFORM_ADMIN"] as string[]).includes(role)) {
      throw new HttpException({ type: "forbidden", message: "Only the owner or manager can change a credit limit" }, HttpStatus.FORBIDDEN);
    }
    const result = await this.loyalty.updateCustomer(storeId, id, body);
    if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
    await cacheBust(cacheKey("customers", storeId));
    return { ...result.value, storeId };
  }

  /** POST /admin/customers/:id/loyalty/adjust — manual points adjustment (never below 0). */
  @Post("customers/:id/loyalty/adjust")
  async adjustPoints(
    @Req() req: Request & { user?: AuthPrincipal },
    @Param("id") id: string,
    @Body() body: { delta: number; note: string },
    @Headers("x-store-id") headerStoreId?: string,
  ) {
    const user = req.user;
    requireUser(user);
    const { storeId } = await resolveTenant(user, headerStoreId, TENANT_ROLES.ADMIN);
    const result = await this.loyalty.adjustPoints(storeId, id, body.delta, body.note);
    if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
    return result.value;
  }

  /** POST /admin/loyalty/expire - P3h: FIFO-expire points older than the store's window
   *  (loyaltyExpiryMonths). A scheduler/cron should call this daily; returns counts. */
  @Post("loyalty/expire")
  async expireLoyaltyPoints(@Req() req: Request & { user?: AuthPrincipal }, @Headers("x-store-id") headerStoreId?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId } = await resolveTenant(user, headerStoreId, TENANT_ROLES.ADMIN);
    const result = await this.loyalty.expirePoints(storeId);
    await cacheBust(cacheKey("customers", storeId));
    return result;
  }

  /** POST /admin/carts/expire - P3j: abandoned-cart recovery. Marks expired OPEN carts
   *  ABANDONED and enqueues a cart.abandoned outbox event per cart. Cron-able. */
  @Post("carts/expire")
  async expireCarts(@Req() req: Request & { user?: AuthPrincipal }, @Headers("x-store-id") headerStoreId?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId } = await resolveTenant(user, headerStoreId, TENANT_ROLES.ADMIN);
    return this.cartsRecovery.expireAbandoned(storeId);
  }

  /**
   * PATCH /admin/orders/:id/items — Orders → Change items: products, how many and the price of each
   * (a changed price needs its reason). Held counter orders (POS hold, pre-order) are edited the way POS and
   * Pre-order edit them; every other open order (shop link, SE Corp Hub, agent) by the order edit (W1).
   */
  @Patch("orders/:id/items")
  async orderItems(
    @Req() req: Request & { user?: AuthPrincipal },
    @Param("id") id: string,
    @Body() body: { items: OrderEditLine[]; dropGifts?: boolean },
    @Headers("x-store-id") headerStoreId?: string,
  ) {
    const user = req.user;
    requireUser(user);
    const { storeId, role } = await resolveTenant(user, headerStoreId, TENANT_ROLES.VIEW);
    const held = await prisma.order.findFirst({ where: { id, storeId, status: "ON_HOLD", source: { in: ["pos", "PRE_ORDER"] } }, select: { source: true } });
    if (held) {
      // The full login (role + home store): a pre-order is changed only by its own store, or the owner.
      const edited = await this.pos.replaceItems(storeId, await loadActor(storeId, user.sub, role), id, { items: body?.items ?? [] } as PosHoldItemsRequest, { source: held.source as "pos" | "PRE_ORDER" });
      if (!edited.ok) throw new HttpException(edited.error, statusFor(edited.error));
      await cacheBust(cacheKey("products", storeId));
      await cacheBust(cacheKey("orders", storeId));
      return { id, status: "ON_HOLD", totalMinor: edited.value.totalMinor, storeId };
    }
    const result = await this.ordersAdmin.replaceOrderItems(storeId, id, body?.items ?? [], user.sub, role, { dropGifts: body?.dropGifts === true });
    if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
    // A Facebook order: do its prices and discounts still fit what is on it now? (The change is saved either way.)
    const promoCheck = await checkPromos(prisma, askHubCheck, storeId, id);
    if (promoCheck) await cacheBust(cacheKey("orders", storeId));
    return { ...result.value, storeId, promoCheck };
  }

  /**
   * POST /admin/orders/:id/promo-check — a changed Facebook order whose prices or discounts should now be different.
   * "again" asks SE Corp Hub once more (anyone who may change the order); "apply" takes the new amounts and "keep"
   * the old ones: the owner or a manager only.
   */
  @Post("orders/:id/promo-check")
  @HttpCode(200)
  async orderPromoCheck(
    @Req() req: Request & { user?: AuthPrincipal },
    @Param("id") id: string,
    @Body() body: { action?: string },
    @Headers("x-store-id") headerStoreId?: string,
  ) {
    const user = req.user;
    requireUser(user);
    const action = body?.action;
    if (action !== "again" && action !== "apply" && action !== "keep") {
      throw new HttpException({ type: "validation", errors: ["action must be again, apply or keep"] }, HttpStatus.UNPROCESSABLE_ENTITY);
    }
    const { storeId, role } = await resolveTenant(user, headerStoreId, action === "again" ? TENANT_ROLES.VIEW : TENANT_ROLES.OWNER_MANAGER);
    // Step 6: a store login works on its own store's orders only.
    const order = await prisma.order.findFirst({ where: { id, storeId, AND: [orderWall()] }, select: { totalMinor: true } });
    if (!order) throw new HttpException({ type: "not_found", message: "Order not found" }, HttpStatus.NOT_FOUND);
    let totalMinor = order.totalMinor;
    let promoCheck = null;
    if (action === "again") promoCheck = await checkPromos(prisma, askHubCheck, storeId, id);
    else {
      const done = await decidePromos(prisma, (...args) => this.ordersAdmin.replaceOrderItems(...args), storeId, id, action, { id: user.sub, role });
      if (!done.ok) throw new HttpException(done.error, statusFor(done.error));
      totalMinor = done.value.totalMinor;
    }
    await cacheBust(cacheKey("orders", storeId));
    return { id, storeId, totalMinor, promoCheck };
  }

  /** POST /admin/orders/:id/send-for-delivery — W1: one-tap advance to OUT_FOR_DELIVERY. */
  @Post("orders/:id/send-for-delivery")
  async orderSendForDelivery(@Req() req: Request & { user?: AuthPrincipal }, @Param("id") id: string, @Headers("x-store-id") headerStoreId?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId } = await resolveTenant(user, headerStoreId, TENANT_ROLES.VIEW);
    const result = await this.ordersAdmin.sendForDelivery(storeId, id);
    if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
    return { ...result.value, storeId };
  }

  /** POST /admin/orders/:id/complete-now — W1: pickup/POS → COMPLETED directly. */
  @Post("orders/:id/complete-now")
  async orderCompleteNow(@Req() req: Request & { user?: AuthPrincipal }, @Param("id") id: string, @Headers("x-store-id") headerStoreId?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId } = await resolveTenant(user, headerStoreId, TENANT_ROLES.VIEW);
    const result = await this.ordersAdmin.completeNow(storeId, id, user.sub);
    if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
    return { ...result.value, storeId };
  }

  /** GET /admin/analytics/summary — dashboard KPIs. */
  @Get("analytics/summary")
  async analyticsSummary(@Req() req: Request & { user?: AuthPrincipal }, @Headers("x-store-id") headerStoreId?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId } = await resolveTenant(user, headerStoreId, TENANT_ROLES.ADMIN);
    return { ...(await this.analytics.summary(storeId)), storeId };
  }

  /** GET /admin/analytics/status — order status funnel. */
  @Get("analytics/status")
  async analyticsStatus(@Req() req: Request & { user?: AuthPrincipal }, @Headers("x-store-id") headerStoreId?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId } = await resolveTenant(user, headerStoreId, TENANT_ROLES.ADMIN);
    return { rows: await this.analytics.statusBreakdown(storeId), storeId };
  }

  /** GET /admin/analytics/daily?days=14 — revenue + orders per day. */
  @Get("analytics/daily")
  async analyticsDaily(@Req() req: Request & { user?: AuthPrincipal }, @Headers("x-store-id") headerStoreId?: string, @Query("days") days?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId } = await resolveTenant(user, headerStoreId, TENANT_ROLES.ADMIN);
    const n = Math.min(Math.max(parseInt(days ?? "14", 10) || 14, 3), 90);
    return { ...(await this.analytics.dailyRevenue(storeId, n)), storeId };
  }

  /** GET /admin/analytics/products — top products. */
  @Get("analytics/products")
  async analyticsProducts(@Req() req: Request & { user?: AuthPrincipal }, @Headers("x-store-id") headerStoreId?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId } = await resolveTenant(user, headerStoreId, TENANT_ROLES.ADMIN);
    return { products: await this.analytics.topProducts(storeId), storeId };
  }

  /** GET /admin/analytics/vouchers — voucher usage. */
  @Get("analytics/vouchers")
  async analyticsVouchers(@Req() req: Request & { user?: AuthPrincipal }, @Headers("x-store-id") headerStoreId?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId } = await resolveTenant(user, headerStoreId, TENANT_ROLES.ADMIN);
    return { vouchers: await this.analytics.voucherUsage(storeId), storeId };
  }

  /** GET /admin/maintenance/stats — cart/order counts (real DB numbers). */
  @Get("maintenance/stats")
  async maintenanceStats(@Req() req: Request & { user?: AuthPrincipal }, @Headers("x-store-id") headerStoreId?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId } = await resolveTenant(user, headerStoreId, TENANT_ROLES.ADMIN);
    const [openCarts, expiredCarts, orders] = await Promise.all([
      prisma.cart.count({ where: { storeId, status: "OPEN" } }),
      prisma.cart.count({ where: { storeId, status: "OPEN", expiresAt: { lt: new Date() } } }),
      prisma.order.count({ where: { storeId } }),
    ]);
    return { openCarts, expiredCarts, orders, storeId };
  }

  /** POST /admin/maintenance/sweep-expired-carts — mark expired OPEN carts ABANDONED. */
  @Post("maintenance/sweep-expired-carts")
  async sweepExpiredCarts(@Req() req: Request & { user?: AuthPrincipal }, @Headers("x-store-id") headerStoreId?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId } = await resolveTenant(user, headerStoreId, TENANT_ROLES.ADMIN);
    const result = await prisma.cart.updateMany({
      where: { storeId, status: "OPEN", expiresAt: { lt: new Date() } },
      data: { status: "ABANDONED" },
    });
    return { marked: result.count, storeId };
  }

  // ─────────────────────────────── Warehouses / transfers ───────────────────────────────

  /** GET /admin/warehouses — list warehouses. */
  @Get("warehouses")
  async listWarehouses(@Req() req: Request & { user?: AuthPrincipal }, @Headers("x-store-id") headerStoreId?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId } = await resolveTenant(user, headerStoreId, TENANT_ROLES.STOCK);
    return { warehouses: await this.warehouses.list(storeId), storeId };
  }

  /** POST /admin/warehouses — create a location (first = default). Rice Ops M1: type/code/address. */
  @Post("warehouses")
  async createWarehouse(
    @Req() req: Request & { user?: AuthPrincipal },
    @Body() body: { name: string; type?: string; code?: string | null; address?: string | null; consignment?: boolean },
    @Headers("x-store-id") headerStoreId?: string,
  ) {
    const user = req.user;
    requireUser(user);
    const { storeId, role } = await resolveTenant(user, headerStoreId, TENANT_ROLES.OWNER_MANAGER);
    requireOwner(role, "Only the owner can add a store or a warehouse.");
    const result = await this.warehouses.create(storeId, {
      name: body?.name,
      type: body?.type,
      code: body?.code,
      address: body?.address,
      consignment: typeof body?.consignment === "boolean" ? body.consignment : undefined,
    });
    if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
    return result.value;
  }

  /** POST /admin/locations/quick — counter staff add a place on the spot; it is flagged for the owner to check. */
  @Post("locations/quick")
  async quickLocation(
    @Req() req: Request & { user?: AuthPrincipal },
    @Body() body: { name?: string; type?: string; address?: string | null },
    @Headers("x-store-id") headerStoreId?: string,
  ) {
    const user = req.user;
    requireUser(user);
    const { storeId } = await resolveTenant(user, headerStoreId, TENANT_ROLES.ADMIN);
    const result = await this.warehouses.create(storeId, { name: body?.name, type: body?.type, address: body?.address, needsReview: true });
    if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
    return result.value;
  }

  /** PATCH /admin/warehouses/:id — Rice Ops M1: rename, code, address, type, active, default. */
  @Patch("warehouses/:id")
  async updateWarehouse(
    @Req() req: Request & { user?: AuthPrincipal },
    @Param("id") id: string,
    @Body() body: { name?: string; type?: string; code?: string | null; address?: string | null; isActive?: boolean; isDefault?: boolean; needsReview?: boolean; consignment?: boolean; facebookPageUrl?: string | null; takesFrom?: string[] | null; receiptName?: string | null; receiptHeader?: string | null; receiptFooter?: string | null; receiptContact?: string | null; dailySalesTargetMinor?: number | null; orderPrefix?: string | null },
    @Headers("x-store-id") headerStoreId?: string,
  ) {
    const user = req.user;
    requireUser(user);
    const { storeId, role } = await resolveTenant(user, headerStoreId, TENANT_ROLES.OWNER_MANAGER);
    // Menu → Locations sets up the places of the whole business (names, type, where each takes rice from): the owner's.
    // A manager changes a store's own receipt text, Page and target on Settings → This store.
    requireOwner(role, "Only the owner can change Locations. A store's receipt text, Facebook Page and target are on Settings → This store.");
    const result = await this.warehouses.update(storeId, id, {
      name: body?.name,
      type: body?.type,
      code: body?.code,
      address: body?.address,
      isActive: typeof body?.isActive === "boolean" ? body.isActive : undefined,
      isDefault: typeof body?.isDefault === "boolean" ? body.isDefault : undefined,
      needsReview: typeof body?.needsReview === "boolean" ? body.needsReview : undefined,
      consignment: typeof body?.consignment === "boolean" ? body.consignment : undefined,
      facebookPageUrl: body?.facebookPageUrl === null || typeof body?.facebookPageUrl === "string" ? body.facebookPageUrl : undefined,
      sourceLocationIds: body?.takesFrom === null ? null : Array.isArray(body?.takesFrom) ? body.takesFrom.filter((x): x is string => typeof x === "string") : undefined,
      ...Object.fromEntries((["receiptName", "receiptHeader", "receiptFooter", "receiptContact", "orderPrefix"] as const).filter((k) => body?.[k] === null || typeof body?.[k] === "string").map((k) => [k, body[k]])),
      ...(body?.dailySalesTargetMinor === null || typeof body?.dailySalesTargetMinor === "number" ? { dailySalesTargetMinor: body.dailySalesTargetMinor } : {}),
    });
    if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
    return result.value;
  }

  /**
   * POST /admin/warehouses/:id/stock — set a product's COUNTED stock at a location.
   * Rice Ops M1: owner/manager only, a reason is required, and the change is an
   * actor-attributed ADJUST in the ledger (no silent overwrite).
   */
  @Post("warehouses/:id/stock")
  async setWarehouseStock(
    @Req() req: Request & { user?: AuthPrincipal },
    @Param("id") id: string,
    @Body() body: { productId: string; quantityOnHand: number; reason: string },
    @Headers("x-store-id") headerStoreId?: string,
  ) {
    const user = req.user;
    requireUser(user);
    const { storeId, role } = await resolveTenant(user, headerStoreId, TENANT_ROLES.OWNER_MANAGER);
    const notHere = locationRefusal(await loadActor(storeId, user.sub, role), id);
    if (notHere) throw new HttpException({ type: "forbidden", message: notHere }, HttpStatus.FORBIDDEN);
    const result = await this.warehouses.setStock(storeId, id, body?.productId, body?.quantityOnHand, user.sub, body?.reason);
    if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
    return result.value;
  }

  /** GET /admin/warehouses/:id/prices — Rice Ops M1: main vs this location's selling prices. */
  @Get("warehouses/:id/prices")
  async listLocationPrices(
    @Req() req: Request & { user?: AuthPrincipal },
    @Param("id") id: string,
    @Headers("x-store-id") headerStoreId?: string,
  ) {
    const user = req.user;
    requireUser(user);
    const { storeId, role } = await resolveTenant(user, headerStoreId, TENANT_ROLES.ADMIN);
    const actor = await loadActor(storeId, user.sub, role);
    // 2026-11-22: everyone but the owner sees their own store's prices only.
    const notHere = locationRefusal(actor, id);
    if (notHere) throw new HttpException({ type: "forbidden", message: notHere }, HttpStatus.FORBIDDEN);
    const result = await this.warehouses.listPrices(storeId, id);
    if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
    // The manager or head of this store sees its cost and may change its prices; other staff see neither the cost nor the lowest price.
    const head = canManageLocation(actor, id);
    const canSetLowest = isOwnerSide(role);
    if (seesCost(role) || head) return { prices: result.value, storeId, canEdit: true, canSetLowest };
    return { prices: redactCost(result.value).map(({ floorPriceMinor: _f, lowestPriceMinor: _l, ...rest }) => rest), storeId, canEdit: false, canSetLowest: false };
  }

  /** PUT /admin/warehouses/:id/prices/:productId — set (or null to clear) a location's own price. */
  @Put("warehouses/:id/prices/:productId")
  async setLocationPrice(
    @Req() req: Request & { user?: AuthPrincipal },
    @Param("id") id: string,
    @Param("productId") productId: string,
    @Body() body: { priceMinor: number | null },
    @Headers("x-store-id") headerStoreId?: string,
  ) {
    const user = req.user;
    requireUser(user);
    const { storeId, role } = await resolveTenant(user, headerStoreId, TENANT_ROLES.ADMIN);
    const actor = await loadActor(storeId, user.sub, role);
    const ownerSide = seesAllStores(actor);
    // Besides the owner, only the manager or head of this very store may change its prices, and never under the lowest price.
    if (!ownerSide && !canManageLocation(actor, id)) {
      throw new HttpException({ type: "forbidden", message: "Only the owner, or the manager or head of this store, can change its prices" }, HttpStatus.FORBIDDEN);
    }
    const priceMinor = body?.priceMinor === null ? null : Number(body?.priceMinor);
    const result = await this.warehouses.setPrice(storeId, id, productId, priceMinor, user.sub, { asHead: !ownerSide });
    if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
    return result.value;
  }

  /** PUT /admin/products/:productId/lowest-price — the owner's lowest price for store heads (null = none). */
  @Put("products/:productId/lowest-price")
  async setLowestPrice(
    @Req() req: Request & { user?: AuthPrincipal },
    @Param("productId") productId: string,
    @Body() body: { floorPriceMinor: number | null },
    @Headers("x-store-id") headerStoreId?: string,
  ) {
    const user = req.user;
    requireUser(user);
    const { storeId, role } = await resolveTenant(user, headerStoreId, TENANT_ROLES.OWNER_MANAGER);
    requireOwner(role, "Only the owner sets the lowest price.");
    const floor = body?.floorPriceMinor === null || body?.floorPriceMinor === undefined ? null : Number(body.floorPriceMinor);
    const result = await this.warehouses.setFloorPrice(storeId, productId, floor, user.sub);
    if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
    return result.value;
  }

  /** POST /admin/transfers — request a stock transfer. */
  @Post("transfers")
  async requestTransfer(
    @Req() req: Request & { user?: AuthPrincipal },
    @Body() body: { fromWarehouseId: string; toWarehouseId: string; productId: string; quantity: number; reason?: string },
    @Headers("x-store-id") headerStoreId?: string,
  ) {
    const user = req.user;
    requireUser(user);
    const { storeId, role } = await resolveTenant(user, headerStoreId, TENANT_ROLES.ADMIN);
    // Rice Ops M3: staff ask for stock for THEIR location (owner/manager: any).
    const refusal = locationRefusal(await loadActor(storeId, user.sub, role), body?.toWarehouseId);
    if (refusal) throw new HttpException({ type: "forbidden", message: refusal }, HttpStatus.FORBIDDEN);
    const result = await this.warehouses.requestTransfer(storeId, body.fromWarehouseId, body.toWarehouseId, body.productId, body.quantity, user.sub, body.reason);
    if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
    return result.value;
  }

  /** PATCH /admin/transfers/:id/approve — owner/manager approves. */
  @Patch("transfers/:id/approve")
  async approveTransfer(
    @Req() req: Request & { user?: AuthPrincipal },
    @Param("id") id: string,
    @Headers("x-store-id") headerStoreId?: string,
  ) {
    const user = req.user;
    requireUser(user);
    const { storeId } = await resolveTenant(user, headerStoreId, TENANT_ROLES.MANAGE);
    const result = await this.warehouses.approveTransfer(storeId, id, user.sub);
    if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
    return result.value;
  }

  /** PATCH /admin/transfers/:id/complete — moves the stock (owner/manager). */
  @Patch("transfers/:id/complete")
  async completeTransfer(
    @Req() req: Request & { user?: AuthPrincipal },
    @Param("id") id: string,
    @Body() body: { signatures?: unknown },
    @Headers("x-store-id") headerStoreId?: string,
  ) {
    const user = req.user;
    requireUser(user);
    const { storeId, role } = await resolveTenant(user, headerStoreId, TENANT_ROLES.MANAGE);
    // Rice Ops M2: the receiver signs; signatures travel in the same request.
    const actor = await loadActor(storeId, user.sub, role);
    const result = await this.warehouses.completeTransfer(storeId, id, actor, signaturesFrom(body?.signatures));
    if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
    return result.value;
  }

  /** PATCH /admin/transfers/:id/cancel — Rice Ops M1: cancel before any stock moved. */
  @Patch("transfers/:id/cancel")
  async cancelTransfer(
    @Req() req: Request & { user?: AuthPrincipal },
    @Param("id") id: string,
    @Body() body: { reason?: string },
    @Headers("x-store-id") headerStoreId?: string,
  ) {
    const user = req.user;
    requireUser(user);
    const { storeId, role } = await resolveTenant(user, headerStoreId, TENANT_ROLES.OWNER_MANAGER);
    // 2026-11-22: a manager cancels only a transfer to or from their own store.
    const actor = await loadActor(storeId, user.sub, role);
    if (!seesAllStores(actor)) {
      const t = await prisma.stockTransfer.findFirst({ where: { id, storeId }, select: { fromWarehouseId: true, toWarehouseId: true } });
      if (!t || (locationRefusal(actor, t.fromWarehouseId) && locationRefusal(actor, t.toWarehouseId))) throw new HttpException({ type: "not_found", message: "Transfer not found" }, HttpStatus.NOT_FOUND);
    }
    const result = await this.warehouses.cancelTransfer(storeId, id, user.sub, body?.reason);
    if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
    return result.value;
  }

  /** GET /admin/transfers — list transfers. */
  @Get("transfers")
  async listTransfers(@Req() req: Request & { user?: AuthPrincipal }, @Headers("x-store-id") headerStoreId?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId } = await resolveTenant(user, headerStoreId, TENANT_ROLES.VIEW);
    return { transfers: await this.warehouses.listTransfers(storeId, currentWall()?.locationId), storeId };
  }

  // ─────────────────────────────── Team (roles) ───────────────────────────────

  /** GET /admin/team — active store members. */
  @Get("team")
  async listTeam(@Req() req: Request & { user?: AuthPrincipal }, @Headers("x-store-id") headerStoreId?: string) {
    const user = req.user;
        requireUser(user);
        const { storeId, role } = await resolveTenant(user, headerStoreId, TENANT_ROLES.VIEW); // everyone in the store can see who's on the team
        const actor = await loadActor(storeId, user.sub, role);
        // 2026-11-22: everyone but the owner sees their own store's people only.
        const only = seesAllStores(actor) ? undefined : { locationId: onlyStoreOf(actor)!, selfId: user.sub };
        return { members: await this.team.list(storeId, only), storeId };
  }

  /** POST /admin/team/invite — invite MANAGER / STAFF / SALES_AGENT. */
  @Post("team/invite")
  async inviteMember(
    @Req() req: Request & { user?: AuthPrincipal },
    @Body() body: { email?: string; phone?: string; name?: string; role: string; homeLocationId?: string | null },
    @Headers("x-store-id") headerStoreId?: string,
  ) {
    const user = req.user;
    requireUser(user);
    const { storeId, role } = await resolveTenant(user, headerStoreId, TENANT_ROLES.ADMIN);
    // The owner adds anyone; a manager or a store head adds counter (STAFF) logins for their own stores.
    const actor = await loadActor(storeId, user.sub, role);
    const change = { role: body?.role, homeLocationId: typeof body?.homeLocationId === "string" ? body.homeLocationId : null };
    const why = teamRefusal(actor, null, change);
    if (why) throw new HttpException({ type: "forbidden", message: why }, HttpStatus.FORBIDDEN);
    // Adding a number or email that already has a login CHANGES that person's role and store. Nobody may
    // do that to an owner; a manager or a store head only to a counter login they already look after,
    // and never to someone from outside this business (that stays with the owner).
    const existing = await this.team.existingFor(storeId, body?.email, body?.phone);
    if (existing) {
      const m = existing.membership;
      if (m?.role === "OWNER") throw new HttpException({ type: "conflict", message: "That mobile number or email belongs to the owner. Use another one." }, HttpStatus.CONFLICT);
      if (existing.userId === user.sub) throw new HttpException({ type: "conflict", message: "That mobile number or email is your own login. Use another one." }, HttpStatus.CONFLICT);
      if (!["OWNER", "STORE_OWNER", "PLATFORM_ADMIN"].includes(actor.role)) {
        const whyExisting = m ? teamRefusal(actor, m, change) : "That mobile number or email already has a login. Ask the owner to add this person.";
        if (whyExisting) throw new HttpException({ type: "forbidden", message: m ? `That mobile number or email belongs to someone already in the team. ${whyExisting}.` : whyExisting }, HttpStatus.FORBIDDEN);
      }
    }
    const result = await this.team.invite(
      storeId,
      typeof body?.email === "string" ? body.email : "",
      body?.name ?? null,
      body?.role,
      typeof body?.phone === "string" ? body.phone : null,
      typeof body?.homeLocationId === "string" ? body.homeLocationId : undefined,
      user.sub,
    );
    if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
    return result.value;
  }

  /** PATCH /admin/team/:userId/role — change a member's role. */
  @Patch("team/:userId/role")
  async changeMemberRole(
    @Req() req: Request & { user?: AuthPrincipal },
    @Param("userId") userId: string,
    @Body() body: { role: string },
    @Headers("x-store-id") headerStoreId?: string,
  ) {
    const user = req.user;
    requireUser(user);
    const { storeId } = await resolveTenant(user, headerStoreId, TENANT_ROLES.MANAGE);
    const result = await this.team.changeRole(storeId, userId, body.role);
    if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
    return result.value;
  }

  /** POST /admin/team/:userId/reset-password — store OWNER resets their own team member's password (temp shown once, must change next login). */
  @Post("team/:userId/reset-password")
  async resetTeamPassword(
    @Req() req: Request & { user?: AuthPrincipal },
    @Param("userId") userId: string,
    @Body() body: { newPassword?: string },
    @Headers("x-store-id") headerStoreId?: string,
  ) {
    const user = req.user;
    requireUser(user);
    const { storeId } = await resolveTenant(user, headerStoreId, TENANT_ROLES.ADMIN);
    // OWNER (or platform) of this store only — same rule as stores/:id reset, team-scoped.
    await this.requireStoreManager(user, storeId);
    if (user.sub === userId) {
      throw new HttpException({ type: "forbidden", message: "Use your own password change to update your credentials" }, HttpStatus.FORBIDDEN);
    }
    if (user.role === "PLATFORM_ADMIN") {
      const target = await prisma.userStore.findUnique({ where: { userId_storeId: { userId, storeId } } });
      if (!target) throw new HttpException({ type: "not_found", message: "Member not part of this store" }, HttpStatus.NOT_FOUND);
      if (target.role !== "OWNER") {
        throw new HttpException({ type: "forbidden", message: "Platform admin can only reset a store owner's password. The owner resets their own team." }, HttpStatus.FORBIDDEN);
      }
    }
    const result = await this.auth.resetPassword({ userId, storeId, resetBy: user.sub, newPassword: body.newPassword, byPlatformAdmin: user.role === "PLATFORM_ADMIN" });
    if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
    return result.value;
  }

  /** DELETE /admin/team/:userId — deactivate a member. */
  @Delete("team/:userId")
  async deactivateMember(
    @Req() req: Request & { user?: AuthPrincipal },
    @Param("userId") userId: string,
    @Headers("x-store-id") headerStoreId?: string,
  ) {
    const user = req.user;
    requireUser(user);
    const { storeId } = await resolveTenant(user, headerStoreId, TENANT_ROLES.MANAGE);
    const result = await this.team.deactivate(storeId, userId);
    if (!result.ok) throw new HttpException(result.error, statusFor(result.error));
    return result.value;
  }

  // ─────────────────────────────── Customer approval (CRM) ───────────────────────────────

  /** PATCH /admin/customers/:id/approval — approve/reject/suspend a store customer (audited). */
  @Patch("customers/:id/approval")
  async setCustomerApproval(
    @Req() req: Request & { user?: AuthPrincipal },
    @Param("id") id: string,
    @Body() body: { status: "PENDING" | "APPROVED" | "REJECTED" | "SUSPENDED"; reason?: string },
    @Headers("x-store-id") headerStoreId?: string,
  ) {
    const user = req.user;
    requireUser(user);
        const ctx = await resolveTenant(user, headerStoreId, TENANT_ROLES.ADMIN);
        const storeId = ctx.storeId;
        const sc = await prisma.storeCustomer.findFirst({ where: { id, storeId } });
        if (!sc) throw new HttpException({ type: "not_found", message: "Customer not found" }, HttpStatus.NOT_FOUND);

        const updated = await prisma.storeCustomer.update({
          where: { id },
          data: { approvalStatus: body.status },
        });
        await prisma.auditLog.create({
          data: {
            storeId,
            actorType: ctx.role,
        actorId: user.sub,
        action: "CUSTOMER_APPROVAL",
        entityType: "StoreCustomer",
        entityId: id,
        after: { status: body.status, reason: body.reason ?? null },
      },
    });
    return { id, approvalStatus: updated.approvalStatus };
  }
}
