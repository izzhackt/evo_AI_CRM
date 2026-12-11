import assert from "node:assert/strict";
import test from "node:test";

import {
  VOICE_RECORDER_MAX_MS, classifyMicError, formatVoiceClock, pickVoiceMimeType, reduceVoiceRecorder, voiceElapsedMs, voiceFileName,
} from "../src/lib/voice-recorder-state.ts";

const run = (state, ...events) => events.reduce((acc, event) => {
  const next = reduceVoiceRecorder(acc.state, event);
  return { state: next.state, effects: next.effect ? [...acc.effects, next.effect] : acc.effects };
}, { state, effects: [] });
const IDLE = { phase: "idle" };

test("the first press asks for the microphone, granting starts the clock", () => {
  const result = run(IDLE, { type: "press" }, { type: "granted", at: 1000 });
  assert.deepEqual(result.state, { phase: "recording", startedAt: 1000 });
  assert.deepEqual(result.effects, ["start"]);
});

test("«Отправить» finishes a recording, «Отменить» discards it; both return to idle", () => {
  const recording = run(IDLE, { type: "press" }, { type: "granted", at: 0 }).state;
  assert.deepEqual(run(recording, { type: "finish" }), { state: IDLE, effects: ["finish"] });
  assert.deepEqual(run(recording, { type: "cancel" }), { state: IDLE, effects: ["discard"] });
});

test("cancelling while the permission prompt is open discards the late grant", () => {
  const result = run(IDLE, { type: "press" }, { type: "cancel" }, { type: "granted", at: 5 });
  assert.deepEqual(result.state, IDLE);
  assert.deepEqual(result.effects, ["start", "discard", "discard"]);
});

test("a second press during asking or recording does nothing", () => {
  const asking = run(IDLE, { type: "press" });
  assert.deepEqual(run(asking.state, { type: "press" }), { state: asking.state, effects: [] });
  const recording = run(asking.state, { type: "granted", at: 0 });
  assert.deepEqual(run(recording.state, { type: "press" }), { state: recording.state, effects: [] });
});

test("five minutes end the recording by themselves, one millisecond earlier it goes on", () => {
  const recording = { phase: "recording", startedAt: 10_000 };
  assert.deepEqual(run(recording, { type: "tick", at: 10_000 + VOICE_RECORDER_MAX_MS - 1 }), { state: recording, effects: [] });
  assert.deepEqual(run(recording, { type: "tick", at: 10_000 + VOICE_RECORDER_MAX_MS }), { state: IDLE, effects: ["finish"] });
  assert.equal(voiceElapsedMs(recording, 10_000 + VOICE_RECORDER_MAX_MS + 5000), VOICE_RECORDER_MAX_MS);
  assert.equal(voiceElapsedMs(IDLE, 99), 0);
});

test("a refusal stays until it is dismissed; pressing again retries", () => {
  const denied = run(IDLE, { type: "press" }, { type: "refused", reason: "denied" });
  assert.deepEqual(denied.state, { phase: "refused", reason: "denied" });
  assert.deepEqual(run(denied.state, { type: "dismiss" }).state, IDLE);
  assert.deepEqual(run(denied.state, { type: "press" }), { state: { phase: "asking" }, effects: ["start"] });
});

test("microphone errors are told apart: denied, none, other", () => {
  assert.equal(classifyMicError({ name: "NotAllowedError" }), "denied");
  assert.equal(classifyMicError({ name: "SecurityError" }), "denied");
  assert.equal(classifyMicError({ name: "NotFoundError" }), "unsupported");
  assert.equal(classifyMicError(new Error("boom")), "failed");
  assert.equal(classifyMicError(null), "failed");
});

test("the recorder picks the first format the browser can write", () => {
  assert.equal(pickVoiceMimeType(() => true), "audio/webm;codecs=opus");
  assert.equal(pickVoiceMimeType((type) => type === "audio/mp4"), "audio/mp4");
  assert.equal(pickVoiceMimeType(() => false), null);
  assert.equal(pickVoiceMimeType(() => { throw new Error("no"); }), null);
});

test("the clock and the file name read for people", () => {
  assert.equal(formatVoiceClock(0), "0:00");
  assert.equal(formatVoiceClock(7_900), "0:07");
  assert.equal(formatVoiceClock(299_999), "4:59");
  assert.equal(formatVoiceClock(Number.NaN), "0:00");
  const at = new Date(2026, 11, 11, 14, 5);
  assert.equal(voiceFileName("audio/webm;codecs=opus", at), "Голосовое 2026-12-11 14-05.webm");
  assert.equal(voiceFileName("audio/mp4", at), "Голосовое 2026-12-11 14-05.m4a");
  assert.equal(voiceFileName("audio/ogg", at), "Голосовое 2026-12-11 14-05.ogg");
});
