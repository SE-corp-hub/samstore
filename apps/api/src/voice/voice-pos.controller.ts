// Voice ordering on the selling and stock screens (2026-12-19).
//
//   GET   /admin/voice/status?locationId=&screen=   may this login tap Speak here, practice mode, today's use
//   POST  /admin/voice/step                         a recording (or typed words) + the cart → the card's answer
//   POST  /admin/voice/yes                          the spoken answer to a read-back → its words (no Claude, nothing saved)
//   POST  /admin/voice/step/:id/kept                what the seller kept on the card (+ words learned from picks)
//   GET   /admin/voice/settings                     (owner) who may speak, practice, Speak on per store
//   PATCH /admin/voice/settings                     (owner)
//   PUT   /admin/voice/commands                     (owner) the owner's own command words ("kapital" = cost)
//   GET   /admin/voice/progress                     (owner) Learning progress: the five goals of "When to switch"
//   POST  /admin/voice/mode                         (owner) Switch to Haiku / Go back to Sonnet / Turn on word rules
//   GET   /admin/voice/words                        (owner) New words waiting for Yes or No
//   POST  /admin/voice/words/:id                    (owner) Yes / No
//   GET   /admin/voice/also-called                  (owner) every rice and customer with its other names
//   PUT   /admin/voice/also-called/:kind/:id        (owner; managers for rice) other names for a rice or a customer
//   GET   /admin/voice/log                          (owner) the voice log, 30 days
//
// Nothing here changes a cart, a price or stock: the screens' own buttons do, with the same rights as tapping.

import { Body, Controller, Get, Headers, HttpException, HttpStatus, Param, Patch, Post, Put, Query, Req, UseGuards } from "@nestjs/common";
import { JwtAuthGuard, type AuthPrincipal } from "../auth/auth.guard.js";
import { requireUser, resolveTenant, TENANT_ROLES } from "../auth/tenant-context.js";
import { requireOwner } from "../auth/owner-only.js";
import { loadActor, locationRefusal } from "../people/people.service.js";
import { LISTENERS, listenerReady } from "./voice-listen.js";
import { readerReady } from "./voice-read.js";
import type { KeptStep, ScreenCart, VoiceScreen } from "./voice-pos.js";
import { STOCK_FORMS, type StockForm } from "./voice-stock-answer.js";
import type { VoiceGroup } from "./voice.service.js";
import {
  alsoCalledList, dailyLimit, decideWord, groupOf, hearYes, learningProgress, mayUseVoice, refreshTestList, saveCommandWords, saveKept, saveVoiceSettings, setAlsoCalled, switchMode, usedToday,
  voiceLogList, voiceSettings, voiceStep, waitingWords, type LearnedWord, type VoiceSave, type VoiceWho,
} from "./voice-pos.service.js";

const OWNER_WORDS = "Only the owner can change voice ordering.";
const SCREENS: VoiceScreen[] = ["pos", "preorder", "products", "inventory"];
/** A 15-second recording is about 60 KB; 2 MB of base64 is far more than any clip the screen makes. */
const MAX_AUDIO_B64 = 2_000_000;
/** Under this many seconds nothing was said. On the stock screens one short word is enough ("Alsa", "dose"). */
const minSeconds = (screen: VoiceScreen): number => (screen === "inventory" ? 0.4 : 1);
/** Settings are asked for one group: the selling screens, or ?group=stock. */
const groupFrom = (v: unknown): VoiceGroup => (v === "stock" ? "stock" : "pos");

const bad = (message: string, status = HttpStatus.UNPROCESSABLE_ENTITY) => new HttpException({ type: status === HttpStatus.TOO_MANY_REQUESTS ? "rate_limited" : "validation", message, errors: [message] }, status);
type Req = Request & { user?: AuthPrincipal };

