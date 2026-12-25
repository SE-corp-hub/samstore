// Voice ordering, Phase 0 (2026-12-19): the owner's voice test in Settings > Voice ordering.
//
//   GET  /admin/voice/setup           which keys are set (yes/no only, never the key), today's use, the stores
//   POST /admin/voice/test            a recording (or a typed sentence) → what each service heard, what Claude read
//   POST /admin/voice/test/:id/check  the owner's marks: which service heard it right, each reader right or wrong
//   GET  /admin/voice/tests           the last tests and the score per service and reader
//   GET  /admin/voice/test-list       the last "Run the test list" per reader (running or done)
//   POST /admin/voice/test-list       start one (the typed sentences on the real Claude); group "stock" = the stock sentences
//
// Owner only for now (the plan: the owner tests first). Nothing here changes a cart, a price or stock.

import { Body, Controller, Get, Headers, HttpException, HttpStatus, Param, Post, Query, Req, UseGuards } from "@nestjs/common";
import { JwtAuthGuard, type AuthPrincipal } from "../auth/auth.guard.js";
import { requireUser, resolveTenant, TENANT_ROLES } from "../auth/tenant-context.js";
import { requireOwner } from "../auth/owner-only.js";
import { LISTENERS, listenerReady, type ListenerId } from "./voice-listen.js";
import { readerModel, readerReady, type ReaderKind } from "./voice-read.js";
import { dailyLimit, runTest, saveCheck, sellingPlaces, testHistory, usedToday, type VoiceGroup } from "./voice.service.js";
import { isRunning, lastRuns, startTestList, testListSize } from "./voice-test-list.js";
import { VOICE_RULES_VERSION } from "./voice-rules.js";
import { keepTestList } from "./voice-pos.service.js";

const OWNER_WORDS = "Only the owner can use the voice test for now.";
/** A 15-second recording is about 60 KB; 2 MB of base64 is far more than any clip the screen makes. */
const MAX_AUDIO_B64 = 2_000_000;
const READERS: ReaderKind[] = ["fast", "strong"];

const bad = (message: string, status = HttpStatus.UNPROCESSABLE_ENTITY) => new HttpException({ type: status === HttpStatus.TOO_MANY_REQUESTS ? "rate_limited" : "validation", message, errors: [message] }, status);

type Req = Request & { user?: AuthPrincipal };

@Controller("admin/voice")
@UseGuards(JwtAuthGuard)
export class VoiceController {
  private async owner(req: Req, headerStoreId?: string): Promise<{ storeId: string; userId: string }> {
    requireUser(req.user);
    const { storeId, role } = await resolveTenant(req.user, headerStoreId, TENANT_ROLES.ADMIN);
    requireOwner(role, OWNER_WORDS);
    return { storeId, userId: req.user.sub };
  }

  @Get("setup")
  async setup(@Req() req: Req, @Headers("x-store-id") headerStoreId?: string) {
    const { storeId } = await this.owner(req, headerStoreId);
    const [used, places] = await Promise.all([usedToday(storeId), sellingPlaces(storeId)]);
    return {
      listeners: LISTENERS.map((l) => ({ id: l.id, label: l.label, ready: listenerReady(l.id), keyName: l.keyEnv })),
      reader: { ready: readerReady(), fast: readerModel("fast").model, strong: readerModel("strong").model, keyName: "ANTHROPIC_API_KEY" },
      usedToday: used,
      dailyLimit: dailyLimit(),
      rulesVersion: VOICE_RULES_VERSION,
      testListSize: testListSize(),
      stockListSize: testListSize("stock"),
      places: places.filter((p) => p.type !== "WAREHOUSE").map((p) => ({ id: p.id, name: p.name, code: p.code, sellPerKilo: p.sellPerKilo })),
    };
  }

