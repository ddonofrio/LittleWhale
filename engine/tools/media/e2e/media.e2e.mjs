// The media family through the public API, on the scripted model, which answers the image, video, speech, and
// transcription endpoints: what each tool sends, what it saves, the `show` event, and its refusals and limits.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile, realpath, truncate, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { call, covers, fail, harness, raw, say, test, toolNames } from "../../../testing/index.mjs";
import { wavOf } from "../wav.mjs";

/** The results of the session's tool calls: `{ text, error, content }`. */
const results = (h) => h.sessionEvents().filter((event) => event.type === "tool/result").map((event) => ({ text: event.data.message.content.filter((part) => part.type === "text").map((part) => part.text).join("\n"), error: Boolean(event.data.message.isError), content: event.data.message.content }));

/** The requests the scripted model received at a path. */
const sent = (h, path) => h.model.requests.filter((request) => request.path === path);

/** The path of the file a result names, under the media folder. */
const savedPath = (text) => text.match(/\.littlewhale\/media\/generated-[a-z]+-[0-9a-f]{8}\.[a-z0-9]+/)?.[0];

/** A one-second burst of a 440 Hz tone at half scale between two seconds of silence, 16-bit at 48 kHz. */
function burst() {
  const samples = new Float32Array(48000 * 3);
  for (let i = 0; i < 48000; i++) samples[48000 + i] = 0.5 * Math.sin((2 * Math.PI * 440 * i) / 48000);
  return wavOf([samples], 48000);
}

/** A file of `bytes` bytes that takes no room on disk. */
async function sparse(h, name, bytes) {
  await writeFile(join(h.folder, name), "");
  await truncate(join(h.folder, name), bytes);
}

/** A note about a tool left out, among the node's notices. */
const noted = (h, text) => h.eventsOf("notice").some((event) => JSON.stringify(event).includes(text));

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");

test("generate_image saves the image, shows it to the client, and gives it to a model that sees", async (t) => {
  covers(t, "tool.generate_image:valid");
  const h = await harness(t, { agents: [{ tools: ["generate_image"], input: ["text", "image"] }], services: { image: { size: "1024x1024" } }, script: [call("generate_image", { prompt: "a blue  whale" }), say("Done.")] });
  await h.send("Draw a whale.");
  const [result] = results(h);
  assert.equal(result.error, false, result.text);
  const path = savedPath(result.text);
  assert.equal(result.text, `Generated a 1x1 image and saved it as ${path}. Prompt used: a blue whale`);
  assert.deepEqual(await readFile(join(h.folder, path)), PNG);
  assert.equal(result.content[1].type, "image");
  assert.deepEqual(sent(h, "/v1/images/generations")[0].body, { model: "image", prompt: "a blue  whale", n: 1, size: "1024x1024" });
  const [show] = h.eventsOf("show");
  assert.equal(show.what, "file");
  assert.equal(show.session, h.node.session);
  assert.equal(show.files.length, 1);
  assert.ok(show.files[0].path.endsWith(path));
  assert.equal(show.files[0].mediaType, "image/png");
  assert.equal(show.files[0].description, "a blue  whale");
  assert.equal(show.files[0].path, join(await realpath(h.folder), path));
  assert.equal(show.files[0].size, PNG.length);
  assert.deepEqual(Object.keys(show.files[0]).sort(), ["description", "mediaType", "path", "size"]);
});

test("generate_image edits an image of the folder, and a model that cannot see reads only the text", async (t) => {
  covers(t, "tool.generate_image:edit");
  const h = await harness(t, { agents: [{ tools: ["generate_image"], input: ["text"] }], services: { image: {} }, script: [call("generate_image", { prompt: "make it red", image: "in.png" }), say("Done.")] });
  await writeFile(join(h.folder, "in.png"), PNG);
  await h.send("Make it red.");
  const [result] = results(h);
  assert.equal(result.error, false, result.text);
  assert.deepEqual(result.content.map((part) => part.type), ["text"]);
  assert.deepEqual(sent(h, "/v1/images/generations")[0].body.input_references, [{ type: "image_url", image_url: { url: `data:image/png;base64,${PNG.toString("base64")}` } }]);
});

