import assert from "node:assert/strict";
import { test } from "node:test";
import { dataURL, imageOfAnswer, imageRequest, speechBody, transcriptionForm, transcriptOf } from "./requests.mjs";

test("an image is asked of /images/generations, one at a time, with the service's size", () => {
  assert.deepEqual(imageRequest({ prompt: "a whale" }), { path: "/images/generations", body: { prompt: "a whale", n: 1 } });
  assert.deepEqual(imageRequest({ prompt: "a whale", settings: { size: "1024x1024", aspectRatio: "16:9" } }).body, { prompt: "a whale", n: 1, size: "1024x1024", aspect_ratio: "16:9" });
});

test("an image to edit goes as an input reference, or in the chat form beside the prompt", () => {
  const image = "data:image/png;base64,AAAA";
  assert.deepEqual(imageRequest({ prompt: "make it red", image }).body.input_references, [{ type: "image_url", image_url: { url: image } }]);
  assert.deepEqual(imageRequest({ prompt: "make it red", image, settings: { format: "chat" } }), {
    path: "/chat/completions",
    body: { messages: [{ role: "user", content: [{ type: "text", text: "make it red" }, { type: "image_url", image_url: { url: image } }] }], modalities: ["image", "text"] },
  });
  assert.deepEqual(imageRequest({ prompt: "a whale", settings: { format: "chat" } }).body.messages, [{ role: "user", content: "a whale" }]);
});

test("an image answer holds inline bytes or an address, in either form, or nothing", () => {
  assert.deepEqual(imageOfAnswer("images", { data: [{ b64_json: "AAAA", media_type: "image/webp" }] }), { base64: "AAAA", mediaType: "image/webp" });
  assert.deepEqual(imageOfAnswer("images", { data: [{ url: "https://x/y.png" }] }), { url: "https://x/y.png", mediaType: null });
  assert.equal(imageOfAnswer("images", { data: [] }), null);
  assert.deepEqual(imageOfAnswer("chat", { choices: [{ message: { images: [{ image_url: { url: "data:image/jpeg;base64,BBBB" } }] } }] }), { base64: "BBBB", mediaType: "image/jpeg" });
  assert.equal(imageOfAnswer("chat", { choices: [{ message: { content: "I cannot draw." } }] }), null);
});

test("speech asks for mp3 with the service's voice, and a clone sends the reference instead of a voice", () => {
  assert.deepEqual(speechBody({ text: "hi", settings: { voice: "alloy" } }), { input: "hi", response_format: "mp3", voice: "alloy" });
  assert.deepEqual(speechBody({ text: "hi", instructions: "slowly", reference: "data:audio/wav;base64,UklG", referenceText: "hello there", settings: { voice: "alloy", format: "wav" } }), {
    input: "hi",
    response_format: "wav",
    instructions: "slowly",
    input_references: [{ type: "input_audio", input_audio: { data: "data:audio/wav;base64,UklG" } }, { type: "text", text: "hello there" }],
  });
  assert.equal(dataURL(Buffer.from("hi"), "audio/wav"), "data:audio/wav;base64,aGk=");
});

test("a transcription is a form with the file, and asks for segments only with timestamps", () => {
  const plain = transcriptionForm({ bytes: Buffer.from("RIFF"), name: "a.wav", mediaType: "audio/wav", language: "en" });
  assert.equal(plain.get("file").name, "a.wav");
  assert.equal(plain.get("language"), "en");
  assert.equal(plain.has("response_format"), false);
  const timed = transcriptionForm({ bytes: Buffer.from("RIFF"), name: "a.wav", mediaType: "audio/wav", timestamps: true });
  assert.equal(timed.get("response_format"), "verbose_json");
  assert.deepEqual(timed.getAll("timestamp_granularities[]"), ["segment"]);
});

test("a transcript keeps the text, the language, and segments when asked", () => {
  assert.deepEqual(transcriptOf({ text: " Hello. ", language: "english", segments: [{ start: 0, end: 1.5, text: " Hello. ", id: 0 }] }), { text: "Hello.", language: "english" });
  assert.deepEqual(transcriptOf({ text: "Hello.", duration: 1.5, segments: [{ start: 0, end: 1.5, text: " Hello. " }] }, { timestamps: true }), { text: "Hello.", duration_s: 1.5, segments: [{ start: 0, end: 1.5, text: "Hello." }] });
  assert.deepEqual(transcriptOf("plain words\n"), { text: "plain words" });
});
