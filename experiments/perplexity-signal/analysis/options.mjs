// What the command lines of the analysis share: their options, and the task of a batch.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { taskOf } from "../tasks/tasks.mjs";
import { openBatch, readJson } from "./records.mjs";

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

/** The runs of a batch as those of a task, by its code. Refuses a batch whose manifest names another task. */
export function openTask(folder, code = "pong") {
  const task = taskOf(code);
  const manifest = join(folder, "manifest.json");
  const named = existsSync(manifest) ? readJson(manifest).task?.code : undefined;
  if (named !== undefined && named !== code) throw new Error(`${folder} is a batch of the task ${named}, not of ${code}: give --task ${named}`);
  return { task, runs: openBatch(folder, task) };
}

/** What an output says of its task: nothing for Pong, whose outputs are as they were before there was another task. */
export const taskAbout = ({ code }) => (code === "pong" ? {} : { task: code });
