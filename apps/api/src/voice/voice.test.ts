// Voice ordering, Phase 0: the parts that need no database and no internet.
//   node --import tsx --test apps/api/src/voice/voice.test.ts

import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildCatalog, customerTown, readableAnswer, riceOf, sizeOf, spokenName, storeTown } from "./voice-catalog.js";
import { gradeAnswer } from "./voice-grade.js";
import { baseMime, hintWords, listenAll, listenWith, setListenFetchForTests } from "./voice-listen.js";
import Anthropic from "@anthropic-ai/sdk";
import { CLAUDE_BUSY, readSentence, readerModel, setClaudeForTests, systemBlocks } from "./voice-read.js";
import { startTestList } from "./voice-test-list.js";
import { VOICE_RULES } from "./voice-rules.js";
import { manilaMidnight, mainHeard } from "./voice.service.js";
import type { VoiceAnswer } from "./voice-answer.js";
import { TEST_SCENARIOS } from "./test-list/scenarios.js";
import { TEST_CATALOG } from "./test-list/catalog.js";

const places = [
  { id: "w1", name: "Bogs and Lucy", code: "S1", type: "STORE", sellPerKilo: true },
  { id: "w2", name: "Bahay Tindahan", code: "S2", type: "STORE", sellPerKilo: false },
  { id: "w3", name: "Lipa", code: "S3", type: "STORE", sellPerKilo: false },
  { id: "w4", name: "Bodega", code: "WH", type: "WAREHOUSE", sellPerKilo: false },
];
const products = [
  { id: "p-alsa", name: "Alsa 25kg", variety: null, priceMinor: 120000, loose: false, group: "Imported" },
  { id: "p-aroma5", name: "Aroma 5kg", variety: "Masterchief Aroma", priceMinor: 30000, loose: false, group: "5kg" },
  { id: "p-sin-kg", name: "Sinandomeng (tingi)", variety: "Sinandomeng", priceMinor: 4800, loose: true, group: null },
];
const customers = [
  { id: "sc-nena", name: "Nena-bauan", address: null, addedAtName: null },
  { id: "sc-nina", name: "Nina Castillo", address: "Brgy. Sabang, Lipa City", addedAtName: null },
  { id: "sc-jun", name: "Jun", address: null, addedAtName: "Lipa" },
  { id: "sc-none", name: null, address: null, addedAtName: null },
];

describe("voice catalog", () => {
  it("names, towns, sizes and rice the way the rules were tested", () => {
    assert.equal(storeTown("Lipa"), "Lipa");
    assert.equal(storeTown("Bahay Tindahan"), "Bauan"); // the owner's rule: every other store is Bauan
    assert.equal(spokenName("Acel-bauan"), "Acel");
    assert.equal(spokenName("Lipa/Samrice-bauan"), "Lipa/Samrice");
    assert.equal(customerTown(customers[0]!), "Bauan");
    assert.equal(customerTown(customers[1]!), "Lipa");
    assert.equal(customerTown(customers[2]!), "Lipa"); // added at the Lipa store
    assert.equal(sizeOf("Alsa 25 kg"), "25kg");
    assert.equal(sizeOf("Sinandomeng (tingi)"), null);
    assert.equal(riceOf({ name: "Riz Dinorado 25kg", variety: null }), "Riz Dinorado");
    assert.equal(riceOf({ name: "Aroma 5kg", variety: "masterchief aroma" }), "Masterchief Aroma");
  });

  it("gives short ids, this store's prices, and per-kilo rice only where it is sold per kilo", () => {
    const { catalog, ids } = buildCatalog({ locations: places, sellingAtId: "w1", products, storePrices: new Map([["p-alsa", 115000]]), customers });
    assert.deepEqual(catalog.stores.map((s) => s.id), ["S1", "S2", "S3", "WH"]);
    assert.equal(catalog.stores.find((s) => s.id === "WH")?.sells, false);
    assert.equal(ids.here, "S1");
    const alsa = catalog.products.find((p) => p.name === "Alsa 25kg")!;
    assert.equal(alsa.price, 1150); // the store's own price
    assert.equal(alsa.unit, "sack");
    assert.equal(ids.product.get(alsa.id), "p-alsa");
    const kilo = catalog.products.find((p) => p.size === "kilo")!;
    assert.deepEqual(kilo.sold_at, ["S1"]);
    assert.equal(catalog.products.find((p) => p.name === "Aroma 5kg")?.unit, "pack");
    assert.equal(catalog.customers.length, 3, "a customer with no name is left out");
    assert.deepEqual(catalog.customers.map((c) => c.name), ["Jun", "Nena", "Nina Castillo"]);
    const atLipa = buildCatalog({ locations: places, sellingAtId: "w3", products, storePrices: new Map(), customers });
    assert.equal(atLipa.catalog.products.some((p) => p.size === "kilo"), false, "Lipa does not sell per kilo");
    assert.equal(atLipa.ids.here, "S3");
  });

  it("reads an answer back in plain words and flags ids that are not on the list", () => {
    const { catalog, ids } = buildCatalog({ locations: places, sellingAtId: "w1", products, storePrices: new Map(), customers });
    const alsa = catalog.products.find((p) => p.name === "Alsa 25kg")!.id;
    const nena = catalog.customers.find((c) => c.name === "Nena")!.id;
    const answer: VoiceAnswer = {
      intent: "sale",
      customer: { heard: "Nena", match: "found", customer_id: nena, options: [], new_name: null, town: null, phone: null },
      actions: [
        { op: "add", heard: "dalawang Alsa", product_id: alsa, options: [], line_id: null, qty: 2, price: null, reason: null, peso_amount: null, store_id: null, to_store_id: null, source_store_id: "S2" },
        { op: "add", heard: "isang Coke", product_id: "P99", options: [], line_id: null, qty: 1, price: null, reason: null, peso_amount: null, store_id: null, to_store_id: null, source_store_id: null },
      ],
      ignored: [],
      not_allowed: "pay by GCash",
    };
    const r = readableAnswer(answer, ids);
    assert.equal(r.customer, "Nena");
    assert.equal(r.lines[0], "Add 2 × Alsa 25kg · from Bahay Tindahan");
    assert.deepEqual(r.unknownIds, ["P99"]);
    assert.equal(r.notAllowed, "pay by GCash");
  });
});

