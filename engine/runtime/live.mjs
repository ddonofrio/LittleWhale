// The live side of a node, over the bridge: what each agent's model is writing as it streams (`stream`), each
// agent's arrival, status, and departure (`agent`), and the host's live requests: steer an agent with a message,
// stop one, interrupt them all, list them. Ported from web/runtime/cordis/live.mjs, which did the same through
// files in the node's folder.
import { importDsh } from "./dsh.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-live";

/** The bridge, and the live agents found by session. */
export const inject = ["littlewhale", "agents"];

/** Shortest time between two `stream` messages of one session, in milliseconds: deltas between are joined. */
export const STREAM_MS = 50;

/**
 * How long a stop that arrives before its turn is held for the turn that takes the message up, in milliseconds.
 * Unsloth Studio stashes an early cancel "briefly" (g4-agents.md, interrupt-cancel-resume); five seconds is ample
 * for a prompt already on its way.
 */
export const EARLY_STOP_MS = 5000;

/**
 * Wake an idle agent on its own queue: take every pending message out and put it back in order, the last one waking
 * the agent, so that its next turn takes them all up as they were queued.
 * @param {object} agent  a DeepSeek Harness agent
 */
export function wakeQueue(agent) {
  const steps = agent.inbox.splice("next-step", 0, agent.inbox.nextStep.length, []);
  const turns = agent.inbox.splice("next-turn", 0, agent.inbox.nextTurn.length, []);
  const all = [...steps.map((message) => ["next-step", message]), ...turns.map((message) => ["next-turn", message])];
  all.forEach(([list, message], index) => agent.send(message, list, index === all.length - 1));
}

/** The source of a message the host steers in. */
const SOURCE = { kind: "littlewhale-user" };

/**
 * A joiner of stream deltas: consecutive deltas of one kind (and one tool call) become one piece.
 * @returns {{ add: (piece: { kind: string, text: string, tool?: object }) => void, take: () => object[] }}
 */
export function createDeltaJoiner() {
  let pieces = [];
  return {
    add(piece) {
      const last = pieces.at(-1);
      if (last && last.kind === piece.kind && (piece.kind !== "tool" || last.tool?.id === piece.tool?.id)) {
        last.text += piece.text;
        if (piece.tool?.name) last.tool.name = piece.tool.name;
      } else {
        pieces.push({ kind: piece.kind, text: piece.text, ...(piece.tool ? { tool: { ...piece.tool } } : {}) });
      }
    },
    take() {
      const taken = pieces;
      pieces = [];
      return taken;
    },
  };
}

/**
 * The delta a stream chunk carries, or null for a chunk that writes nothing.
 * @param {{ type: string, text?: string, id?: string, name?: string, argumentsDelta?: string }} chunk
 * @returns {{ kind: "text" | "reasoning" | "tool", text: string, tool?: { id: string, name: string } } | null}
 */
export function deltaOf(chunk) {
  if (chunk?.type === "text-delta") return { kind: "text", text: chunk.text ?? "" };
  if (chunk?.type === "reasoning-delta") return { kind: "reasoning", text: chunk.text ?? "" };
  if (chunk?.type === "tool-call-delta") return { kind: "tool", text: chunk.argumentsDelta ?? "", tool: { id: String(chunk.id), name: chunk.name ?? "" } };
  return null;
}

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ presets: Record<string, { agentId: string, name: string }> }} config
 */
