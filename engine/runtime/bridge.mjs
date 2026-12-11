// The runtime end of the bridge, as a Cordis plugin: it connects to the host's socket, says hello with the node's
// token, and provides the `littlewhale` service every other engine plugin uses to talk to the host. It carries
// messages; what they mean belongs to the plugins that send and handle them. Stdout carries the SDK protocol, so
// this plugin writes its own diagnostics to stderr.
import { connect } from "node:net";
import { createLineReader, createPeer, formatLine, kindOf } from "./framing.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-bridge";

/** Longest wait for the host's welcome, in milliseconds: the host answers at once, so a silent host is gone. */
export const WELCOME_TIMEOUT_MS = 10_000;

/** Notification names the engine's own plugins send; a feature's `emit` may not use them. */
export const RESERVED = new Set(["health", "stream", "agent"]);

/** Request methods the bridge itself answers. */
const OWN_METHODS = new Set(["ping", "command"]);

/**
 * The fields of a request after a feature sets more: a field set again moves last, so later fields win over earlier
 * ones (gateway/request-fields.mjs applies them in order), and an object field is merged one level deep, so two
 * features may each set their own sampling settings or template arguments.
 * @param {Record<string, unknown> | undefined} fields
 * @param {Record<string, unknown>} values
 * @returns {Record<string, unknown>}
 */
export function mergeRequestFields(fields = {}, values = {}) {
  const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
  const merged = { ...fields };
  for (const [key, value] of Object.entries(values)) {
    const known = merged[key];
    delete merged[key];
    merged[key] = isObject(known) && isObject(value) ? { ...known, ...value } : value;
  }
  return merged;
}

/** Write a diagnostic line to stderr. */
function warn(message) {
  process.stderr.write(`littlewhale-bridge: ${message}\n`);
}

/**
 * Connect to the host and wait for its welcome.
 * @returns {Promise<{ socket: import("node:net").Socket, peer: ReturnType<typeof createPeer> }>}
 */
async function open({ address, token, node, handlers }) {
  const socket = connect(address);
  socket.setEncoding("utf8");
  let welcomed;
  const welcome = new Promise((resolve, reject) => {
    welcomed = { resolve, reject };
    socket.once("error", reject);
    socket.once("close", () => reject(new Error("The host closed the bridge before welcoming this runtime; its token was refused.")));
  });
  let peer = null;
  const reader = createLineReader(
    (value) => {
      if (!peer) {
        if (kindOf(value) === "welcome") welcomed.resolve();
        return;
      }
      peer.receive(value);
    },
    (line) => warn(`skipped a line that is not JSON: ${line.slice(0, 200)}`),
  );
  socket.on("data", (chunk) => {
    try {
      reader.push(chunk);
    } catch (error) {
      warn(error.message);
    }
  });
  socket.write(formatLine({ hello: { token, node, pid: process.pid } }));
  const timer = setTimeout(() => welcomed.reject(new Error(`The host did not welcome this runtime within ${WELCOME_TIMEOUT_MS} ms.`)), WELCOME_TIMEOUT_MS);
  try {
    await welcome;
  } catch (error) {
    socket.destroy();
    throw error;
  } finally {
    clearTimeout(timer);
  }
  peer = createPeer((line) => socket.write(line), handlers);
  socket.on("close", () => peer.close(new Error("The bridge to the host closed.")));
  socket.on("error", (error) => warn(`the bridge failed: ${error.message}`));
  return { socket, peer };
}

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ paths?: Record<string, string> }} config
 */
