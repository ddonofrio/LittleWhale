// The edit-feedback feature's rules, as plain functions: which files a file-changing call changed, which formatters
// and language servers apply to a file, and the text a language server's errors add to the tool's result. Nothing
// here starts a process or reads a file; the detection of built-in formatters takes the checks it needs as
// arguments. The plugin (plugin.mjs) applies these after a call; lsp-client.mjs and formatter.mjs do the I/O.
//
// Ported from Kilo Code (MIT, commit 7c44bcc): packages/opencode/src/lsp/diagnostic.ts (`pretty`, `report`,
// MAX_PER_FILE), src/tool/write.ts, edit.ts, and apply_patch.ts (the texts that introduce the diagnostics, and
// MAX_PROJECT_DIAGNOSTICS_FILES), and a subset of src/format/formatter.ts (the built-in formatters).
import { extname, isAbsolute, relative, resolve } from "node:path";
import { pathsOfCall } from "../../definition/arguments.mjs";
import { isWithheld } from "../process-environment/rule.mjs";

/** Kilo Code's cap on errors shown for one file (lsp/diagnostic.ts MAX_PER_FILE); the option's default. */
export const MAX_PER_FILE = 20;

/** Kilo Code's cap on other files whose errors a write shows (tool/write.ts MAX_PROJECT_DIAGNOSTICS_FILES). */
export const MAX_OTHER_FILES = 5;

/** LSP's severity numbers, as Kilo Code names them in a diagnostic line (lsp/diagnostic.ts). */
const SEVERITY = { 1: "ERROR", 2: "WARN", 3: "INFO", 4: "HINT" };

/** Sent after a write, an edit, or a patch, before the errors of the file it changed (Kilo Code, tool/edit.ts, tool/write.ts). */
export const THIS_FILE_TEXT = "LSP errors detected in this file, please fix:";

/** Sent after a write, before the errors of another file (Kilo Code, tool/write.ts). */
export const OTHER_FILES_TEXT = "LSP errors detected in other files:";

/**
 * Sent after a patch, before the errors of each file it changed (Kilo Code, tool/apply_patch.ts).
 * @param {string} rel  the file's path relative to the folder
 * @returns {string}
 */
export function patchFileText(rel) {
  return `LSP errors detected in ${rel}, please fix:`;
}

/**
 * One diagnostic as a line: `ERROR [3:5] message`, with one-based line and column (Kilo Code, `pretty`).
 * @param {{ severity?: number, range: { start: { line: number, character: number } }, message: string }} diagnostic
 * @returns {string}
 */
export function pretty(diagnostic) {
  const severity = SEVERITY[diagnostic.severity || 1];
  return `${severity} [${diagnostic.range.start.line + 1}:${diagnostic.range.start.character + 1}] ${diagnostic.message}`;
}

/**
 * The block of a file's errors, or "" when it has none: warnings, information, and hints are left out (Kilo Code,
 * `report`).
 * @param {string} file  the path the block names
 * @param {object[]} issues
 * @param {number} [max]  errors shown; the rest are counted
 * @returns {string}
 */
export function report(file, issues, max = MAX_PER_FILE) {
  const errors = (issues ?? []).filter((item) => (item.severity ?? 1) === 1);
  if (errors.length === 0) return "";
  const more = errors.length - max;
  const suffix = more > 0 ? `\n... and ${more} more` : "";
  return `<diagnostics file="${file}">\n${errors.slice(0, max).map(pretty).join("\n")}${suffix}\n</diagnostics>`;
}

/**
 * What a call's language-server errors add to its result, as Kilo Code's tools word it: after `write`, the written
 * file's errors and those of up to `maxOtherFiles` other files; after `apply_patch`, each changed file's, under its
 * relative path; after any other tool (`edit`), the file's own. "" when there are none.
 * @param {object} input
 * @param {string} input.tool
 * @param {string[]} input.files  the changed files, absolute
 * @param {Map<string, object[]>} input.diagnostics  every file's diagnostics the servers hold, by absolute path
 * @param {string} input.folder  the environment's folder
 * @param {number} input.maxPerFile
 * @param {number} input.maxOtherFiles
 * @returns {string}
 */
