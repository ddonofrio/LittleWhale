// One running harness, as the client holds it (api.md, "Node"): it starts the runtime child (host/process.mjs),
// connects the bridge, waits for the health report, and then turns the client's calls into SDK prompts and bridge
// requests, and the runtime's notifications into events. Sends run one at a time, in order. Approvals and
// questions become `interaction` events that wait for `node.answer`; what the client did not declare it can
// answer is refused at once.
import { randomUUID } from "node:crypto";
import { EngineError } from "../errors.mjs";
import { answerOf } from "./answer.mjs";
import { createEventHub } from "./events.mjs";

/** Longest wait for the runtime's bridge connection and first healthy report after the handshake, in milliseconds. */
export const HEALTH_TIMEOUT_MS = 30_000;

/** The choices an approval interaction offers. "always" is answered as allowed once (README, "Limits"). */
export const APPROVAL_CHOICES = ["once", "always", "reject"];

/** What the SDK is told for each approval choice. */
const APPROVAL_OUTCOMES = { once: "allowed-once", always: "allowed-once", reject: "rejected" };

/** The text of an answer the node could not give because it closed or its runtime stopped. */
export const CLOSED_TEXT = "The node closed before the agent answered.";

/**
 * A new session id, in the form DeepSeek Harness's SDK uses.
 * @returns {string}
 */
export function newSessionId() {
  return `session-${randomUUID().replaceAll("-", "")}`;
}

/** Whether a session event is the durable receipt of the prompt with `messageId`. */
function isReceipt(event, messageId) {
  return event?.type === "agent/inbox/spliced" && Array.isArray(event.data?.inserted) && event.data.inserted.some((message) => message?.id === messageId);
}

/** An answer for a send that never ran. */
function emptyAnswer(session, fields) {
  return { text: "", error: false, stopped: false, interrupted: false, reason: "completed", session, usage: { input: 0, output: 0, cached: 0 }, ...fields };
}

/**
 * Wire a started runtime into a node. The caller has started the child and the bridge entry; this function
 * subscribes to both, completes the handshake, waits for health, and opens or resumes the lead's session.
 * @param {object} input
 * @param {string} input.id
 * @param {object} input.client  the SDK HarnessClient, constructed, not started
 * @param {{ token: string, connected: Promise<unknown>, request: Function, close: Function }} input.bridge
 * @param {(handlers: object) => void} input.setBridgeHandlers  installs the node's bridge handlers
 * @param {ReturnType<typeof createEventHub>} input.hub
 * @param {{ cwd: string, provider: string, model: string, reasoningEffort?: string }} input.route
 * @param {{ questions?: boolean, approvals?: boolean }} input.capabilities
 * @param {string[]} input.notes
 * @param {string} [input.session]  a session to resume
 * @param {string} [input.context]
 * @param {Record<string, string>} input.models  agent id → the model it runs
 * @param {() => Promise<void>} input.release  closes what the node holds outside the client: gateway access, bridge entry
 * @returns {Promise<object>}  the node
 */