export async function apply(ctx, config = {}) {
  const address = process.env.LITTLEWHALE_BRIDGE;
  const token = process.env.LITTLEWHALE_BRIDGE_TOKEN;
  const node = process.env.LITTLEWHALE_NODE;
  if (!address || !token || !node) throw new Error("This runtime has no bridge: LITTLEWHALE_BRIDGE, LITTLEWHALE_BRIDGE_TOKEN, and LITTLEWHALE_NODE must be set by the host.");

  /** Handlers of the host's requests, by method: the engine's own (steer, stop, …). */
  const methods = new Map();
  /** Handlers of the commands features offer, by name. */
  const commands = new Map();
  /** Fields for each agent's next model request, by session id. */
  const fields = new Map();

  const { socket, peer } = await open({
    address,
    token,
    node,
    handlers: {
      onRequest: async (method, params) => {
        if (method === "ping") return { pong: true };
        if (method === "command") {
          const handler = commands.get(params.name);
          if (!handler) throw Object.assign(new Error(`No feature of this node offers the command "${params.name}".`), { code: "UNKNOWN_COMMAND" });
          return handler(params.params ?? {});
        }
        const handler = methods.get(method);
        if (!handler) throw Object.assign(new Error(`This runtime does not answer "${method}".`), { code: "UNKNOWN_METHOD" });
        return handler(params);
      },
    },
  });
  ctx.effect(() => () => socket.destroy(), "littlewhale-bridge.socket");

  const service = {
    /** This node's id. */
    node,
    /** The node's folders: `environment`, `node`, `swarmMemory`. */
    paths: Object.freeze({ ...config.paths }),
    /**
     * Tell the host something that need not outlive the process. `notice` and `show` become events of those types;
     * any other type becomes a `feature` event. Give `data.feature`, the feature's id.
     * @param {string} type
     * @param {Record<string, unknown>} data
     */
    emit(type, data = {}) {
      if (RESERVED.has(type)) throw new Error(`"${type}" is the engine's own message; emit another type.`);
      peer.notify(type, data);
    },
    /**
     * Ask the host something and wait for its answer: an approval (`approval`), which the host turns into an
     * interaction. The host answers only the methods it knows; any other is refused with an error.
     * @param {string} method
     * @param {Record<string, unknown>} params
     * @returns {Promise<unknown>}
     */
    hostRequest(method, params = {}) {
      return peer.request(method, params);
    },
    /**
     * Answer a command the host sends with `node.command(name, params)`.
     * @param {string} name
     * @param {(params: object) => unknown} handler
     * @returns {() => void}  stops answering
     */
    command(name, handler) {
      if (commands.has(name)) throw new Error(`The command "${name}" is already answered by another plugin.`);
      commands.set(name, handler);
      return () => {
        if (commands.get(name) === handler) commands.delete(name);
      };
    },
    /**
     * The handler that answers a command, for a plugin that runs another feature's command as the host would (a
     * user's `/compact` typed as a message); undefined when no plugin of this node answers it.
     * @param {string} name
     * @returns {((params: object) => unknown) | undefined}
     */
    commandOf(name) {
      return commands.get(name);
    },
    /**
     * Set fields of an agent's next model request, which the gateway's transforms read.
     * @param {{ id: string } | string} agent  an agent, or its session id
     * @param {Record<string, unknown>} values
     */
    request(agent, values) {
      const id = typeof agent === "string" ? agent : String(agent.id);
      fields.set(id, mergeRequestFields(fields.get(id), values));
    },
    /**
     * Take, and forget, the fields set for a session's next request (runtime/headers.mjs).
     * @param {string} session
     * @returns {Record<string, unknown> | undefined}
     */
    takeRequestFields(session) {
      const values = fields.get(session);
      fields.delete(session);
      return values;
    },
    /**
     * Answer one of the engine's own host requests (runtime/live.mjs). Not for features: they use `command`.
     * @param {string} method
     * @param {(params: object) => unknown} handler
     * @returns {() => void}
     */
    handle(method, handler) {
      if (OWN_METHODS.has(method) || methods.has(method)) throw new Error(`The bridge method "${method}" is already answered.`);
      methods.set(method, handler);
      return () => {
        if (methods.get(method) === handler) methods.delete(method);
      };
    },
    /**
     * Send one of the engine's own notifications (health, stream, agent).
     * @param {string} method
     * @param {object} params
     */
    notify(method, params) {
      peer.notify(method, params);
    },
  };
  ctx.provide("littlewhale", service);
}
