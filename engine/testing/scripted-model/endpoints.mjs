// The answers the scripted model gives by default on OpenAI's endpoints other than chat completions: embeddings,
// image generation, speech, and transcription. Each is small, valid, and the same for the same request. Serving
// them, and letting a test replace them, is server.mjs's job.
import { estimateTokens } from "./wire.mjs";

/** Dimensions of an embedding when the request names none: small, so tests can read the vectors. */
export const DEFAULT_DIMENSIONS = 16;
/** The text every transcription returns. */
export const TRANSCRIPT = "This is a scripted transcript.";
/** A transparent PNG of one pixel. */
const PIXEL_PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
/** The speech audio: a tenth of a second of silence, 8-bit mono at 8 kHz. */
const SPEECH_RATE = 8000;
const SPEECH_SAMPLES = 800;

/** FNV-1a, 32 bits: the seed of a text's vector. */
function hash(text) {
  let value = 0x811c9dc5;
  for (const byte of Buffer.from(text, "utf8")) value = Math.imul(value ^ byte, 0x01000193) >>> 0;
  return value;
}

/** Mulberry32: numbers in [0, 1) that follow from a seed. */
function numbers(seed) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A unit vector derived from a text: the same text always gives the same vector.
 * @param {string} text
 * @param {number} dimensions
 * @returns {number[]}
 */
export function embeddingOf(text, dimensions) {
  const next = numbers(hash(text));
  const vector = Array.from({ length: dimensions }, () => next() * 2 - 1);
  const length = Math.hypot(...vector) || 1;
  return vector.map((value) => value / length);
}

/**
 * The default answer of `POST /v1/embeddings`: one vector per input text.
 * @param {{model?: string, input?: string | string[], dimensions?: number}} body
 * @returns {object}
 */
export function embeddingsAnswer(body) {
  const inputs = (Array.isArray(body?.input) ? body.input : [body?.input ?? ""]).map((item) => (typeof item === "string" ? item : JSON.stringify(item)));
  const dimensions = Number.isInteger(body?.dimensions) && body.dimensions > 0 ? body.dimensions : DEFAULT_DIMENSIONS;
  const tokens = inputs.reduce((sum, text) => sum + estimateTokens(text), 0);
  return {
    object: "list",
    data: inputs.map((text, index) => ({ object: "embedding", index, embedding: embeddingOf(text, dimensions) })),
    model: body?.model ?? "scripted-embedding",
    usage: { prompt_tokens: tokens, total_tokens: tokens },
  };
}

/**
 * The default answer of `POST /v1/images/generations`: `n` (default 1) images of one pixel.
 * @param {{n?: number}} body
 * @param {number} created  Unix seconds
 * @returns {object}
 */
export function imagesAnswer(body, created) {
  const count = Number.isInteger(body?.n) && body.n > 0 ? body.n : 1;
  return { created, data: Array.from({ length: count }, () => ({ b64_json: PIXEL_PNG })) };
}

/**
 * The default answer of `POST /v1/audio/speech`: a short silent WAV file.
 * @returns {Buffer}
 */
export function speechAudio() {
  const wav = Buffer.alloc(44 + SPEECH_SAMPLES, 128);
  wav.write("RIFF", 0, "ascii");
  wav.writeUInt32LE(36 + SPEECH_SAMPLES, 4);
  wav.write("WAVEfmt ", 8, "ascii");
  wav.writeUInt32LE(16, 16); // size of the format chunk
  wav.writeUInt16LE(1, 20); // PCM
  wav.writeUInt16LE(1, 22); // one channel
  wav.writeUInt32LE(SPEECH_RATE, 24);
  wav.writeUInt32LE(SPEECH_RATE, 28); // bytes a second
  wav.writeUInt16LE(1, 32); // bytes a frame
  wav.writeUInt16LE(8, 34); // bits a sample
  wav.write("data", 36, "ascii");
  wav.writeUInt32LE(SPEECH_SAMPLES, 40);
  return wav;
}

/**
 * The default answer of `POST /v1/audio/transcriptions`.
 * @returns {{text: string}}
 */
export function transcriptionAnswer() {
  return { text: TRANSCRIPT };
}

/** The bytes of every scripted video: an MP4 `ftyp` box and nothing more, enough for a file to name its format. */
export const VIDEO_BYTES = Buffer.from([0, 0, 0, 16, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0]);

/**
 * The default answers of the video jobs API that OpenRouter serves (`POST /v1/videos`, `GET /v1/videos/{id}`,
 * `GET /v1/videos/{id}/content`): a job accepted pending, completed when polled, and its content a small MP4.
 * @param {{ method: string, path: string }} request
 * @param {string} baseURL  the server's `…/v1`, for the job's URLs
 * @param {number} number  the request's number, which names a new job
 * @returns {object | Buffer}
 */
export function videosAnswer(request, baseURL, number) {
  const [, , , id, content] = request.path.split("/");
  if (request.method === "POST" && !id) return { id: `video_${number}`, status: "pending", polling_url: `${baseURL}/videos/video_${number}` };
  if (content === "content") return VIDEO_BYTES;
  return { id, status: "completed", polling_url: `${baseURL}/videos/${id}`, unsigned_urls: [`${baseURL}/videos/${id}/content?index=0`], usage: { cost: 0 } };
}
