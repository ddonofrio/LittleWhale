// The check of `zib`: the interpreter a run wrote, on the hidden programs of programs/, whose outputs reference.py gave.

import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { beginning, hasTool, inCopy, runProgram, sameOutput } from "../programs.mjs";

/** The hidden programs by name, each with the invented rules it uses. */
const TAGS = JSON.parse(readFileSync(new URL("programs.json", import.meta.url), "utf8"));
const place = (name, ending) => fileURLToPath(new URL(`programs/${name}.${ending}`, import.meta.url));
export const PROGRAMS = Object.entries(TAGS).map(([name, rules]) => ({ name, rules, path: place(name, "zib"), expected: readFileSync(place(name, "out"), "utf8") }));
const LIMIT = 5000;

/**
 * What failed, from the programs that did: `base` alone when one without an invented rule did, and otherwise each rule
 * that a program of that rule alone failed. `mixed` when only programs of several rules did, so that no rule is named.
 */
export function failedRules(programs) {
  if (programs.some(({ rules }) => !rules.length)) return ["base"];
  const named = programs.filter(({ rules }) => rules.length === 1).map(({ rules: [rule] }) => rule);
  return named.length ? [...new Set(named)].sort() : programs.length ? ["mixed"] : [];
}

/** Decides an interpreter. */
export async function checkZib(path, _task, limit = LIMIT) {
  if (!(await hasTool("python3"))) return { undecided: "no-tools", notes: { missing: "python3" } };
  const wrong = [];
  for (const program of PROGRAMS) {
    // A folder for each, so that no program finds what another left.
    const { stdout, stderr, status, signal, timeout } = await inCopy([path, program.path], (cwd) => runProgram("python3", [basename(path), basename(program.path)], { cwd, limit }));
    if (timeout || !sameOutput(stdout, program.expected)) wrong.push({ program, timeout, status, signal, printed: beginning(stdout), said: stderr.trim().slice(-300) });
  }
  return { failed: failedRules(wrong.map(({ program }) => program)), notes: { programs: PROGRAMS.length, wrong: wrong.map(({ program, ...rest }) => ({ program: program.name, ...rest })) } };
}
