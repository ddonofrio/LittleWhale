import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { MEDIA_FOLDER, mediaName, mediaTypeOf, readInput, resolvedPath, saveMedia, sniffType, typeOfPath } from "./files.mjs";

test("media types come from the bytes first, then from what the answer said, then the fallback", () => {
  assert.equal(sniffType(Buffer.from([0x89, 0x50, 0x4e, 0x47])), "image/png");
  assert.equal(sniffType(Buffer.from("ID3\x04")), "audio/mpeg");
  assert.equal(sniffType(Buffer.from("RIFF\0\0\0\0WAVE")), "audio/wav");
  assert.equal(sniffType(Buffer.from("\0\0\0\x10ftypisom")), "video/mp4");
  assert.equal(mediaTypeOf(Buffer.from("??"), "audio/ogg; codecs=opus", "audio/mpeg"), "audio/ogg");
  assert.equal(mediaTypeOf(Buffer.from("??"), "application/octet-stream", "audio/mpeg"), "audio/mpeg");
  assert.equal(typeOfPath("voice.MP3"), "audio/mpeg");
  assert.equal(typeOfPath("notes.txt"), null);
});

test("a made file is named by its kind and type in the media folder", async (t) => {
  assert.equal(mediaName("image", "image/jpeg", "abcd1234"), "generated-image-abcd1234.jpg");
  assert.match(mediaName("video", "video/mp4"), /^generated-video-[0-9a-f]{8}\.mp4$/);
  const folder = await mkdtemp(join(tmpdir(), "lw-media-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const saved = await saveMedia(folder, "generated-audio-x.mp3", Buffer.from("ID3"));
  assert.equal(saved.path, `${MEDIA_FOLDER}/generated-audio-x.mp3`);
  assert.equal(await readFile(saved.full, "utf8"), "ID3");
});

test("an input is read relative to the environment, or refused as missing or too large", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "lw-media-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  await writeFile(join(folder, "a.wav"), "RIFF");
  assert.equal(resolvedPath("/env", "sub/a.wav"), "/env/sub/a.wav");
  const read = await readInput(folder, "a.wav", 10);
  assert.equal(read.name, "a.wav");
  assert.equal(read.mediaType, "audio/wav");
  assert.deepEqual(await readInput(folder, "b.wav", 10), { problem: "missing" });
  assert.deepEqual(await readInput(folder, "a.wav", 3), { problem: "too-large" });
});