export async function wireNode({ id, client, bridge, setBridgeHandlers, hub, route, capabilities, notes, session: resumed, context, models, release }) {
  let status = "idle";
  let closed = null;
  let session = resumed ?? newSessionId();
  /** The run of the send under way: the lead's notifications since its prompt, and its outcome. */
  let run = null;
  let chain = Promise.resolve();
  let epoch = 0;
  let firstSend = !resumed;
  const interactions = new Map();
  let interactionSerial = 0;
  /** Each agent's status, by session, from the bridge. */
  const statuses = new Map();
  const health = { last: null, waiters: new Set() };
  let opened = false;

  const setStatus = (next) => {
    if (closed && next !== "closed") return;
    const effective = next === "working" || next === "idle" ? (interactions.size ? "waiting" : next) : next;
    if (effective === status) return;
    status = effective;
    hub.emit("status", { status });
  };
  const baseStatus = () => (run ? "working" : "idle");

  // ---- runtime notifications (SDK) ----
  const feedRun = (notification) => {
    if (!run) return;
    run.pending.push(notification);
    drainRun();
  };
  const drainRun = () => {
    if (!run || run.messageId === null) return;
    while (run.pending.length) {
      const { method, params } = run.pending.shift();
      if (!run.received) {
        if (method === "session.event" && isReceipt(params.event, run.messageId)) run.received = true;
        else continue;
      }
      if (method === "session.event") run.events.push(params.event);
      else if (method === "session.status" && params.status === "idle") {
        finishRun(answerOf({ events: run.events, session, interrupted: run.interrupted }));
        return;
      }
    }
  };
  const finishRun = (answer) => {
    const finished = run;
    run = null;
    finished?.resolve(answer);
  };

  const subscription = client.subscribe();
  const pumping = (async () => {
    try {
      while (true) {
        const notification = await subscription.next();
        const { method, params } = notification;
        if (method === "session.event") {
          hub.emit("session", { session: params.sessionId, event: params.event });
          if (params.sessionId === session) feedRun(notification);
        } else if (method === "session.status") {
          if (params.sessionId === session) feedRun(notification);
        }
      }
    } catch (error) {
      if (!closed && opened) shutDown("runtime-exited", error);
    }
  })();

  // ---- bridge ----
  const onNotification = (method, params) => {
    if (method === "health") {
      health.last = params;
      for (const waiter of health.waiters) waiter(params);
    } else if (method === "stream") {
      hub.emit("stream", { session: params.session, turn: params.turn, step: params.step, kind: params.kind, text: params.text ?? "", tool: params.tool ?? null });
    } else if (method === "agent") {
      if (params.change === "disposed") statuses.delete(params.session);
      else statuses.set(params.session, params.status);
      if (params.change === "created" || params.change === "disposed") {
        hub.emit("agent", { session: params.session, parent: params.parent, name: params.name, agentId: params.agentId, change: params.change === "created" ? "started" : "finished" });
      }
    } else if (method === "notice") {
      hub.emit("notice", { level: params.level ?? "info", text: String(params.text ?? ""), feature: params.feature ?? null });
    } else if (method === "show") {
      hub.emit("show", { ...params, session: params.session ?? null, what: params.what });
    } else {
      hub.emit("feature", { feature: params.feature ?? null, name: method, data: params });
    }
  };
  setBridgeHandlers({
    onNotification,
    onClose: () => {
      if (!closed) hub.emit("notice", { level: "warn", text: "The runtime's bridge connection closed.", feature: null });
    },
  });

  // ---- interactions ----
  const openInteraction = (kind, fields, settle) => {
    const interactionId = `i${++interactionSerial}`;
    interactions.set(interactionId, { kind, settle });
    setStatus("waiting");
    hub.emit("interaction", { id: interactionId, kind, ...fields });
    return interactionId;
  };
  const closeInteraction = (interactionId, outcome) => {
    if (!interactions.delete(interactionId)) return false;
    hub.emit("interaction-closed", { id: interactionId, outcome });
    setStatus(baseStatus());
    return true;
  };

  if (capabilities.questions) {
    client.options.onUserQuestion = (request, { signal }) =>
      new Promise((resolve, reject) => {
        const interactionId = openInteraction("question", { session: request.sessionId, questions: request.questions }, (response) => {
          signal.removeEventListener("abort", onAbort);
          if (response === null || response.cancelled) {
            resolve({ cancelled: true });
            return "cancelled";
          }
          resolve({ answers: response.answers });
          return "answered";
        });
        const onAbort = () => {
          closeInteraction(interactionId, "cancelled");
          reject(signal.reason ?? new Error("The runtime cancelled the question."));
        };
        signal.addEventListener("abort", onAbort, { once: true });
      });
  }

  client.start();
  client.onRequest(async (method, params) => {
    if (method !== "approval/request") throw new Error(`This host does not answer "${method}".`);
    if (!capabilities.approvals || closed) return { outcome: "cancelled" };
    return new Promise((resolve) => {
      const interactionId = openInteraction("approval", { session: params.sessionId, tool: params.toolName, reason: params.reason ?? null, choices: APPROVAL_CHOICES }, (response) => {
        if (response === null) return resolve({ outcome: "cancelled" });
        resolve({ outcome: APPROVAL_OUTCOMES[response.choice] });
        return APPROVAL_OUTCOMES[response.choice] === "rejected" ? "rejected" : "allowed";
      });
      void interactionId;
    });
  });
  // ---- handshake, health, session ----
  const waitHealthy = () =>
    new Promise((resolve, reject) => {
      const check = (report) => {
        if (report.ok) return done(resolve, report);
        if (report.rows?.length) return done(reject, new EngineError("RUNTIME_UNHEALTHY", `The runtime did not load as compiled: ${report.rows.map((row) => `${row.id} (${row.error})`).join("; ")}.`, { rows: report.rows }));
      };
      const timer = setTimeout(() => {
        const pending = health.last?.pending ?? [];
        const rows = health.last ? pending.map((row) => ({ id: row, state: "pending", error: "It was still loading." })) : [{ id: "littlewhale-health", state: "missing", error: "The runtime sent no health report." }];
        done(reject, new EngineError("RUNTIME_UNHEALTHY", `The runtime did not report healthy within ${HEALTH_TIMEOUT_MS} ms: ${rows.map((row) => `${row.id} (${row.error})`).join("; ")}.`, { rows }));
      }, HEALTH_TIMEOUT_MS);
      const done = (settle, value) => {
        clearTimeout(timer);
        health.waiters.delete(check);
        settle(value);
      };
      health.waiters.add(check);
      if (health.last) check(health.last);
    });

  try {
    try {
      await client.initialize({ ...route, approvalRequests: Boolean(capabilities.approvals) });
    } catch (error) {
      throw new EngineError("RUNTIME_UNAVAILABLE", `The runtime did not start: ${error?.message ?? error}`, { cause: error });
    }
    let timer;
    const connected = await Promise.race([
      bridge.connected.then(() => true, () => false),
      new Promise((resolve) => (timer = setTimeout(() => resolve(false), HEALTH_TIMEOUT_MS))),
    ]);
    clearTimeout(timer);
    if (!connected) {
      const rows = [{ id: "littlewhale-bridge", state: "missing", error: "The runtime never connected to the bridge." }];
      throw new EngineError("RUNTIME_UNHEALTHY", "The runtime did not load as compiled: littlewhale-bridge (it never connected to the bridge).", { rows });
    }
    await waitHealthy();
    if (resumed) {
      try {
        await client.resumeSession(resumed);
      } catch (error) {
        throw new EngineError("SESSION_UNAVAILABLE", `The session ${resumed} cannot be continued: ${error?.message ?? error}`, { cause: error });
      }
    }
  } catch (error) {
    closed = "failed";
    subscription.close();
    await client.close().catch(() => {});
    await release();
    await pumping;
    throw error;
  }

  opened = true;

  // ---- the node ----
  async function shutDown(reason, error) {
    if (closed) return;
    closed = reason;
    for (const [interactionId, interaction] of interactions) {
      interaction.settle(null);
      interactions.delete(interactionId);
      hub.emit("interaction-closed", { id: interactionId, outcome: "cancelled" });
    }
    const text = reason === "runtime-exited" ? `The runtime stopped: ${error?.message ?? error}` : CLOSED_TEXT;
    finishRun(emptyAnswer(session, { text, error: true, reason: "error" }));
    epoch++;
    status = "closed";
    hub.emit("status", { status });
    subscription.close();
    await client.close().catch(() => {});
    await release();
    hub.emit("closed", { reason, ...(reason === "runtime-exited" ? { text } : {}) });
    hub.end();
  }

  const resolveTarget = (target) => (target === "lead" || target === undefined ? session : String(target));

  const runOne = async (message, queuedAt) => {
    if (closed) return emptyAnswer(session, { text: CLOSED_TEXT, error: true, reason: "error" });
    if (queuedAt !== epoch) return emptyAnswer(session, { interrupted: true, reason: "interrupted" });
    const blocks = [];
    if (firstSend && context) blocks.push({ type: "text", text: context });
    firstSend = false;
    if (message.text) blocks.push({ type: "text", text: message.text });
    for (const image of message.images ?? []) blocks.push({ type: "image", data: image.data, mimeType: image.mimeType, ...(image.name ? { name: image.name } : {}) });
    const answered = new Promise((resolve) => {
      run = { messageId: null, pending: [], received: false, events: [], interrupted: false, resolve };
    });
    setStatus("working");
    try {
      const messageId = await client.prompt(session, blocks);
      if (run) {
        run.messageId = messageId;
        drainRun();
      }
    } catch (error) {
      if (run) finishRun(emptyAnswer(session, { text: `The message was not delivered: ${error?.message ?? error}`, error: true, reason: "error" }));
    }
    const answer = await answered;
    setStatus("idle");
    return answer;
  };

  const node = {
    id,
    get session() {
      return session;
    },
    notes: [...notes],
    get status() {
      return status;
    },
    send(message = {}) {
      if (closed) return Promise.reject(new EngineError("NODE_CLOSED", `The node "${id}" is closed.`));
      const text = typeof message === "string" ? message : message.text;
      const images = Array.isArray(message.images) ? message.images : [];
      if ((typeof text !== "string" || !text.trim()) && !images.length) return Promise.reject(new EngineError("INVALID_REQUEST", "A message needs text or images."));
      const queuedAt = epoch;
      const result = chain.then(() => runOne({ text, images }, queuedAt));
      chain = result.catch(() => {});
      return result;
    },
    async steer(target, text) {
      if (closed) throw new EngineError("NODE_CLOSED", `The node "${id}" is closed.`);
      if (typeof text !== "string" || !text.trim()) throw new EngineError("INVALID_REQUEST", "A steered message needs text.");
      const target_ = resolveTarget(target);
      const working = statuses.get(target_) === "running" || (target_ === session && run !== null);
      if (!working) return false;
      try {
        await bridge.request("steer", { session: target_, text });
        return true;
      } catch (error) {
        if (error?.code === "UNKNOWN_SESSION") return false;
        throw error;
      }
    },
    async stop(target) {
      if (closed) throw new EngineError("NODE_CLOSED", `The node "${id}" is closed.`);
      const target_ = resolveTarget(target);
      try {
        await bridge.request("stop", { session: target_ });
        return true;
      } catch (error) {
        if (error?.code === "UNKNOWN_SESSION") return false;
        throw error;
      }
    },
    async interrupt() {
      if (closed) throw new EngineError("NODE_CLOSED", `The node "${id}" is closed.`);
      epoch++;
      if (run) run.interrupted = true;
      await bridge.request("interrupt", {});
    },
    answer(interactionId, response) {
      const interaction = interactions.get(interactionId);
      if (!interaction) throw new EngineError("INVALID_REQUEST", `No interaction "${interactionId}" is waiting for an answer.`);
      if (interaction.kind === "approval" && !APPROVAL_OUTCOMES[response?.choice]) {
        throw new EngineError("INVALID_REQUEST", `An approval is answered with a choice: ${APPROVAL_CHOICES.join(", ")}.`);
      }
      if (interaction.kind === "question" && !response?.cancelled && !Array.isArray(response?.answers)) {
        throw new EngineError("INVALID_REQUEST", "A question is answered with { answers: [{ id, selected }] }, or { cancelled: true }.");
      }
      const outcome = interaction.settle(response);
      closeInteraction(interactionId, outcome);
      return true;
    },
    async command(name, params = {}) {
      if (closed) throw new EngineError("NODE_CLOSED", `The node "${id}" is closed.`);
      return bridge.request("command", { name, params });
    },
    async agents() {
      if (closed) return [];
      const { agents } = await bridge.request("agents", {});
      return agents.map((agent) => ({ session: agent.session, parent: agent.parent, name: agent.name, agentId: agent.agentId, status: agent.status, model: models[agent.agentId] ?? null }));
    },
    events: () => hub.events(),
    on: (type, listener) => hub.on(type, listener),
    close: () => shutDown("closed"),
  };
  return node;
}