test("generate_image in the chat form asks for image output and reads the image from the message", async (t) => {
  covers(t, "tool.generate_image:chat");
  const answer = { choices: [{ message: { role: "assistant", content: "", images: [{ type: "image_url", image_url: { url: `data:image/png;base64,${PNG.toString("base64")}` } }] } }] };
  const h = await harness(t, {
    agents: [{ tools: ["generate_image"] }],
    services: { image: { format: "chat" } },
    routes: [{ match: (request) => request.model === "image", respond: raw([answer]) }],
    script: [call("generate_image", { prompt: "a whale" }), say("Done.")],
  });
  await h.send("Draw a whale.");
  const [result] = results(h);
  assert.equal(result.error, false, result.text);
  assert.deepEqual(await readFile(join(h.folder, savedPath(result.text))), PNG);
  const request = h.model.requests.find((item) => item.model === "image");
  assert.deepEqual(request.body.modalities, ["image", "text"]);
  assert.deepEqual(request.body.messages, [{ role: "user", content: "a whale" }]);
});

test("without an image service generate_image is not offered, and a note says why", async (t) => {
  covers(t, "tool.generate_image:unavailable", "tool.generate_video:unavailable", "tool.generate_audio:unavailable", "tool.transcribe:unavailable");
  const h = await harness(t, { agents: [{ tools: ["generate_image", "generate_video", "generate_audio", "transcribe", "analyze_audio"] }], script: [say("Nothing.")] });
  await h.send("Hello.");
  assert.deepEqual(toolNames(h.requests()[0]), ["analyze_audio"]);
  for (const [tool, service] of [["generate_image", "image"], ["generate_video", "video"], ["generate_audio", "speech"], ["transcribe", "transcription"]]) {
    assert.ok(noted(h, `The tool ${tool} is not offered to Lead: it needs the ${service} service`), `${tool}: ${JSON.stringify(h.eventsOf("notice"))}`);
  }
});

test("calls without their required argument come back as errors the model can correct", async (t) => {
  covers(t, "tool.generate_image:invalid-arguments", "tool.generate_video:invalid-arguments", "tool.generate_audio:invalid-arguments", "tool.transcribe:invalid-arguments", "tool.analyze_audio:invalid-arguments");
  const h = await harness(t, {
    agents: [{ tools: ["generate_image", "generate_video", "generate_audio", "transcribe", "analyze_audio"] }],
    services: { image: {}, video: {}, speech: {}, transcription: {} },
    script: [call("generate_image", { prompt: "  " }), call("generate_video", {}), call("generate_audio", { text: "" }), call("transcribe", {}), call("analyze_audio", { audio: "" }), say("Fixed.")],
  });
  await h.send("Try.");
  const out = results(h);
  assert.deepEqual(out.map((result) => result.error), [true, true, true, true, true]);
  assert.equal(out[0].text, "Error: generate_image needs a prompt.");
  assert.match(out[1].text, /prompt/);
  assert.equal(out[2].text, "Error: generate_audio needs text to speak.");
  assert.match(out[3].text, /audio/);
  assert.equal(out[4].text, "Error: analyze_audio needs audio, the path of an audio file in your folder.");
  assert.deepEqual(h.eventsOf("show"), []);
});

test("generate_image reports the provider's refusal in its words, and an answer without an image", async (t) => {
  covers(t, "tool.generate_image:failure");
  let calls = 0;
  const h = await harness(t, {
    agents: [{ tools: ["generate_image"] }],
    services: { image: {} },
    endpoints: { images: () => (++calls === 1 ? fail(400, { message: "Content policy." }) : { created: 0, data: [] }) },
    script: [call("generate_image", { prompt: "a" }), call("generate_image", { prompt: "b" }), say("Failed.")],
  });
  await h.send("Draw.");
  const out = results(h);
  assert.equal(out[0].text, "Error: The image service answered with status 400: Content policy.");
  assert.equal(out[1].text, "Error: the image model returned no image. Try a different prompt.");
  assert.deepEqual(h.eventsOf("show"), []);
});

