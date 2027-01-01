// What became of the runs of a batch whose task is not Pong: node check-task.mjs <batch> [run-N ...]
// One JSON line per run on the standard output, in the form of an outcomes file, which README.md describes.

import { lstatSync, readFileSync, readdirSync, realpathSync, existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { taskOf } from "../tasks/tasks.mjs";
import { checkBqueue } from "./bqueue/check.mjs";
import { checkObvious } from "./obvious.mjs";
import { checkZib } from "./zib/check.mjs";

const CHECKS = { output: checkObvious, zib: checkZib, bqueue: checkBqueue };

/** The line of a run, from its folder. */
export async function outcomeOf(folder, run) {
  const { task: code } = JSON.parse(readFileSync(join(folder, run, "run.json"), "utf8"));
  const task = taskOf(code);
  const check = CHECKS[task.check];
  if (!check) throw new Error(`${run} has the task ${code}, which check-game.mjs decides`);
  const path = join(folder, run, "environment", task.file);
  const about = { run, task: code };
  if (!lstatSync(path, { throwIfNoEntry: false })?.isFile()) return { ...about, file: false, passes: "unknown", failed: [], machine_lines: [], undecided: "no-file", notes: {} };
  const { failed = [], machine_lines = [], undecided = null, notes } = await check(path, task);
  return { ...about, file: true, passes: undecided ? "unknown" : failed.length ? "no" : "yes", failed, machine_lines, undecided, notes };
}

/** The runs of a batch that have ended, in the order of their numbers; `say` hears of the others. */
export function endedRuns(batch, say) {
  const runs = readdirSync(batch).filter((name) => /^run-\d+$/.test(name)).sort((a, b) => a.slice(4) - b.slice(4));
  if (!runs.length) throw new Error(`No run-N folder in ${batch}`);
  return runs.filter((run) => existsSync(join(batch, run, "run.json")) || say(`${run} has no run.json: it was cut off or is in progress, and gets no line`));
}

async function main([batch, ...wanted]) {
  if (!batch) throw new Error("Usage: node check-task.mjs <batch> [run-N ...]");
  const ended = endedRuns(batch, console.error);
  const strange = wanted.filter((run) => !ended.includes(run));
  if (strange.length) throw new Error(`No ended run ${strange.join(", ")} in ${batch}`);
  for (const run of wanted.length ? wanted : ended) {
    const outcome = await outcomeOf(batch, run);
    console.log(JSON.stringify(outcome));
    console.error(`${run}: ${{ yes: "passed", no: `failed: ${outcome.failed.join(", ")}`, unknown: `undecided: ${outcome.undecided}` }[outcome.passes]}`);
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((failure) => {
    console.error(failure.message);
    process.exitCode = 1;
  });
}
