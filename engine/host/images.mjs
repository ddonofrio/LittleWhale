// The pictures the runtime keeps, such as a screenshot a tool took: read from DeepSeek Harness's local attachment store
// (packages/attachment/attachment-local), which keeps each once, by the SHA-256 of its bytes, and deletes none. This
// file only reads it.
import { readFile } from "node:fs/promises";
import { join } from "node:path";

/** An attachment's id, as an `image` block of a session event names it. */
const IMAGE_ID = /^sha256:([a-f0-9]{64})$/;

/**
 * The bytes of a picture, or null when the id is malformed or nothing is kept by it.
 * @param {string} dshHome  the runtime's home, `<home>/dsh`
 * @param {string} id  the block's `attachment.attachmentId`
 * @returns {Promise<Buffer | null>}
 */
export async function readImage(dshHome, id) {
  const digest = IMAGE_ID.exec(typeof id === "string" ? id : "")?.[1];
  if (!digest) return null;
  try {
    return await readFile(join(dshHome, "attachments", "v1", "objects", digest.slice(0, 2), digest));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}