test("an image, a reference, or an audio file outside the folder is refused by the environment rule", async (t) => {
  covers(t, "tool.generate_image:boundary", "tool.generate_audio:boundary", "tool.transcribe:boundary", "tool.analyze_audio:boundary");
  const h = await harness(t, {
    features: ["environment"],
    agents: [{ tools: ["generate_image", "generate_audio", "transcribe", "analyze_audio"] }],
    services: { image: {}, speech: {}, transcription: {} },
    script: [
      call("generate_image", { prompt: "a", image: "/etc/hosts" }),
      call("generate_audio", { text: "hi", reference: "../voice.wav" }),
      call("transcribe", { audio: "/etc/hosts" }),
      call("analyze_audio", { audio: "/etc/hosts" }),
      say("Refused."),
    ],
  });
  await h.send("Use those files.");
  const out = results(h);
  assert.deepEqual(out.map((result) => result.error), [true, true, true, true]);
  for (const [index, tool] of ["generate_image", "generate_audio", "transcribe", "analyze_audio"].entries()) assert.match(out[index].text, new RegExp(`${tool} was refused: .* is outside this agent's folder`));
  assert.deepEqual(h.model.requests.filter((request) => request.path !== "/v1/chat/completions"), []);
});

test("an image to edit past 24 MiB is refused before anything is sent", async (t) => {
  covers(t, "tool.generate_image:limits");
  const h = await harness(t, { agents: [{ tools: ["generate_image"] }], services: { image: {} }, script: [call("generate_image", { prompt: "a", image: "big.png" }), say("Too big.")] });
  await sparse(h, "big.png", 24 * 1024 * 1024 + 1);
  await h.send("Edit big.png.");
  assert.equal(results(h)[0].text, "Error: big.png is larger than 24 MiB. Give a shorter or smaller file.");
  assert.deepEqual(sent(h, "/v1/images/generations"), []);
});

test("generate_video creates a job, polls it, downloads the clip, saves it, and shows it", async (t) => {
  covers(t, "tool.generate_video:valid");
  const h = await harness(t, { agents: [{ tools: ["generate_video"] }], services: { video: { resolution: "480p" } }, script: [call("generate_video", { prompt: "a whale swims", seconds: 4 }), say("Done.")] });
  await h.send("Make a clip.");
  const [result] = results(h);
  assert.equal(result.error, false, result.text);
  const path = savedPath(result.text);
  assert.equal(result.text, `Generated a video (4s) saved as ${path}. Prompt: a whale swims`);
  assert.equal((await readFile(join(h.folder, path))).toString("ascii", 4, 8), "ftyp");
  const video = h.model.requests.filter((request) => request.path.startsWith("/v1/videos"));
  assert.deepEqual(video.map((request) => `${request.method} ${request.path}`), ["POST /v1/videos", "GET /v1/videos/video_2", "GET /v1/videos/video_2/content"]);
  assert.deepEqual(video[0].body, { model: "video", prompt: "a whale swims", duration: 4, resolution: "480p" });
  const [show] = h.eventsOf("show");
  assert.equal(show.files[0].mediaType, "video/mp4");
});

test("generate_video speaks OpenAI's Videos API when the service's format says so", async (t) => {
  covers(t, "tool.generate_video:openai");
  const h = await harness(t, { agents: [{ tools: ["generate_video"] }], services: { video: { format: "openai", size: "720x1280" } }, script: [call("generate_video", { prompt: "a cat", seconds: 8 }), say("Done.")] });
  await h.send("Make a clip.");
  assert.equal(results(h)[0].error, false, results(h)[0].text);
  const video = h.model.requests.filter((request) => request.path.startsWith("/v1/videos"));
  assert.deepEqual(video[0].body, { model: "video", prompt: "a cat", seconds: "8", size: "720x1280" });
  assert.equal(video.at(-1).path, "/v1/videos/video_2/content");
});

