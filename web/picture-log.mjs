// The pictures the agents of a run were shown, in the run's log folder: `pictures/<sha256>.<ending>`, each once, and
// `pictures/index.jsonl`, one line for each time an agent was shown one. The files are the run's own copies, so they
// stay with its logs. This module writes and reads them; run-nodes.mjs says when an agent is shown one.
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PICTURE_TYPES } from "./public/pictures.js";

/** The folder of a run's log folder that holds its pictures. */
export const PICTURES = "pictures";
const ENDINGS = new Map(Object.entries(PICTURE_TYPES).map(([type, ending]) => [ending, type]));
const FILE = /^[a-f0-9]{64}\.([a-z]+)$/;

/** The index of a run's pictures, in the run's log folder. */
export const pictureIndex = (folder) => join(folder, PICTURES, "index.jsonl");

/**
 * Keep the pictures one tool call showed an agent; one that `readImage` no longer has is left out.
 * @param {string} folder  the run's log folder
 * @param {{ time: number, node: string, session: string, agent: string | null, tool: string, images: { id: string, file: string, width: number, height: number }[] }} seen
 *   `agent` is the name of a subagent, null for the harness's own agent; `images` as `picturesIn` gives them
 * @param {(id: string) => Promise<Uint8Array | null>} readImage
 */
export async function keepPictures(folder, { time, node, session, agent, tool, images }, readImage) {
  const lines = [];
  for (const { id, file, width, height } of images) {
    const data = await readImage(id);
    if (!data) continue;
    await mkdir(join(folder, PICTURES), { recursive: true });
    await writeFile(join(folder, PICTURES, file), data, { mode: 0o600, flag: "wx" }).catch((error) => {
      if (error.code !== "EEXIST") throw error;
    });
    lines.push(`${JSON.stringify({ at: new Date(time).toISOString(), node, session, agent, tool, file, width, height })}\n`);
  }
  if (lines.length) await appendFile(pictureIndex(folder), lines.join(""));
}

/**
 * Every time an agent of the run was shown a picture, oldest first.
 * @param {string} folder  the run's log folder
 * @returns {Promise<{ at: string, node: string, session: string, agent: string | null, tool: string, file: string, width: number, height: number }[]>}
 */
export async function readPictures(folder) {
  const text = await readFile(pictureIndex(folder), "utf8").catch(() => "");
  return text.split("\n").filter(Boolean).flatMap((line) => {
    try {
      return [JSON.parse(line)];
    } catch {
      return [];
    }
  });
}

/**
 * One picture of the run, by its file's name: `{ type, data }`, or null when the run keeps none by it.
 * @param {string} folder  the run's log folder
 * @param {string | null} file
 */
export async function readPicture(folder, file) {
  const type = ENDINGS.get(FILE.exec(file ?? "")?.[1]);
  const data = type ? await readFile(join(folder, PICTURES, file)).catch(() => null) : null;
  return data ? { type, data } : null;
}
