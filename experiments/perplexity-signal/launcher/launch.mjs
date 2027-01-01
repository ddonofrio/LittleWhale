// The one command of the experiment: it checks or starts LWIE, starts the recording proxy and LittleWhale, has Mini
// Coder do the task a number of times, and replays what was recorded. README.md lists the options.

import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { ADDITIONS } from "../recorder/request.mjs";
import { baseOf } from "../recorder/upstream.mjs";
import { taskOf } from "../tasks/tasks.mjs";
import { Batch } from "./batch.mjs";
import { startDryModel } from "./dry-model.mjs";

const text = (fallback = null) => ({ type: "string", fallback });
const number = (fallback) => ({ type: "string", fallback, number: true });
const yes = { type: "boolean", fallback: false };
const OPTIONS = {
  config: text(), batch: text(), dry: yes, runs: number(3), "first-run": number(1), task: text("pong"), minutes: number(120), context: number(32_768), "max-tokens": number(16_384),
  model: text(), thought: text("template"), without: { ...text([]), multiple: true }, "ignore-check": { ...text([]), multiple: true }, "proxy-port": number(0), strict: yes, "strict-tools": text(),
  lwie: text("http://127.0.0.1:8080"), "lwie-repo": text(), "lwie-start": text(), "lwie-stop": text(), "lwie-info": text(), "lwie-wait": number(20), "lwie-silence": number(90),
  littlewhale: text(fileURLToPath(new URL("../../../", import.meta.url))), "probe-only": yes, "no-replay": yes, "last-only": yes,
};
const camel = (name) => name.replace(/-(.)/g, (_, letter) => letter.toUpperCase());

/** The settings of a command line: its options, over those of the `--config` file, over the defaults. */
export function settingsOf(args) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: Object.fromEntries(Object.entries(OPTIONS).map(([name, { type, multiple = false }]) => [name, { type, multiple }])) });
  const command = positionals[0] ?? "record";
  if (positionals.length > 1 || !["record", "replay"].includes(command)) throw new Error("The commands are record and replay");
  const file = values.config ? resolve(values.config) : null;
  const kept = file ? JSON.parse(readFileSync(file, "utf8")) : {};
  const unknown = Object.keys(kept).filter((name) => !(name in OPTIONS));
  if (unknown.length) throw new Error(`${file} has settings that do not exist: ${unknown.join(", ")}`);
  const settings = { command };
  for (const [name, { fallback, number: numeric }] of Object.entries(OPTIONS)) {
    if (name === "config") continue;
    const value = values[name] ?? kept[name] ?? fallback;
    settings[camel(name)] = numeric ? Number(value) : value;
    if (numeric && !(Number(value) >= 0)) throw new Error(`--${name} takes a number, not ${value}`);
  }
  if (!settings.batch) throw new Error("Give the folder of the batch with --batch");
  if (!(Number.isInteger(settings.firstRun) && settings.firstRun >= 1)) throw new Error("--first-run is the number of the first run, 1 or more");
  if (!["template", "apart"].includes(settings.thought)) throw new Error("--thought is template or apart");
  // Left out when not given, so that a batch begun without it keeps its settings.
  if (settings.strictTools === null) delete settings.strictTools;
  else if (!["adaptive", "on", "off"].includes(settings.strictTools)) throw new Error(`--strict-tools is adaptive, on or off, not ${settings.strictTools || "empty"}`);
  settings.task = taskOf(settings.task);
  const strange = settings.without.filter((name) => !ADDITIONS.includes(name));
  if (strange.length) throw new Error(`--without does not know ${strange.join(", ")}. The names are ${ADDITIONS.join(", ")}`);
  // A folder in the file is told from where the file is.
  if (!values["lwie-repo"] && kept["lwie-repo"]) settings.lwieRepo = resolve(dirname(file), kept["lwie-repo"]);
  for (const name of ["batch", "lwieRepo", "littlewhale"]) settings[name] &&= resolve(settings[name]);
  if (settings.lwieRepo && !existsSync(settings.lwieRepo)) throw new Error(`There is no folder ${settings.lwieRepo} (--lwie-repo)`);
  return { ...settings, lwie: baseOf(settings.lwie), replay: !settings.noReplay };
}

/** Whether LittleWhale can start here: with this Node, by its own `engines` (`^24.22.3 || >=26.13.1`), and set up. */
export function checkLittleWhale(root, version = process.versions.node) {
  const about = join(root, "package.json");
  if (!existsSync(about)) return;
  const own = version.split(".").map(Number);
  const wanted = JSON.parse(readFileSync(about, "utf8")).engines.node;
  const fits = wanted.split("||").some((range) => {
    const [, sign, ...least] = /(\^|>=)(\d+)\.(\d+)\.(\d+)/.exec(range).map((part, i) => (i > 1 ? Number(part) : part));
    const differs = own.findIndex((part, i) => part !== least[i]);
    return (differs < 0 || own[differs] > least[differs]) && (sign === ">=" || own[0] === least[0]);
  });
  if (!fits) throw new Error(`LittleWhale needs Node ${wanted}, and this is ${version}`);
  if (!existsSync(join(root, "vendor", "deepseek", "node_modules"))) throw new Error(`LittleWhale is not set up: run npm run setup in ${root}`);
}

/** Does what the settings say. Resolves with the exit code. */
export async function launch(settings, { signal, say = console.log }) {
  const { command, noReplay, ...rest } = settings;
  const dry = settings.dry ? await startDryModel(settings) : null;
  let batch;
  try {
    batch = new Batch(dry ? { ...rest, lwie: dry.url, lwieRepo: null, lwieStart: null, lwieInfo: null, model: null } : rest, { signal, say });
    let good = true;
    if (command === "record") good = await batch.record();
    if (command === "record" && settings.probeOnly) return good ? 0 : 1;
    if (!signal.aborted && (command === "replay" || settings.replay)) good = (await batch.replay()) && good;
    batch.log(`${good ? "done" : "done, with problems"}: ${batch.folder}`);
    return signal.aborted ? 130 : good ? 0 : 1;
  } catch (failure) {
    batch?.log(signal.aborted ? "interrupted" : `stopped: ${failure.message}`);
    return signal.aborted ? 130 : 1;
  } finally {
    await batch?.lwie.stop();
    await dry?.close();
  }
}

async function main() {
  const settings = settingsOf(process.argv.slice(2));
  if (settings.command === "record") checkLittleWhale(settings.littlewhale);
  const stop = new AbortController();
  for (const name of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    process.on(name, () => {
      if (stop.signal.aborted) process.exit(130);
      console.log("Stopping: what was recorded is being kept. Again, and everything ends at once.");
      stop.abort();
    });
  }
  process.exit(await launch(settings, { signal: stop.signal }));
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((failure) => {
    console.error(failure.message);
    process.exit(1);
  });
}