const str = (v: unknown, max: number): string => (typeof v === "string" ? v.slice(0, max) : "");
const numOrNull = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** The cart as the screen sends it, checked field by field (never trusted as a whole). */
function cartFrom(v: unknown): ScreenCart | null {
  if (!v || typeof v !== "object") return null;
  const c = v as Record<string, unknown>;
  const lines = Array.isArray(c.lines) ? c.lines.slice(0, 60) : [];
  return {
    customerId: str(c.customerId, 60) || null,
    newCustomerName: str(c.newCustomerName, 80) || null,
    focusKey: str(c.focusKey, 60) || null,
    lines: lines.flatMap((l) => {
      if (!l || typeof l !== "object") return [];
      const x = l as Record<string, unknown>;
      const key = str(x.key, 60), productId = str(x.productId, 60), qty = numOrNull(x.qty);
      return key && productId && qty !== null ? [{ key, productId, qty, sourceLocationId: str(x.sourceLocationId, 60) || null }] : [];
    }),
  };
}

function keptFrom(v: unknown): KeptStep | null {
  if (!v || typeof v !== "object") return null;
  const k = v as Record<string, unknown>;
  const outcome = k.outcome === "ok" || k.outcome === "changed" || k.outcome === "cancel" ? k.outcome : null;
  if (!outcome) return null;
  const c = k.customer && typeof k.customer === "object" ? (k.customer as Record<string, unknown>) : null;
  const rows = Array.isArray(k.rows) ? k.rows.slice(0, 60) : [];
  return {
    outcome,
    customer: c ? { customerId: str(c.customerId, 60) || null, newName: str(c.newName, 80) || null, walkIn: c.walkIn === true } : null,
    rows: rows.flatMap((r) => {
      if (!r || typeof r !== "object") return [];
      const x = r as Record<string, unknown>;
      return [{ op: str(x.op, 30), productId: str(x.productId, 60) || null, lineKey: str(x.lineKey, 60) || null, qty: numOrNull(x.qty), price: numOrNull(x.price), sourceStoreId: str(x.sourceStoreId, 60) || null, chose: x.chose === true, toStoreId: str(x.toStoreId, 60) || null, why: str(x.why, 30) || null }];
    }),
    porterId: str(k.porterId, 60) || null,
    orderId: str(k.orderId, 60) || null,
  };
}

@Controller("admin/voice")
@UseGuards(JwtAuthGuard)
export class VoicePosController {
  private async tenant(req: Req, headerStoreId?: string) {
    requireUser(req.user);
    const { storeId, role } = await resolveTenant(req.user, headerStoreId, TENANT_ROLES.STOCK);
    return { storeId, role, userId: req.user.sub };
  }

  private async owner(req: Req, headerStoreId?: string) {
    const t = await this.tenant(req, headerStoreId);
    requireOwner(t.role, OWNER_WORDS);
    return t;
  }

  /** May this login use Speak on this screen at this store? The reason in plain words when not. */
  private async allowed(storeId: string, userId: string, role: string, locationId: string, screen: VoiceScreen): Promise<string | null> {
    const [settings, actor] = await Promise.all([voiceSettings(storeId, groupOf(screen)), loadActor(storeId, userId, role)]);
    if (!mayUseVoice(settings.who, actor.role, !!actor.isHead)) return "Voice ordering is not on for your login. The owner can turn it on in Settings › Voice ordering.";
    // The Inventory manager has the stock screens only, by voice too.
    if (actor.role === "INVENTORY" && (screen === "pos" || screen === "preorder")) return "Your login works on the stock screens only.";
    if (!(locationId in settings.on)) return "That store was not found.";
    const refusal = locationRefusal(actor, locationId);
    // Products are business-wide: Speak there works when any store has voice on.
    if (refusal && screen !== "products") return refusal;
    const on = screen === "products" ? Object.values(settings.on).some(Boolean) : settings.on[locationId];
    return on ? null : "Voice ordering is off at this store. The owner turns it on in Settings › Voice ordering.";
  }