test("a failed video job is reported in the provider's words, and nothing is saved", async (t) => {
  covers(t, "tool.generate_video:failure");
  const h = await harness(t, {
    agents: [{ tools: ["generate_video"] }],
    services: { video: {} },
    endpoints: { videos: (request) => (request.method === "POST" ? { id: "job", status: "pending" } : { id: "job", status: "failed", error: "The prompt was flagged." }) },
    script: [call("generate_video", { prompt: "a cat" }), say("Failed.")],
  });
  await h.send("Make a clip.");
  assert.equal(results(h)[0].text, "Error: The prompt was flagged.");
  assert.deepEqual(h.eventsOf("show"), []);
});

test("a video still rendering at the service's time limit is given up, with a sentence", async (t) => {
  covers(t, "tool.generate_video:limits");
  const h = await harness(t, {
    agents: [{ tools: ["generate_video"] }],
    services: { video: { timeoutSeconds: 1 } },
    endpoints: { videos: () => ({ id: "job", status: "in_progress" }) },
    script: [call("generate_video", { prompt: "a cat" }), say("Too slow.")],
  });
  await h.send("Make a clip.");
  assert.equal(results(h)[0].text, "Error: the video was still rendering after 1 seconds, so it was not saved. Try a shorter clip, or try again later.");
});

test("generate_audio speaks the text in the service's voice and saves the audio", async (t) => {
  covers(t, "tool.generate_audio:valid");
  const h = await harness(t, { agents: [{ tools: ["generate_audio"] }], services: { speech: { voice: "alloy" } }, script: [call("generate_audio", { text: "Hello there.", instructions: "calm" }), say("Done.")] });
  await h.send("Say hello.");
  const [result] = results(h);
  assert.equal(result.error, false, result.text);
  const path = savedPath(result.text);
  assert.match(path, /\.wav$/, "the scripted speech is a WAV file, whatever was asked");
  assert.equal(result.text, `Saved the speech as ${path}. Check it with analyze_audio or transcribe if it matters that every word is right.`);
  assert.deepEqual(sent(h, "/v1/audio/speech")[0].body, { model: "speech", input: "Hello there.", response_format: "mp3", voice: "alloy", instructions: "calm" });
  assert.equal(h.eventsOf("show")[0].files[0].mediaType, "audio/wav");
});

test("generate_audio with a reference clip asks for the text in that voice", async (t) => {
  covers(t, "tool.generate_audio:clone");
  const h = await harness(t, { agents: [{ tools: ["generate_audio"] }], services: { speech: { voice: "alloy" } }, script: [call("generate_audio", { text: "Hi.", reference: "me.wav", reference_text: "This is me." }), say("Done.")] });
  const clip = burst();
  await writeFile(join(h.folder, "me.wav"), clip);
  await h.send("Say hi in my voice.");
  const [result] = results(h);
  assert.match(result.text, /in the voice of the reference clip/);
  const body = sent(h, "/v1/audio/speech")[0].body;
  assert.equal("voice" in body, false);
  assert.deepEqual(body.input_references, [{ type: "input_audio", input_audio: { data: `data:audio/wav;base64,${clip.toString("base64")}` } }, { type: "text", text: "This is me." }]);
});

test("generate_audio reports the provider's refusal and a reference that does not exist", async (t) => {
  covers(t, "tool.generate_audio:failure");
  const h = await harness(t, {
    agents: [{ tools: ["generate_audio"] }],
    services: { speech: {} },
    endpoints: { speech: () => fail(400, { message: "voice is required" }) },
    script: [call("generate_audio", { text: "Hi." }), call("generate_audio", { text: "Hi.", reference: "nobody.wav" }), say("Failed.")],
  });
  await h.send("Say hi.");
  const out = results(h);
  assert.equal(out[0].text, "Error: The speech service answered with status 400: voice is required");
  assert.equal(out[1].text, "Error: there is no file nobody.wav. Check the path; it is relative to your folder.");
});

