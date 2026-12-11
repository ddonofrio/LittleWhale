// The media family on a live small model, with OpenRouter's cheapest image, video, speech, and transcription models
// as the harness's services (testing/live.mjs): asked in plain words, the model calls each tool unaided, and the tool
// makes one real call to its service. What each costs is in testing/live.mjs. Runs with LITTLEWHALE_E2E=live or all,
// and is skipped without an OpenRouter key.
import assert from "node:assert/strict";
import { readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { covers, LIVE_MODELS, liveHarness, liveTest } from "../../../testing/index.mjs";
import { wavOf } from "../wav.mjs";

const PROMPT = "You are a helpful assistant with tools for pictures, video, and sound. Use them when the user asks.";

/** The tools a session called, by name. */
const calledTools = (h) => h.sessionEvents().filter((event) => event.type === "tool/call").map((event) => event.data.name);

/** The last tool result: each test gives its agent one tool. */
const lastResult = (h) => h.lastToolResult() ?? { text: "no result", error: true };

/** The files the tools saved. */
const saved = async (h) => readdir(join(h.folder, ".littlewhale", "media")).catch(() => []);

/** A second of a 440 Hz tone, 16-bit at 16 kHz. */
const tone = () => wavOf([Float32Array.from({ length: 16000 }, (_, i) => 0.4 * Math.sin((2 * Math.PI * 440 * i) / 16000))], 16000);

liveTest("a live small model asked for a picture calls generate_image, and the image is saved", async (t, live) => {
  covers(t, "tool.generate_image:live");
  const h = await liveHarness(t, { agents: [{ tools: ["generate_image"], prompt: PROMPT }], services: { image: { modelId: LIVE_MODELS.image } } }, live);
  const answer = await h.send("Make a picture of a red apple on a wooden table.");
  assert.equal(answer.error, false, answer.text);
  assert.ok(calledTools(h).includes("generate_image"), `the model called ${calledTools(h).join(", ") || "no tool"}`);
  assert.equal(lastResult(h).error, false, lastResult(h).text);
  assert.ok((await saved(h)).some((name) => name.startsWith("generated-image-")));
  assert.ok(h.eventsOf("show").some((event) => event.what === "file"));
});

liveTest("a live small model asked for a short video calls generate_video, and the clip is saved", async (t, live) => {
  covers(t, "tool.generate_video:live");
  const h = await liveHarness(t, { agents: [{ tools: ["generate_video"], prompt: PROMPT }], services: { video: { modelId: LIVE_MODELS.video, resolution: "480p", seconds: 1 } } }, live);
  const answer = await h.send("Make a 1-second video of waves rolling onto a beach.");
  assert.equal(answer.error, false, answer.text);
  assert.ok(calledTools(h).includes("generate_video"), `the model called ${calledTools(h).join(", ") || "no tool"}`);
  assert.equal(lastResult(h).error, false, lastResult(h).text);
  assert.ok((await saved(h)).some((name) => name.startsWith("generated-video-")));
});

liveTest("a live small model asked to say something aloud calls generate_audio, and the audio is saved", async (t, live) => {
  covers(t, "tool.generate_audio:live");
  const h = await liveHarness(t, { agents: [{ tools: ["generate_audio"], prompt: PROMPT }], services: { speech: { modelId: LIVE_MODELS.speech, voice: "af_heart" } } }, live);
  const answer = await h.send('Read this sentence aloud as an audio file: "Welcome aboard the little whale."');
  assert.equal(answer.error, false, answer.text);
  assert.ok(calledTools(h).includes("generate_audio"), `the model called ${calledTools(h).join(", ") || "no tool"}`);
  assert.equal(lastResult(h).error, false, lastResult(h).text);
  assert.ok((await saved(h)).some((name) => name.startsWith("generated-audio-")));
});

liveTest("a live small model asked what a recording says calls transcribe", async (t, live) => {
  covers(t, "tool.transcribe:live");
  const h = await liveHarness(t, { agents: [{ tools: ["transcribe"], prompt: PROMPT }], services: { transcription: { modelId: LIVE_MODELS.transcription } } }, live);
  await writeFile(join(h.folder, "memo.wav"), tone());
  const answer = await h.send("Transcribe the recording memo.wav in this folder and tell me what it says.");
  assert.equal(answer.error, false, answer.text);
  assert.ok(calledTools(h).includes("transcribe"), `the model called ${calledTools(h).join(", ") || "no tool"}`);
  assert.equal(lastResult(h).error, false, lastResult(h).text);
});

liveTest("a live small model asked how loud a recording is calls analyze_audio", async (t, live) => {
  covers(t, "tool.analyze_audio:live");
  const h = await liveHarness(t, { agents: [{ tools: ["analyze_audio"], prompt: PROMPT }] }, live);
  await writeFile(join(h.folder, "take.wav"), tone());
  const answer = await h.send("How loud is the recording take.wav, in LUFS, and does it clip?");
  assert.equal(answer.error, false, answer.text);
  assert.ok(calledTools(h).includes("analyze_audio"), `the model called ${calledTools(h).join(", ") || "no tool"}`);
  assert.match(lastResult(h).text, /integrated_lufs/);
});
