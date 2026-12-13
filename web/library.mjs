// A read-only library of files in folders, like the repository's prompts/ and tools/: lists a folder's
// subfolders and items, and reads one item. Each library says which files are items and how to read them;
// README.md, VENDORED.md, and files its parser rejects are left out.
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

const SEGMENT = /^[a-z0-9][a-z0-9._-]{0,127}$/i;
const IGNORED = new Set(["README.md", "VENDORED.md"]);

// Folder and word names whose display name is not their words capitalized.
const LABELS = {
  "deepseek-harness": "DeepSeek Harness",
  "unsloth-studio": "Unsloth Studio",
  littlewhale: "LittleWhale",
  "self-improvement": "Self-Improvement",
  mcp: "MCP",
  lsp: "LSP",
  ui: "UI",
};

/**
 * @param {{ root: string, type: string, extension: string, parse: (text: string) => object | null, entry: (item: object) => object }} options
 *   `root` is the library's absolute folder, ending in a separator; `type` names its items in listings
 *   ("prompt", "tool"); `parse` reads an item file, or returns null for a file that is not one; `entry` picks
 *   the fields a listing shows of an item, `label` among them.
 */
export function createLibrary({ root, type, extension, parse, entry }) {
  /** The absolute path of a library path like "vendor/kilo", or null when it is not a plain path inside the library. */
  function resolve(path) {
    const segments = path ? path.split("/") : [];
    if (!segments.every((segment) => SEGMENT.test(segment) && segment !== "." && segment !== "..")) return null;
    const absolute = join(root, ...segments);
    return absolute.startsWith(root) ? absolute : null;
  }

  const isItemFile = (name) => name.endsWith(extension) && !IGNORED.has(name);

  async function parseFile(file) {
    try {
      return parse(await readFile(file, "utf8"));
    } catch (error) {
      if (error.code === "ENOENT" || error.code === "EISDIR") return null;
      throw error;
    }
  }

  async function count(folder) {
    let n = 0;
    for (const dirent of await readdir(folder, { withFileTypes: true })) {
      if (dirent.isDirectory()) n += await count(join(folder, dirent.name));
      else if (isItemFile(dirent.name)) n += 1;
    }
    return n;
  }

  /** The folders from the library's root down to `path`, for the view's path bar. */
  function trail(path) {
    const segments = path ? path.split("/") : [];
    return segments.map((segment, i) => ({
      path: segments.slice(0, i + 1).join("/"),
      label: segment.endsWith(extension) ? fileLabel(segment, extension) : folderLabel(segment),
    }));
  }

  /**
   * The subfolders and items of one folder: folders first, then items, each by display name.
   * @returns {Promise<{ path: string, trail: {path: string, label: string}[], entries: object[] } | null>} null when the folder does not exist.
   */
  async function list(path = "") {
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
    const items = [];
    for (const dirent of dirents) {
      if (!SEGMENT.test(dirent.name)) continue;
      const child = path ? `${path}/${dirent.name}` : dirent.name;
      if (dirent.isDirectory()) {
        folders.push({ type: "folder", path: child, label: folderLabel(dirent.name), count: await count(join(folder, dirent.name)) });
      } else if (dirent.isFile() && isItemFile(dirent.name)) {
        const item = await parseFile(join(folder, dirent.name));
        if (item) items.push({ type, path: child, label: fileLabel(dirent.name, extension), ...entry(item) });
      }
    }
    const byLabel = (a, b) => a.label.localeCompare(b.label, "en", { sensitivity: "base" });
    return { path, trail: trail(path), entries: [...folders.sort(byLabel), ...items.sort(byLabel)] };
  }

  /**
   * Every item of the library, in folder order, each with `folder`: the labels of the folders holding it.
   * @returns {Promise<object[]>}
   */
  async function all(path = "", folder = []) {
    const listing = await list(path);
    const items = [];
    for (const entry of listing?.entries ?? []) {
      if (entry.type === "folder") items.push(...(await all(entry.path, [...folder, entry.label])));
      else items.push({ ...entry, folder });
    }
    return items;
  }

  return {
    list,
    all,

    /** One item, as its parser read it, with its path and trail; null when there is no such item. */
    async read(path) {
      const file = resolve(path);
      if (!file || !isItemFile(path.split("/").at(-1) ?? "")) return null;
      const item = await parseFile(file);
      return item && { path, trail: trail(path), ...item };
    },
  };
}

/** A folder's display name: "deepseek-harness" → "DeepSeek Harness". */
export function folderLabel(name) {
  return LABELS[name] ?? words(name);
}

function fileLabel(name, extension) {
  return words(name.slice(0, -extension.length));
}

function words(name) {
  return name
    .split(/[-_]/)
    .filter(Boolean)
    .map((word) => LABELS[word] ?? word[0].toUpperCase() + word.slice(1))
    .join(" ");
}
