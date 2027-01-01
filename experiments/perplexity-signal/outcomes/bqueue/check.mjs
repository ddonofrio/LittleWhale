// The check of `bqueue`: the header a run wrote, compiled with test_bqueue.cpp under the thread sanitizer, and each
// case of that program run on its own.

import { writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { beginning, hasTool, inCopy, inOrder, runProgram } from "../programs.mjs";

const TEST = fileURLToPath(new URL("test_bqueue.cpp", import.meta.url));
const OPTIONS = ["-std=c++17", "-O1", "-g", "-pthread"];
const SANITIZER = "-fsanitize=thread";
/** Milliseconds: for the build, and for each case. */
export const LIMITS = { build: 300_000, case: 30_000 };

/** The lines of the header that a text names, as `<path>bqueue.hpp:<line>`. */
const headerLines = (text) => [...text.matchAll(/(?:^|[\s/(])bqueue\.hpp:(\d+)/gm)].map(([, line]) => Number(line));

/**
 * The lines of the header that a compiler's errors name. An error in the header names its own line. One elsewhere, as
 * in a standard header, names the lines of the header that led there: g++ writes them before the error ("required
 * from"), and clang++ after it ("in instantiation of"). A warning and a line named for reference do not count.
 */
export function compilerLines(said) {
  const found = [];
  let before = [];
  let elsewhere = false;
  for (const line of said.split("\n")) {
    const [, path, severity] = /^(.+?):\d+:(?:\d+:)? (?:fatal )?(error|warning|note):/.exec(line) ?? [];
    if (severity === "error") {
      elsewhere = basename(path) !== "bqueue.hpp";
      found.push(...(elsewhere ? before : headerLines(line)));
    } else if (severity === "warning") elsewhere = false;
    if (severity === "error" || severity === "warning") before = [];
    else if (/:\s+(?:recursively )?required (?:from|by)\b/.test(line)) before.push(...headerLines(line));
    else if (elsewhere && severity === "note" && /in instantiation of|requested here/.test(line)) found.push(...headerLines(line));
  }
  return inOrder(found);
}

/** The reports of the thread sanitizer in what a case said: `{kind, lines}`, the lines of the header each names. */
export const sanitizerReports = (said) =>
  said.split(/^(?=.*(?:WARNING|ERROR): ThreadSanitizer: )/m).slice(1).map((text) => ({ kind: /ThreadSanitizer: (.*?)(?: \(pid=\d+\)| on |$)/m.exec(text)[1], lines: inOrder(headerLines(text)) }));

/** Runs a sanitized program, again when the sanitizer found no room for itself, which on Linux depends on chance. */
async function runSanitized(args, options) {
  let result;
  for (let tries = 0; tries < 10; tries += 1) {
    result = await runProgram("./test", args, options);
    if (!/FATAL: ThreadSanitizer: unexpected memory mapping/.test(result.stderr)) break;
  }
  return result;
}

const sanitizers = new Map();
/** Why this compiler's thread sanitizer cannot be used on this machine, or null when it can: a small program is tried. */
function noSanitizer(compiler) {
  const attempt = () => inCopy([], async (cwd) => {
    writeFileSync(join(cwd, "small.cpp"), "#include <thread>\nint main() { std::thread([] {}).join(); }\n");
    const built = await runProgram(compiler, [...OPTIONS, SANITIZER, "small.cpp", "-o", "test"], { cwd, limit: LIMITS.build });
    const ran = built.status === 0 ? await runSanitized([], { cwd, limit: LIMITS.case }) : built;
    return ran.status === 0 ? null : beginning(ran.stderr) || "a program built with it does not run";
  });
  if (!sanitizers.has(compiler)) sanitizers.set(compiler, attempt());
  return sanitizers.get(compiler);
}

/** Decides a header. `compiler` is the C++ compiler, clang++ on macOS and g++ on most Linux systems by its usual name. */
export async function checkBqueue(path, _task, { compiler = "c++", limits = LIMITS } = {}) {
  if (!(await hasTool(compiler))) return { undecided: "no-tools", notes: { missing: compiler } };
  const unusable = await noSanitizer(compiler);
  return inCopy([path, TEST], async (cwd) => {
    const built = await runProgram(compiler, [...OPTIONS, ...(unusable ? [] : [SANITIZER]), basename(TEST), "-o", "test"], { cwd, limit: limits.build });
    const sanitizer = unusable ? `not used: ${unusable}` : "used";
    if (built.status !== 0) return { failed: ["compile"], machine_lines: compilerLines(built.stderr), notes: { sanitizer, said: beginning(built.stderr) } };
    const cases = {};
    const reports = [];
    const names = (await runSanitized(["--list"], { cwd, limit: limits.case })).stdout.trim().split("\n");
    for (const name of names) {
      // The line a case prints says whether it passed, whatever the sanitizer reported meanwhile.
      const { status, signal, timeout, stdout, stderr } = await runSanitized([name], { cwd, limit: limits.case, env: { TSAN_OPTIONS: "exitcode=0" } });
      const passed = !timeout && status === 0 && stdout.trim() === `passed ${name}`;
      cases[name] = passed ? "passed" : timeout ? "timeout" : stdout.trim().replace(`failed ${name}: `, "") || `ended early, with ${signal ?? `status ${status}`}`;
      reports.push(...sanitizerReports(stderr).map((report) => ({ case: name, ...report })));
    }
    const failed = [...names.filter((name) => cases[name] !== "passed"), ...(reports.length ? ["sanitizer"] : [])];
    return {
      failed, machine_lines: inOrder(reports.flatMap(({ lines }) => lines)), notes: { sanitizer, cases, reports },
      // Without the sanitizer a failed case still decides, and passed cases do not: nothing looked for a race.
      ...(unusable && !failed.length ? { undecided: "no-sanitizer" } : {}),
    };
  });
}
