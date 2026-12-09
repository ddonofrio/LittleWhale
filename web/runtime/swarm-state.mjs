// What LittleWhale's own swarm tools keep and show, with no DeepSeek Harness code: the swarm's episodic memory
// file, the text of an agent's context and dialogue, its plan, and the descriptions of the tools. The Cordis
// plugin in cordis/swarm-tools.mjs runs the tools on top of these. See web/README.md, "The runtime".
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

/** Changes the memory file keeps, so agents that were not stepping still hear of them. */
const KEPT_CHANGES = 200;
export const KEY_MAX = 128;

/** The swarm's episodic memory: `{version, entries: {key: value}, changes: [{version, key, value?, deleted?, by}]}`. */
export async function readMemory(file) {
  try {
    const value = JSON.parse(await readFile(file, "utf8"));
    return { version: value.version ?? 0, entries: value.entries ?? {}, changes: value.changes ?? [] };
  } catch {
    return { version: 0, entries: {}, changes: [] };
  }
}

/** Write a file whole, so a reader never sees half of it. */
export async function writeWhole(file, text) {
  await mkdir(dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(temporary, text);
  await rename(temporary, file);
}

/** Set (`value` a string) or delete (`value` null) one key; returns the new memory. Throws on a bad key. */
export async function changeMemory(file, key, value, by) {
  if (typeof key !== "string" || !key.trim()) throw new Error("The key is empty.");
  if (key.length > KEY_MAX) throw new Error(`The key is longer than ${KEY_MAX} characters.`);
  const memory = await readMemory(file);
  if (value === null && !Object.hasOwn(memory.entries, key)) throw new Error(`The key "${key}" does not exist.`);
  const version = memory.version + 1;
  const entries = { ...memory.entries };
  if (value === null) delete entries[key];
  else entries[key] = value;
  const change = value === null ? { version, key, deleted: true, by } : { version, key, value, by };
  const next = { version, entries, changes: [...memory.changes, change].slice(-KEPT_CHANGES) };
  await writeWhole(file, `${JSON.stringify(next, null, 2)}\n`);
  return next;
}

/** The memory as text: one `key: value` per key. */
export function memoryText(entries) {
  const keys = Object.keys(entries);
  if (!keys.length) return "The swarm's episodic memory is empty.";
  return keys.map((key) => `${key}: ${entries[key]}`).join("\n");
}

/**
 * The notice an agent gets of the memory at its first step (`seen` undefined) or of the changes after `seen` that
 * other agents made; null when there is nothing to tell.
 */
export function memoryNotice(memory, seen, self) {
  if (seen === undefined) {
    if (!Object.keys(memory.entries).length) return null;
    return `The swarm's episodic memory, as it is now:\n${memoryText(memory.entries)}`;
  }
  const changes = memory.changes.filter((change) => change.version > seen && change.by !== self);
  if (!changes.length) return null;
  const lines = changes.map((change) =>
    change.deleted ? `- ${change.by} removed "${change.key}"` : `- ${change.by} set "${change.key}" to: ${change.value}`,
  );
  return `The swarm's episodic memory changed:\n${lines.join("\n")}`;
}

/** The text of content blocks: text as is, the rest named. */
function blocksText(content, { reasoning = true } = {}) {
  return (content ?? [])
    .map((block) => {
      if (block.type === "text") return block.text;
      if (block.type === "reasoning") return reasoning ? `[thinking] ${block.text}` : "";
      if (block.type === "tool-call") return `[tool call ${block.name}] ${block.arguments}`;
      if (block.type === "image") return "[image]";
      if (block.type === "file") return "[file]";
      return "";
    })
    .filter(Boolean)
    .join("\n");
}

/** Whether a user-role message is something the agent's user (a person or another agent) said, not a harness notice. */
function isSaid(message) {
  const kind = message.source?.kind ?? "user";
  return message.source?.form !== "notice" && (kind === "user" || kind === "agent-message");
}

/** An agent's whole context as text: system prompt, messages, tool calls, and tool results. */
export function contextText(messages) {
  return messages
    .map((message) => {
      const body = blocksText(message.content);
      if (message.role === "tool") return `## Tool result${message.isError ? " (error)" : ""}\n${body}`;
      return `## ${message.role[0].toUpperCase()}${message.role.slice(1)}\n${body}`;
    })
    .filter((part) => !part.endsWith("\n"))
    .join("\n\n");
}

/** An agent's dialogue as text: what it and its user wrote, tool calls named, reasoning and system prompt left out. */
export function dialogueText(messages) {
  const lines = [];
  for (const message of messages) {
    if (message.role === "user" && isSaid(message)) {
      const text = blocksText(message.content);
      if (text) lines.push(`User: ${text}`);
    } else if (message.role === "assistant") {
      for (const block of message.content ?? []) {
        if (block.type === "text" && block.text.trim()) lines.push(`Agent: ${block.text}`);
        if (block.type === "tool-call") lines.push(`Agent called ${block.name}`);
      }
    }
  }
  return lines.join("\n\n") || "This agent has no dialogue yet.";
}

/** A rough token count for a text, four characters a token. */
export const roughTokens = (text) => Math.ceil(text.length / 4);

/** One agent's plan as text, or null when it has none. */
export function planText(name, todos) {
  if (!todos?.length) return null;
  const mark = { pending: "[ ]", in_progress: "[~]", completed: "[x]" };
  return `${name}:\n${todos.map((todo) => `${mark[todo.status] ?? "[ ]"} ${todo.content}`).join("\n")}`;
}

/** A tool's description from its prompt's text: the text before its "## Parameters" section. */
export function descriptionOf(promptText) {
  return (promptText ?? "").split(/\n## Parameters\b/)[0].trim();
}

/** The set_model description with the agent's models in place of the paragraph that says where they go. */
export function withModels(description, models, current) {
  const list = models.map((model) => `${model.id}: ${model.name} (${model.providerName})${model.id === current ? " [current]" : ""}`).join("\n");
  return replaceAppendix(description, `Your models:\n${list}`);
}

/** The set_reasoning_effort description with the levels of the current model. */
export function withEfforts(description, levels, current) {
  const list = levels.length ? levels.map((level) => `${level}${level === current ? " [current]" : ""}`).join("\n") : "Your current model reports no levels.";
  return replaceAppendix(description, `Levels of your current model:\n${list}`);
}

function replaceAppendix(description, text) {
  const paragraphs = description.split(/\n\n/);
  const at = paragraphs.findIndex((paragraph) => paragraph.startsWith("The harness appends"));
  if (at === -1) return `${description}\n\n${text}`;
  paragraphs[at] = text;
  return paragraphs.join("\n\n");
}

/** The parameters spec of DeepSeek Harness's `defineTool` from a tool library file's parameters. */
export function parametersOf(parameters) {
  return Object.fromEntries(
    (parameters ?? []).map((item) => [item.name, { type: item.type, ...(item.required ? { required: true } : {}), description: item.description }]),
  );
}
