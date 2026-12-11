// The one shape of a `show` event of files (api.md, "Show events"): `{ what: "file", session, files: [{ path,
// mediaType, description, size }] }`, each path absolute. Every tool that shows files builds its event here, from the
// paths it has and what it knows of them; this module reads each file's size and guesses a media type from the name
// when the tool knows none. It sends nothing: the tool emits the event through the bridge.
import { stat } from "node:fs/promises";
import { resolve } from "node:path";

/** Media types by lowercased extension, for a file whose tool does not know its type. */
const MEDIA_TYPES = {
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml", ".bmp": "image/bmp",
  ".mp3": "audio/mpeg", ".wav": "audio/wav", ".ogg": "audio/ogg", ".flac": "audio/flac", ".m4a": "audio/mp4",
  ".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime",
  ".txt": "text/plain", ".md": "text/markdown", ".csv": "text/csv", ".tsv": "text/tab-separated-values", ".html": "text/html", ".htm": "text/html", ".css": "text/css",
  ".json": "application/json", ".xml": "application/xml", ".pdf": "application/pdf", ".zip": "application/zip", ".ipynb": "application/x-ipynb+json",
  ".js": "text/javascript", ".mjs": "text/javascript", ".py": "text/x-python",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};

/** The type of a file whose name says nothing known. */
const UNKNOWN_TYPE = "application/octet-stream";

/**
 * The media type a file's name suggests.
 * @param {string} path
 * @returns {string}
 */
export function mediaTypeOfPath(path) {
  const name = String(path).split(/[\\/]/).at(-1);
  const at = name.lastIndexOf(".");
  return (at > 0 && MEDIA_TYPES[name.slice(at).toLowerCase()]) || UNKNOWN_TYPE;
}

/**
 * The data of a `show` event for files, or null when there is none to show.
 * @param {{ session: string | null | undefined, base: string, files: { path: string, mediaType?: string, description?: string | null }[] }} input
 *   `base`: the folder a relative path is taken from
 * @returns {Promise<{ what: "file", session: string | null, files: { path: string, mediaType: string, description: string | null, size: number | null }[] } | null>}
 *   `size` is null for a file that cannot be read
 */
export async function fileShow({ session, base, files }) {
  const named = (files ?? []).filter((file) => typeof file?.path === "string" && file.path);
  if (!named.length) return null;
  const shown = [];
  for (const file of named) {
    const path = resolve(base, file.path);
    const size = await stat(path).then((info) => info.size, () => null);
    shown.push({ path, mediaType: typeof file.mediaType === "string" && file.mediaType ? file.mediaType : mediaTypeOfPath(path), description: typeof file.description === "string" ? file.description : null, size });
  }
  return { what: "file", session: session == null ? null : String(session), files: shown };
}
