import assert from "node:assert/strict";
import { test } from "node:test";
import { pollDelay, VIDEO_FORMATS, videoFormat } from "./video.mjs";

test("an OpenRouter job is created with its duration and the service's settings, and read by its status", () => {
  const { create, state, poll, content } = VIDEO_FORMATS.openrouter;
  assert.deepEqual(create({ prompt: "a cat", seconds: 4, settings: { resolution: "480p", aspectRatio: "16:9", audio: false } }), {
    path: "/videos",
    body: { prompt: "a cat", duration: 4, resolution: "480p", aspect_ratio: "16:9", generate_audio: false },
  });
  assert.deepEqual(state({ id: "j", status: "in_progress" }), { id: "j", done: false, failed: null });
  assert.deepEqual(state({ id: "j", status: "completed" }), { id: "j", done: true, failed: null });
  assert.deepEqual(state({ id: "j", status: "failed", error: "No cats." }), { id: "j", done: false, failed: "No cats." });
  assert.equal(state({ id: "j", status: "expired" }).failed, "video generation expired.");
  assert.equal(poll("gen-vid-1"), "/videos/gen-vid-1");
  assert.equal(content("j", { unsigned_urls: ["https://openrouter.ai/api/v1/videos/j/content?index=0"] }), "/videos/j/content?index=0");
  assert.equal(content("j", {}), "/videos/j/content?index=0");
});

test("an OpenAI-style job sends seconds as a string and reads its error's message", () => {
  const { create, state, content } = VIDEO_FORMATS.openai;
  assert.deepEqual(create({ prompt: "a cat", seconds: 8, settings: { size: "720x1280" } }).body, { prompt: "a cat", seconds: "8", size: "720x1280" });
  assert.deepEqual(state({ id: "v", status: "queued" }), { id: "v", done: false, failed: null });
  assert.equal(state({ id: "v", status: "failed", error: { code: "x", message: "Moderation." } }).failed, "Moderation.");
  assert.equal(content("v"), "/videos/v/content");
});

test("the format is OpenRouter's by default, and an unknown one is refused with the known ones", () => {
  assert.equal(videoFormat({}), VIDEO_FORMATS.openrouter);
  assert.equal(videoFormat({ format: "openai" }), VIDEO_FORMATS.openai);
  assert.throws(() => videoFormat({ format: "runway" }), /Use one of openrouter, openai\./);
});

test("polls come quickly at first, then at a steady pace", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 9].map(pollDelay), [1000, 2000, 4000, 8000, 15000, 15000]);
});
