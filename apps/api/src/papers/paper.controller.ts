// Photo of paper (2026-12-26): a photo of a receipt or a handwritten page fills in the form of the screen it belongs to.
//
//   GET   /admin/papers/setup?locationId=        stores and their switch, the papers this login takes, rice, people, open orders
//   GET   /admin/papers/waiting?locationId=      for Home and Close the store: papers waiting, questions for the owner
//   GET   /admin/papers?tab=&locationId=&before= Papers: waiting, saved, different from the paper
//   POST  /admin/papers                          a new photo (the photo is kept first, read after)
//   POST  /admin/papers/:id/pages                another page of the same paper
//   POST  /admin/papers/:id/read                 both readers read it and the app checks every line
//   POST  /admin/papers/:id/zoom                 the rows in doubt, cut out and enlarged, read once more
//   GET   /admin/papers/:id                      the paper with its lines and form
//   GET   /admin/papers/:id/photo/:page          its photo (saved papers: owner and managers only)
//   POST  /admin/papers/:id/kind                 "What is this paper?": another kind or store
//   POST  /admin/papers/:id/open                 "Ana is checking this"
//   PUT   /admin/papers/:id/draft                Finish later
//   POST  /admin/papers/:id/save                 check, sign, save (through the same services as the screens)
//   POST  /admin/papers/:id/truck                the checked lines, for Truck arrived
//   POST  /admin/papers/:id/keep                 Already counted, keep the paper only
//   POST  /admin/papers/:id/cancel               Throw away
//   POST  /admin/papers/:id/undo                 Undo this paper (same day, owner or manager)
//   POST  /admin/papers/:id/again                an undone or filed paper waits again, to correct it and save it again
//   POST  /admin/papers/:id/asks/:ask            the owner's Yes or No { yes, priceMinor? (the new selling price), supplierId? (who a new name really is) }
//   …     /admin/papers/settings, /names, /test  owner only: the switch per store, the written names, the paper test

import { Body, Controller, Delete, Get, Headers, HttpException, HttpStatus, Param, Patch, Post, Put, Query, Req, UseGuards } from "@nestjs/common";
import type { ApiError } from "@sam-store/contracts";
import { JwtAuthGuard, type AuthPrincipal } from "../auth/auth.guard.js";
import { requireOwner } from "../auth/owner-only.js";
import { requireUser, resolveTenant, TENANT_ROLES } from "../auth/tenant-context.js";
import { loadActor } from "../people/people.service.js";
import { signaturesFrom } from "../people/signature-input.js";
import { addPage, cancelPaper, keepDraft, keepOnly, newPaper, openPaper, paperDetail, paperListOf, paperPhoto, paperSetup, paperWaiting, readPaper, setKind, zoomPaper } from "./paper.service.js";
import { answerAsk } from "./paper-asks.js";
import { savePaper, truckLines } from "./paper-save.js";
import { checkOnceMore, undoPaper } from "./paper-undo.js";
import { addTestPaper, answerWrittenName, dropTestPaper, photoSettings, readTestPaper, savePhotoSettings, saveTestPaper, testDetail, testList, writtenNames } from "./paper-test.js";

const STATUS: Record<ApiError["type"], HttpStatus> = {
  validation: HttpStatus.UNPROCESSABLE_ENTITY, not_found: HttpStatus.NOT_FOUND, conflict: HttpStatus.CONFLICT, forbidden: HttpStatus.FORBIDDEN, unauthorized: HttpStatus.UNAUTHORIZED, rate_limited: HttpStatus.TOO_MANY_REQUESTS,
};
const unwrap = <T>(r: { ok: true; value: T } | { ok: false; error: ApiError }): T => {
  if (!r.ok) throw new HttpException(r.error, STATUS[r.error.type]);
  return r.value;
};
type R = Request & { user?: AuthPrincipal };
type Body_ = Record<string, unknown>;
const str = (v: unknown): string | undefined => (typeof v === "string" && v ? v.slice(0, 80) : undefined);
const OWNER_WORDS = "Only the owner can change Photo of paper.";

@Controller("admin/papers")
@UseGuards(JwtAuthGuard)
export class PaperController {
  /** Every store login, the Inventory manager too (stock papers only, see kindsFor). */
  private async ctx(req: R, h?: string) {
    const user = req.user;
    requireUser(user);
    const { storeId, role } = await resolveTenant(user, h, TENANT_ROLES.STOCK);
    return { storeId, actor: await loadActor(storeId, user.sub, role) };
  }
  private async owner(req: R, h?: string) {
    const c = await this.ctx(req, h);
    requireOwner(c.actor.role, OWNER_WORDS);
    return { storeId: c.storeId, userId: c.actor.userId };
  }

