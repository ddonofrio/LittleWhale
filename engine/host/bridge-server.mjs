// The host end of the bridge: one local socket server per engine (a Unix socket with a short path in the OS
// temporary folder, or a named pipe on Windows). Each node gets a token; a runtime connects, says hello with its
// node id and token, and is welcomed, or the connection is closed. After that the two ends speak the framing of
// runtime/framing.mjs. What the messages mean is host/node.mjs's business.
import { randomBytes, timingSafeEqual } from "node:crypto";
import { rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLineReader, createPeer, formatLine, kindOf } from "../runtime/framing.mjs";

/** Longest wait for a connection's hello, in milliseconds. */
export const HELLO_TIMEOUT_MS = 10_000;

/**
 * The address of a new bridge: a named pipe on Windows, else a socket file with a short name in the temporary
 * folder, since socket paths are limited to about 100 bytes.
 * @param {string} [platform]
 * @returns {string}
 */
export function bridgeAddress(platform = process.platform) {
  const name = `lw-${randomBytes(6).toString("hex")}`;
  if (platform === "win32") return `\\\\.\\pipe\\${name}`;
  const folder = tmpdir();
  return folder.length > 80 ? join("/tmp", `${name}.sock`) : join(folder, `${name}.sock`);
}

/** Whether two tokens are equal, in constant time. */
function sameToken(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * Start the bridge server.
 * @param {{ log?: (level: string, message: string, detail?: unknown) => void }} [options]
 * @returns {Promise<{ address: string, register: (node: string, handlers: object) => object, close: () => Promise<void> }>}
 */
export async function startBridgeServer({ log = () => {} } = {}) {
  const address = bridgeAddress();
  /** Registered nodes by id: their token, handlers, and live connection. */
  const nodes = new Map();
  const sockets = new Set();

  const server = createServer((socket) => {
    sockets.add(socket);
    socket.setEncoding("utf8");
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => {});
    let entry = null;
    const refuse = (why) => {
      log("warn", `bridge: refused a connection: ${why}`);
      socket.destroy();
    };
    const timer = setTimeout(() => refuse("no hello in time"), HELLO_TIMEOUT_MS);
    const reader = createLineReader(
      (value) => {
        if (entry) return entry.connection?.peer.receive(value);
        clearTimeout(timer);
        if (kindOf(value) !== "hello") return refuse("the first message was not a hello");
        const node = nodes.get(value.hello.node);
        if (!node || !sameToken(node.token, value.hello.token)) return refuse(`a wrong token for node "${value.hello.node}"`);
        if (node.connection) return refuse(`node "${value.hello.node}" is already connected`);
        entry = node;
        const peer = createPeer((line) => socket.write(line), node.handlers);
        node.connection = { socket, peer, pid: value.hello.pid };
        socket.write(formatLine({ welcome: {} }));
        socket.on("close", () => {
          peer.close(new Error("The runtime's bridge connection closed."));
          if (node.connection?.socket === socket) node.connection = null;
          node.handlers.onClose?.();
        });
        node.connected.resolve(peer);
      },
      (line) => log("warn", "bridge: skipped a line that is not JSON", line.slice(0, 200)),
    );
    socket.on("data", (chunk) => {
      try {
        reader.push(chunk);
      } catch (error) {
        log("warn", `bridge: ${error.message}`);
      }
    });
  });
  if (process.platform !== "win32") await rm(address, { force: true });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(address, () => {
      server.off("error", reject);
      resolve();
    });
  });

  return {
    address,
    /**
     * Expect a node's runtime.
     * @param {string} node
     * @param {{ onRequest?: Function, onNotification?: Function, onClose?: Function }} handlers
     * @returns {{ token: string, connected: Promise<ReturnType<typeof createPeer>>, request: (method: string, params?: object) => Promise<unknown>, close: () => void }}
     */
    register(node, handlers) {
      if (nodes.has(node)) throw new Error(`The node "${node}" is already registered at the bridge.`);
      const connected = Promise.withResolvers();
      connected.promise.catch(() => {});
      const entry = { token: randomBytes(24).toString("base64url"), handlers, connection: null, connected };
      nodes.set(node, entry);
      return {
        token: entry.token,
        connected: connected.promise,
        request(method, params) {
          if (!entry.connection) return Promise.reject(new Error(`The runtime of node "${node}" is not connected to the bridge.`));
          return entry.connection.peer.request(method, params);
        },
        close() {
          nodes.delete(node);
          connected.reject(new Error(`The node "${node}" closed before its runtime connected.`));
          entry.connection?.socket.destroy();
        },
      };
    },
    /** Stop listening and drop every connection. */
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => server.close(() => resolve()));
      if (process.platform !== "win32") await rm(address, { force: true });
    },
  };
}