export function feedbackText({ tool, files, diagnostics, folder, maxPerFile, maxOtherFiles }) {
  let output = "";
  if (tool === "apply_patch") {
    for (const file of files) {
      const block = report(file, diagnostics.get(file), maxPerFile);
      if (block) output += `\n\n${patchFileText(relative(folder, file).replaceAll("\\", "/"))}\n${block}`;
    }
    return output;
  }
  const [file] = files;
  if (!file) return "";
  const own = report(file, diagnostics.get(file), maxPerFile);
  if (own) output += `\n\n${THIS_FILE_TEXT}\n${own}`;
  if (tool !== "write") return output;
  let others = 0;
  for (const [other, issues] of diagnostics) {
    if (other === file || others >= maxOtherFiles) continue;
    const block = report(other, issues, maxPerFile);
    if (!block) continue;
    others++;
    output += `\n\n${OTHER_FILES_TEXT}\n${block}`;
  }
  return output;
}

/**
 * The tools that change files, from the families' declarations: a tool that names paths, is not read-only, and runs
 * no shell command.
 * @param {Record<string, { paths: unknown[], commands: string[], readOnly: boolean }>} declarations
 * @returns {string[]}
 */
export function changingTools(declarations) {
  return Object.entries(declarations)
    .filter(([, tool]) => tool.paths?.length && !tool.readOnly && !tool.commands?.length)
    .map(([id]) => id);
}

/**
 * The files a call changed, absolute: the paths its tool's result lists when it has them (apply_patch's
 * `affectedPaths`), else the paths it declares.
 * @param {object} input
 * @param {{ paths?: unknown[] } | undefined} input.declaration
 * @param {Record<string, unknown>} input.args
 * @param {unknown} [input.value]  the tool's result value
 * @param {string} input.folder  relative paths are resolved against it
 * @returns {string[]}
 */
export function changedFiles({ declaration, args, value, folder }) {
  const listed = Array.isArray(value?.affectedPaths) ? value.affectedPaths.filter((path) => typeof path === "string") : pathsOfCall(declaration, args);
  return [...new Set(listed.map((path) => (isAbsolute(path) ? resolve(path) : resolve(folder, path))))];
}

/**
 * A command with `$FILE` replaced by the file, in each argument, once (Kilo Code, format/index.ts).
 * @param {string[]} command
 * @param {string} file
 * @returns {string[]}
 */
export function expandCommand(command, file) {
  return command.map((part) => part.replace("$FILE", file));
}

/**
 * `NAME=value` entries as an object; an entry without `=` is left out.
 * @param {string[]} entries
 * @returns {Record<string, string>}
 */
export function envOf(entries = []) {
  const env = {};
  for (const entry of entries) {
    const at = entry.indexOf("=");
    if (at > 0) env[entry.slice(0, at)] = entry.slice(at + 1);
  }
  return env;
}

/**
 * The environment a formatter or language server starts with: the runtime's own variables less those that look like
 * credentials (process-environment's `isWithheld`), then the row's own entries. Kilo Code also starts formatters
 * without the backend's credentials (format/index.ts, `modelEnv`).
 * @param {Record<string, string | undefined>} parent
 * @param {Record<string, string>} [extra]
 * @returns {Record<string, string>}
 */
export function scrubbedEnv(parent, extra = {}) {
  const env = {};
  for (const [name, value] of Object.entries(parent)) {
    if (typeof value === "string" && !isWithheld(name, value)) env[name] = value;
  }
  return { ...env, ...extra };
}

/**
 * Whether a file's extension is one of a list, written with or without the dot.
 * @param {string} file
 * @param {string[]} extensions
 * @returns {boolean}
 */
export function matchesExtension(file, extensions) {
  const ext = extname(file);
  return Boolean(ext) && extensions.some((item) => (item.startsWith(".") ? item : `.${item}`) === ext);
}