test("a reference clip past 200 MiB is refused before anything is sent", async (t) => {
  covers(t, "tool.generate_audio:limits", "tool.analyze_audio:limits");
  const h = await harness(t, { agents: [{ tools: ["generate_audio", "analyze_audio"] }], services: { speech: {} }, script: [call("generate_audio", { text: "Hi.", reference: "long.wav" }), call("analyze_audio", { audio: "long.wav" }), say("Too long.")] });
  await sparse(h, "long.wav", 200 * 1024 * 1024 + 1);
  await h.send("Say hi in that voice.");
  const out = results(h);
  assert.equal(out[0].text, "Error: long.wav is larger than 200 MiB. Give a shorter or smaller file.");
  assert.equal(out[1].text, out[0].text);
  assert.deepEqual(sent(h, "/v1/audio/speech"), []);
});

test("transcribe uploads the file and returns the transcript", async (t) => {
  covers(t, "tool.transcribe:valid");
  const h = await harness(t, { agents: [{ tools: ["transcribe"] }], services: { transcription: {} }, script: [call("transcribe", { audio: "talk.wav", language: "en" }), say("Done.")] });
  await writeFile(join(h.folder, "talk.wav"), burst());
  await h.send("Transcribe talk.wav.");
  assert.deepEqual(JSON.parse(results(h)[0].text), { text: "This is a scripted transcript." });
  const form = sent(h, "/v1/audio/transcriptions")[0].body;
  assert.match(form, /name="file"; filename="talk\.wav"/);
  assert.match(form, /name="model"\r\n\r\ntranscription/);
  assert.match(form, /name="language"\r\n\r\nen/);
});

test("transcribe with timestamps asks for segments and returns them", async (t) => {
  covers(t, "tool.transcribe:timestamps");
  const h = await harness(t, {
    agents: [{ tools: ["transcribe"] }],
    services: { transcription: {} },
    endpoints: { transcriptions: () => ({ text: "Hi. Bye.", duration: 2, segments: [{ id: 0, start: 0, end: 1, text: " Hi." }, { id: 1, start: 1, end: 2, text: " Bye." }] }) },
    script: [call("transcribe", { audio: "talk.wav", timestamps: true }), say("Done.")],
  });
  await writeFile(join(h.folder, "talk.wav"), burst());
  await h.send("Transcribe with times.");
  assert.deepEqual(JSON.parse(results(h)[0].text), { text: "Hi. Bye.", duration_s: 2, segments: [{ start: 0, end: 1, text: "Hi." }, { start: 1, end: 2, text: "Bye." }] });
  assert.match(sent(h, "/v1/audio/transcriptions")[0].body, /name="response_format"\r\n\r\nverbose_json/);
});

test("transcribe with expected text adds the match score", async (t) => {
  covers(t, "tool.transcribe:expected-text");
  const h = await harness(t, { agents: [{ tools: ["transcribe"] }], services: { transcription: {} }, script: [call("transcribe", { audio: "talk.wav", expected_text: "This is a scripted manuscript." }), say("Done.")] });
  await writeFile(join(h.folder, "talk.wav"), burst());
  await h.send("Check it.");
  assert.deepEqual(JSON.parse(results(h)[0].text), { text: "This is a scripted transcript.", match_score: 0.8 });
});

test("transcribe reports a missing file and the provider's refusal", async (t) => {
  covers(t, "tool.transcribe:failure");
  const h = await harness(t, {
    agents: [{ tools: ["transcribe"] }],
    services: { transcription: {} },
    endpoints: { transcriptions: () => fail(415, { message: "Unsupported audio." }) },
    script: [call("transcribe", { audio: "none.wav" }), call("transcribe", { audio: "talk.wav" }), say("Failed.")],
  });
  await writeFile(join(h.folder, "talk.wav"), "not audio");
  await h.send("Transcribe.");
  const out = results(h);
  assert.equal(out[0].text, "Error: there is no file none.wav. Check the path; it is relative to your folder.");
  assert.equal(out[1].text, "Error: The transcription service answered with status 415: Unsupported audio.");
});

