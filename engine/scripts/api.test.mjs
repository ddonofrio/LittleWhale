// api.md names everything a client can send or receive: every command a module registers with
// `littlewhale.command`, every type the runtime's plugins emit over the bridge (a `notice`, a `show`, or the name of
// a `feature` event), and every event the host emits. The modules are read as text, without running them.
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { test } from "node:test";
import { REPOSITORY } from "./docs.mjs";

const ENGINE = join(REPOSITORY, "engine");

/** Bridge notifications the host answers itself, which never reach a client (host/node.mjs, index.mjs). */
const HOST_ONLY = new Set(["approval-close", "client-tool-close", "schedule-done"]);

/** The engine's source files under some folders, tests and end-to-end fixtures included, unit tests left out. */
async function sources(...folders) {
  const files = [];
  for (const folder of folders) {
    const entries = await readdir(join(ENGINE, folder), { recursive: true, withFileTypes: true });
    for (const entry of entries) {
      if (entry.isFile() && entry.name.endsWith(".mjs") && !entry.name.endsWith(".test.mjs")) files.push(join(entry.parentPath, entry.name));
    }
  }
  return files.sort();
}

/**
 * The first arguments of calls matching `call` in a module: string literals, and constants of the same module that
 * hold one (`export const COMMAND = "computer-use"`).
 * @param {string} text
 * @param {RegExp} call  matches up to the call's opening parenthesis
 * @returns {string[]}
 */
export function firstArguments(text, call) {
  const constants = new Map([...text.matchAll(/\bconst\s+([A-Z_][A-Z0-9_]*)\s*=\s*"([^"]+)"/g)].map((match) => [match[1], match[2]]));
  const names = [];
  for (const match of text.matchAll(new RegExp(`${call.source}\\s*(?:"([^"]+)"|([A-Z_][A-Z0-9_]*)\\b)`, "g"))) {
    const name = match[1] ?? constants.get(match[2]);
    if (name) names.push(name);
  }
  return names;
}

/** Each name with the files it comes from. */
async function registered(files, call) {
  const found = new Map();
  for (const file of files) {
    for (const name of firstArguments(await readFile(file, "utf8"), call)) found.set(name, [...(found.get(name) ?? []), relative(REPOSITORY, file)]);
  }
  return found;
}

/** The names api.md does not write as code. */
function unnamed(found, api) {
  return [...found].filter(([name]) => !HOST_ONLY.has(name) && !api.includes(`\`${name}\``)).map(([name, files]) => `${name} (${files.join(", ")})`);
}

test("api.md names every command a module registers", async () => {
  const api = await readFile(join(ENGINE, "docs/api.md"), "utf8");
  const found = await registered(await sources("features", "tools", "runtime"), /(?:littlewhale|bridge)\??\.command\(/);
  assert.ok(found.has("compact") && found.has("computer-use"), "The scan finds the commands the modules register.");
  assert.deepEqual(unnamed(found, api), [], "api.md, \"Commands\", must name these commands.");
});

test("api.md names every event the runtime's plugins emit and the host sends", async () => {
  const api = await readFile(join(ENGINE, "docs/api.md"), "utf8");
  const emitted = await registered(await sources("features", "tools", "runtime"), /(?:littlewhale|bridge|ctx\.get\("littlewhale"\))\??\.emit\(/);
  const host = await registered([...(await sources("host")), join(ENGINE, "index.mjs")], /\b(?:hub\.)?emit\(/);
  assert.ok(emitted.has("plan-handover") && host.has("schedule-due"), "The scan finds the events the modules emit.");
  assert.deepEqual(unnamed(emitted, api), [], "api.md, \"Feature events\", must name these events.");
  assert.deepEqual(unnamed(host, api), [], "api.md, \"Events\", must name these events.");
});

test("a command's name is read from a literal or from a constant of its module", () => {
  const text = 'export const COMMAND = "computer-use";\nbridge.command(COMMAND, f);\nctx.littlewhale.command("cost", g);\nctx.littlewhale.command(name, h);';
  assert.deepEqual(firstArguments(text, /(?:littlewhale|bridge)\??\.command\(/), ["computer-use", "cost"]);
});
