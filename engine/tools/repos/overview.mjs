// What `repo_overview` says about a folder, as plain functions over what was read of it: its dependency files, its
// package manager, its ecosystems, its likely entrypoints, its structure to a depth, and the text the model reads.
// Ported from Kilo Code (MIT, commit 7c44bcc), packages/opencode/src/kilocode/tool/repo-overview.ts, with its limits
// and texts. Reading the folder is the caller's: `structure` takes a function that lists one folder.

/** Folders the structure walk skips (repo-overview.ts `IGNORED_DIRS`). */
export const IGNORED_DIRS = new Set([".git", "node_modules", "__pycache__", ".venv", "dist", "build", ".next", "target", "vendor"]);

/** The most lines of structure (repo-overview.ts `STRUCTURE_LIMIT`). */
export const STRUCTURE_LIMIT = 200;

/** The structure's depth when none, or one outside 1 to 6, is given (repo-overview.ts). */
export const DEFAULT_DEPTH = 3;
export const MAX_DEPTH = 6;

/** The dependency files looked for at the top (repo-overview.ts `DEPENDENCY_FILES`). */
export const DEPENDENCY_FILES = [
  "package.json", "package-lock.json", "bun.lock", "bun.lockb", "pnpm-lock.yaml", "yarn.lock", "requirements.txt", "pyproject.toml", "go.mod", "Cargo.toml", "Gemfile",
  "build.gradle", "build.gradle.kts", "pom.xml", "composer.json",
];

/** Common entrypoint files (repo-overview.ts `commonEntrypoints`). */
const COMMON_ENTRYPOINTS = ["index.ts", "index.tsx", "index.js", "index.mjs", "main.ts", "main.js", "src/index.ts", "src/index.tsx", "src/index.js", "src/main.ts", "src/main.js"];

/** The entrypoints under src/ assumed when the folder has a src (repo-overview.ts). */
const SRC_ENTRYPOINTS = ["src/index.ts", "src/index.tsx", "src/index.js", "src/main.ts", "src/main.js"];

/**
 * The depth asked for, or 3 when it is not an integer from 1 to 6.
 * @param {unknown} depth
 * @returns {number}
 */
export function depthOf(depth) {
  return !depth || !Number.isInteger(depth) || depth < 1 || depth > MAX_DEPTH ? DEFAULT_DEPTH : depth;
}

/**
 * The package manager a lockfile names.
 * @param {Set<string>} files  the names at the top of the folder
 * @returns {string | undefined}
 */
export function packageManager(files) {
  if (files.has("bun.lock") || files.has("bun.lockb")) return "bun";
  if (files.has("pnpm-lock.yaml")) return "pnpm";
  if (files.has("yarn.lock")) return "yarn";
  if (files.has("package-lock.json")) return "npm";
  return undefined;
}

/**
 * The ecosystems the dependency files name.
 * @param {Set<string>} files
 * @returns {string[]}
 */
export function ecosystems(files) {
  return [
    ...(files.has("package.json") ? ["Node.js"] : []),
    ...(files.has("pyproject.toml") || files.has("requirements.txt") ? ["Python"] : []),
    ...(files.has("go.mod") ? ["Go"] : []),
    ...(files.has("Cargo.toml") ? ["Rust"] : []),
    ...(files.has("Gemfile") ? ["Ruby"] : []),
    ...(files.has("build.gradle") || files.has("build.gradle.kts") || files.has("pom.xml") ? ["Java/Kotlin"] : []),
    ...(files.has("composer.json") ? ["PHP"] : []),
  ];
}

/**
 * The likely entrypoints: what package.json names (main, module, types, bin, and the first ten exports), then the
 * common entrypoint files present.
 * @param {Set<string>} topLevel  the names at the top of the folder
 * @param {Record<string, unknown>} packageJson  `{}` when there is none or it does not parse
 * @returns {string[]}
 */
