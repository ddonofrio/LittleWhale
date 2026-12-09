// A Cordis plugin of LittleWhale's own, mounted in the preset of every agent of a harness's swarms. It runs the
// swarm tools DeepSeek Harness lacks, the ones the swarm lets the agent use and the agent has:
//   memory_read, memory_write, memory_delete   the swarm's episodic memory, a file every run of the swarm shares
//   read_plans                                 the plans (todo lists) of the agents of the subagent tree
//   set_model, set_reasoning_effort            the agent's own model and effort, among its own models
//   read_dialogue, read_context, read_compacted_context   another agent's conversation
//   write_context, write_compacted_context, reset_context  another agent's conversation, replaced
// For every agent, tools or not, it also tells the agent of the episodic memory (at its first step, then of each
// change another agent makes), puts a context another agent handed it in place of its conversation at its next
// step, and keeps its conversation and plan on disk when it stops, so the others can still read them.
// Agents are named as list_agents names them. See web/README.md, "The runtime".
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import {
  changeMemory, contextText, descriptionOf, dialogueText, memoryNotice, memoryText, parametersOf, planText, readMemory,
  roughTokens, withEfforts, withModels, writeWhole,
} from "../swarm-state.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-swarm-tools";

/** Services this plugin uses: tools to register on, the live agents, the subagent tree, and the model runtime. */
export const inject = ["tools", "agents", "subagents", "llm"];

const PACKAGES = new URL("../../../vendor/deepseek/packages/", import.meta.url);
const SOURCE = { kind: "littlewhale-swarm" };
/** Tokens kept free when a loaded context must fit the caller's window. */
const RESERVE = 8192;

const SUMMARY_INSTRUCTION = [
  "Condense the conversation above into a summary another agent can continue from. Keep these sections, in order,",
  "with terse bullets, and write (none) for an empty one: Request and intent; Work done and findings; Files and",
  "commands (exact paths, identifiers, values); Errors and fixes; What is left. Output only the summary.",
].join(" ");

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ tools: string[], specs: Record<string, {description: string, parameters: object[]}>, memoryFile: string,
 *   stateDir: string, models: {id: string, name: string, providerName: string, provider: string, model: string,
 *   effort: string | null}[] }} config
 */
