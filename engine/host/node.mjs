// One running harness, as the client holds it (api.md, "Node"): it starts the runtime child (host/process.mjs),
// connects the bridge, waits for the health report, and then turns the client's calls into SDK prompts and bridge
// requests, and the runtime's notifications into events. Each send reaches the runtime at once, in order, and is
// answered by the lead's turn that takes it up (host/sends.mjs). Approvals and questions become `interaction`
// events that wait for `node.answer`, as do calls to the tools the client runs (the client-tools feature's); what
// the client did not declare it can answer is refused at once. An approval comes either from the approval-flow
// feature over the bridge, with its choices and expiry (host/approvals.mjs), or from DeepSeek Harness's own channel,
// which can only allow once or reject.
import { randomUUID } from "node:crypto";
import { asEngineError, EngineError } from "../errors.mjs";
import { answerOf } from "./answer.mjs";
import { attachmentBlock, filesProblem } from "./attachments.mjs";
import { answeredOutcome, approvalAnswerProblem, approvalFields, expiresAt, SDK_CHOICES, SDK_OUTCOMES } from "./approvals.mjs";
import { createEventHub } from "./events.mjs";
import { createSendLedger } from "./sends.mjs";

/** Longest wait for the runtime's bridge connection and first healthy report after the handshake, in milliseconds. */
export const HEALTH_TIMEOUT_MS = 30_000;

/** The choices an approval from DeepSeek Harness's own channel offers (host/approvals.mjs). */
export const APPROVAL_CHOICES = SDK_CHOICES;

/** The text of an answer the node could not give because it closed or its runtime stopped. */
export const CLOSED_TEXT = "The node closed before the agent answered.";

/**
 * A new session id, in the form DeepSeek Harness's SDK uses.
 * @returns {string}
 */
export function newSessionId() {
  return `session-${randomUUID().replaceAll("-", "")}`;
}

