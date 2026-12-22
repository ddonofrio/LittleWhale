// The files family's Cordis plugin, at the root of a node, mounted when an agent has `glob` or `grep`. When a glob
// call listed paths in a `.littlewhale` folder (listing.mjs), it hands the tool its listing without them
// (`tools/execute`), and the tool orders, caps and words that listing as its own. When a grep call found
// nothing (search.mjs `foundNothing`), it asks DeepSeek Harness's packaged ripgrep, by its exit status, whether the
// call had any file to search: `rg --files` with the call's filter and path, in the agent's working directory. When it
// lists none, the call succeeded with no match (`tools/execute`), and its result is the sentence that says no file
// was there to search (`tools/post-execute`). A failure whose listing finds files, or cannot list (a path that does
// not exist), stays as the tool gave it. When a grep call matched a line longer than the tool shows (long-lines.mjs), it
// asks that ripgrep where in the line the matches are, and hands the tool the text around them in place of the line.
// It does not touch the tools themselves or any other tool.
import { spawn } from "node:child_process";
import { importDsh } from "../../runtime/dsh.mjs";
import { withoutEngineFolder } from "./listing.mjs";
import { excerptOf, isLong, positionArgs, positionsOf } from "./long-lines.mjs";
import { foundNothing, listingArgs, NO_FILE_STATUS, noFileText } from "./search.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-files";

/** The tool pipeline's hooks. */
export const inject = ["tools"];

/** The tool whose search with no file to search this plugin answers for. */
const TOOL = "grep";

/** The tool whose listing this plugin keeps to the project's files. */
const LISTING = "glob";

/**
 * Whether ripgrep lists no file for these arguments: true when it exits with NO_FILE_STATUS. It stops at the first
 * file it prints, so a large folder costs no more than one line.
 * @param {string} rg  the ripgrep executable
 * @param {string[]} args
 * @param {string} cwd
 * @param {AbortSignal} signal
 * @returns {Promise<boolean>}
 */
function listsNoFile(rg, args, cwd, signal) {
  return new Promise((resolve) => {
    let listed = false;
    const child = spawn(rg, ["--no-config", ...args], { cwd, signal, stdio: ["ignore", "pipe", "ignore"] });
    child.stdout.once("data", () => {
      listed = true;
      child.kill();
    });
    child.on("error", () => resolve(false));
    child.on("close", (code) => resolve(!listed && code === NO_FILE_STATUS));
  });
}

/**
 * Where a pattern matches in some lines, asked of ripgrep on its standard input; no line when it fails.
 * @param {string} rg  the ripgrep executable
 * @param {string} pattern
 * @param {string[]} lines
 * @param {AbortSignal} signal
 * @returns {Promise<ReturnType<typeof positionsOf>>}
 */
function matchesIn(rg, pattern, lines, signal) {
  return new Promise((resolve) => {
    const output = [];
    const child = spawn(rg, ["--no-config", ...positionArgs(pattern)], { signal, stdio: ["pipe", "pipe", "ignore"] });
    child.stdout.on("data", (chunk) => output.push(chunk));
    child.stdin.on("error", () => {});
    child.on("error", () => resolve(new Map()));
    child.on("close", (code) => resolve(code === 0 ? positionsOf(Buffer.concat(output).toString("utf8")) : new Map()));
    child.stdin.end(`${lines.join("\n")}\n`);
  });
}

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 */
export async function apply(ctx) {
  const { resolveRgPath } = await importDsh("util/ripgrep/lib/index.js");
  /** The calls whose result is the no-file sentence, from `tools/execute` to `tools/post-execute`. */
  const noFile = new WeakSet();

  // A glob result whose value lists `.littlewhale` paths is returned as a value without them: the tool pipeline renders
  // it again through glob's own output contract (its order, its cap, its "No files found"), and glob's own
  // post-execute saves the complete list of the remaining paths when they are past the cap.
  ctx.on("tools/execute", async (exec, next) => {
    const result = await next();
    if (exec.name !== LISTING || result.isError) return result;
    const value = withoutEngineFolder(result.value);
    if (!value) return result;
    return { isError: false, value, content: [], ...(result.additionalContexts ? { additionalContexts: result.additionalContexts } : {}) };
  });

  ctx.on("tools/execute", async (exec, next) => {
    const result = await next();
    if (exec.name !== TOOL || !foundNothing(result) || exec.signal.aborted) return result;
    const cwd = (exec.agent && (await ctx.get("workingDirectory")?.ensure(exec.agent, exec.signal))) || process.cwd();
    if (!(await listsNoFile(await resolveRgPath(), listingArgs(exec.arguments), cwd, exec.signal))) return result;
    noFile.add(exec);
    return { isError: false, value: { matches: [] }, content: [] };
  });

  // A line longer than the tool shows becomes the text around its matches, and the tool renders the rest as it does. A
  // call a program makes gets its lines whole: the program reads the value, not the text.
  ctx.on("tools/execute", async (exec, next) => {
    const result = await next();
    const matches = exec.name === TOOL && !result.isError && exec.parent === undefined ? result.value?.matches : undefined;
    if (!Array.isArray(matches) || exec.signal.aborted) return result;
    const long = matches.filter((match) => isLong(match.line));
    if (!long.length) return result;
    const found = await matchesIn(await resolveRgPath(), exec.arguments.pattern, long.map((match) => match.line), exec.signal);
    const excerpts = new Map(long.flatMap((match, index) => (found.get(index + 1)?.length ? [[match, excerptOf(match.line, found.get(index + 1))]] : [])));
    if (!excerpts.size) return result;
    const value = { ...result.value, matches: matches.map((match) => (excerpts.has(match) ? { ...match, line: excerpts.get(match) } : match)) };
    return { isError: false, value, content: [], ...(result.additionalContexts ? { additionalContexts: result.additionalContexts } : {}) };
  });

  ctx.on("tools/post-execute", async (exec, result, next) => {
    const decision = await next();
    if (!noFile.has(exec) || result.isError || decision.kind !== "accept") return decision;
    noFile.delete(exec);
    const contexts = decision.additionalContexts ?? [];
    return { kind: "accept", content: [{ type: "text", text: noFileText(exec.arguments) }], ...(contexts.length ? { additionalContexts: contexts } : {}) };
  });
}
