// Which agent of Mini Coder's team made each request of a recorded run. LittleWhale's labels do not reach the proxy, so
// it is told by the system prompt, and written into the run's index, where the analysis reads it.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { jsonLines, readJson, requestFolder, writeWhole } from "../recorder/run-folder.mjs";

const NAMES = { Coder: "lead", Builder: "builder", Checker: "checker", Scout: "scout" };

/** `lead`, `builder`, `checker`, `scout`, `planner`, or `other`, as a summary of a conversation is. */
export function agentOf({ messages }) {
  const system = messages?.[0]?.role === "system" ? String(messages[0].content) : "";
  if (/^You are the planner of one agent\b/.test(system)) return "planner";
  return NAMES[/^You are Mini (Coder|Builder|Checker|Scout)\b/m.exec(system)?.[1]] ?? "other";
}

/** Adds `agent` to every line of a closed run's `requests.jsonl`. Returns the lines. */
export function nameAgents(folder) {
  const index = join(folder, "requests.jsonl");
  if (!existsSync(index)) return [];
  const lines = readFileSync(index, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
  const named = lines.map(({ n, ...line }) => ({ n, agent: agentOf(readJson(join(requestFolder(folder, n), "request.json"))), ...line }));
  writeWhole(index, jsonLines(named));
  return named;
}
