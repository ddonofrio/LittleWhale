// The files the media tools read and write. Inputs are files of the environment, named by a path relative to it;
// whether a path may be read is the environment feature's rule, on the paths the family declares. What a tool makes
// is saved in the engine's folder of the environment, `.littlewhale/media`, under a name of Unsloth Studio's form
// (`generated-image-<8 characters>.png`, generate_image_tool.py `_save_to_workdir`). The pure parts are the names,
// the media types, and the limits; reading and writing are the two small functions at the end.
import { randomUUID } from "node:crypto";
import { mkdir, readFile, realpath, stat, writeFile } from "node:fs/promises";
import { basename, extname, isAbsolute, join, relative, resolve, sep } from "node:path";

/** Where the media tools save what they make, relative to the environment. */
export const MEDIA_FOLDER = ".littlewhale/media";

/** The largest image an edit sends (Unsloth Studio's image inputs, about 24 MiB decoded: studio_mcp inputs.py). */
export const IMAGE_MAX_BYTES = 24 * 1024 * 1024;

/** The largest audio file read (Unsloth Studio's audio inputs, 200 MiB: studio_mcp inputs.py). */
export const AUDIO_MAX_BYTES = 200 * 1024 * 1024;

/** The largest file a transcription uploads: OpenAI's and OpenRouter's multipart cap of 25 MB. */
export const TRANSCRIPTION_MAX_BYTES = 25 * 1000 * 1000;

/** Media types by extension, for the inputs a tool sends. */
const TYPES = {
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif",
  ".wav": "audio/wav", ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".mp4": "video/mp4", ".ogg": "audio/ogg", ".oga": "audio/ogg",
  ".opus": "audio/ogg", ".flac": "audio/flac", ".webm": "audio/webm", ".aac": "audio/aac",
};

/** Extensions by media type, for what a tool saves. */
const EXTENSIONS = {
  "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif", "image/svg+xml": "svg",
  "audio/wav": "wav", "audio/x-wav": "wav", "audio/wave": "wav", "audio/mpeg": "mp3", "audio/mp3": "mp3", "audio/ogg": "ogg",
  "audio/opus": "opus", "audio/flac": "flac", "audio/aac": "aac", "audio/pcm": "pcm", "audio/L16": "pcm",
  "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov",
};

/** The image types an edit accepts. */
export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];

/**
 * A file's media type by its extension, or null.
 * @param {string} path
 * @returns {string | null}
 */
export function typeOfPath(path) {
  return TYPES[extname(path).toLowerCase()] ?? null;
}

/**
 * The media type bytes start like, or null: the image, audio, and video formats providers send.
 * @param {Uint8Array} bytes
 * @returns {string | null}
 */
export function sniffType(bytes) {
  const head = Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(bytes.byteLength, 16));
  const ascii = (from, to) => head.toString("latin1", from, to);
  if (head[0] === 0x89 && ascii(1, 4) === "PNG") return "image/png";
  if (head[0] === 0xff && head[1] === 0xd8) return "image/jpeg";
  if (ascii(0, 4) === "GIF8") return "image/gif";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WAVE") return "audio/wav";
  if (ascii(0, 3) === "ID3" || (head[0] === 0xff && (head[1] & 0xe0) === 0xe0)) return "audio/mpeg";
  if (ascii(0, 4) === "OggS") return "audio/ogg";
  if (ascii(0, 4) === "fLaC") return "audio/flac";
  if (ascii(4, 8) === "ftyp") return "video/mp4";
  if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return "video/webm";
  if (ascii(0, 5) === "<?xml" || ascii(0, 4) === "<svg") return "image/svg+xml";
  return null;
}

/**
 * The media type of what a provider sent: its bytes' type, else the answer's content type, else the fallback.
 * @param {Uint8Array} bytes
 * @param {string | null | undefined} declared  a content type or media type the answer gave
 * @param {string} fallback
 * @returns {string}
 */
export function mediaTypeOf(bytes, declared, fallback) {
  const sniffed = sniffType(bytes);
  if (sniffed) return sniffed;
  const given = String(declared ?? "").split(";")[0].trim().toLowerCase();
  return EXTENSIONS[given] ? given : fallback;
}

/**
 * A new file name for what a tool made.
 * @param {"image" | "video" | "audio"} kind
 * @param {string} mediaType
 * @param {string} [id]  eight characters that tell it apart; random by default
 * @returns {string}
 */
export function mediaName(kind, mediaType, id = randomUUID().replaceAll("-", "").slice(0, 8)) {
  return `generated-${kind}-${id}.${EXTENSIONS[mediaType] ?? "bin"}`;
}

/**
 * The absolute path a tool's path argument names, relative paths against the environment.
 * @param {string} environment
 * @param {string} path
 * @returns {string}
 */
export function resolvedPath(environment, path) {
  return isAbsolute(path) ? resolve(path) : resolve(environment, path);
}

/**
 * Read an input file.
 * @param {string} environment
 * @param {string} path  as the model gave it
 * @param {number} maxBytes
 * @returns {Promise<{ bytes: Buffer, name: string, mediaType: string | null, full: string } | { problem: "missing" | "too-large" }>}
 */
export async function readInput(environment, path, maxBytes) {
  const full = resolvedPath(environment, path);
  const info = await stat(full).catch(() => null);
  if (!info?.isFile()) return { problem: "missing" };
  if (info.size > maxBytes) return { problem: "too-large" };
  const bytes = await readFile(full);
  return { bytes, name: basename(full), mediaType: typeOfPath(full) ?? sniffType(bytes), full };
}

/**
 * Save what a tool made in the media folder.
 * @param {string} environment
 * @param {string} name  from mediaName
 * @param {Uint8Array} bytes
 * @returns {Promise<{ path: string, full: string }>}  `path` relative to the environment, with `/`; `full` absolute
 */
export async function saveMedia(environment, name, bytes) {
  const root = await realpath(environment).catch(() => environment);
  const folder = join(root, ...MEDIA_FOLDER.split("/"));
  await mkdir(folder, { recursive: true });
  const full = join(folder, name);
  await writeFile(full, bytes);
  return { path: relative(root, full).split(sep).join("/"), full };
}