/**
 * Formatters Kilo Code knows (format/formatter.ts), a subset: each with the extensions it formats and how it is
 * detected. `detect` gets `which(name)` (a program on the PATH, or null), `findUp(names)` (the nearest of those files
 * from the file's folder up to the environment's, or null), `readText(path)`, and `bin(name)` (a program in
 * node_modules/.bin up to the environment, or null); it returns the command, with `$FILE`, or false.
 */
export const BUILT_IN_FORMATTERS = [
  { name: "gofmt", extensions: [".go"], detect: ({ which }) => (which("gofmt") ? [which("gofmt"), "-w", "$FILE"] : false) },
  { name: "mix", extensions: [".ex", ".exs", ".eex", ".heex", ".leex", ".neex", ".sface"], detect: ({ which }) => (which("mix") ? [which("mix"), "format", "$FILE"] : false) },
  {
    name: "prettier",
    extensions: [".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts", ".html", ".htm", ".css", ".scss", ".sass", ".less", ".vue", ".svelte", ".json", ".jsonc", ".yaml", ".yml", ".toml", ".xml", ".md", ".mdx", ".graphql", ".gql"],
    detect: ({ findUp, readText, bin }) => {
      const manifest = findUp(["package.json"]);
      if (!manifest) return false;
      let json;
      try {
        json = JSON.parse(readText(manifest));
      } catch {
        return false;
      }
      if (!json?.dependencies?.prettier && !json?.devDependencies?.prettier) return false;
      const found = bin("prettier");
      return found ? [found, "--write", "$FILE"] : false;
    },
  },
  {
    name: "biome",
    extensions: [".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts", ".css", ".json", ".jsonc", ".graphql", ".gql"],
    detect: ({ findUp, bin }) => {
      if (!findUp(["biome.json", "biome.jsonc"])) return false;
      const found = bin("biome");
      return found ? [found, "format", "--write", "$FILE"] : false;
    },
  },
  { name: "zig", extensions: [".zig", ".zon"], detect: ({ which }) => (which("zig") ? [which("zig"), "fmt", "$FILE"] : false) },
  {
    name: "clang-format",
    extensions: [".c", ".cc", ".cpp", ".cxx", ".c++", ".h", ".hh", ".hpp", ".hxx", ".h++", ".ino", ".C", ".H"],
    detect: ({ which, findUp }) => (findUp([".clang-format"]) && which("clang-format") ? [which("clang-format"), "-i", "$FILE"] : false),
  },
  { name: "ktlint", extensions: [".kt", ".kts"], detect: ({ which }) => (which("ktlint") ? [which("ktlint"), "-F", "$FILE"] : false) },
  {
    name: "ruff",
    extensions: [".py", ".pyi"],
    detect: ({ which, findUp, readText }) => {
      if (!which("ruff")) return false;
      if (findUp(["ruff.toml", ".ruff.toml"])) return ["ruff", "format", "$FILE"];
      const pyproject = findUp(["pyproject.toml"]);
      return pyproject && readText(pyproject).includes("[tool.ruff]") ? ["ruff", "format", "$FILE"] : false;
    },
  },
  { name: "rubocop", extensions: [".rb", ".rake", ".gemspec", ".ru"], detect: ({ which }) => (which("rubocop") ? [which("rubocop"), "--autocorrect", "$FILE"] : false) },
  { name: "dart", extensions: [".dart"], detect: ({ which }) => (which("dart") ? [which("dart"), "format", "$FILE"] : false) },
  { name: "terraform", extensions: [".tf", ".tfvars"], detect: ({ which }) => (which("terraform") ? [which("terraform"), "fmt", "$FILE"] : false) },
  { name: "gleam", extensions: [".gleam"], detect: ({ which }) => (which("gleam") ? [which("gleam"), "format", "$FILE"] : false) },
  { name: "shfmt", extensions: [".sh", ".bash"], detect: ({ which }) => (which("shfmt") ? [which("shfmt"), "-w", "$FILE"] : false) },
  { name: "nixfmt", extensions: [".nix"], detect: ({ which }) => (which("nixfmt") ? [which("nixfmt"), "$FILE"] : false) },
  { name: "rustfmt", extensions: [".rs"], detect: ({ which }) => (which("rustfmt") ? [which("rustfmt"), "$FILE"] : false) },
];

