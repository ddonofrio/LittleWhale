// The prompt library behind /api/prompts: the folders and prompt files of the repository's prompts/ folder.
// A prompt is a Markdown file whose front matter gives its name, source, kind, and when it is used (see
// prompts/README.md); other files, such as licenses and provenance notes, are left out of the listing.
import { readdir, readFile } from "node:fs/promises";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../prompts/", import.meta.url));
const SEGMENT = /^[a-z0-9][a-z0-9._-]{0,127}$/i;
const IGNORED = new Set(["README.md", "VENDORED.md"]);

// Folder names whose display name is not their words capitalized.
const LABELS = {
  "deepseek-harness": "DeepSeek Harness",
  "unsloth-studio": "Unsloth Studio",
  mcp: "MCP",
  lsp: "LSP",
  ui: "UI",
};

/** The absolute path of a library path like "vendor/kilo", or null when it is not a plain path inside the library. */
function resolve(path) {
  const segments = path ? path.split("/") : [];
  if (!segments.every((segment) => SEGMENT.test(segment) && segment !== "." && segment !== "..")) return null;
  const absolute = join(ROOT, ...segments);
  return absolute.startsWith(ROOT) ? absolute : null;
}

/**
 * The folders and prompts of one library folder: folders first, then prompts, each by display name.
 * @returns {Promise<{ path: string, trail: {path: string, label: string}[], entries: object[] } | null>} null when the folder does not exist.
 */
export async function listPrompts(path = "") {
  const folder = resolve(path);
  if (!folder) return null;
  let dirents;
  try {
    dirents = await readdir(folder, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
    throw error;
  }
  const folders = [];
  const prompts = [];
  for (const dirent of dirents) {
    if (!SEGMENT.test(dirent.name)) continue;
    const child = path ? `${path}/${dirent.name}` : dirent.name;
    if (dirent.isDirectory()) {
      folders.push({ type: "folder", path: child, label: folderLabel(dirent.name), count: await countPrompts(join(folder, dirent.name)) });
    } else if (dirent.isFile() && dirent.name.endsWith(".md") && !IGNORED.has(dirent.name)) {
      const prompt = parse(await readFile(join(folder, dirent.name), "utf8"));
      if (prompt) prompts.push({ type: "prompt", path: child, label: prompt.name ?? fileLabel(dirent.name), kind: prompt.kind ?? null });
    }
  }
  const byLabel = (a, b) => a.label.localeCompare(b.label, "en", { sensitivity: "base" });
  return { path, trail: trail(path), entries: [...folders.sort(byLabel), ...prompts.sort(byLabel)] };
}

/** One prompt: its front matter fields and its text, or null when there is no such prompt. */
export async function readPrompt(path) {
  const file = resolve(path);
  if (!file || !file.endsWith(".md") || IGNORED.has(file.split(sep).at(-1))) return null;
  let text;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "EISDIR") return null;
    throw error;
  }
  const prompt = parse(text);
  if (!prompt) return null;
  return { path, trail: trail(path), name: prompt.name ?? fileLabel(path.split("/").at(-1)), ...prompt };
}

/** Split a prompt file into its front matter fields and its text; null for a file without front matter. */
function parse(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!match) return null;
  const fields = {};
  for (const line of match[1].split(/\r?\n/)) {
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    const key = line.slice(0, colon).trim();
    if (["name", "source", "kind", "used"].includes(key)) fields[key] = line.slice(colon + 1).trim().replace(/^(["'])(.*)\1$/, "$2");
  }
  return { ...fields, text: match[2].trim() };
}

async function countPrompts(folder) {
  let count = 0;
  for (const dirent of await readdir(folder, { withFileTypes: true })) {
    if (dirent.isDirectory()) count += await countPrompts(join(folder, dirent.name));
    else if (dirent.name.endsWith(".md") && !IGNORED.has(dirent.name)) count += 1;
  }
  return count;
}

/** The folders from the library's root down to `path`, for the view's path bar. */
function trail(path) {
  const segments = path ? path.split("/") : [];
  return segments.map((segment, i) => ({
    path: segments.slice(0, i + 1).join("/"),
    label: segment.endsWith(".md") ? fileLabel(segment) : folderLabel(segment),
  }));
}

function folderLabel(name) {
  return LABELS[name] ?? words(name);
}

function fileLabel(name) {
  return words(name.replace(/\.md$/, ""));
}

function words(name) {
  return name
    .split(/[-_]/)
    .filter(Boolean)
    .map((word) => LABELS[word] ?? word[0].toUpperCase() + word.slice(1))
    .join(" ");
}