export function entrypoints(topLevel, packageJson) {
  const named = [
    ...(typeof packageJson.main === "string" ? [`main: ${packageJson.main}`] : []),
    ...(typeof packageJson.module === "string" ? [`module: ${packageJson.module}`] : []),
    ...(typeof packageJson.types === "string" ? [`types: ${packageJson.types}`] : []),
    ...(typeof packageJson.bin === "string" ? [`bin: ${packageJson.bin}`] : []),
    ...(packageJson.bin && typeof packageJson.bin === "object" && !Array.isArray(packageJson.bin) ? Object.keys(packageJson.bin).map((name) => `bin: ${name}`) : []),
    ...(packageJson.exports && typeof packageJson.exports === "object" && !Array.isArray(packageJson.exports) ? Object.keys(packageJson.exports).slice(0, 10).map((name) => `exports: ${name}`) : []),
  ];
  // As Kilo does, a src folder stands for its usual entrypoints without looking inside it.
  const present = new Set([...topLevel, ...(topLevel.has("src") ? SRC_ENTRYPOINTS : [])]);
  return [...named, ...COMMON_ENTRYPOINTS.filter((file) => present.has(file)).map((file) => `file: ${file}`)];
}

/**
 * The folder's structure as indented lines, folders first then by name, to a depth and at most 200 lines.
 * @param {string} root
 * @param {number} depth
 * @param {(folder: string) => { name: string, path: string, directory: boolean }[]} list  a folder's entries; [] when unreadable
 * @returns {{ lines: string[], truncated: boolean }}
 */
export function structure(root, depth, list) {
  const lines = [];
  let truncated = false;
  const visit = (folder, level) => {
    if (level >= depth || lines.length >= STRUCTURE_LIMIT) {
      truncated = truncated || lines.length >= STRUCTURE_LIMIT;
      return;
    }
    const entries = list(folder)
      .filter((entry) => !IGNORED_DIRS.has(entry.name))
      .sort((a, b) => Number(b.directory) - Number(a.directory) || a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (lines.length >= STRUCTURE_LIMIT) {
        truncated = true;
        return;
      }
      lines.push(`${"  ".repeat(level)}${entry.name}${entry.directory ? "/" : ""}`);
      if (entry.directory) visit(entry.path, level + 1);
    }
  };
  visit(root, 0);
  return { lines, truncated };
}

/**
 * The text the model reads (repo-overview.ts).
 * @param {{ path: string, repository?: string, branch?: string, head?: string, ecosystems: string[], packageManager?: string, dependencyFiles: string[], entrypoints: string[], structure: { lines: string[], truncated: boolean } }} overview
 * @returns {string}
 */
export function overviewText(overview) {
  return [
    `Path: ${overview.path}`,
    ...(overview.repository ? [`Repository: ${overview.repository}`] : []),
    ...(overview.branch ? [`Branch: ${overview.branch}`] : []),
    ...(overview.head ? [`HEAD: ${overview.head}`] : []),
    ...(overview.ecosystems.length ? [`Ecosystems: ${overview.ecosystems.join(", ")}`] : []),
    ...(overview.packageManager ? [`Package manager: ${overview.packageManager}`] : []),
    ...(overview.dependencyFiles.length ? [`Dependency files: ${overview.dependencyFiles.join(", ")}`] : []),
    ...(overview.entrypoints.length ? ["Likely entrypoints:", ...overview.entrypoints.map((entry) => `- ${entry}`)] : []),
    "Top-level structure:",
    ...overview.structure.lines,
    ...(overview.structure.truncated ? ["(Structure truncated)"] : []),
  ].join("\n");
}

/** Kilo's texts when the target is missing or not a folder (repo-overview.ts). */
export const EITHER_TEXT = "Either repository or path is required";
export const notClonedText = (repository) => `Repository is not cloned: ${repository}. Use repo_clone first.`;
export const notFoundText = (path) => `Directory not found: ${path}`;
export const notDirectoryText = (path) => `Path is not a directory: ${path}`;
