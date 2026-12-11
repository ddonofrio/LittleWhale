import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFamily } from "../../definition/options.mjs";
import media, { DECODER_NOTE, PLUGIN } from "./family.mjs";

test("the media family is a sound declaration", () => {
  assert.deepEqual(problemsOfFamily(media), []);
});

test("every tool but analyze_audio needs its service", () => {
  assert.deepEqual(Object.fromEntries(media.tools.map((tool) => [tool.id, tool.needs?.service ?? null])), {
    generate_image: "image", generate_video: "video", generate_audio: "speech", transcribe: "transcription", analyze_audio: null,
  });
});

test("the plugin is mounted with the agent's tools, the environment, and the decoder when the machine has it", () => {
  const out = media.compile({ agent: { name: "Lead" }, tools: ["generate_image", "analyze_audio"], paths: { environment: "/env" }, binaries: () => true });
  assert.deepEqual(out.preset, [{ id: "littlewhale-media", name: PLUGIN, config: { tools: ["generate_image", "analyze_audio"], environment: "/env", ffmpeg: "ffmpeg" } }]);
  assert.deepEqual(out.surface, { generate_image: { from: "generate_image" }, analyze_audio: { from: "analyze_audio" } });
  assert.deepEqual(out.notes, []);
});

test("without ffmpeg analyze_audio reads WAV only, and a note says so", () => {
  const out = media.compile({ agent: { name: "Lead" }, tools: ["analyze_audio"], paths: { environment: "/env" }, binaries: () => false });
  assert.equal(out.preset[0].config.ffmpeg, null);
  assert.deepEqual(out.notes, [DECODER_NOTE("Lead")]);
  assert.deepEqual(media.compile({ agent: { name: "Lead" }, tools: ["transcribe"], paths: { environment: "/env" }, binaries: () => false }).notes, []);
});