describe("voice grading (same as the plan's grade.py)", () => {
  const a1 = TEST_SCENARIOS.find((s) => s.id === "A1")!;
  const right: VoiceAnswer = {
    intent: "sale",
    customer: { heard: "Nena", match: "found", customer_id: "C24", options: [], new_name: null, town: null, phone: null },
    actions: [
      { op: "add", heard: "dalawang Alsa", product_id: "ALS-25", options: [], line_id: null, qty: 2, price: null, reason: null, peso_amount: null, store_id: null, to_store_id: null, source_store_id: null },
      { op: "add", heard: "isang Princess Blue", product_id: "PRIBLU-25", options: [], line_id: null, qty: 1, price: null, reason: null, peso_amount: null, store_id: null, to_store_id: null, source_store_id: null },
    ],
    ignored: [],
    not_allowed: null,
  };
  it("passes the right answer", () => assert.deepEqual(gradeAnswer(a1.expected, right), []));
  it("catches a wrong count, a missing line, an extra line and a wrong customer", () => {
    const wrong = structuredClone(right);
    wrong.actions[0]!.qty = 3;
    wrong.customer!.customer_id = "C25";
    const why = gradeAnswer(a1.expected, wrong);
    assert.ok(why.some((w) => w.startsWith("customer C25")), why.join("; "));
    assert.ok(why.some((w) => w.startsWith("missing add ALS-25")), why.join("; "));
    assert.ok(why.some((w) => w.startsWith("extra add ALS-25")), why.join("; "));
    assert.deepEqual(gradeAnswer(a1.expected, null), ["no answer"]);
  });
  it("has the whole test list (257 sentences, every one with an answer key)", () => {
    assert.equal(TEST_SCENARIOS.length, 257);
    assert.ok(TEST_SCENARIOS.every((s) => s.expected && Array.isArray(s.expected.actions)));
    assert.ok(Array.isArray((TEST_CATALOG as { products: unknown[] }).products));
  });
});

