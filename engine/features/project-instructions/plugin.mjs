// The project-instructions feature's Cordis plugin, mounted in each agent's preset. It reads the instruction files
// of the environment folder (and the harness's global instructions) and tells the agent in its preset's wording:
// as DeepSeek Harness does, a `<system-reminder>` message before the first step and a message of changes when a
// file is added, changed, or removed; as Kilo Code, Unsloth Studio, and LittleWhale do, a system-prompt section
// that DeepSeek Harness updates when its text changes. Instruction files in subfolders come with the result of a
// read of a file there (`attach-to-read`) or in a message before the next request (`next-request`). What a session
// was told is read back from its log, so a resumed session carries on. The rules and texts are rules.mjs.
import { realpathSync } from "node:fs";
import { importDsh } from "../../runtime/dsh.mjs";
import { withNotice } from "../nudges/notices.mjs";
import { registerSection } from "../system-prompt-assembly/sections.mjs";
import {
  digestOf,
  displayPath,
  dshBaseline,
  dshChanges,
  foldersBelowRoot,
  GLOBAL_DISPLAY,
  kiloEntry,
  kiloReadReminder,
  littlewhaleNested,
  littlewhaleSection,
  pickInFolder,
  readInstruction,
  touchedPath,
  unslothBlock,
  withinBudget,
} from "./rules.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-project-instructions";

/** DeepSeek Harness's prompt registry and tool pipeline. */
export const inject = ["systemPrompt", "tools"];

/** The source kind of this feature's messages in a session log; `state` holds what the session was told. */
export const SOURCE_KIND = "littlewhale-instructions";

/** Tools whose path names a file the agent works on: where next-request looks for nested instructions. */
const TOUCHING = new Set(["read", "write", "edit"]);

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx  the agent preset's context
 * @param {{ style: string, names: string[], chain: string, maxBytes: number | null, nested: string, global: string, folder: string, placement: string }} config
 */
export async function apply(ctx, config) {
  const folder = realFolder(config.folder);
  /** The files every request starts from: the global instructions, then the environment folder's. */
  const baseFiles = () => [
    ...(config.global.trim() ? [{ path: GLOBAL_DISPLAY, display: GLOBAL_DISPLAY, content: config.global }] : []),
    ...pickInFolder({ dir: folder, folder, names: config.names, chain: config.chain }).map((file) => ({ ...file, display: displayPath(file.path, folder) })),
  ];
  /** The nested files of the folders between a touched file and the root. */
  const nestedFor = (path) =>
    foldersBelowRoot(path, folder).flatMap((dir) => pickInFolder({ dir, folder, names: config.names, chain: config.chain })).map((file) => ({ ...file, display: displayPath(file.path, folder) }));
  /** The content of a told file now: the global text, or the file's, or null when it is gone. */
  const contentNow = (display) => (display === GLOBAL_DISPLAY ? (config.global.trim() ? config.global : null) : readInstruction(`${folder}/${display}`, folder));

  if (config.style !== "deepseek") {
    registerSection(ctx, "instructions", () => sectionText(config, baseFiles()));
  }
  if (config.style !== "deepseek" && config.nested === "off") return;

  const { createUserMessage } = await importDsh("llm/llm/lib/index.js");
  /** Per session id: nested files found by tool calls, not yet told, and files attached to read results. */
  const sessions = new Map();
  const stateOf = (id) => {
    let state = sessions.get(id);
    if (!state) sessions.set(id, (state = { pending: new Map(), attached: new Set() }));
    return state;
  };

  ctx.on("tools/post-execute", async (exec, result, next) => {
    const decision = await next();
    if (!exec.agent || result?.isError || !TOUCHING.has(exec.name)) return decision;
    const path = touchedPath(exec.arguments, folder);
    if (!path) return decision;
    const state = stateOf(String(exec.agent.session.id));
    const told = toldState(exec.agent);
    const base = new Set(baseFiles().map((file) => file.display));
    const fresh = nestedFor(path).filter((file) => !base.has(file.display) && !(file.display in told) && !state.attached.has(file.display));
    if (!fresh.length) return decision;
    if (config.nested === "next-request") {
      for (const file of fresh) state.pending.set(file.display, file);
      return decision;
    }
    if (exec.name !== "read") return decision;
    for (const file of fresh) state.attached.add(file.display);
    const text = config.style === "littlewhale" ? `\n\n${littlewhaleNested(fresh)}` : kiloReadReminder(fresh);
    return withNotice({ decision, result, text, placement: config.placement, message: (notice) => createUserMessage({ content: [{ type: "text", text: notice }], source: { kind: SOURCE_KIND, state: told } }) });
  });

  ctx.on("agent/pre-step", async (payload, next) => {
    const decision = await next();
    if (decision.kind === "reject" || payload.signal?.aborted) return decision;
    const agent = payload.agent;
    const state = stateOf(String(agent.session.id));
    const told = toldState(agent, decision.messages);
    const pending = [...state.pending.values()];
    state.pending.clear();
    let text = "";
    let after = told;
    if (config.style === "deepseek") {
      const base = baseFiles();
      // A session with nothing told gets the baseline; with no files at the root, nested ones come as a batch.
      ({ text, after } = deepseekUpdate({ told, base, pending, contentNow, maxBytes: config.maxBytes, first: base.length > 0 && !hasTold(agent, decision.messages) }));
    } else if (pending.length) {
      const fresh = pending.filter((file) => !(file.display in told));
      if (fresh.length) {
        text = config.style === "littlewhale" ? littlewhaleNested(fresh) : `<system-reminder>\n${fresh.map((file) => kiloEntry(file.path, file.content)).join("\n\n")}\n</system-reminder>`;
        after = { ...told, ...Object.fromEntries(fresh.map((file) => [file.display, digestOf(file.content)])) };
      }
    }
    if (!text) return decision;
    const message = createUserMessage({ content: [{ type: "text", text }], source: { kind: SOURCE_KIND, state: after } });
    return { ...decision, messages: [...decision.messages, message] };
  });
  ctx.on("agent/disposed", ({ agent }) => sessions.delete(String(agent?.session?.id)));
}