  @Get("setup")
  async setup(@Req() req: R, @Query("locationId") locationId?: string, @Headers("x-store-id") h?: string) {
    const { storeId, actor } = await this.ctx(req, h);
    return paperSetup(storeId, actor, str(locationId));
  }

  @Get("waiting")
  async waiting(@Req() req: R, @Query("locationId") locationId?: string, @Headers("x-store-id") h?: string) {
    const { storeId, actor } = await this.ctx(req, h);
    return paperWaiting(storeId, actor, str(locationId));
  }

  // ── owner: switch, names, paper test (before ":id", so "settings" is never taken for a paper) ──

  @Get("settings")
  async settings(@Req() req: R, @Headers("x-store-id") h?: string) {
    return photoSettings((await this.owner(req, h)).storeId);
  }
  @Patch("settings")
  async saveSettings(@Req() req: R, @Body() body: Body_, @Headers("x-store-id") h?: string) {
    const { storeId, userId } = await this.owner(req, h);
    return unwrap(await savePhotoSettings(storeId, userId, { stores: body?.stores, pair: body?.pair }));
  }
  @Get("names")
  async names(@Req() req: R, @Headers("x-store-id") h?: string) {
    return { names: await writtenNames((await this.owner(req, h)).storeId) };
  }
  @Post("names")
  async answerName(@Req() req: R, @Body() body: Body_, @Headers("x-store-id") h?: string) {
    const { storeId, userId } = await this.owner(req, h);
    return unwrap(await answerWrittenName(storeId, userId, { word: body?.word, productId: body?.productId, yes: body?.yes }));
  }
  @Get("test")
  async test(@Req() req: R, @Headers("x-store-id") h?: string) {
    return testList((await this.owner(req, h)).storeId);
  }
  @Post("test")
  async testAdd(@Req() req: R, @Body() body: Body_, @Headers("x-store-id") h?: string) {
    const { storeId, userId } = await this.owner(req, h);
    return unwrap(await addTestPaper(storeId, userId, { image: body?.image, small: body?.small, hash: body?.hash, trap: body?.trap }));
  }
  @Post("test/:id/read")
  async testRead(@Req() req: R, @Param("id") id: string, @Headers("x-store-id") h?: string) {
    return unwrap(await readTestPaper((await this.owner(req, h)).storeId, id));
  }
  @Get("test/:id")
  async testOne(@Req() req: R, @Param("id") id: string, @Headers("x-store-id") h?: string) {
    return unwrap(await testDetail((await this.owner(req, h)).storeId, id));
  }
  @Patch("test/:id")
  async testSave(@Req() req: R, @Param("id") id: string, @Body() body: Body_, @Headers("x-store-id") h?: string) {
    return unwrap(await saveTestPaper((await this.owner(req, h)).storeId, id, { truth: body?.truth, trap: body?.trap, photoSeconds: body?.photoSeconds, typingSeconds: body?.typingSeconds }));
  }
  @Delete("test/:id")
  async testDrop(@Req() req: R, @Param("id") id: string, @Headers("x-store-id") h?: string) {
    return unwrap(await dropTestPaper((await this.owner(req, h)).storeId, id));
  }

  // ── papers ──

