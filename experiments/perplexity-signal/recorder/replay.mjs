// Replay: sends the requests of a recorded run again, one at a time, asking for the values of the tokens the model
// read, and stores each reply beside the original.

import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { promptLines, readChecks } from "./parse.mjs";
import { replayBody } from "./request.mjs";
import { ReplyFile, jsonLines, readJson, requestFolder, writeJson, writeWhole } from "./run-folder.mjs";
import { parsed } from "./sse.mjs";
import { baseOf, send } from "./upstream.mjs";

/** The numbers of the recorded requests; with `lastOnly`, of those that no later request extends. */
function numbers(folder, lastOnly) {
  const all = readdirSync(join(folder, "requests")).map(Number).filter(Number.isInteger).sort((a, b) => a - b);
  if (!lastOnly) return all;
  const index = readFileSync(join(folder, "requests.jsonl"), "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
  const extended = new Set(index.map((entry) => entry.extends));
  return all.filter((n) => !extended.has(n));
}

/** Whether the replay in this folder was answered. */
function answered(replay) {
  const path = join(replay, "meta.json");
  if (!existsSync(path)) return false;
  const { status, error } = readJson(path);
  return status === 200 && error === null;
}

/** Replays one request. Returns what is wrong with the result, or null. */
async function replayOne(folder, upstream, signal) {
  const original = readJson(join(folder, "meta.json"));
  const recorded = parsed(readFileSync(join(folder, "request.json"), "utf8"));
  if (!recorded || typeof recorded !== "object") return "the recorded request is not JSON";
  const replay = join(folder, "replay");
  rmSync(replay, { recursive: true, force: true });
  rmSync(join(folder, "prompt.jsonl"), { force: true });
  mkdirSync(replay);
  const body = Buffer.from(JSON.stringify(replayBody(recorded)));
  writeFileSync(join(replay, "request.json"), body);
  const meta = { started_at: new Date().toISOString(), ended_at: null, status: null, error: null, usage: null };
  const file = new ReplyFile(replay);
  try {
    const sent = send(upstream + original.path, { method: "POST", headers: { "content-type": "application/json" }, body });
    signal?.addEventListener("abort", () => sent.request.destroy(new Error("The replay was stopped")), { once: true });
    const reply = await sent.response;
    meta.status = reply.statusCode;
    file.open(reply.headers);
    for await (const chunk of reply) file.write(chunk);
  } catch (failure) {
    meta.error = `${failure.code ?? failure.name}: ${failure.message}`;
  }
  meta.ended_at = new Date().toISOString();
  const said = file.read();
  meta.error ??= said?.error ?? null;
  meta.usage = said?.usage ?? null;
  writeJson(join(replay, "meta.json"), meta);
  if (meta.status !== 200 || meta.error) return meta.error ?? `status ${meta.status}`;
  if (said.prompt) writeWhole(join(folder, "prompt.jsonl"), jsonLines(promptLines(said)));
  const checks = readChecks(said, original.usage);
  writeJson(join(folder, "meta.json"), { ...original, checks: { ...original.checks, ...checks } });
  const failed = Object.entries(checks).filter(([, { ok }]) => ok === false).map(([name, check]) => `${name} ${JSON.stringify(check)}`);
  return failed.length ? failed.join("; ") : null;
}

/**
 * Replays a run folder. A request whose replay was answered is skipped, so a replay that was cut short goes on where it
 * stopped; delete its `replay/` folder to send it again. `signal` stops it, the request in progress included.
 * @param {{folder: string, upstream: string, lastOnly?: boolean, signal?: AbortSignal, log?: (line: string) => void}} options
 * @returns {Promise<{sent: number, skipped: number, failed: {n: number, why: string}[]}>}
 */
export async function replayRun({ folder, upstream, lastOnly = false, signal, log = () => {} }) {
  const base = baseOf(upstream);
  const result = { sent: 0, skipped: 0, failed: [] };
  for (const n of numbers(folder, lastOnly)) {
    if (signal?.aborted) break;
    const own = requestFolder(folder, n);
    if (answered(join(own, "replay"))) {
      result.skipped += 1;
      continue;
    }
    const why = await replayOne(own, base, signal);
    result.sent += 1;
    if (why) result.failed.push({ n, why });
    log(`request ${n}: ${why ?? "ok"}`);
  }
  return result;
}

async function main() {
  const { values } = parseArgs({ options: { folder: { type: "string" }, upstream: { type: "string" }, "last-only": { type: "boolean", default: false } } });
  if (!values.folder || !values.upstream) throw new Error("Give --folder and --upstream");
  const { sent, skipped, failed } = await replayRun({ folder: values.folder, upstream: values.upstream, lastOnly: values["last-only"], log: console.log });
  console.log(`${sent} sent, ${skipped} skipped, ${failed.length} with a problem`);
  process.exitCode = failed.length ? 1 : 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((failure) => {
    console.error(`${failure.message}\nnode replay.mjs --folder <run folder> --upstream <URL> [--last-only]`);
    process.exit(1);
  });
}