/** The environment folder's real path, which instruction files' real paths are checked against. */
function realFolder(folder) {
  try {
    return realpathSync(folder);
  } catch {
    return folder;
  }
}

/**
 * The system-prompt section of the instructions, in the style's wording within the budget.
 * @param {{ style: string, maxBytes: number | null }} config
 * @param {{ path: string, display: string, content: string }[]} files
 * @returns {string}  empty without files, which leaves the section out
 */
export function sectionText(config, files) {
  if (!files.length) return "";
  if (config.style === "unsloth") return unslothBlock(files, config.maxBytes);
  const budget = withinBudget(files, config.maxBytes);
  if (config.style === "kilo") {
    const byDisplay = new Map(files.map((file) => [file.display, file.path]));
    return budget.files.map((file) => kiloEntry(byDisplay.get(file.display), file.content)).join("\n\n");
  }
  return littlewhaleSection(budget.files, budget.omitted);
}

/**
 * The message DeepSeek Harness's style sends before a step, and what the session has been told after it: the
 * baseline before the first, then a batch of the files added (the folder's new ones and nested ones found by tool
 * calls), changed, or removed since.
 * @param {{ told: Record<string, string>, base: { display: string, content: string }[], pending: { display: string, content: string }[],
 *   contentNow: (display: string) => string | null, maxBytes: number | null, first: boolean }} input
 * @returns {{ text: string, after: Record<string, string> }}
 */
export function deepseekUpdate({ told, base, pending, contentNow, maxBytes, first }) {
  if (first) {
    return { text: dshBaseline(base, maxBytes), after: Object.fromEntries(base.map((file) => [file.display, digestOf(file.content)])) };
  }
  const changes = [];
  const after = { ...told };
  for (const [display, digest] of Object.entries(told)) {
    const content = contentNow(display);
    if (content === null) {
      changes.push({ action: "remove", display });
      delete after[display];
    } else if (digestOf(content) !== digest) {
      changes.push({ action: "replace", display, content });
      after[display] = digestOf(content);
    }
  }
  for (const file of [...base, ...pending]) {
    if (file.display in after) continue;
    changes.push({ action: "set", display: file.display, content: file.content });
    after[file.display] = digestOf(file.content);
  }
  return { text: dshChanges(changes), after };
}

/**
 * Every message of this feature in a session's log, oldest first, and those a step is about to enter.
 * @param {object} agent
 * @param {ReadonlyArray<{ source?: { kind?: string } }>} [entering]
 * @returns {{ state?: Record<string, string> }[]}
 */
function toldSources(agent, entering = []) {
  const sources = [];
  const session = agent.session;
  for (const seq of session.surface?.nodes ?? []) {
    const event = session.eventAt(seq);
    if (event?.type === "user/message" && event.data?.source?.kind === SOURCE_KIND) sources.push(event.data.source);
  }
  for (const message of entering) if (message.source?.kind === SOURCE_KIND) sources.push(message.source);
  return sources;
}

/** Whether the session has been told anything yet. */
function hasTold(agent, entering) {
  return toldSources(agent, entering).length > 0;
}

/** What the session has been told: each file's display path and the digest of the content it was told. */
function toldState(agent, entering) {
  return toldSources(agent, entering).at(-1)?.state ?? {};
}