export async function apply(ctx, config) {
  const { defineTool } = await import(new URL("core/tools/lib/index.js", PACKAGES).href);
  const { createUserMessage, BlockAssembler } = await import(new URL("llm/llm/lib/index.js", PACKAGES).href);

  const seen = new Map(); // agent id -> the memory version the agent last heard of
  const notice = (text) => createUserMessage({ content: [{ type: "text", text }], source: { ...SOURCE, form: "notice", summary: text.split("\n")[0].slice(0, 100) } });
  const nameOf = (agent) => {
    try {
      return ctx.subagents.namesOf(agent).self;
    } catch {
      return agent.id;
    }
  };
  const stateFile = (sessionId) => join(config.stateDir, "agents", `${sessionId}.json`);
  const pendingFile = (sessionId) => join(config.stateDir, "contexts", `${sessionId}.json`);
  const readJson = async (file) => {
    try {
      return JSON.parse(await readFile(file, "utf8"));
    } catch {
      return null;
    }
  };

  /** The agent a name stands for: `{id, live, name}`; throws when there is none. */
  async function find(caller, agentName, signal) {
    const id = await ctx.subagents.resolveName(caller, agentName, signal);
    const live = ctx.agents.get(id);
    if (!live && !(await readJson(stateFile(id)))) throw new Error(`There is no agent named "${agentName}". Call list_agents for the names.`);
    return { id, live, name: agentName };
  }

  /** An agent's messages, live or as it left them. */
  async function messagesOf(target) {
    if (target.live) return target.live.session.deriveMessages();
    return (await readJson(stateFile(target.id)))?.messages ?? [];
  }

  /** An agent's latest todo list, live or as it left it. */
  async function todosOf(target) {
    if (!target.live) return (await readJson(stateFile(target.id)))?.todos ?? null;
    const events = target.live.session.ownEvents();
    for (let index = events.length - 1; index >= 0; index -= 1) if (events[index].type === "todo/write") return events[index].data.todos;
    return null;
  }

  /** A summary of messages, written by the caller's current model. */
  async function summarize(caller, messages, signal) {
    const route = caller.model.current();
    if (!route) throw new Error("Your model is not known yet, so nothing can be summarized.");
    const assembler = new BlockAssembler();
    const request = {
      provider: route.provider,
      model: route.model,
      ...(route.reasoningEffort ? { reasoningEffort: route.reasoningEffort } : {}),
      messages: [createUserMessage({ content: [{ type: "text", text: `${contextText(messages)}\n\n---\n\n${SUMMARY_INSTRUCTION}` }], source: SOURCE })],
      sessionId: caller.session.id,
      purpose: "compaction",
      signal,
    };
    for await (const chunk of ctx.llm.stream(request)) assembler.push(chunk);
    if (assembler.finish?.kind === "error") throw new Error(`The summary failed: ${assembler.finish.message ?? "the model returned an error"}.`);
    const text = assembler.blocks().filter((block) => block.type === "text").map((block) => block.text).join("\n").trim();
    if (!text) throw new Error("The model wrote no summary.");
    return text;
  }

  /** The caller's context window, or null when its model does not say. */
  async function windowOf(caller) {
    const route = caller.model.current();
    if (!route) return null;
    try {
      return (await ctx.llm.resolveModelInfo(route.provider, route.model)).context?.contextWindow ?? null;
    } catch {
      return null;
    }
  }

  /** Hand `text` to the target as its conversation, from its next step; returns what the caller is told. */
  async function hand(caller, target, kind, text) {
    if (target.id === caller.id) throw new Error("You cannot hand your context to yourself.");
    await writeWhole(pendingFile(target.id), `${JSON.stringify({ kind, from: nameOf(caller), text })}\n`);
    if (target.live?.status === "running") return `${target.name} continues from your ${kind === "compacted" ? "compacted " : ""}context from its next step.`;
    return `${target.name} is not active. It will start from your ${kind === "compacted" ? "compacted " : ""}context when it is next launched.`;
  }

  const tools = {
    memory_read: async ({ key }) => {
      const memory = await readMemory(config.memoryFile);
      if (key === undefined || key === "") return memoryText(memory.entries);
      if (!Object.hasOwn(memory.entries, key)) throw new Error(`The key "${key}" does not exist.`);
      return memory.entries[key];
    },
    memory_write: async ({ key, value }, exec) => {
      const memory = await changeMemory(config.memoryFile, key, String(value), nameOf(exec.agent));
      seen.set(exec.agent.id, memory.version);
      return `Set "${key}".`;
    },
    memory_delete: async ({ key }, exec) => {
      const memory = await changeMemory(config.memoryFile, key, null, nameOf(exec.agent));
      seen.set(exec.agent.id, memory.version);
      return `Removed "${key}".`;
    },
    read_plans: async ({ agent: agentName }, exec) => {
      let targets;
      if (agentName) targets = [await find(exec.agent, agentName, exec.signal)];
      else {
        const root = ctx.subagents.rootOf(exec.agent);
        const entries = await ctx.subagents.listDescendants(root.id, exec.signal);
        targets = [
          { id: root.id, live: ctx.agents.get(root.id), name: "lead" },
          ...entries.filter((entry) => entry.kind !== "diagnostic").map((entry) => ({ id: entry.id, live: ctx.agents.get(entry.id), name: entry.path ?? entry.id })),
        ];
      }
      const plans = [];
      for (const target of targets) {
        const text = planText(target.name, await todosOf(target));
        if (text) plans.push(text);
      }
      if (plans.length) return plans.join("\n\n");
      return agentName ? `${agentName} has no plan.` : "No agent has a plan.";
    },
    set_model: async ({ model }, exec) => {
      const choice = config.models.find((item) => item.id === model);
      if (!choice) throw new Error(`"${model}" is not one of your models: ${config.models.map((item) => item.id).join(", ")}.`);
      exec.agent.model.select({ provider: choice.provider, model: choice.model, ...(choice.effort ? { reasoningEffort: choice.effort } : {}) });
      return `From your next step you run on ${choice.name} (${choice.providerName}).`;
    },
    set_reasoning_effort: async ({ effort }, exec) => {
      const route = exec.agent.model.current();
      if (!route) throw new Error("Your model is not known yet.");
      const info = await ctx.llm.resolveModelInfo(route.provider, route.model, exec.signal);
      const levels = (info.reasoning?.efforts ?? []).map((level) => level.id);
      if (!levels.includes(effort)) {
        throw new Error(levels.length ? `"${effort}" is not a level of your current model: ${levels.join(", ")}.` : "Your current model has no reasoning levels to choose from.");
      }
      exec.agent.model.select({ provider: route.provider, model: route.model, reasoningEffort: effort });
      return `From your next step your reasoning effort is ${effort}.`;
    },
    read_dialogue: async ({ agent: agentName }, exec) => dialogueText(await messagesOf(await find(exec.agent, agentName, exec.signal))),
    read_context: async ({ agent: agentName }, exec) => {
      const target = await find(exec.agent, agentName, exec.signal);
      const text = contextText(await messagesOf(target));
      const size = roughTokens(text);
      const window = await windowOf(exec.agent);
      if (window) {
        const used = roughTokens(contextText(exec.agent.session.deriveMessages()));
        if (size + RESERVE > window) {
          throw new Error(`${agentName}'s context is about ${size} tokens and your window is ${window}, so it does not fit even with your conversation compacted. Read its compacted context or its dialogue instead.`);
        }
        if (used + size + RESERVE > window) await compactOwn(exec);
      }
      return `${agentName}'s context:\n\n${text}`;
    },
    read_compacted_context: async ({ agent: agentName }, exec) => {
      const target = await find(exec.agent, agentName, exec.signal);
      const messages = await messagesOf(target);
      if (!messages.some((message) => message.role !== "system")) return `${agentName} has no conversation yet.`;
      return `${agentName}'s compacted context:\n\n${await summarize(exec.agent, messages, exec.signal)}`;
    },
    write_context: async ({ agent: agentName }, exec) => {
      const target = await find(exec.agent, agentName, exec.signal);
      const own = exec.agent.session.deriveMessages().filter((message) => message.role !== "system");
      return hand(exec.agent, target, "full", contextText(own));
    },
    write_compacted_context: async ({ agent: agentName }, exec) => {
      const target = await find(exec.agent, agentName, exec.signal);
      return hand(exec.agent, target, "compacted", await summarize(exec.agent, exec.agent.session.deriveMessages(), exec.signal));
    },
    reset_context: async ({ agent: agentName }, exec) => {
      const target = await find(exec.agent, agentName, exec.signal);
      if (target.id === exec.agent.id) throw new Error("You cannot reset your own context.");
      await writeWhole(pendingFile(target.id), `${JSON.stringify({ kind: "reset", from: nameOf(exec.agent) })}\n`);
      return target.live?.status === "running"
        ? `${agentName} restarts from its original context at its next step.`
        : `${agentName} is not active. It will start from its original context when it is next launched.`;
    },
  };

  /** Compact the caller's own conversation before a large read, when its compaction plugin is mounted. */
  async function compactOwn(exec) {
    // Each agent preset mounts its own compaction service, which this plugin does not require.
    const compaction = ctx.get("compaction");
    if (!compaction) throw new Error("The context does not fit in your window, and your conversation cannot be compacted here. Read the compacted context or the dialogue instead.");
    await compaction.compactIfNeeded(exec.agent, "pressure", exec.signal);
  }

  for (const id of config.tools) {
    const run = tools[id];
    const spec = config.specs[id];
    if (!run || !spec) continue;
    let description = descriptionOf(spec.description);
    if (id === "set_model") description = withModels(description, config.models, config.models[0]?.id);
    if (id === "set_reasoning_effort") description = withEfforts(description, await effortsOf(config.models[0]), config.models[0]?.effort);
    ctx.tools.register(
      defineTool({
        name: id,
        description,
        parameters: parametersOf(spec.parameters),
        output: {
          schema: { type: "object", additionalProperties: false, properties: { text: { type: "string", required: true } } },
          render: (_args, value) => [{ type: "text", text: value.text }],
        },
        async execute(args, exec) {
          if (!exec.agent) throw new Error(`${id} needs a calling agent.`);
          return { text: await run(args ?? {}, exec) };
        },
      }),
    );
  }

  async function effortsOf(model) {
    if (!model) return [];
    try {
      return ((await ctx.llm.resolveModelInfo(model.provider, model.model)).reasoning?.efforts ?? []).map((level) => level.id);
    } catch {
      return [];
    }
  }

  // Each step: hear of the episodic memory, and take a context another agent handed over.
  ctx.on("agent/pre-step", async (payload, next) => {
    const decision = await next();
    if (decision.kind !== "enter") return decision;
    const { agent } = payload;
    const added = [];
    let replaced = false;

    const pending = await readJson(pendingFile(agent.id));
    if (pending) {
      await rm(pendingFile(agent.id), { force: true });
      const text =
        pending.kind === "reset"
          ? null
          : `${pending.from} handed you its ${pending.kind === "compacted" ? "compacted " : ""}context in place of your conversation. Continue from it:\n\n${pending.text}`;
      replaced = replaceConversation(agent, text);
      if (!replaced && text) added.push(createUserMessage({ content: [{ type: "text", text }], source: SOURCE }));
    }

    if (config.notices) {
      const memory = await readMemory(config.memoryFile);
      const text = memoryNotice(memory, seen.get(agent.id), nameOf(agent));
      seen.set(agent.id, memory.version);
      if (text) added.push(notice(text));
    }
    if (!added.length && !replaced) return decision;
    return { ...decision, messages: [...added, ...decision.messages], ...(replaced ? { startsRequestSeries: true } : {}) };
  });

  /**
   * Put `text` in place of the agent's conversation after its system prompt; null leaves the conversation empty.
   * Returns false when the conversation is already empty, so the text has to come in as a message.
   */
  function replaceConversation(agent, text) {
    const { session } = agent;
    const nodes = session.surface.nodes;
    const first = nodes.length && session.eventAt(nodes[0])?.type === "system/message" ? 1 : 0;
    if (nodes.length <= first) return false;
    const message = createUserMessage({
      content: [{ type: "text", text: text ?? "Your conversation was reset. Continue from your instructions." }],
      source: { ...SOURCE, form: "context" },
    });
    session.append("user/message", message, {
      surfaceOp: { op: "replace", startSeq: nodes[first], endSeq: nodes.at(-1) },
      sourceEventSeqs: nodes.slice(first),
    });
    return true;
  }

  // An agent that stops leaves its conversation and plan for the others to read.
  ctx.on("agent/disposed", ({ agent }) => {
    seen.delete(agent.id);
    let todos = null;
    try {
      const events = agent.session.ownEvents();
      for (let index = events.length - 1; index >= 0; index -= 1) {
        if (events[index].type === "todo/write") {
          todos = events[index].data.todos;
          break;
        }
      }
      const state = { name: nameOf(agent), todos, messages: agent.session.deriveMessages() };
      writeWhole(stateFile(agent.id), JSON.stringify(state)).catch(() => {});
    } catch {
      // A session already detached has nothing more to keep.
    }
  });
}
