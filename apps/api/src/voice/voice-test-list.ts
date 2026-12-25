// Voice ordering: "Run the test list". The plan's 257 typed sentences go through the REAL Claude reader, the same
// code that reads the store's sentences, and each answer is graded like the plan's grade.py. This is the
// "Test list" goal in When to switch, and Phase 0's check of Claude on the real API.
//
// It runs in the background on the server (a few minutes); the screen asks how far it is. One run at a time per
// business. Not counted in the daily voice limit (it is the owner's test, about US$0.05 with Haiku, about US$1 with
// Sonnet, thanks to the cached rules).

import { CLAUDE_BUSY, readSentence, readStockSentence, type ReaderKind } from "./voice-read.js";
import { gradeAnswer, type Scenario } from "./voice-grade.js";
import { TEST_CATALOG } from "./test-list/catalog.js";
import { TEST_SCENARIOS } from "./test-list/scenarios.js";
import { gradeStock } from "./voice-stock-grade.js";
import { STOCK_TEST_CATALOG, STOCK_SCENARIOS } from "./test-list/stock-scenarios.js";
import type { VoiceGroup } from "./voice.service.js";

export interface TestListRun {
  /** The selling sentences ("pos") or the stock sentences ("stock"). */
  group: VoiceGroup;
  reader: ReaderKind;
  model: string;
  startedAt: string;
  finishedAt: string | null;
  total: number;
  done: number;
  right: number;
  /** Average time per sentence (ms), for the speed goal. */
  avgMs: number;
  groups: { group: string; right: number; total: number }[];
  wrong: { id: string; group: string; sentence: string; why: string[] }[];
  /** A problem that stopped the run (no key, the key refused). */
  stopped: string | null;
}

const BUSY_WAIT_MS = 15_000;
const BUSY_TRIES = 4;

const runs = new Map<string, TestListRun>(); // `${storeId}:${group}:${reader}` → last run

/** One typed sentence, ready to be read and graded (each group by its own rules). */
interface Item { id: string; group: string; transcript: string; ask: (reader: ReaderKind) => Promise<{ model: string; ms: number; error: string | null; why: string[] }> }

const LISTS: Record<VoiceGroup, Item[]> = {
  pos: TEST_SCENARIOS.map((s: Scenario) => ({
    id: s.id, group: s.group, transcript: s.transcript,
    ask: async (reader) => {
      const r = await readSentence(reader, TEST_CATALOG, { screen: s.screen, store: s.store, cart: s.cart, previous: s.previous ?? "", transcript: s.transcript });
      return { model: r.model, ms: r.ms, error: r.error, why: r.error ? [r.error] : gradeAnswer(s.expected, r.answer) };
    },
  })),
  stock: STOCK_SCENARIOS.map((s) => ({
    id: s.id, group: s.group, transcript: s.input.transcript,
    ask: async (reader) => {
      const r = await readStockSentence(reader, STOCK_TEST_CATALOG, s.input);
      return { model: r.model, ms: r.ms, error: r.error, why: r.error ? [r.error] : gradeStock(s.expected, r.answer) };
    },
  })),
};

export const testListSize = (group: VoiceGroup = "pos"): number => LISTS[group].length;

export function lastRuns(storeId: string, group: VoiceGroup = "pos"): TestListRun[] {
  return (["fast", "strong"] as const).map((r) => runs.get(`${storeId}:${group}:${r}`)).filter((r): r is TestListRun => !!r);
}

/** Either list: they share the Claude account's requests a minute, so only one runs at a time. */
export function isRunning(storeId: string): boolean {
  return [...lastRuns(storeId), ...lastRuns(storeId, "stock")].some((r) => !r.finishedAt);
}

/** Starts a run in the background and returns at once. `only`: a few ids (tests, or re-running the misses). */
export function startTestList(storeId: string, reader: ReaderKind, opts: { group?: VoiceGroup; only?: string[]; concurrency?: number; model?: string; /** Called once the run is over (to keep the result). */ onDone?: (run: TestListRun) => Promise<void>; /** How long to wait when Claude is busy (tests pass 0). */ busyWaitMs?: number } = {}): TestListRun {
  const which = opts.group ?? "pos";
  const list = opts.only?.length ? LISTS[which].filter((s) => opts.only!.includes(s.id)) : LISTS[which];
  const run: TestListRun = {
    group: which, reader, model: opts.model ?? "", startedAt: new Date().toISOString(), finishedAt: null,
    total: list.length, done: 0, right: 0, avgMs: 0, groups: [], wrong: [], stopped: null,
  };
  runs.set(`${storeId}:${which}:${reader}`, run);
  void (async () => {
    const byGroup = new Map<string, { right: number; total: number }>();
    let next = 0;
    let msSum = 0;
    const worker = async () => {
      while (next < list.length && !run.stopped) {
        const s = list[next++]!;
        let res = await s.ask(reader);
        // Claude is busy (a new account allows few requests a minute): wait and try this sentence again, so a run
        // on a small account finishes slowly instead of failing. Four waits in a row with no luck stop the run.
        for (let wait = 1; res.error === CLAUDE_BUSY && wait <= BUSY_TRIES && !run.stopped; wait++) {
          await new Promise((r) => setTimeout(r, (opts.busyWaitMs ?? BUSY_WAIT_MS) * wait));
          res = await s.ask(reader);
        }
        run.model = res.model;
        // A key or money problem (or Claude still busy after the waits) stops the whole run instead of failing on every sentence.
        if (res.error && (res.error === CLAUDE_BUSY || /key|accept|model name|ran out/i.test(res.error))) { run.stopped = res.error; break; }
        const why = res.why;
        const g = byGroup.get(s.group) ?? { right: 0, total: 0 };
        g.total++;
        if (!why.length) { g.right++; run.right++; } else run.wrong.push({ id: s.id, group: s.group, sentence: s.transcript, why });
        byGroup.set(s.group, g);
        msSum += res.ms;
        run.done++;
        run.avgMs = Math.round(msSum / run.done);
        run.groups = [...byGroup].map(([group, v]) => ({ group, ...v }));
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, opts.concurrency ?? 4) }, worker));
    run.finishedAt = new Date().toISOString();
    // Only a whole run counts for "When to switch" (not a few ids re-run).
    if (!opts.only?.length) await opts.onDone?.(run).catch(() => undefined);
  })();
  return run;
}