  @Get()
  async list(@Req() req: R, @Query("tab") tab?: string, @Query("locationId") locationId?: string, @Query("before") before?: string, @Headers("x-store-id") h?: string) {
    const { storeId, actor } = await this.ctx(req, h);
    return paperListOf(storeId, actor, { tab, locationId: str(locationId), before: str(before) });
  }
  @Post()
  async create(@Req() req: R, @Body() body: Body_, @Headers("x-store-id") h?: string) {
    const { storeId, actor } = await this.ctx(req, h);
    return unwrap(await newPaper(storeId, actor, { image: body?.image, small: body?.small, tiny: body?.tiny, hash: body?.hash, locationId: str(body?.locationId), kind: body?.kind }));
  }
  @Post(":id/pages")
  async page(@Req() req: R, @Param("id") id: string, @Body() body: Body_, @Headers("x-store-id") h?: string) {
    const { storeId, actor } = await this.ctx(req, h);
    return unwrap(await addPage(storeId, actor, id, { image: body?.image, small: body?.small, hash: body?.hash }));
  }
  @Post(":id/read")
  async read(@Req() req: R, @Param("id") id: string, @Headers("x-store-id") h?: string) {
    const { storeId, actor } = await this.ctx(req, h);
    return unwrap(await readPaper(storeId, actor, id));
  }
  @Post(":id/zoom")
  async zoom(@Req() req: R, @Param("id") id: string, @Body() body: Body_, @Headers("x-store-id") h?: string) {
    const { storeId, actor } = await this.ctx(req, h);
    return unwrap(await zoomPaper(storeId, actor, id, Array.isArray(body?.strips) ? (body.strips as Body_[]).filter((x) => !!x && typeof x === "object").slice(0, 6) : []));
  }
  @Get(":id")
  async one(@Req() req: R, @Param("id") id: string, @Headers("x-store-id") h?: string) {
    const { storeId, actor } = await this.ctx(req, h);
    return unwrap(await paperDetail(storeId, actor, id));
  }
  @Get(":id/photo/:page")
  async photo(@Req() req: R, @Param("id") id: string, @Param("page") page: string, @Query("big") big?: string, @Headers("x-store-id") h?: string) {
    const { storeId, actor } = await this.ctx(req, h);
    return unwrap(await paperPhoto(storeId, actor, id, Number(page) || 1, big === "1"));
  }
  @Post(":id/kind")
  async kind(@Req() req: R, @Param("id") id: string, @Body() body: Body_, @Headers("x-store-id") h?: string) {
    const { storeId, actor } = await this.ctx(req, h);
    return unwrap(await setKind(storeId, actor, id, { kind: body?.kind, locationId: str(body?.locationId) }));
  }
  @Post(":id/open")
  async open(@Req() req: R, @Param("id") id: string, @Headers("x-store-id") h?: string) {
    const { storeId, actor } = await this.ctx(req, h);
    return unwrap(await openPaper(storeId, actor, id));
  }
  @Put(":id/draft")
  async draft(@Req() req: R, @Param("id") id: string, @Body() body: Body_, @Headers("x-store-id") h?: string) {
    const { storeId, actor } = await this.ctx(req, h);
    return unwrap(await keepDraft(storeId, actor, id, body?.form, body?.leave === true));
  }
  @Post(":id/save")
  async save(@Req() req: R, @Param("id") id: string, @Body() body: Body_, @Headers("x-store-id") h?: string) {
    const { storeId, actor } = await this.ctx(req, h);
    return unwrap(await savePaper(storeId, actor, id, { form: body?.form, signatures: signaturesFrom(body?.signatures), accept: body?.accept, kind: body?.kind, locationId: body?.locationId }));
  }
  @Post(":id/truck")
  async truck(@Req() req: R, @Param("id") id: string, @Body() body: Body_, @Headers("x-store-id") h?: string) {
    const { storeId, actor } = await this.ctx(req, h);
    return unwrap(await truckLines(storeId, actor, id, body?.form, body?.accept));
  }
  @Post(":id/keep")
  async keep(@Req() req: R, @Param("id") id: string, @Headers("x-store-id") h?: string) {
    const { storeId, actor } = await this.ctx(req, h);
    return unwrap(await keepOnly(storeId, actor, id));
  }
  @Post(":id/cancel")
  async cancel(@Req() req: R, @Param("id") id: string, @Headers("x-store-id") h?: string) {
    const { storeId, actor } = await this.ctx(req, h);
    return unwrap(await cancelPaper(storeId, actor, id));
  }
  @Post(":id/undo")
  async undo(@Req() req: R, @Param("id") id: string, @Headers("x-store-id") h?: string) {
    const { storeId, actor } = await this.ctx(req, h);
    return unwrap(await undoPaper(storeId, actor, id));
  }
  @Post(":id/again")
  async again(@Req() req: R, @Param("id") id: string, @Headers("x-store-id") h?: string) {
    const { storeId, actor } = await this.ctx(req, h);
    return unwrap(await checkOnceMore(storeId, actor, id));
  }
  @Post(":id/asks/:ask")
  async ask(@Req() req: R, @Param("id") id: string, @Param("ask") ask: string, @Body() body: Body_, @Headers("x-store-id") h?: string) {
    const { storeId, actor } = await this.ctx(req, h);
    return unwrap(await answerAsk(storeId, actor, id, ask, body?.yes === true, { priceMinor: body?.priceMinor, supplierId: body?.supplierId }));
  }
}
