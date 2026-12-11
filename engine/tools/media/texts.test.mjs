import assert from "node:assert/strict";
import { test } from "node:test";
import { echoed, GENERATE_IMAGE, GENERATE_VIDEO, imageSaved, TEXT, videoSaved } from "./texts.mjs";

test("the merged tools' descriptions and parameters come from the libraries", () => {
  assert.match(GENERATE_IMAGE.description, /^Generate one image with the image model/);
  assert.doesNotMatch(GENERATE_IMAGE.description, /## Parameters/);
  assert.deepEqual(Object.keys(GENERATE_IMAGE.parameters), ["prompt", "image"]);
  assert.equal(GENERATE_IMAGE.parameters.prompt.required, true);
  assert.deepEqual(GENERATE_VIDEO.parameters.seconds, { type: "integer", description: "Clip length in seconds. Leave empty for the model's default." });
});

test("results name the saved file and repeat the prompt, its whitespace collapsed and cut at 300 characters", () => {
  assert.equal(echoed(" a\n  whale "), "a whale");
  assert.equal(echoed("x".repeat(400)).length, 300);
  assert.equal(imageSaved({ path: ".littlewhale/media/a.png", width: 2, height: 3, prompt: "a whale" }), "Generated a 2x3 image and saved it as .littlewhale/media/a.png. Prompt used: a whale");
  assert.equal(imageSaved({ path: "a.png", prompt: "p" }), "Generated an image and saved it as a.png. Prompt used: p");
  assert.equal(videoSaved({ path: "v.mp4", seconds: 4, prompt: "p" }), "Generated a video (4s) saved as v.mp4. Prompt: p");
});

test("limits are told in the unit they were set in", () => {
  assert.equal(TEXT.tooLarge("a.wav", 200 * 1024 * 1024), "a.wav is larger than 200 MiB. Give a shorter or smaller file.");
  assert.equal(TEXT.tooLarge("a.wav", 25_000_000), "a.wav is larger than 25 MB. Give a shorter or smaller file.");
});
