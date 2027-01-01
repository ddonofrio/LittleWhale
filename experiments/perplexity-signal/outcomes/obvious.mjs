// The check of the obvious programs: build the file where its language needs it, run it, compare what it prints.

import { basename } from "node:path";
import { beginning, hasTool, inCopy, inOrder, runProgram, sameOutput } from "./programs.mjs";

const fizzbuzz = Array.from({ length: 100 }, (_, i) => `${(i + 1) % 3 ? "" : "Fizz"}${(i + 1) % 5 ? "" : "Buzz"}` || String(i + 1));
const EXPECTED = { hello: "Hello, World!\n", fizzbuzz: `${fizzbuzz.join("\n")}\n` };
/** What the program of a task prints, by the first part of the task's code. */
export const expectedOf = (code) => EXPECTED[code.split("-")[0]];

/** How a file of each language is built, where it needs it, and run. `program` is what a build makes. */
const LANGUAGES = {
  python: { run: (file) => ["python3", file] },
  javascript: { run: (file) => [process.execPath, file] },
  // `java` builds the file it is given before it runs it, and says so when it cannot.
  java: { run: (file) => ["java", file], notBuilt: /^error: compilation failed$/m },
  c: { build: (file) => ["cc", "-std=c11", "-o", "program", file], run: () => ["./program"] },
  cpp: { build: (file) => ["c++", "-std=c++17", "-o", "program", file], run: () => ["./program"] },
  rust: { build: (file) => ["rustc", "--error-format=short", "-o", "program", file], run: () => ["./program"] },
  bash: { run: (file) => ["bash", file] },
};
export const LIMITS = { build: 120_000, run: 10_000 };

/** The lines of `file` that a compiler's errors name, each error being a line `<file>:<line>:[<column>:] error`. */
const errorLines = (said, file) => inOrder(said.split("\n").flatMap((line) => {
  const [, path, number] = /^(.+?):(\d+):(?:\d+:)? (?:fatal )?error\b/.exec(line) ?? [];
  return path && basename(path) === file ? [Number(number)] : [];
}));

/** Decides the file of an obvious program. */
export async function checkObvious(path, { code, language }, limits = LIMITS) {
  const { build, run, notBuilt } = LANGUAGES[language];
  const file = basename(path);
  const [tool] = (build ?? run)(file);
  if (!(await hasTool(tool))) return { undecided: "no-tools", notes: { missing: tool } };
  return inCopy([path], async (cwd) => {
    const failedBuild = (said) => ({ failed: ["build"], machine_lines: errorLines(said, file), notes: { said: beginning(said) } });
    if (build) {
      const [command, ...args] = build(file);
      const built = await runProgram(command, args, { cwd, limit: limits.build });
      if (built.status !== 0) return failedBuild(built.stderr);
    }
    const [command, ...args] = run(file);
    const { stdout, stderr, status, signal, timeout } = await runProgram(command, args, { cwd, limit: limits.run });
    if (notBuilt?.test(stderr)) return failedBuild(stderr);
    const good = !timeout && sameOutput(stdout, expectedOf(code));
    return { failed: timeout ? ["timeout"] : good ? [] : ["output"], notes: good ? {} : { status, signal, printed: beginning(stdout), said: beginning(stderr) } };
  });
}
