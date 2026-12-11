// Helpers of the skills feature's end-to-end tests: skill folders made in a temporary folder outside every
// environment, and the readers the tests assert with. Not a test file itself.
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

/**
 * The text of a SKILL.md.
 * @param {string} name
 * @param {{ description?: string | null, body?: string, extra?: string }} [spec]
 * @returns {string}
 */
export function skillText(name, { description = `Does ${name}.`, body = `Steps of ${name}.`, extra = "" } = {}) {
  const described = description === null ? "" : `description: ${description}\n`;
  return `---\nname: ${name}\n${described}${extra}---\n\n${body}\n`;
}

/**
 * A folder outside the environment holding skills, removed when the test ends.
 * @param {import("node:test").TestContext} t
 * @param {Record<string, string>} files  path inside the folder → text, such as `{ "foo/SKILL.md": skillText("foo") }`
 * @returns {Promise<string>}  the folder's real path
 */
export async function skillFolder(t, files = {}) {
  const folder = await realpath(await mkdtemp(join(tmpdir(), "lw-skills-e2e-")));
  t.after(() => rm(folder, { recursive: true, force: true }));
  await writeFiles(folder, files);
  return folder;
}

/**
 * Write files under a folder.
 * @param {string} folder
 * @param {Record<string, string>} files
 */
export async function writeFiles(folder, files) {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(folder, path)), { recursive: true });
    await writeFile(join(folder, path), text);
  }
}

/**
 * The texts of a request's user messages.
 * @param {{ body: { messages: { role: string, content: unknown }[] } }} request
 * @returns {string[]}
 */
export function userTexts(request) {
  return request.body.messages.filter((message) => message.role === "user").map((message) => (typeof message.content === "string" ? message.content : message.content.map((part) => part.text ?? "").join("")));
}

/**
 * The catalog lines (`- name: …`) of a system text.
 * @param {string} text
 * @returns {string[]}
 */
export function catalogLines(text) {
  return text.split("\n").filter((line) => /^- [a-z0-9-]+: /.test(line) || /^- \d+ more enabled skills/.test(line));
}