test("a file past the 25 MB upload cap is not transcribed", async (t) => {
  covers(t, "tool.transcribe:limits");
  const h = await harness(t, { agents: [{ tools: ["transcribe"] }], services: { transcription: {} }, script: [call("transcribe", { audio: "long.wav" }), say("Too long.")] });
  await sparse(h, "long.wav", 25_000_001);
  await h.send("Transcribe.");
  assert.equal(results(h)[0].text, "Error: long.wav is larger than 25 MB. Give a shorter or smaller file.");
  assert.deepEqual(sent(h, "/v1/audio/transcriptions"), []);
});

test("analyze_audio measures a WAV file itself, with no service", async (t) => {
  covers(t, "tool.analyze_audio:valid");
  const h = await harness(t, { agents: [{ tools: ["analyze_audio"] }], script: [call("analyze_audio", { audio: "take.wav" }), say("Measured.")] });
  await writeFile(join(h.folder, "take.wav"), burst());
  await h.send("Measure take.wav.");
  assert.deepEqual(JSON.parse(results(h)[0].text), {
    duration_s: 3, sample_rate: 48000, channels: 1, integrated_lufs: -10.85, true_peak_dbtp: -6.02, clipped_samples: 0, clipping_ratio: 0, speech_start_s: 1, speech_end_s: 2,
  });
});

test("analyze_audio with expected text transcribes the clip and scores the match", async (t) => {
  covers(t, "tool.analyze_audio:expected-text");
  const h = await harness(t, { agents: [{ tools: ["analyze_audio"] }], services: { transcription: {} }, script: [call("analyze_audio", { audio: "take.wav", expected_text: "This is a scripted transcript." }), say("Measured.")] });
  await writeFile(join(h.folder, "take.wav"), burst());
  await h.send("Check take.wav.");
  const result = JSON.parse(results(h)[0].text);
  assert.equal(result.transcript, "This is a scripted transcript.");
  assert.equal(result.match_score, 1);
  assert.equal(result.duration_s, 3);
});

test("analyze_audio reads a file that is not WAV only with a decoder, and says so without one", async (t) => {
  covers(t, "tool.analyze_audio:decoder");
  const hasFfmpeg = spawnSync("ffmpeg", ["-version"]).status === 0;
  const h = await harness(t, { agents: [{ tools: ["analyze_audio"] }], script: [call("analyze_audio", { audio: "take.mp3" }), say("Cannot.")] });
  await writeFile(join(h.folder, "take.mp3"), "this is not audio at all");
  await h.send("Measure take.mp3.");
  const [result] = results(h);
  assert.equal(result.error, true);
  if (hasFfmpeg) assert.match(result.text, /^Error: take\.mp3 could not be read as audio/);
  else {
    assert.equal(result.text, "Error: take.mp3 is not a WAV file, and this machine has no ffmpeg to decode it, so only WAV files can be measured here. Give a WAV file.");
    assert.ok(noted(h, "The tool analyze_audio given to Lead reads only WAV files on this machine"));
  }
});

test("analyze_audio reports a missing file, and expected text without a transcription service", async (t) => {
  covers(t, "tool.analyze_audio:failure");
  const h = await harness(t, { agents: [{ tools: ["analyze_audio"] }], script: [call("analyze_audio", { audio: "none.wav" }), call("analyze_audio", { audio: "take.wav", expected_text: "Hi." }), say("Failed.")] });
  await writeFile(join(h.folder, "take.wav"), burst());
  await h.send("Measure.");
  const out = results(h);
  assert.equal(out[0].text, "Error: there is no file none.wav. Check the path; it is relative to your folder.");
  assert.equal(out[1].text, "Error: expected_text needs the transcription service, which this harness does not have. Call analyze_audio again without expected_text.");
});
