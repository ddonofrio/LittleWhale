// Coverage of the equivalence classes: which classes the registries require, which ones the end-to-end tests name
// with `covers(...)`, read statically without running the tests, and the difference in both directions. Run as a
// script (`npm run test:e2e:coverage`), it prints a report and exits 1 when a class has no test or a test names a
// class that does not exist. It does not run tests and does not define the classes (covers.mjs).

import { readdir, readFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { features as registeredFeatures } from "../features/index.mjs";
import { families as registeredFamilies } from "../tools/index.mjs";
import { classesOfFamily, classesOfFeature, classesOfPresets, requiredClasses } from "./covers.mjs";

/** @typedef {import("../definition/types.mjs").Feature} Feature */
/** @typedef {import("../definition/types.mjs").ToolFamily} ToolFamily */
/** @typedef {import("./covers.mjs").RequiredClass} RequiredClass */
/** @typedef {{ id: string, file: string, line: number }} DeclaredClass */

/** The repository root, two folders above this file. */
const REPOSITORY = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const TEST_FILE = /\.e2e\.mjs$/;

/**
 * The end-to-end test files under `<root>/engine`, outside `node_modules`, sorted.
 * @param {string} root  the repository root
 * @returns {Promise<string[]>}  absolute paths
 */
export async function findTestFiles(root) {
  const engine = join(root, "engine");
  let entries;
  try {
    entries = await readdir(engine, { recursive: true, withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  return entries
    .filter((entry) => entry.isFile() && TEST_FILE.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((path) => !relative(engine, path).split(/[\\/]/).includes("node_modules"))
    .sort();
}

/**
 * The class ids test files name: every string literal passed to a `covers(` call, with its file and the line the
 * call starts on. Calls inside comments and strings are skipped, and so are template literals with `${…}`,
 * whose value is only known when the test runs.
 * @param {string[]} files  absolute paths
 * @returns {Promise<DeclaredClass[]>}
 */
export async function declaredClasses(files) {
  const declared = [];
  for (const file of files) {
    for (const call of coversCalls(await readFile(file, "utf8"))) {
      for (const id of call.ids) declared.push({ id, file, line: call.line });
    }
  }
  return declared;
}

/** The `covers(` calls of a source text: the string literals among their arguments, and their line. */
function coversCalls(source) {
  const calls = [];
  let line = 1;
  let i = 0;
  const skipString = (quote) => {
    let text = "";
    let plain = true;
    i += 1;
    while (i < source.length && source[i] !== quote) {
      if (source[i] === "\\") {
        text += source[i + 1] ?? "";
        i += 2;
        continue;
      }
      if (quote === "`" && source[i] === "$" && source[i + 1] === "{") plain = false;
      if (source[i] === "\n") line += 1;
      text += source[i];
      i += 1;
    }
    i += 1;
    return plain ? text : null;
  };
  const skipComment = () => {
    if (source[i + 1] === "/") {
      while (i < source.length && source[i] !== "\n") i += 1;
      return true;
    }
    if (source[i + 1] === "*") {
      const end = source.indexOf("*/", i + 2);
      const stop = end === -1 ? source.length : end + 2;
      for (; i < stop; i += 1) if (source[i] === "\n") line += 1;
      return true;
    }
    return false;
  };

  while (i < source.length) {
    const char = source[i];
    if (char === "\n") {
      line += 1;
      i += 1;
    } else if (char === "/" && skipComment()) {
      continue;
    } else if (char === '"' || char === "'" || char === "`") {
      skipString(char);
    } else if (/[A-Za-z_$]/.test(char)) {
      const start = i;
      while (i < source.length && /[\w$]/.test(source[i])) i += 1;
      if (source.slice(start, i) !== "covers" || source[start - 1] === "." || /function\s+$/.test(source.slice(Math.max(0, start - 16), start))) continue;
      let j = i;
      while (/\s/.test(source[j] ?? "")) j += 1;
      if (source[j] !== "(") continue;
      const call = { line, ids: [] };
      i = j + 1;
      let depth = 1;
      while (i < source.length && depth > 0) {
        const inner = source[i];
        if (inner === "\n") {
          line += 1;
          i += 1;
        } else if (inner === "/" && skipComment()) {
          continue;
        } else if (inner === '"' || inner === "'" || inner === "`") {
          const text = skipString(inner);
          if (text !== null) call.ids.push(text);
        } else {
          if (inner === "(") depth += 1;
          if (inner === ")") depth -= 1;
          i += 1;
        }
      }
      calls.push(call);
    } else {
      i += 1;
    }
  }
  return calls;
}

/**
 * Compare the classes the registries require with the classes the end-to-end tests under `<root>/engine` name.
 * `missing` holds the required classes no test names, manual ones aside; `unknown` the names that are no required
 * class; `manual` every class tested by hand.
 * @param {{ root?: string, features?: Feature[], families?: ToolFamily[] }} [options]  the registered features and families by default
 * @returns {Promise<{ required: RequiredClass[], declared: DeclaredClass[], missing: RequiredClass[], unknown: DeclaredClass[], manual: RequiredClass[] }>}
 */
export async function coverage({ root = REPOSITORY, features = registeredFeatures, families = registeredFamilies } = {}) {
  const required = requiredClasses({ features, families });
  const declared = await declaredClasses(await findTestFiles(root));
  const named = new Set(declared.map((item) => item.id));
  const known = new Set(required.map((item) => item.id));
  return {
    required,
    declared,
    missing: required.filter((item) => item.on !== "manual" && !named.has(item.id)),
    unknown: declared.filter((item) => !known.has(item.id)),
    manual: required.filter((item) => item.on === "manual"),
  };
}

/**
 * The coverage report as text, and the exit code: 1 when a class has no test or a test names a class that does not
 * exist. Missing classes are grouped by feature, by family, then the presets.
 * @param {Awaited<ReturnType<typeof coverage>>} result
 * @param {{ root?: string, features?: Feature[], families?: ToolFamily[] }} [options]
 * @returns {{ text: string, exitCode: 0 | 1 }}
 */
export function report(result, { root = REPOSITORY, features = registeredFeatures, families = registeredFamilies } = {}) {
  const missing = new Set(result.missing.map((item) => item.id));
  const tested = result.required.length - result.missing.length - result.manual.length;
  const unknownCount = result.unknown.length;
  const lines = [
    `Equivalence classes: ${result.required.length} required, ${tested} with a test, ${result.missing.length} without, ${result.manual.length} manual; ` +
      `${unknownCount} ${unknownCount === 1 ? "test names" : "tests name"} a class that does not exist.`,
  ];
  if (missing.size) {
    lines.push("", "Classes without a test:");
    const groups = [
      ...features.map((feature) => [`Feature ${feature.id} (${feature.title})`, classesOfFeature(feature)]),
      ...families.map((family) => [`Family ${family.id} (${family.title})`, classesOfFamily(family)]),
      ["Presets", classesOfPresets()],
    ];
    const listed = new Set();
    for (const [title, classes] of groups) {
      const here = classes.filter((item) => missing.has(item.id) && !listed.has(item.id));
      if (!here.length) continue;
      lines.push(`  ${title}`);
      for (const item of here) {
        listed.add(item.id);
        lines.push(`    ${item.id}${item.on === "live" ? " (live)" : ""}`);
      }
    }
  }
  if (unknownCount) {
    lines.push("", "Tests naming a class that does not exist:");
    for (const item of result.unknown) lines.push(`  ${relative(root, item.file)}:${item.line}  ${item.id}`);
  }
  if (result.manual.length) {
    lines.push("", "Manual classes, tested by hand (engine/docs/manual-tests.md), not counted:");
    for (const item of result.manual) lines.push(`  ${item.id}`);
  }
  return { text: `${lines.join("\n")}\n`, exitCode: missing.size || unknownCount ? 1 : 0 };
}

if (import.meta.main) {
  const { text, exitCode } = report(await coverage());
  process.stdout.write(text);
  process.exitCode = exitCode;
}
