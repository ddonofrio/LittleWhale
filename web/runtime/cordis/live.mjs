// A Cordis plugin of LittleWhale's own: the live side of a harness node, through files in its folder (`folder`).
//   - What each agent's model is writing now, as it streams (`agent/assistant-stream`), goes to `live.json`:
//     per session, its thinking, its text, and the tool calls it is writing, until the answer is committed to the
//     session log, which the trace then holds. The file is rewritten at most every `LIVE_MS` milliseconds.
//   - Commands the LittleWhale server leaves in `inbox/` reach any agent of the node, its subagents included:
//     `{sessionId, action: "message", text}` steers it with a message it reads at its next step, and
//     `{sessionId, action: "stop"}` cancels what it is doing. Each command file is removed once read.
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

/** Cordis plugin name. */
export const name = "littlewhale-live";

/** The live agents this plugin finds by session. */
export const inject = ["agents"];

const PACKAGES = new URL("../../../vendor/deepseek/packages/", import.meta.url);
const SOURCE = { kind: "littlewhale-user" };
const LIVE_MS = 250;
const INBOX_MS = 400;
/** Characters of each part of a stream kept, from its end. */
const KEEP = 6000;

const tail = (text) => (text.length > KEEP ? `…${text.slice(-KEEP)}` : text);

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ folder: string }} config
 */
export async function apply(ctx, config) {
  const { createUserMessage } = await import(new URL("llm/llm/lib/index.js", PACKAGES).href);
  const file = join(config.folder, "live.json");
  const inbox = join(config.folder, "inbox");
  await mkdir(inbox, { recursive: true });
  const streams = new Map(); // sessionId -> what its model is writing now
  let dirty = false;
  let writing = false;

  const flush = async () => {
    if (!dirty || writing) return;
    dirty = false;
    writing = true;
    const sessions = Object.fromEntries([...streams].map(([id, stream]) => [id, { ...stream, reasoning: tail(stream.reasoning), text: tail(stream.text), tools: stream.tools.map((tool) => ({ name: tool.name, arguments: tail(tool.arguments) })) }]));
    const temporary = `${file}.${process.pid}.tmp`;
    try {
      await writeFile(temporary, JSON.stringify({ at: Date.now(), sessions }));
      await rename(temporary, file);
    } catch {
      // The next change writes it again; the trace keeps everything that was committed.
    } finally {
      writing = false;
    }
  };

  ctx.on("agent/assistant-stream", ({ agent, frame }) => {
    const id = String(agent.session.id);
    if (frame.type === "start") {
      streams.set(id, { turn: frame.turn, step: frame.step, startedAt: Date.now(), updatedAt: Date.now(), reasoning: "", text: "", tools: [], done: false });
    } else if (frame.type === "end") {
      const stream = streams.get(id);
      if (stream) Object.assign(stream, { done: true, updatedAt: Date.now() });
    } else {
      const stream = streams.get(id);
      if (!stream) return;
      const chunk = frame.chunk;
      if (chunk.type === "reasoning-delta") stream.reasoning += chunk.text;
      else if (chunk.type === "text-delta") stream.text += chunk.text;
      else if (chunk.type === "tool-call-delta") {
        let tool = stream.tools.find((item) => item.id === chunk.id);
        if (!tool) stream.tools.push((tool = { id: chunk.id, name: chunk.name ?? "", arguments: "" }));
        if (chunk.name) tool.name = chunk.name;
        tool.arguments += chunk.argumentsDelta ?? "";
      } else return;
      stream.updatedAt = Date.now();
    }
    dirty = true;
  });
  ctx.on("agent/disposed", ({ agent }) => {
    if (streams.delete(String(agent.session.id))) dirty = true;
  });

  /** Run the commands waiting in the inbox, oldest first. */
  const readInbox = async () => {
    const names = (await readdir(inbox).catch(() => [])).filter((item) => item.endsWith(".json")).sort();
    for (const item of names) {
      const path = join(inbox, item);
      const command = await readFile(path, "utf8").then(JSON.parse, () => null);
      await rm(path, { force: true });
      const agent = command && ctx.agents.get(command.sessionId);
      if (!agent) continue;
      if (command.action === "message" && typeof command.text === "string" && command.text.trim()) {
        agent.steer(createUserMessage({ content: [{ type: "text", text: command.text }], source: { ...SOURCE, summary: command.text.split("\n")[0].slice(0, 100) } }));
      } else if (command.action === "stop") {
        agent.cancel({ kind: "user" });
      }
    }
  };

  ctx.effect(() => {
    let reading = false;
    const live = setInterval(flush, LIVE_MS);
    const commands = setInterval(() => {
      if (reading) return;
      reading = true;
      readInbox().finally(() => {
        reading = false;
      });
    }, INBOX_MS);
    return () => {
      clearInterval(live);
      clearInterval(commands);
    };
  });
}