/**
 * The formatters that run on a file, in order, each `{ name, command, env }` with `$FILE` still in the command:
 * under `custom`, the rows whose extensions match; under `detected`, the built-ins that match and are detected; none
 * under `off`. Every match runs, one after another, as in Kilo Code.
 * @param {object} input
 * @param {"off" | "detected" | "custom"} input.mode
 * @param {string} input.file
 * @param {{ name: string, command: string[], extensions: string[], env: string[] }[]} [input.rows]
 * @param {object} [input.checks]  what `detect` is given
 * @param {typeof BUILT_IN_FORMATTERS} [input.builtIns]
 * @returns {{ name: string, command: string[], env: Record<string, string> }[]}
 */
export function formattersFor({ mode, file, rows = [], checks, builtIns = BUILT_IN_FORMATTERS }) {
  if (mode === "custom") {
    return rows.filter((row) => row.command.length && matchesExtension(file, row.extensions)).map((row) => ({ name: row.name, command: [...row.command], env: envOf(row.env) }));
  }
  if (mode !== "detected") return [];
  const found = [];
  for (const formatter of builtIns) {
    if (!matchesExtension(file, formatter.extensions)) continue;
    const command = formatter.detect(checks);
    if (command) found.push({ name: formatter.name, command, env: {} });
  }
  return found;
}

/**
 * The language servers a node uses: the built-ins found on the PATH (the lsp family's), then the rows of
 * `languageServers`, a row replacing a built-in of the same id. Each `{ id, command, args, extensions, env,
 * languages }`, where `languages` maps an extension to its LSP language id.
 * @param {Record<string, { command: string, args: string[], extensionToLanguage: Record<string, string> }>} found
 * @param {{ id: string, command: string, args: string[], extensions: string[], env: string[] }[]} rows
 * @returns {{ id: string, command: string, args: string[], extensions: string[], env: Record<string, string>, languages: Record<string, string> }[]}
 */
export function serverTable(found, rows = []) {
  const table = new Map();
  for (const [id, server] of Object.entries(found)) {
    table.set(id, { id, command: server.command, args: [...server.args], extensions: Object.keys(server.extensionToLanguage), env: {}, languages: { ...server.extensionToLanguage } });
  }
  for (const row of rows) {
    const extensions = row.extensions.map((item) => (item.startsWith(".") ? item : `.${item}`));
    table.set(row.id, { id: row.id, command: row.command, args: [...row.args], extensions, env: envOf(row.env), languages: {} });
  }
  return [...table.values()];
}

/**
 * The servers that read a file: those whose extensions hold the file's.
 * @template {{ extensions: string[] }} T
 * @param {T[]} servers
 * @param {string} file
 * @returns {T[]}
 */
export function serversFor(servers, file) {
  return servers.filter((server) => matchesExtension(file, server.extensions));
}

/**
 * The LSP language id of a file for a server: the server's own table, else a few common ones, else `plaintext`
 * (as Kilo Code's LANGUAGE_EXTENSIONS falls back).
 * @param {{ languages: Record<string, string> }} server
 * @param {string} file
 * @returns {string}
 */
export function languageOf(server, file) {
  const ext = extname(file);
  return server.languages[ext] ?? COMMON_LANGUAGES[ext] ?? "plaintext";
}

/** A few of Kilo Code's LANGUAGE_EXTENSIONS (lsp/language.ts), for servers a row adds. */
const COMMON_LANGUAGES = {
  ".ts": "typescript", ".tsx": "typescriptreact", ".js": "javascript", ".jsx": "javascriptreact", ".mjs": "javascript", ".cjs": "javascript",
  ".py": "python", ".go": "go", ".rs": "rust", ".c": "c", ".h": "c", ".cpp": "cpp", ".java": "java", ".rb": "ruby", ".php": "php",
  ".json": "json", ".css": "css", ".html": "html", ".md": "markdown", ".sh": "shellscript", ".lua": "lua", ".zig": "zig", ".dart": "dart",
};
