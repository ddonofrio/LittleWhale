// The pictures a run's agents are shown, with no DOM: which ones a tool's result holds, the name of the file a run keeps
// each in (web/picture-log.mjs), and how the journal of the whole run groups them. Shared by the server, the browser,
// and the tests.

/** The formats DeepSeek Harness keeps a picture in, and the ending of the file a run keeps it in. */
export const PICTURE_TYPES = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif" };
const ID = /^sha256:([a-f0-9]{64})$/;

/**
 * The pictures of a tool's result, as its image blocks name them.
 * @param {object[]} [content]  the content of a `tool/result` event's message
 * @returns {{ id: string, file: string, width: number, height: number }[]}
 */
export function picturesIn(content) {
  return (Array.isArray(content) ? content : []).flatMap((block) => {
    const { attachmentId, mediaType, width, height } = (block?.type === "image" && block.attachment) || {};
    const digest = ID.exec(attachmentId ?? "")?.[1];
    const ending = PICTURE_TYPES[mediaType];
    return digest && ending ? [{ id: attachmentId, file: `${digest}.${ending}`, width, height }] : [];
  });
}

/**
 * The pictures as strips among the entries of a journal: those seen between one entry and the next make one strip for
 * each name `labelOf` gives, so an agent launched again and again has one. A strip's key stays as it grows.
 * @param {{ id: string, at: string }[]} entries  oldest first
 * @param {{ at: string }[]} pictures
 * @param {(picture: object) => string} labelOf
 * @returns {{ key: string, label: string, at: string, pictures: object[] }[]}  `at` is when its newest was seen
 */
export function pictureStrips(entries, pictures, labelOf) {
  const strips = new Map();
  let next = 0;
  for (const picture of [...pictures].sort((a, b) => a.at.localeCompare(b.at))) {
    while (next < entries.length && entries[next].at <= picture.at) next += 1;
    const label = labelOf(picture);
    const key = `pictures ${entries[next - 1]?.id ?? ""} ${label}`;
    if (!strips.has(key)) strips.set(key, { key, label, at: picture.at, pictures: [] });
    const strip = strips.get(key);
    strip.pictures.push(picture);
    strip.at = picture.at;
  }
  return [...strips.values()];
}