export async function apply(ctx, config) {
  const { createUserMessage } = await importDsh("llm/llm/lib/index.js");
  const bridge = ctx.littlewhale;
  /** Per session: where its stream is, the deltas waiting, and the timer that sends them. */
  const streams = new Map();

  const send = (session) => {
    const stream = streams.get(session);
    if (!stream) return;
    stream.timer = null;
    stream.sentAt = Date.now();
    for (const piece of stream.joiner.take()) bridge.notify("stream", { session, turn: stream.turn, step: stream.step, ...piece });
  };
  const schedule = (session) => {
    const stream = streams.get(session);
    if (stream.timer) return;
    const wait = Math.max(0, STREAM_MS - (Date.now() - stream.sentAt));
    stream.timer = setTimeout(() => send(session), wait);
  };

  ctx.on("agent/assistant-stream", ({ agent, frame }) => {
    const session = String(agent.session.id);
    if (frame.type === "start") {
      const known = streams.get(session);
      if (known?.timer) clearTimeout(known.timer);
      if (known) send(session);
      streams.set(session, { turn: frame.turn, step: frame.step, joiner: createDeltaJoiner(), timer: null, sentAt: 0 });
      bridge.notify("stream", { session, turn: frame.turn, step: frame.step, kind: "start", text: "" });
      return;
    }
    const stream = streams.get(session);
    if (!stream) return;
    if (frame.type === "end") {
      if (stream.timer) clearTimeout(stream.timer);
      send(session);
      bridge.notify("stream", { session, turn: stream.turn, step: stream.step, kind: "end", text: "" });
      return;
    }
    const delta = deltaOf(frame.chunk);
    if (!delta || (!delta.text && delta.kind !== "tool")) return;
    stream.joiner.add(delta);
    schedule(session);
  });

  /** Who an agent is, as the host names it. */
  const describe = (agent, change, status = agent.status) => {
    const header = agent.session.header ?? {};
    const preset = ctx.get("agentPresets")?.presetForSession?.(agent.session) ?? header.agentPreset;
    const known = preset ? config.presets?.[preset] : undefined;
    return {
      session: String(agent.session.id),
      parent: header.parentSession ? String(header.parentSession) : null,
      name: known?.name ?? null,
      agentId: known?.agentId ?? null,
      change,
      status,
    };
  };
  ctx.on("agent/created", ({ agent }) => {
    bridge.notify("agent", describe(agent, "created"));
  });
  ctx.on("agent/status", ({ agent, status }) => {
    bridge.notify("agent", describe(agent, "status", status));
  });
  ctx.on("agent/disposed", ({ agent }) => {
    const session = String(agent.session.id);
    const stream = streams.get(session);
    if (stream?.timer) clearTimeout(stream.timer);
    streams.delete(session);
    bridge.notify("agent", describe(agent, "disposed", "idle"));
  });

  /** Stops that came before their turn: session → when the hold lapses. */
  const held = new Map();
  ctx.on("agent/pre-step", (payload, next) => {
    const session = String(payload.agent.session.id);
    const until = held.get(session);
    if (until !== undefined) {
      held.delete(session);
      // The turn ends as stopped before it calls the model.
      if (Date.now() <= until) payload.agent.cancel({ kind: "user" }, { keepInbox: true });
    }
    return next();
  });

  // A prompt the host sends while the agent runs is a followup the running driver should take up, but DeepSeek
  // Harness's driver stops without looking at its queue when a turn ends before its first step (a turn whose
  // waking message was taken out, such as a job notice turn-lifecycle holds) or when a step is refused. A prompt
  // left behind so would never be answered: once the agent is idle with such a prompt still pending, it is woken.
  /** Session → ids of the host's prompts that came while the agent ran. */
  const arrivedRunning = new Map();
  ctx.on("agent/inbox/inserted", ({ agent, message }) => {
    if (message?.source?.kind !== "user" || agent.status !== "running") return;
    const session = String(agent.session.id);
    if (!arrivedRunning.has(session)) arrivedRunning.set(session, new Set());
    arrivedRunning.get(session).add(String(message.id));
  });
  ctx.on("agent/status", ({ agent, status }) => {
    if (status !== "idle") return;
    const session = String(agent.session.id);
    const ids = arrivedRunning.get(session);
    if (!ids) return;
    arrivedRunning.delete(session);
    setImmediate(() => {
      if (agent.status !== "idle") return;
      const pending = [...agent.inbox.nextStep, ...agent.inbox.nextTurn];
      if (!pending.some((message) => ids.has(String(message.id)))) return;
      wakeQueue(agent);
    });
  });

  const agentOf = (session) => {
    const agent = ctx.agents.get(session);
    if (!agent) throw Object.assign(new Error(`No agent of this node runs the session ${session}.`), { code: "UNKNOWN_SESSION" });
    return agent;
  };
  const offs = [
    bridge.handle("steer", ({ session, text }) => {
      if (typeof text !== "string" || !text.trim()) throw Object.assign(new Error("A steered message needs text."), { code: "INVALID_REQUEST" });
      agentOf(session).steer(createUserMessage({ content: [{ type: "text", text }], source: { ...SOURCE, summary: text.split("\n")[0].slice(0, 100) } }));
      return { steered: true };
    }),
    bridge.handle("stop", ({ session, early }) => {
      // A stop sent before the runtime received the lead's message is held for the turn that takes it up.
      if (early && ctx.agents.get(session)?.status !== "running") {
        held.set(String(session), Date.now() + EARLY_STOP_MS);
        return { stopped: true };
      }
      // The agent's queued messages stay unless the turn-lifecycle feature's policy drops them.
      const keepInbox = ctx.get("littlewhaleCancelPolicy")?.keepQueue() ?? true;
      agentOf(session).cancel({ kind: "user" }, { keepInbox });
      return { stopped: true };
    }),
    bridge.handle("interrupt", () => {
      const agents = ctx.agents.list();
      for (const agent of agents) agent.cancel({ kind: "user" });
      return { interrupted: agents.length };
    }),
    bridge.handle("agents", () => ({ agents: ctx.agents.list().map((agent) => describe(agent, "listed")) })),
  ];
  ctx.effect(() => () => {
    for (const off of offs) off();
    for (const stream of streams.values()) if (stream.timer) clearTimeout(stream.timer);
    streams.clear();
    held.clear();
    arrivedRunning.clear();
  }, "littlewhale-live.handlers");
}