  @Get("status")
  async status(@Req() req: Req, @Query("locationId") locationId?: string, @Query("screen") screenQ?: string, @Headers("x-store-id") headerStoreId?: string) {
    const { storeId, role, userId } = await this.tenant(req, headerStoreId);
    const screen = SCREENS.includes(screenQ as VoiceScreen) ? (screenQ as VoiceScreen) : "pos";
    const group = groupOf(screen);
    const [settings, used] = await Promise.all([voiceSettings(storeId, group), usedToday(storeId, group)]);
    const why = locationId ? await this.allowed(storeId, userId, role, locationId, screen) : "Choose a store first.";
    // The test list keeps itself fresh while voice is in use (never waits for it, never fails the status).
    if (!why) void refreshTestList(storeId, settings.mode, process.env, Date.now(), group).catch(() => undefined);
    return {
      canUse: !why, why, practice: settings.practice, save: settings.save, mode: settings.mode,
      usedToday: used, dailyLimit: dailyLimit(process.env, group),
      ready: readerReady() && LISTENERS.some((l) => listenerReady(l.id)),
    };
  }

  @Post("step")
  async step(
    @Req() req: Req,
    @Body() body: { audio?: unknown; mime?: unknown; seconds?: unknown; mic?: unknown; typed?: unknown; locationId?: unknown; screen?: unknown; cart?: unknown; previous?: unknown; form?: unknown },
    @Headers("x-store-id") headerStoreId?: string,
  ) {
    const { storeId, role, userId } = await this.tenant(req, headerStoreId);
    const screen = SCREENS.includes(body?.screen as VoiceScreen) ? (body.screen as VoiceScreen) : null;
    if (!screen) throw bad("Unknown screen.");
    const locationId = str(body?.locationId, 60);
    if (!locationId) throw bad("Choose the store first.");
    const why = await this.allowed(storeId, userId, role, locationId, screen);
    if (why) throw bad(why, HttpStatus.FORBIDDEN);
    const audio = typeof body.audio === "string" ? body.audio.trim() : "";
    const typed = typeof body.typed === "string" ? body.typed.replace(/\s+/g, " ").trim() : "";
    if (!audio === !typed) throw bad("Send a recording or typed words.");
    if (typed.length > 300) throw bad("Too long (300 letters at most).");
    const seconds = typeof body.seconds === "number" && Number.isFinite(body.seconds) ? Math.max(0, Math.min(60, body.seconds)) : undefined;
    if (audio) {
      if (audio.length > MAX_AUDIO_B64 || !/^[A-Za-z0-9+/=]+$/.test(audio)) throw bad("The recording could not be read. Try again.");
      // Too short: nothing was said. Not sent anywhere, not counted.
      if (seconds !== undefined && seconds < minSeconds(screen)) throw bad("Didn't hear anything. Speak after the beep, close to the microphone.");
      if (!LISTENERS.some((l) => listenerReady(l.id))) throw bad("Voice is not set up on the server yet (no listening key). Tapping works as usual.", HttpStatus.SERVICE_UNAVAILABLE);
    }
    if (!readerReady()) throw bad("Voice is not set up on the server yet (no Claude key). Tapping works as usual.", HttpStatus.SERVICE_UNAVAILABLE);
    const group = groupOf(screen);
    const limit = dailyLimit(process.env, group);
    if ((await usedToday(storeId, group)) >= limit) throw bad(`Daily limit reached (${limit} voice uses today). Tapping works as usual.`, HttpStatus.TOO_MANY_REQUESTS);
    const mime = typeof body.mime === "string" && /^audio\/[a-z0-9.+-]+/i.test(body.mime) ? body.mime.slice(0, 60) : "audio/webm";
    const result = await voiceStep({
      storeId, userId, locationId, screen,
      ...(audio ? { clip: { audio: Buffer.from(audio, "base64"), mime }, seconds } : { typed }),
      mic: typeof body.mic === "string" ? body.mic : undefined,
      cart: cartFrom(body.cart),
      previous: str(body.previous, 400),
      form: STOCK_FORMS.includes(body.form as StockForm) ? (body.form as StockForm) : undefined,
    });
    if (!result) throw bad(screen === "pos" || screen === "preorder" ? "That store does not sell (the Bodega keeps stock only)." : "That store was not found.", HttpStatus.NOT_FOUND);
    return { ...result, usedToday: await usedToday(storeId, group), dailyLimit: limit };
  }