describe("voice reading (Claude)", () => {
  afterEach(() => setClaudeForTests(null));
  const input = { screen: "pos" as const, store: "S1", cart: { customer_id: null, lines: [] }, previous: "", transcript: "Kay Nena, dalawang Alsa" };

  it("sends the rules and the catalog as two cached blocks, with the answer shape and the model's effort", async () => {
    const calls: Record<string, unknown>[] = [];
    setClaudeForTests({ beta: { messages: { parse: async (p: Record<string, unknown>) => { calls.push(p); return { stop_reason: "end_turn", usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 4000, cache_creation_input_tokens: 0 }, parsed_output: { intent: "unclear", customer: null, actions: [], ignored: [], not_allowed: null } }; } } } } as never);
    const fast = await readSentence("fast", { products: [] }, input, {});
    assert.equal(fast.error, null);
    assert.equal(fast.answer?.intent, "unclear");
    assert.equal(fast.usage?.cacheRead, 4000);
    const p = calls[0]!;
    assert.equal(p.model, "claude-haiku-5-5");
    const system = p.system as { text: string; cache_control: unknown }[];
    assert.equal(system.length, 2);
    assert.equal(system[0]!.text, VOICE_RULES);
    assert.match(system[1]!.text, /^## Catalog/);
    assert.ok(system.every((b) => b.cache_control));
    const oc = p.output_config as { effort: string; format: { type: string; schema: { required: string[] } } };
    assert.equal(oc.effort, "medium");
    assert.equal(oc.format.type, "json_schema");
    assert.deepEqual(oc.format.schema.required, ["intent", "customer", "actions", "ignored", "not_allowed"]);
    assert.equal(p.fallbacks, undefined, "Haiku has no server-side fallback");
    assert.equal(JSON.parse((p.messages as { content: string }[])[0]!.content).transcript, "Kay Nena, dalawang Alsa");

    await readSentence("strong", { products: [] }, input, { VOICE_STRONG_EFFORT: "low" });
    assert.equal(calls[1]!.model, "claude-sonnet-5-5");
    assert.equal(calls[1]!.fallbacks, "default");
    assert.deepEqual(calls[1]!.betas, ["server-side-fallback-2026-07-01"]);
    assert.equal((calls[1]!.output_config as { effort: string }).effort, "low");
  });

  it("says why when there is no answer, and never throws", async () => {
    setClaudeForTests({ beta: { messages: { parse: async () => ({ stop_reason: "refusal", usage: {}, parsed_output: null }) } } } as never);
    assert.equal((await readSentence("fast", {}, input, {})).error, "Claude declined this sentence.");
    setClaudeForTests({ beta: { messages: { parse: async () => { throw new Error("boom"); } } } } as never);
    assert.equal((await readSentence("fast", {}, input, {})).error, "Claude could not read it.");
    setClaudeForTests(null);
    const noKey = await readSentence("fast", {}, input, {});
    assert.match(noKey.error ?? "", /No Claude key/);
  });

  it("the test list waits and tries again when Claude is busy; a money or key problem stops it", async () => {
    const good = TEST_SCENARIOS[0]!;
    let calls = 0;
    // Busy twice, then an answer: the sentence is read on the third try and the run finishes.
    setClaudeForTests({ beta: { messages: { parse: async () => {
      calls++;
      if (calls <= 2) throw new Anthropic.RateLimitError(429, undefined, "rate limited", new Headers());
      return { stop_reason: "end_turn", usage: {}, parsed_output: good.expected };
    } } } } as never);
    const done = async (run: { finishedAt: string | null }) => { for (let i = 0; i < 200 && !run.finishedAt; i++) await new Promise((r) => setTimeout(r, 5)); };
    const run = startTestList("busy-test", "fast", { only: [good.id], concurrency: 1, busyWaitMs: 0 });
    await done(run);
    assert.equal(calls, 3);
    assert.equal(run.stopped, null);
    assert.equal(run.done, 1);
    // Still busy after every wait: the run stops with the words, instead of marking 257 sentences wrong.
    setClaudeForTests({ beta: { messages: { parse: async () => { throw new Anthropic.RateLimitError(429, undefined, "rate limited", new Headers()); } } } } as never);
    const stuck = startTestList("busy-test", "fast", { only: [good.id], concurrency: 1, busyWaitMs: 0 });
    await done(stuck);
    assert.equal(stuck.stopped, CLAUDE_BUSY);
    assert.equal(stuck.done, 0);
    // No money left comes back as a refused request: plain words, and the run stops at once.
    let asked = 0;
    setClaudeForTests({ beta: { messages: { parse: async () => { asked++; throw new Anthropic.BadRequestError(400, undefined, "Your credit balance is too low to access the Anthropic API.", new Headers()); } } } } as never);
    const broke = startTestList("busy-test", "fast", { only: [good.id], concurrency: 1, busyWaitMs: 0 });
    await done(broke);
    assert.match(broke.stopped ?? "", /money on the Claude account ran out/);
    assert.equal(asked, 1);
  });

  it("lets the server change the models without a code change", () => {
    assert.deepEqual(readerModel("fast", { VOICE_FAST_MODEL: "claude-haiku-x" }), { model: "claude-haiku-x", effort: "medium" });
    assert.equal(systemBlocks({ a: 1 })[1]!.text.includes('{"a":1}'), true);
  });
});