/** An answer for a send that never ran. */
function emptyAnswer(session, fields) {
  return { text: "", error: false, stopped: false, interrupted: false, reason: "completed", session, usage: { input: 0, output: 0, cached: 0 }, cost: null, ...fields };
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
 * @param {boolean} [input.fork]  open a new session that branches `session` (runtime/fork.mjs) instead of resuming it
 * @param {(session: string) => Promise<void>} [input.discard]  remove a stored session: a branch the runtime wrote but could not continue
 * @param {string} [input.context]
 * @param {Record<string, string>} input.models  agent id → the model it runs
 * @param {() => Promise<void>} input.release  closes what the node holds outside the client: gateway access, bridge entry
 * @param {Record<string, (params: object) => unknown>} [input.hostRequests]  bridge requests the engine answers, by method
 * @param {Record<string, (params: object) => void>} [input.hostNotifications]  bridge notifications the engine takes, by method
 * @returns {Promise<object>}  the node
 */
export async function wireNode({ id, client, bridge, setBridgeHandlers, hub, route, capabilities, notes, session: resumed, fork = false, discard = async () => {}, context, models, release, hostRequests = {}, hostNotifications = {} }) {
  let status = "idle";
  let closed = null;
  let session = resumed && !fork ? resumed : newSessionId();
  /** The saved session this node's session branches, or null. */
  let forkedFrom = null;
  /** The sends not yet answered, and where the lead's log says each message went; a new one when the lead changes session. */
  let ledger = createSendLedger();
  /** Prompts reach the runtime one at a time, in the order sent. */
  let delivery = Promise.resolve();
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
  const baseStatus = () => (ledger.pending().length ? "working" : "idle");

  const subscription = client.subscribe();
  const pumping = (async () => {
    try {
      while (true) {
        const notification = await subscription.next();
        const { method, params } = notification;
        if (method === "session.event") {
          hub.emit("session", { session: params.sessionId, event: params.event });
          if (params.sessionId === session) ledger.event(params.event);
        } else if (method === "session.status") {
          if (params.sessionId === session && params.status === "idle") ledger.idle();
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
    onNotification: (method, params) => {
      if (method === "approval-close") return closeApproval(params);
      if (method === "client-tool-close") return closeClientTool(params);
      // Notifications the engine itself answers, such as a scheduled run's end (host/schedules.mjs).
      if (Object.hasOwn(hostNotifications, method)) return hostNotifications[method](params);
      return onNotification(method, params);
    },
    onRequest: (method, params) => {
      if (method === "approval") return askApproval(params);
      if (method === "client-tool") return askClientTool(params);
      if (method === "lead-session") return switchLead(params);
      // Requests the engine itself answers, such as the schedule tools' (host/schedules.mjs).
      if (Object.hasOwn(hostRequests, method)) return hostRequests[method](params);
      throw Object.assign(new Error(`The host does not answer "${method}".`), { code: "UNKNOWN_METHOD" });
    },
    onClose: () => {
      if (!closed) hub.emit("notice", { level: "warn", text: "The runtime's bridge connection closed.", feature: null });
    },
  });

  // ---- interactions ----
  const openInteraction = (kind, fields, settle, offer = null) => {
    const interactionId = `i${++interactionSerial}`;
    interactions.set(interactionId, { kind, settle, offer });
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

  /** The approval interaction of each key the approval-flow feature gave, by key. */
  const approvalKeys = new Map();

  /**
   * An approval the approval-flow feature asks for over the bridge: with no client that answers approvals, it is
   * unavailable at once; otherwise it waits for the client's answer, or expires after the seconds it gives.
   * @param {Record<string, any>} params
   * @returns {Promise<{ outcome: "answered" | "expired" | "unavailable" | "cancelled" | "closed", choice?: string, feedback?: string, lasts?: string }>}
   */
  function askApproval(params) {
    if (!capabilities.approvals || closed) return Promise.resolve({ outcome: "unavailable" });
    const seconds = Number.isFinite(params.expiresAfter) && params.expiresAfter > 0 ? params.expiresAfter : null;
    const fields = approvalFields(params, expiresAt(Date.now(), seconds));
    return new Promise((resolve) => {
      let timer = null;
      const interactionId = openInteraction(
        "approval",
        fields,
        (response) => {
          clearTimeout(timer);
          approvalKeys.delete(params.key);
          if (response === null) {
            resolve({ outcome: "cancelled" });
            return "cancelled";
          }
          if (response.expired) {
            resolve({ outcome: "expired" });
            return "expired";
          }
          if (response.closed) {
            resolve({ outcome: "closed" });
            return response.closed;
          }
          resolve({ outcome: "answered", choice: response.choice, ...(typeof response.feedback === "string" ? { feedback: response.feedback } : {}), ...(response.lasts ? { lasts: response.lasts } : {}) });
          return answeredOutcome(response.choice);
        },
        { choices: fields.choices, feedback: fields.feedback },
      );
      // A client may answer while the interaction event is emitted: nothing is left to close or time.
      if (!interactions.has(interactionId)) return;
      if (params.key !== undefined) approvalKeys.set(params.key, interactionId);
      if (seconds !== null) {
        timer = setTimeout(() => {
          const interaction = interactions.get(interactionId);
          if (!interaction) return;
          closeInteraction(interactionId, interaction.settle({ expired: true }));
        }, seconds * 1000);
      }
    });
  }

  /**
   * The approval-flow feature closed an approval itself: another answer covered it, a rejection cascaded to it, or
   * its call was cancelled.
   * @param {{ key: string, outcome: string }} params
   */
  function closeApproval(params) {
    const interactionId = approvalKeys.get(params.key);
    const interaction = interactionId && interactions.get(interactionId);
    if (!interaction) return;
    const outcome = ["allowed", "rejected", "cancelled"].includes(params.outcome) ? params.outcome : "cancelled";
    closeInteraction(interactionId, interaction.settle({ closed: outcome }));
  }

  /**
   * A feature moves the lead to another session of this runtime, such as the branch a revert made (the
   * file-history-revert feature): the runtime resumes it, and later sends go there. Refused while the lead works,
   * and when `previous` is not the lead's session.
   * @param {{ session: string, previous: string }} params
   * @returns {Promise<{ switched: boolean, session: string }>}
   */
  async function switchLead(params) {
    if (closed || typeof params?.session !== "string" || params.previous !== session) return { switched: false, session };
    if (ledger.pending().length) throw Object.assign(new Error("The lead is working; its session cannot change now."), { code: "BUSY" });
    await client.resumeSession(params.session);
    const previous = session;
    session = params.session;
    // Turn numbers continue in the new session, so the old session's ended turns must not answer its sends.
    ledger = createSendLedger();
    hub.emit("lead-session", { session, previous });
    return { switched: true, session };
  }

  /** The interaction of each client tool call the client-tools feature handed over, by its key. */
  const clientToolKeys = new Map();

  /**
   * A call to a tool the client declared, which the client-tools feature hands over (api.md, "Client tools"): with no
   * client tools, it is unavailable at once; otherwise it waits for the client's answer, or expires after the seconds
   * it gives.
   * @param {{ key: string, session: string | null, tool: string, call: string, arguments: unknown, expiresAfter: number | null }} params
   * @returns {Promise<{ outcome: "answered" | "expired" | "unavailable" | "cancelled", text?: string, error?: boolean, finalAnswer?: boolean }>}
   */
  function askClientTool(params) {
    if (!capabilities.tools?.length || closed) return Promise.resolve({ outcome: "unavailable" });
    const seconds = Number.isFinite(params.expiresAfter) && params.expiresAfter > 0 ? params.expiresAfter : null;
    const fields = { session: params.session ?? null, tool: params.tool, call: params.call ?? null, arguments: params.arguments ?? {}, expiresAt: expiresAt(Date.now(), seconds) };
    return new Promise((resolve) => {
      let timer = null;
      const interactionId = openInteraction("tool", fields, (response) => {
        clearTimeout(timer);
        clientToolKeys.delete(params.key);
        if (response === null || response.closed) {
          resolve({ outcome: "cancelled" });
          return "cancelled";
        }
        if (response.expired) {
          resolve({ outcome: "expired" });
          return "expired";
        }
        resolve({ outcome: "answered", text: response.text, error: response.error === true, finalAnswer: response.finalAnswer === true });
        return "answered";
      });
      if (!interactions.has(interactionId)) return;
      if (params.key !== undefined) clientToolKeys.set(params.key, interactionId);
      if (seconds !== null) {
        timer = setTimeout(() => {
          const interaction = interactions.get(interactionId);
          if (interaction) closeInteraction(interactionId, interaction.settle({ expired: true }));
        }, seconds * 1000);
      }
    });
  }

  /**
   * The client-tools feature withdrew a call it handed over: the call was stopped.
   * @param {{ key: string }} params
   */
  function closeClientTool(params) {
    const interactionId = clientToolKeys.get(params?.key);
    const interaction = interactionId && interactions.get(interactionId);
    if (interaction) closeInteraction(interactionId, interaction.settle({ closed: true }));
  }

  client.start();
  client.onRequest(async (method, params) => {
    if (method !== "approval/request") throw new Error(`This host does not answer "${method}".`);
    if (!capabilities.approvals || closed) return { outcome: "cancelled" };
    return new Promise((resolve) => {
      const fields = { session: params.sessionId, tool: params.toolName, call: params.callId ?? null, reason: params.reason ?? null, choices: [...SDK_CHOICES], feedback: false, expiresAt: null };
      openInteraction(
        "approval",
        fields,
        (response) => {
          if (response === null) {
            resolve({ outcome: "cancelled" });
            return "cancelled";
          }
          resolve({ outcome: SDK_OUTCOMES[response.choice] });
          return answeredOutcome(response.choice);
        },
        { choices: [...SDK_CHOICES], feedback: false },
      );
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

  /** A branch the runtime wrote but could not continue, removed when the open fails. */
  let orphan = null;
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
    if (resumed && fork) {
      // The runtime writes the branch (runtime/fork.mjs); it is then continued as any saved session is.
      try {
        session = (await bridge.request("fork", { session: resumed, cwd: route.cwd })).session;
      } catch (error) {
        throw new EngineError("SESSION_UNAVAILABLE", `The session ${resumed} cannot be branched: ${error?.message ?? error}`, { cause: error });
      }
      forkedFrom = resumed;
    }
    if (resumed) {
      try {
        await client.resumeSession(session);
      } catch (error) {
        // A branch's id was never given to the caller: the error names the saved session, and the branch is removed.
        if (forkedFrom) {
          orphan = session;
          throw new EngineError("SESSION_UNAVAILABLE", `The branch of ${forkedFrom} cannot be continued: ${error?.message ?? error}`, { cause: error });
        }
        throw new EngineError("SESSION_UNAVAILABLE", `The session ${session} cannot be continued: ${error?.message ?? error}`, { cause: error });
      }
    }
  } catch (error) {
    closed = "failed";
    subscription.close();
    await client.close().catch(() => {});
    // The runtime is closed, so nothing holds the branch's log when it is removed.
    if (orphan) await discard(orphan).catch(() => {});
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
    for (const send of ledger.pending()) {
      ledger.drop(send);
      send.resolve(emptyAnswer(session, { text, error: true, reason: "error" }));
    }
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

  /**
   * One send: it is answered by the turn that takes its message up, or, when its message leaves the lead's queue
   * without a turn, as removed (interrupted when the node was interrupted).
   */
  const newSend = () => {
    let resolve;
    const answered = new Promise((done) => (resolve = done));
    const send = {
      messageId: null,
      interrupted: false,
      resolve: (answer) => {
        resolve(answer);
        setStatus(baseStatus());
      },
      settle: (outcome) => {
        if (outcome.kind === "turn") send.resolve(answerOf({ events: outcome.events, session, interrupted: send.interrupted }));
        else send.resolve(emptyAnswer(session, send.interrupted ? { interrupted: true, reason: "interrupted" } : { reason: "removed" }));
      },
    };
    return { send, answered };
  };

  const deliver = async (send, message, queuedAt) => {
    const fail = (answer) => {
      ledger.drop(send);
      send.resolve(answer);
    };
    if (closed) return fail(emptyAnswer(session, { text: CLOSED_TEXT, error: true, reason: "error" }));
    if (queuedAt !== epoch) return fail(emptyAnswer(session, { interrupted: true, reason: "interrupted" }));
    const blocks = [];
    if (firstSend && context) blocks.push({ type: "text", text: context });
    firstSend = false;
    if (message.text) blocks.push({ type: "text", text: message.text });
    for (const file of message.files ?? []) blocks.push(attachmentBlock(file));
    for (const image of message.images ?? []) blocks.push({ type: "image", data: image.data, mimeType: image.mimeType, ...(image.name ? { name: image.name } : {}) });
    try {
      ledger.acknowledge(send, await client.prompt(session, blocks));
    } catch (error) {
      fail(emptyAnswer(session, { text: `The message was not delivered: ${error?.message ?? error}`, error: true, reason: "error" }));
    }
  };

  const node = {
    id,
    get session() {
      return session;
    },
    /** The saved session this node's session was branched from (`engine.open` with `fork`), or null. */
    forkedFrom,
    notes: [...notes],
    get status() {
      return status;
    },
    send(message = {}) {
      if (closed) return Promise.reject(new EngineError("NODE_CLOSED", `The node "${id}" is closed.`));
      const text = typeof message === "string" ? message : message.text;
      const images = Array.isArray(message.images) ? message.images : [];
      const problem = filesProblem(message.files);
      if (problem) return Promise.reject(new EngineError("INVALID_REQUEST", problem));
      const files = message.files ?? [];
      if ((typeof text !== "string" || !text.trim()) && !images.length && !files.length) return Promise.reject(new EngineError("INVALID_REQUEST", "A message needs text, images, or files."));
      const queuedAt = epoch;
      const { send, answered } = newSend();
      ledger.add(send);
      setStatus("working");
      delivery = delivery.then(() => deliver(send, { text, images, files }, queuedAt));
      return answered;
    },
    async steer(target, text) {
      if (closed) throw new EngineError("NODE_CLOSED", `The node "${id}" is closed.`);
      if (typeof text !== "string" || !text.trim()) throw new EngineError("INVALID_REQUEST", "A steered message needs text.");
      const target_ = resolveTarget(target);
      const working = statuses.get(target_) === "running" || (target_ === session && ledger.pending().length > 0);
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
      // A stop that comes before the runtime received the lead's message waits there for the turn that takes it up.
      const early = target_ === session && ledger.pending().some((send) => !ledger.received(send));
      try {
        await bridge.request("stop", { session: target_, ...(early ? { early: true } : {}) });
        return true;
      } catch (error) {
        if (error?.code === "UNKNOWN_SESSION") return false;
        throw error;
      }
    },
    async interrupt() {
      if (closed) throw new EngineError("NODE_CLOSED", `The node "${id}" is closed.`);
      epoch++;
      for (const send of ledger.pending()) send.interrupted = true;
      await bridge.request("interrupt", {});
    },
    answer(interactionId, response) {
      const interaction = interactions.get(interactionId);
      if (!interaction) throw new EngineError("INVALID_REQUEST", `No interaction "${interactionId}" is waiting for an answer.`);
      if (interaction.kind === "approval") {
        const problem = approvalAnswerProblem(interaction.offer, response);
        if (problem) throw new EngineError("INVALID_REQUEST", problem);
      }
      if (interaction.kind === "tool" && (typeof response?.text !== "string" || (response.finalAnswer !== undefined && typeof response.finalAnswer !== "boolean"))) {
        throw new EngineError("INVALID_REQUEST", "A tool call is answered with { text }, the tool's result, error: true when it failed, and finalAnswer: true when the agent is to answer now, without tools.");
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
      // The runtime's refusal comes back as a plain error with a code; the client gets an EngineError (api.md, "Commands").
      return bridge.request("command", { name, params }).catch((error) => {
        throw asEngineError(error);
      });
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