  /** "Yes, move": the words only. The screen that asked checks them; nothing is read by Claude or saved here. */
  @Post("yes")
  async yes(@Req() req: Req, @Body() body: { audio?: unknown; mime?: unknown; seconds?: unknown; mic?: unknown; locationId?: unknown; about?: unknown }, @Headers("x-store-id") headerStoreId?: string) {
    const { storeId, role, userId } = await this.tenant(req, headerStoreId);
    const locationId = str(body?.locationId, 60);
    if (!locationId) throw bad("Choose the store first.");
    const why = await this.allowed(storeId, userId, role, locationId, "inventory");
    if (why) throw bad(why, HttpStatus.FORBIDDEN);
    const audio = typeof body.audio === "string" ? body.audio.trim() : "";
    if (!audio || audio.length > MAX_AUDIO_B64 || !/^[A-Za-z0-9+/=]+$/.test(audio)) throw bad("The recording could not be read. Try again.");
    if (!LISTENERS.some((l) => listenerReady(l.id))) throw bad("Voice is not set up on the server yet (no listening key). Tapping works as usual.", HttpStatus.SERVICE_UNAVAILABLE);
    const mime = typeof body.mime === "string" && /^audio\/[a-z0-9.+-]+/i.test(body.mime) ? body.mime.slice(0, 60) : "audio/webm";
    return hearYes({ storeId, userId, locationId, clip: { audio: Buffer.from(audio, "base64"), mime }, seconds: numOrNull(body.seconds) ?? undefined, mic: str(body.mic, 120) || undefined, about: str(body.about, 20) });
  }

  @Post("step/:id/kept")
  async kept(@Req() req: Req, @Param("id") id: string, @Body() body: { kept?: unknown; learned?: unknown }, @Headers("x-store-id") headerStoreId?: string) {
    const { storeId, userId } = await this.tenant(req, headerStoreId);
    const kept = keptFrom(body?.kept);
    if (!kept) throw bad("Say what was kept: ok, changed or cancel.");
    const learned: LearnedWord[] = Array.isArray(body?.learned)
      ? (body.learned as unknown[]).slice(0, 10).flatMap((w) => {
        const x = (w ?? {}) as Record<string, unknown>;
        const kind = x.kind === "product" || x.kind === "customer" ? x.kind : null;
        const word = str(x.word, 60).trim(), targetId = str(x.targetId, 60);
        return kind && word && targetId ? [{ kind, word, targetId }] : [];
      })
      : [];
    if (!(await saveKept(storeId, id, kept, learned, userId))) throw bad("That voice step was not found.", HttpStatus.NOT_FOUND);
    return { ok: true };
  }

  @Get("settings")
  async settings(@Req() req: Req, @Query("group") group?: string, @Headers("x-store-id") headerStoreId?: string) {
    const { storeId } = await this.owner(req, headerStoreId);
    return voiceSettings(storeId, groupFrom(group));
  }

  @Patch("settings")
  async saveSettings(@Req() req: Req, @Body() body: { who?: unknown; practice?: unknown; save?: unknown; on?: unknown; group?: unknown }, @Headers("x-store-id") headerStoreId?: string) {
    const { storeId } = await this.owner(req, headerStoreId);
    const group = groupFrom(body?.group);
    const who = (group === "stock" && body?.who === "inventory") || body?.who === "owner" || body?.who === "managers" || body?.who === "all" ? (body.who as VoiceWho) : undefined;
    const practice = typeof body?.practice === "boolean" ? body.practice : undefined;
    const save = group === "stock" && (body?.save === "off" || body?.save === "practice" || body?.save === "on") ? (body.save as VoiceSave) : undefined;
    const on: Record<string, boolean> = {};
    if (body?.on && typeof body.on === "object") for (const [k, v] of Object.entries(body.on as Record<string, unknown>).slice(0, 50)) if (typeof v === "boolean") on[k.slice(0, 60)] = v;
    return saveVoiceSettings(storeId, { who, practice, save, on }, group);
  }

