// The media family's model-facing texts: each tool's description and parameters, and the sentences its results and
// refusals say. generate_image's and generate_video's descriptions are their prompt files under
// prompts/littlewhale/tools (front matter and the "Parameters" section left out) and their parameters their library
// files under tools/littlewhale/media, so the libraries show exactly what the model reads. generate_audio,
// transcribe, and analyze_audio are Unsloth Studio's MCP server tools ported onto a provider: their descriptions
// keep Unsloth Studio's sentences (prompts/vendor/unsloth-studio/mcp-server/tools/*.md, commit 2453070, AGPL-3.0)
// where they still hold, without the parts about Unsloth Studio's own galleries, ids, and loaded models, which the
// engine has none of.
import { readFileSync } from "node:fs";

/** The repository's root, which holds prompts/ and tools/. */
const ROOT = new URL("../../../", import.meta.url);

/**
 * The description a prompt file gives: its body without front matter and without its "## Parameters" section.
 * @param {string} markdown
 * @returns {string}
 */
export function descriptionOf(markdown) {
  return markdown.replace(/^---\n[\s\S]*?\n---\n/, "").split(/\n## Parameters\b/)[0].trim();
}

/**
 * A library tool's parameters as a defineTool schema: `{ name: { type, required, description } }`.
 * @param {{ name: string, type: string, required?: boolean, description: string }[]} parameters
 * @returns {Record<string, { type: string, required?: boolean, description: string }>}
 */
export function schemaOf(parameters) {
  return Object.fromEntries(parameters.map((item) => [item.name, { type: item.type, ...(item.required ? { required: true } : {}), description: item.description }]));
}

/** A tool of LittleWhale's own, read from the prompt and tool libraries. */
function library(prompt, file) {
  return {
    description: descriptionOf(readFileSync(new URL(`prompts/littlewhale/tools/${prompt}`, ROOT), "utf8")),
    parameters: schemaOf(JSON.parse(readFileSync(new URL(`tools/littlewhale/media/${file}`, ROOT), "utf8")).parameters),
  };
}

/** generate_image's and generate_video's descriptions and parameters. */
export const GENERATE_IMAGE = library("generate-image.md", "generate-image.json");
export const GENERATE_VIDEO = library("generate-video.md", "generate-video.json");

/**
 * generate_audio: Unsloth Studio's speak and clone workflows. The first sentence is LittleWhale's; "speak text in the
 * voice of reference … reference_text is its transcript" is Unsloth Studio's.
 */
export const GENERATE_AUDIO = {
  description: "Speak text aloud with the speech model and save the audio as a file. With reference, an audio file of your folder, speak text in the voice of that clip (reference_text is its transcript, which helps). Write instructions for the delivery, such as \"calm and slow\" or \"an excited child\".",
  parameters: {
    text: { type: "string", required: true, description: "The words to speak." },
    instructions: { type: "string", description: "How to say it: tone, pace, emotion, accent." },
    reference: { type: "string", description: "An audio file of your folder whose voice to speak in. Leave empty for the model's own voice." },
    reference_text: { type: "string", description: "What is said in the reference clip." },
  },
};

/** transcribe: Unsloth Studio's description, its own speech-to-text and translation left out. */
export const TRANSCRIBE = {
  description: "Transcribe speech from an audio file of your folder with the speech-to-text model.\n``timestamps`` adds segments, each with its start and end in seconds; some models refuse it.\n``expected_text`` adds match_score: 1 minus the word error rate against it, so 1.0 when every word matches; it is null when the texts are too long to align (over 50 million word pairs; in Chinese, Japanese and Thai each character counts as a word).",
  parameters: {
    audio: { type: "string", required: true, description: "The audio file to transcribe, in your folder." },
    language: { type: "string", description: "The language spoken, as an ISO 639-1 code such as \"en\". Leave empty to detect it." },
    timestamps: { type: "boolean", description: "Also return segments with their times." },
    expected_text: { type: "string", description: "The words the audio should say; adds match_score, 1.0 when every word matches and null when the texts are too long to align." },
  },
};

/** analyze_audio: Unsloth Studio's description, its ids and Audio history left out. */
export const ANALYZE_AUDIO = {
  description: "Measure a clip: its duration, integrated loudness (LUFS), true peak (dBTP), clipped samples and where the sound starts and ends.\n``audio`` is an audio file of your folder, such as one generate_audio saved.\nWith ``expected_text`` the clip is also transcribed by the speech-to-text model, and match_score is 1 minus the word error rate, or null when the texts are too long to align.",
  parameters: {
    audio: { type: "string", required: true, description: "The audio file to measure, in your folder." },
    expected_text: { type: "string", description: "The words the audio should say; adds the transcript and match_score, 1.0 when every word matches and null when the texts are too long to align." },
  },
};

/** Characters of a prompt a result repeats (Unsloth Studio `_PROMPT_ECHO_CHARS`, generate_image_tool.py). */
export const PROMPT_ECHO_CHARS = 300;

/** A prompt as a result repeats it: its whitespace collapsed, cut at PROMPT_ECHO_CHARS. */
export function echoed(prompt) {
  return String(prompt).split(/\s+/).filter(Boolean).join(" ").slice(0, PROMPT_ECHO_CHARS);
}

/** Sent when generate_image saved an image (after Unsloth Studio's `_result_text`, generate_image_tool.py). */
export function imageSaved({ path, width, height, prompt }) {
  const size = width && height ? `a ${width}x${height} image` : "an image";
  return `Generated ${size} and saved it as ${path}. Prompt used: ${echoed(prompt)}`;
}

/** Sent when generate_video saved a clip (after Unsloth Studio's `_await_job`, generate_video_tool.py). */
export function videoSaved({ path, seconds, prompt }) {
  return `Generated a video${seconds ? ` (${seconds}s)` : ""} saved as ${path}. Prompt: ${echoed(prompt)}`;
}

/** Sent when generate_audio saved a clip. */
export function audioSaved({ path, cloned }) {
  return `Saved the speech as ${path}${cloned ? ", in the voice of the reference clip" : ""}. Check it with analyze_audio or transcribe if it matters that every word is right.`;
}

/** The refusals and failures the model reads. Each says what to do next. */
export const TEXT = {
  noPrompt: (tool) => `${tool} needs a prompt.`,
  noText: "generate_audio needs text to speak.",
  noAudio: (tool) => `${tool} needs audio, the path of an audio file in your folder.`,
  missing: (path) => `there is no file ${path}. Check the path; it is relative to your folder.`,
  notImage: (path) => `${path} is not a PNG, JPEG, WebP, or GIF image. Give an image file, or leave image empty to make a new picture.`,
  tooLarge: (path, limit) => `${path} is larger than ${limit % 1048576 === 0 ? `${limit / 1048576} MiB` : `${limit / 1e6} MB`}. Give a shorter or smaller file.`,
  noImage: "the image model returned no image. Try a different prompt.",
  noSpeech: "the speech model returned no audio. Try again with shorter text.",
  stopped: (tool) => `${tool} was stopped.`,
  videoFailed: (message) => `${message || "video generation failed."}`,
  stillRendering: (seconds) => `the video was still rendering after ${seconds} seconds, so it was not saved. Try a shorter clip, or try again later.`,
  noTranscription: "expected_text needs the transcription service, which this harness does not have. Call analyze_audio again without expected_text.",
  needsDecoder: (path) => `${path} is not a WAV file, and this machine has no ffmpeg to decode it, so only WAV files can be measured here. Give a WAV file.`,
  undecodable: (path, why) => `${path} could not be read as audio${why ? `: ${why}` : ""}. Give a WAV, MP3, FLAC, or OGG file.`,
};
