// What the command lines of the analysis share: the task of a batch, and the runs that are left out of a look.

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { taskOf } from "../tasks/tasks.mjs";
import { isBeyond, openBatch, readJson } from "./records.mjs";

/** Takes the named options, each with its value, and the named flags out of a command line: `{rest, options}`. */
export function optionsOf(args, names, flags = []) {
  const options = {};
  const rest = [];
  for (let index = 0; index < args.length; index++) {
    const name = args[index].startsWith("--") ? args[index].slice(2) : null;
    if (flags.includes(name)) options[name] = true;
    else if (names.includes(name)) {
      if (args[index + 1] === undefined || args[index + 1].startsWith("--")) throw new Error(`--${name} needs a value`);
      options[name] = args[++index];
    } else rest.push(args[index]);
  }
  return { rest, options };
}

/** The limit of `--until`, the largest run number that is read, as a number; undefined without one. */
export function limitOf({ until }) {
  if (until === undefined) return undefined;
  if (!/^[1-9]\d*$/.test(until)) throw new Error(`--until needs the number of a run, not ${until}`);
  return Number(until);
}

/** The runs of a batch as those of a task, by its code, up to the run `until`. Refuses a batch whose manifest names another task. */
export function openTask(folder, code = "pong", until = undefined) {
  const task = taskOf(code);
  const manifest = join(folder, "manifest.json");
  const named = existsSync(manifest) ? readJson(manifest).task?.code : undefined;
  if (named !== undefined && named !== code) throw new Error(`${folder} is a batch of the task ${named}, not of ${code}: give --task ${named}`);
  return { task, runs: openBatch(folder, task, until) };
}

/** What an output says of its task: nothing for Pong, whose outputs are as they were before there was another task. */
export const taskAbout = ({ code }) => (code === "pong" ? {} : { task: code });

/**
 * The batches `{runs}` without the runs that a leave-out file names, and what an output says of it: `{batches, about}`.
 * A batch keeps the names it lost as `dropped`. Refuses a name that is no run of the batches: the file is then of others.
 * A name above the limit `until` is passed over, as its run is.
 */
export function leaveOut(batches, file, until = undefined) {
  if (file === undefined) return { batches, about: {} };
  const { left_out: listed } = readJson(file);
  if (!Array.isArray(listed)) throw new Error(`${file} has no list left_out`);
  const names = listed.filter((name) => !isBeyond(name, until));
  const strange = names.filter((name) => !batches.some(({ runs }) => runs.some((run) => run.name === name)));
  if (strange.length) throw new Error(`${file} leaves out ${strange.join(", ")}, which is no run of these batches`);
  return {
    batches: batches.map((batch) => ({ ...batch, runs: batch.runs.filter(({ name }) => !names.includes(name)), dropped: names.filter((name) => batch.runs.some((run) => run.name === name)) })),
    about: { leave_out: { file: basename(file), sha256: createHash("sha256").update(readFileSync(file)).digest("hex"), runs: names } },
  };
}