  /** The owner's own command words ("kapital" = cost): the whole list at once. */
  @Put("commands")
  async commands(@Req() req: Req, @Body() body: { commands?: unknown }, @Headers("x-store-id") headerStoreId?: string) {
    const { storeId } = await this.owner(req, headerStoreId);
    if (!Array.isArray(body?.commands)) throw bad("Send the list of words.");
    return { commands: await saveCommandWords(storeId, body.commands.slice(0, 60)) };
  }

  @Get("progress")
  async progress(@Req() req: Req, @Query("group") group?: string, @Headers("x-store-id") headerStoreId?: string) {
    const { storeId } = await this.owner(req, headerStoreId);
    return learningProgress(storeId, new Date(), groupFrom(group));
  }

  @Post("mode")
  async mode(@Req() req: Req, @Body() body: { to?: unknown; group?: unknown }, @Headers("x-store-id") headerStoreId?: string) {
    const { storeId } = await this.owner(req, headerStoreId);
    if (body?.to !== "haiku" && body?.to !== "learning" && body?.to !== "rules") throw bad("Choose haiku, learning or rules.");
    const group = groupFrom(body.group);
    const r = await switchMode(storeId, body.to, group);
    if (!r.ok) throw bad(r.message, HttpStatus.CONFLICT);
    return learningProgress(storeId, new Date(), group);
  }

  @Get("words")
  async words(@Req() req: Req, @Headers("x-store-id") headerStoreId?: string) {
    const { storeId } = await this.owner(req, headerStoreId);
    return { words: await waitingWords(storeId) };
  }

  @Post("words/:id")
  async decide(@Req() req: Req, @Param("id") id: string, @Body() body: { yes?: unknown }, @Headers("x-store-id") headerStoreId?: string) {
    const { storeId, userId } = await this.owner(req, headerStoreId);
    if (typeof body?.yes !== "boolean") throw bad("Say yes or no.");
    if (!(await decideWord(storeId, id, body.yes, userId))) throw bad("That word was not found.", HttpStatus.NOT_FOUND);
    return { words: await waitingWords(storeId) };
  }

  @Get("also-called")
  async alsoCalledAll(@Req() req: Req, @Headers("x-store-id") headerStoreId?: string) {
    const { storeId } = await this.owner(req, headerStoreId);
    return alsoCalledList(storeId);
  }

  @Put("also-called/:kind/:id")
  async alsoCalled(@Req() req: Req, @Param("kind") kind: string, @Param("id") id: string, @Body() body: { words?: unknown }, @Headers("x-store-id") headerStoreId?: string) {
    const { storeId, role } = await this.tenant(req, headerStoreId);
    if (kind !== "product" && kind !== "customer") throw bad("Unknown kind.");
    // Rice nicknames: the owner and managers (they manage their store's rice); customer nicknames: the owner.
    if (!(kind === "product" ? ["OWNER", "STORE_OWNER", "PLATFORM_ADMIN", "MANAGER"] : ["OWNER", "STORE_OWNER", "PLATFORM_ADMIN"]).includes(role)) {
      throw bad(kind === "product" ? "Only the owner or a manager can change a rice's other names." : OWNER_WORDS, HttpStatus.FORBIDDEN);
    }
    const words = Array.isArray(body?.words) ? (body.words as unknown[]).filter((w): w is string => typeof w === "string") : null;
    if (!words) throw bad("Send the list of names.");
    const saved = await setAlsoCalled(storeId, kind, id, words);
    if (!saved) throw bad("Not found.", HttpStatus.NOT_FOUND);
    return { words: saved };
  }

  @Get("log")
  async log(@Req() req: Req, @Query("limit") limit?: string, @Headers("x-store-id") headerStoreId?: string) {
    const { storeId } = await this.owner(req, headerStoreId);
    return { steps: await voiceLogList(storeId, Number(limit) || 100) };
  }
}
