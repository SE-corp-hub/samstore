import { test } from "node:test";
import assert from "node:assert/strict";
import {
  afterStop, barWidth, base64FromBytes, DEFAULT_MIC, MAX_MS, micConstraints, micName, micProblem, modelName,
  pickMime, readMic, rms, saveMic, seconds, SHORT_CLIP, startListen, tick, type Listen,
} from "./voice-record";

/** Feeds levels every 100 ms from t = 0 and returns where it stopped. */
function run(levels: number[]): { at: number | null; why: string | null; l: Listen } {
  let l = startListen(0);
  for (let i = 0; i < levels.length; i++) {
    const r = tick(l, (i + 1) * 100, levels[i]!);
    l = r.next;
    if (r.stop) return { at: (i + 1) * 100, why: r.stop, l };
  }
  return { at: null, why: null, l };
}
const room = 0.01; // a quiet store
const talk = 0.12;

test("stops 1.5 s after the talking ends, not during short pauses", () => {
  // 1 s talking, 0.8 s pause, 1 s talking, then quiet
  const r = run([...Array(10).fill(talk), ...Array(8).fill(room), ...Array(10).fill(talk), ...Array(30).fill(room)]);
  assert.equal(r.why, "quiet");
  assert.equal(r.at, 2800 + 1500);
  assert.deepEqual(afterStop("quiet", r.l, r.at!), { send: true });
});

test("stops at 15 s even while still talking", () => {
  const r = run(Array(200).fill(talk));
  assert.equal(r.why, "max");
  assert.equal(r.at, MAX_MS);
});

test("a quiet room never stops it early (it waits for the talking or the tap)", () => {
  const r = run(Array(50).fill(room));
  assert.equal(r.why, null);
  const out = afterStop("tap", r.l, 5000);
  assert.equal(out.send, false);
  assert.match((out as { words: string }).words, /^Didn't hear anything/);
});

test("a cough is not an order: no quiet stop, and not sent", () => {
  const r = run([talk, talk, ...Array(40).fill(room)]); // 200 ms loud
  assert.equal(r.why, null);
  assert.equal(afterStop("tap", r.l, 4200).send, false);
});

test("under 1 s is never sent", () => {
  const r = run(Array(8).fill(talk));
  assert.equal(afterStop("tap", r.l, 800).send, false);
});

test("a microphone giving nothing at all stops at 2 s with its own words", () => {
  const r = run(Array(40).fill(0));
  assert.equal(r.why, "nosound");
  assert.equal(r.at, 2000);
  const out = afterStop("nosound", r.l, 2000);
  assert.equal(out.send, false);
  assert.match((out as { words: string }).words, /^No sound from the microphone/);
});

test("loudness and the sound bar", () => {
  assert.equal(rms([]), 0);
  assert.equal(rms([0.5, -0.5, 0.5, -0.5]), 0.5);
  assert.equal(barWidth(0), 0);
  assert.equal(barWidth(1), 1);
  assert.ok(barWidth(room) < 0.1);
  assert.ok(barWidth(talk) > 0.6);
});

test("records WebM with Opus where Chrome can, else the next best", () => {
  assert.equal(pickMime(() => true), "audio/webm;codecs=opus");
  assert.equal(pickMime((t) => t === "audio/mp4"), "audio/mp4");
  assert.equal(pickMime(() => false), "");
  assert.equal(pickMime(() => { throw new Error("old"); }), "");
});

test("the microphone choice is kept per device, clean-up starts off", () => {
  const box = new Map<string, string>();
  const store = { getItem: (k: string) => box.get(k) ?? null, setItem: (k: string, v: string) => void box.set(k, v) };
  assert.deepEqual(readMic(store), DEFAULT_MIC);
  assert.equal(DEFAULT_MIC.cleanUp, false);
  saveMic({ deviceId: "usb1", label: "USB-C mic", cleanUp: true }, store);
  assert.deepEqual(readMic(store), { deviceId: "usb1", label: "USB-C mic", cleanUp: true });
  box.set("sam.voiceMic", "not json");
  assert.deepEqual(readMic(store), DEFAULT_MIC);
  assert.deepEqual(readMic(null), DEFAULT_MIC);
});

test("asks the browser for the chosen microphone, one channel, clean-up as chosen", () => {
  assert.deepEqual(micConstraints(DEFAULT_MIC), { channelCount: 1, noiseSuppression: false, echoCancellation: false, autoGainControl: false });
  assert.deepEqual(micConstraints({ deviceId: "usb1", label: "", cleanUp: true }),
    { deviceId: { exact: "usb1" }, channelCount: 1, noiseSuppression: true, echoCancellation: true, autoGainControl: true });
});

test("plain names for microphones and their problems", () => {
  assert.equal(micName({ deviceId: "default", label: "Default - Mic" }, 0), "Built-in microphone");
  assert.equal(micName({ deviceId: "abc", label: "USB PnP Sound Device (0c76:161f)" }, 1), "USB PnP Sound Device");
  assert.equal(micName({ deviceId: "abc", label: "" }, 2), "Microphone 3");
  assert.match(micProblem({ name: "NotAllowedError" }), /blocked/);
  assert.match(micProblem({ name: "NotAllowedError" }), /GBox/);
  assert.match(micProblem({ name: "NotFoundError" }), /No microphone found/);
  assert.match(micProblem({ name: "NotReadableError" }), /Another app/);
  assert.match(micProblem(new Error("x")), /did not start/);
});

test("base64 for the server, model names and times in words", () => {
  assert.equal(base64FromBytes(new TextEncoder().encode("Kay Nena")), Buffer.from("Kay Nena").toString("base64"));
  const big = new Uint8Array(100_000).map((_, i) => i % 256);
  assert.equal(base64FromBytes(big), Buffer.from(big).toString("base64"));
  assert.equal(modelName("claude-haiku-5-5"), "Haiku 5.5");
  assert.equal(modelName("claude-sonnet-5-5"), "Sonnet 5.5");
  assert.equal(modelName("claude-sonnet-5"), "Sonnet 5");
  assert.equal(modelName(""), "Claude");
  assert.equal(seconds(1234), "1.2 s");
  assert.equal(seconds(null), "–");
});

test("stock screens: one short word (“dose”) is sent, a click is not; elsewhere it stays too short", () => {
  const word: Listen = { startedAt: 0, lastTick: 600, talkMs: 200, lastTalkAt: 500, peak: 0.12 };
  assert.deepEqual(afterStop("tap", word, 600, SHORT_CLIP), { send: true });
  assert.equal(afterStop("tap", word, 600).send, false);
  assert.equal(afterStop("tap", { ...word, talkMs: 60 }, 600, SHORT_CLIP).send, false);
  // It also stops by itself after a short word.
  let l = startListen(0); let stop: string | null = null; let at = 0;
  for (let i = 1; i <= 40 && !stop; i++) { const r = tick(l, i * 100, i <= 2 ? 0.12 : 0.01, SHORT_CLIP.talkMs); l = r.next; stop = r.stop; at = i * 100; }
  assert.deepEqual([stop, at], ["quiet", 1700]);
});