describe("voice listening", () => {
  afterEach(() => setListenFetchForTests(null));
  const clip = { audio: Buffer.from("fake-opus-bytes"), mime: "audio/webm;codecs=opus" };
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

  it("cleans the word list and the audio type", () => {
    assert.equal(baseMime("audio/webm;codecs=opus"), "audio/webm");
    assert.equal(baseMime("nonsense"), "audio/webm");
    assert.deepEqual(hintWords(["Alsa", "alsa", " Riz  Dinorado ", "a b c d e f", "Bad [word]", ""]), ["Alsa", "Riz Dinorado", "Bad word"]);
    assert.equal(hintWords(Array.from({ length: 300 }, (_, i) => `w${i}`)).length, 100);
  });

  it("Google: the clip inline with the transcription settings; asks the plain way when the model refuses them", async () => {
    const bodies: Record<string, unknown>[] = [];
    const urls: string[] = [];
    setListenFetchForTests((async (url: string, init: RequestInit) => {
      urls.push(url);
      bodies.push(JSON.parse(String(init.body)));
      assert.equal((init.headers as Record<string, string>)["x-goog-api-key"], "g-key");
      return bodies.length === 1 ? json({ error: "bad config" }, 400) : json({ candidates: [{ content: { parts: [{ text: " Kay Nena,  dalawang Alsa " }] } }] });
    }) as never);
    const r = await listenWith("google", clip, ["Alsa", "Nena"], { GEMINI_API_KEY: "g-key" });
    assert.equal(r.text, "Kay Nena, dalawang Alsa");
    assert.equal(r.error, null);
    assert.match(urls[0]!, /models\/gemini-transcribe-1:generateContent$/);
    const first = bodies[0] as { contents: { parts: { inlineData?: { mimeType: string; data: string } }[] }[]; generationConfig: { audioTranscriptionConfig: { languageCodes: string[]; customVocabulary: string[] } } };
    assert.equal(first.contents[0]!.parts[0]!.inlineData!.mimeType, "audio/webm");
    assert.equal(first.contents[0]!.parts[0]!.inlineData!.data, clip.audio.toString("base64"));
    assert.deepEqual(first.generationConfig.audioTranscriptionConfig, { languageCodes: ["fil-PH"], customVocabulary: ["Alsa", "Nena"] });
    const second = bodies[1] as { contents: { parts: { text?: string }[] }[]; generationConfig?: unknown };
    assert.equal(second.generationConfig, undefined);
    assert.match(second.contents[0]!.parts[1]!.text!, /Alsa, Nena/);
  });

  it("Groq and ElevenLabs: form uploads with the names; plain words for key problems", async () => {
    const seen: { url: string; form: FormData; headers: Record<string, string> }[] = [];
    setListenFetchForTests((async (url: string, init: RequestInit) => {
      seen.push({ url, form: init.body as FormData, headers: init.headers as Record<string, string> });
      if (url.includes("groq")) return json({ text: "dalawang alsa" });
      return json({ detail: "nope" }, 401);
    }) as never);
    const env = { GROQ_API_KEY: "q-key", ELEVENLABS_API_KEY: "e-key" };
    const [groq, eleven] = await listenAll(clip, ["Alsa", "Planters"], env);
    assert.equal(groq!.service, "groq");
    assert.equal(groq!.text, "dalawang alsa");
    const gForm = seen.find((s) => s.url.includes("groq"))!;
    assert.equal(gForm.headers.Authorization, "Bearer q-key");
    assert.equal(gForm.form.get("model"), "whisper-large-v3-turbo");
    assert.equal(gForm.form.get("language"), "tl");
    assert.equal(gForm.form.get("prompt"), "Alsa, Planters");
    assert.equal((gForm.form.get("file") as File).name, "clip.webm");
    const eForm = seen.find((s) => s.url.includes("elevenlabs"))!;
    assert.equal(eForm.headers["xi-api-key"], "e-key");
    assert.deepEqual(eForm.form.getAll("keyterms"), ["Alsa", "Planters"]);
    assert.equal(eleven!.text, null);
    assert.match(eleven!.error!, /did not accept the key/);
    assert.equal((await listenAll(clip, [], {})).length, 0, "no key, no call");
  });

  it("uses Google's words first, then the next service that heard something", () => {
    const heard = [
      { service: "groq" as const, model: "w", ms: 1, text: "groq words", error: null },
      { service: "google" as const, model: "g", ms: 1, text: null, error: "busy" },
    ];
    assert.equal(mainHeard(heard, {})?.service, "groq");
    assert.equal(mainHeard([...heard, { service: "google" as const, model: "g", ms: 1, text: "google words", error: null }], {})?.text, "google words");
    assert.equal(mainHeard(heard, { VOICE_MAIN_LISTENER: "elevenlabs" })?.service, "groq");
  });
});

describe("voice daily limit", () => {
  it("counts from midnight in the Philippines", () => {
    assert.equal(manilaMidnight(new Date("2026-12-19T04:30:00Z")).toISOString(), "2026-12-18T16:00:00.000Z");
    assert.equal(manilaMidnight(new Date("2026-12-19T16:30:00Z")).toISOString(), "2026-12-19T16:00:00.000Z");
  });
});
