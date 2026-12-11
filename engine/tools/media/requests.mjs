// The requests the media tools send to their services and how their answers are read, as pure functions: images
// (OpenAI's `POST /images/generations`, with OpenRouter's `input_references` for an image to edit, or Kilo Code's
// chat-completions form with `modalities`), speech (`POST /audio/speech`, with OpenRouter's `input_references` to
// clone a voice), and transcription (`POST /audio/transcriptions`, multipart). Sending them is plugin.mjs's job,
// through `littlewhaleServices`; video jobs are video.mjs's.
//
// The chat form and its answer (`choices[0].message.images[0].image_url.url`, a data URL) are ported from Kilo Code,
// vendor/kilo/packages/opencode/src/kilocode/tool/generate-image.ts (`buildRequest`, `parseImageResponse`; commit
// 7c44bcc, MIT).

/** The image service's request formats: `images` (the default) and `chat`. */
export const IMAGE_FORMATS = ["images", "chat"];

/** The audio format generate_audio asks for unless the speech service's `format` setting names another. */
export const DEFAULT_SPEECH_FORMAT = "mp3";

const DATA_URL = /^data:([\w.+-]+\/[\w.+-]+);base64,(.+)$/s;

/**
 * A data URL of bytes.
 * @param {Uint8Array} bytes
 * @param {string} mediaType
 * @returns {string}
 */
export function dataURL(bytes, mediaType) {
  return `data:${mediaType};base64,${Buffer.from(bytes).toString("base64")}`;
}

/**
 * The request for one image.
 * @param {{ prompt: string, image?: string | null, settings?: Record<string, any> }} input  `image`: a data URL of the
 *   image to edit; `settings`: the image service's (`format`, `size`, `aspectRatio`)
 * @returns {{ path: string, body: Record<string, unknown> }}
 */
export function imageRequest({ prompt, image = null, settings = {} }) {
  if ((settings.format ?? "images") === "chat") {
    const content = image ? [{ type: "text", text: prompt }, { type: "image_url", image_url: { url: image } }] : prompt;
    return { path: "/chat/completions", body: { messages: [{ role: "user", content }], modalities: ["image", "text"] } };
  }
  return {
    path: "/images/generations",
    body: {
      prompt,
      n: 1,
      ...(settings.size ? { size: settings.size } : {}),
      ...(settings.aspectRatio ? { aspect_ratio: settings.aspectRatio } : {}),
      ...(image ? { input_references: [{ type: "image_url", image_url: { url: image } }] } : {}),
    },
  };
}

/**
 * The image an answer holds: inline bytes, or an address to download them from; null when it holds none.
 * @param {"images" | "chat"} format
 * @param {any} json
 * @returns {{ base64: string, mediaType: string | null } | { url: string, mediaType: string | null } | null}
 */
export function imageOfAnswer(format, json) {
  if (format === "chat") {
    const url = json?.choices?.[0]?.message?.images?.[0]?.image_url?.url;
    const match = typeof url === "string" ? url.match(DATA_URL) : null;
    if (match) return { base64: match[2], mediaType: match[1] };
    return typeof url === "string" && /^https?:\/\//.test(url) ? { url, mediaType: null } : null;
  }
  const item = json?.data?.[0];
  const mediaType = typeof item?.media_type === "string" ? item.media_type : null;
  if (typeof item?.b64_json === "string" && item.b64_json) return { base64: item.b64_json, mediaType };
  if (typeof item?.url === "string" && item.url) return { url: item.url, mediaType };
  return null;
}

/**
 * The body of a speech request.
 * @param {{ text: string, instructions?: string, reference?: string | null, referenceText?: string, settings?: Record<string, any> }} input
 *   `reference`: a data URL of the clip whose voice to clone; `settings`: the speech service's (`voice`, `format`)
 * @returns {Record<string, unknown>}
 */
export function speechBody({ text, instructions, reference = null, referenceText, settings = {} }) {
  return {
    input: text,
    response_format: settings.format ?? DEFAULT_SPEECH_FORMAT,
    ...(settings.voice && !reference ? { voice: settings.voice } : {}),
    ...(instructions ? { instructions } : {}),
    ...(reference
      ? { input_references: [{ type: "input_audio", input_audio: { data: reference } }, ...(referenceText ? [{ type: "text", text: referenceText }] : [])] }
      : {}),
  };
}

/**
 * The form of a transcription request.
 * @param {{ bytes: Uint8Array, name: string, mediaType: string, language?: string, timestamps?: boolean }} input
 * @returns {FormData}
 */
export function transcriptionForm({ bytes, name, mediaType, language, timestamps }) {
  const form = new FormData();
  form.set("file", new Blob([bytes], { type: mediaType }), name);
  if (language) form.set("language", language);
  if (timestamps) {
    form.set("response_format", "verbose_json");
    form.append("timestamp_granularities[]", "segment");
  }
  return form;
}

/**
 * What a transcription answer says, as the tool returns it.
 * @param {any} json  the provider's answer, or its text when it was not JSON
 * @param {{ timestamps?: boolean }} asked
 * @returns {{ text: string, language?: string, duration_s?: number, segments?: { start: number, end: number, text: string }[] }}
 */
export function transcriptOf(json, { timestamps } = {}) {
  if (typeof json === "string") return { text: json.trim() };
  const out = { text: String(json?.text ?? "").trim() };
  if (typeof json?.language === "string") out.language = json.language;
  if (typeof json?.duration === "number") out.duration_s = json.duration;
  if (timestamps && Array.isArray(json?.segments)) {
    out.segments = json.segments.map((segment) => ({ start: Number(segment.start), end: Number(segment.end), text: String(segment.text ?? "").trim() }));
  }
  return out;
}
