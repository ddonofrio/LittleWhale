// The answers the scripted model gives by default on its endpoints other than chat completions.
import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_DIMENSIONS, TRANSCRIPT, VIDEO_BYTES, embeddingOf, embeddingsAnswer, imagesAnswer, speechAudio, transcriptionAnswer, videosAnswer } from "./endpoints.mjs";

test("an embedding is a unit vector that depends only on the text", () => {
  const vector = embeddingOf("hello", 8);
  assert.equal(vector.length, 8);
  assert.deepEqual(embeddingOf("hello", 8), vector);
  assert.notDeepEqual(embeddingOf("hullo", 8), vector);
  assert.ok(Math.abs(Math.hypot(...vector) - 1) < 1e-9);
});

test("the embeddings answer has one vector per input, at the requested dimensions", () => {
  const answer = embeddingsAnswer({ model: "embed", input: ["a", "bb"], dimensions: 4 });
  assert.equal(answer.object, "list");
  assert.equal(answer.model, "embed");
  assert.deepEqual(answer.data.map((item) => [item.object, item.index, item.embedding.length]), [["embedding", 0, 4], ["embedding", 1, 4]]);
  assert.deepEqual(answer.usage, { prompt_tokens: 2, total_tokens: 2 });
  assert.equal(embeddingsAnswer({ input: "one" }).data[0].embedding.length, DEFAULT_DIMENSIONS);
});

test("the images answer is n PNG images of one pixel, as b64_json", () => {
  const answer = imagesAnswer({ n: 2 }, 1700000000);
  assert.equal(answer.created, 1700000000);
  assert.equal(answer.data.length, 2);
  const png = Buffer.from(answer.data[0].b64_json, "base64");
  assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.equal(png.readUInt32BE(16), 1);
  assert.equal(png.readUInt32BE(20), 1);
});

test("speech is a short silent WAV file", () => {
  const wav = speechAudio();
  assert.equal(wav.toString("ascii", 0, 4), "RIFF");
  assert.equal(wav.toString("ascii", 8, 12), "WAVE");
  assert.equal(wav.readUInt32LE(4), wav.length - 8);
  assert.equal(wav.readUInt32LE(40), wav.length - 44);
  assert.ok(wav.length > 44);
});

test("a transcription is a fixed text", () => {
  assert.deepEqual(transcriptionAnswer(), { text: TRANSCRIPT });
});

test("a video job is accepted pending, is completed when polled, and its content is a small MP4", () => {
  const base = "http://127.0.0.1:9/v1";
  const created = videosAnswer({ method: "POST", path: "/v1/videos", body: { model: "video", prompt: "a cat" } }, base, 3);
  assert.deepEqual(created, { id: "video_3", status: "pending", polling_url: `${base}/videos/video_3` });
  const polled = videosAnswer({ method: "GET", path: "/v1/videos/video_3", body: null }, base, 4);
  assert.deepEqual(polled, { id: "video_3", status: "completed", polling_url: `${base}/videos/video_3`, unsigned_urls: [`${base}/videos/video_3/content?index=0`], usage: { cost: 0 } });
  const content = videosAnswer({ method: "GET", path: "/v1/videos/video_3/content", body: null }, base, 5);
  assert.ok(Buffer.isBuffer(content));
  assert.deepEqual(content, VIDEO_BYTES);
  assert.equal(content.subarray(4, 8).toString("ascii"), "ftyp");
});