  @Post("test")
  async test(
    @Req() req: Req,
    @Body() body: { audio?: unknown; mime?: unknown; seconds?: unknown; mic?: unknown; typed?: unknown; locationId?: unknown; readers?: unknown },
    @Headers("x-store-id") headerStoreId?: string,
  ) {
    const { storeId, userId } = await this.owner(req, headerStoreId);
    const audio = typeof body?.audio === "string" ? body.audio.trim() : "";
    const typed = typeof body?.typed === "string" ? body.typed.replace(/\s+/g, " ").trim() : "";
    if (!audio === !typed) throw bad("Send a recording or a typed sentence.");
    if (typeof body.locationId !== "string" || !body.locationId) throw bad("Choose the store you are selling at.");
    if (typed.length > 300) throw bad("The sentence is too long (300 letters at most).");
    const seconds = typeof body.seconds === "number" && Number.isFinite(body.seconds) ? Math.max(0, Math.min(60, body.seconds)) : undefined;
    if (audio) {
      if (audio.length > MAX_AUDIO_B64 || !/^[A-Za-z0-9+/=]+$/.test(audio)) throw bad("The recording could not be read. Try again.");
      // Under 1 second: nothing was said. Not sent anywhere, not counted.
      if (seconds !== undefined && seconds < 1) throw bad("Didn't hear anything. Hold the tablet close and speak after the beep.");
    }
    const mime = typeof body.mime === "string" && /^audio\/[a-z0-9.+-]+/i.test(body.mime) ? body.mime.slice(0, 60) : "audio/webm";
    const readers = Array.isArray(body.readers) ? READERS.filter((r) => (body.readers as unknown[]).includes(r)) : READERS;
    const limit = dailyLimit();
    if ((await usedToday(storeId)) >= limit) throw bad(`Daily limit reached (${limit} voice uses today). Tapping works as usual.`, HttpStatus.TOO_MANY_REQUESTS);
    if (audio && !LISTENERS.some((l) => listenerReady(l.id))) throw bad("No listening service is set up on the server yet. Add GEMINI_API_KEY on Render.");
    const result = await runTest({
      storeId, userId, locationId: body.locationId, readers: readers.length ? readers : READERS,
      ...(audio ? { clip: { audio: Buffer.from(audio, "base64"), mime }, seconds } : { typed }),
      mic: typeof body.mic === "string" ? body.mic : undefined,
    });
    if (!result) throw bad("That store was not found.", HttpStatus.NOT_FOUND);
    return { ...result, usedToday: await usedToday(storeId), dailyLimit: limit };
  }

  @Post("test/:id/check")
  async check(
    @Req() req: Req,
    @Param("id") id: string,
    @Body() body: { rightService?: unknown; said?: unknown; readers?: unknown },
    @Headers("x-store-id") headerStoreId?: string,
  ) {
    const { storeId } = await this.owner(req, headerStoreId);
    const services: (ListenerId | "none")[] = [...LISTENERS.map((l) => l.id), "none"];
    const rightService = body?.rightService === null ? null : services.includes(body?.rightService as ListenerId) ? (body.rightService as ListenerId | "none") : undefined;
    const said = body?.said === null ? null : typeof body?.said === "string" ? body.said : undefined;
    const readers: Partial<Record<ReaderKind, boolean | null>> = {};
    if (body?.readers && typeof body.readers === "object") {
      for (const r of READERS) {
        const v = (body.readers as Record<string, unknown>)[r];
        if (v === true || v === false || v === null) readers[r] = v;
      }
    }
    if (!(await saveCheck(storeId, id, { rightService, said, readers }))) throw bad("That test was not found.", HttpStatus.NOT_FOUND);
    return { ok: true };
  }

  @Get("tests")
  async tests(@Req() req: Req, @Headers("x-store-id") headerStoreId?: string) {
    const { storeId } = await this.owner(req, headerStoreId);
    return testHistory(storeId);
  }

  @Get("test-list")
  async testList(@Req() req: Req, @Query("group") groupQ?: string, @Headers("x-store-id") headerStoreId?: string) {
    const { storeId } = await this.owner(req, headerStoreId);
    const group: VoiceGroup = groupQ === "stock" ? "stock" : "pos";
    return { size: testListSize(group), running: isRunning(storeId), runs: lastRuns(storeId, group) };
  }

  @Post("test-list")
  async runTestList(@Req() req: Req, @Body() body: { reader?: unknown; only?: unknown; group?: unknown }, @Headers("x-store-id") headerStoreId?: string) {
    const { storeId } = await this.owner(req, headerStoreId);
    if (!readerReady()) throw bad("No Claude key on the server yet. Add ANTHROPIC_API_KEY on Render.");
    if (isRunning(storeId)) throw bad("The test list is already running. Wait for it to finish.", HttpStatus.CONFLICT);
    const reader: ReaderKind = body?.reader === "strong" ? "strong" : "fast";
    const only = Array.isArray(body?.only) ? (body.only as unknown[]).filter((x): x is string => typeof x === "string").slice(0, 300) : undefined;
    const group: VoiceGroup = body?.group === "stock" ? "stock" : "pos";
    startTestList(storeId, reader, { group, only, model: readerModel(reader).model, onDone: (run) => keepTestList(storeId, run, group) });
    return { size: testListSize(group), running: true, runs: lastRuns(storeId, group) };
  }
}
