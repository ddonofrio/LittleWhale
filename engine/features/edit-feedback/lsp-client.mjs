// A language-server client for diagnostics: it starts a server over stdio, opens or changes a document, and waits
// for the errors the server pushes (`textDocument/publishDiagnostics`) or answers when asked
// (`textDocument/diagnostic`). It exists because DeepSeek Harness's `lsp-stdio` host ignores every notification a
// server sends, diagnostics included, so the lsp family's registry cannot report them. It asks nothing else of a
// server: no definitions, no hovers (the lsp family's tool does those). `createLspPool` keeps one client per server
// for a node and starts each at its first file.
//
// Ported from Kilo Code (MIT, commit 7c44bcc), packages/opencode/src/lsp/client.ts: the initialize request, the
// document notifications, the push and pull caches, `waitForFreshPush` and its debounce, the document pull, and
// the timings below. Kilo Code's dynamic pull registrations and workspace pulls are not ported.
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { languageOf, serversFor } from "./rules.mjs";

/** Quiet time after a push before its diagnostics are taken (Kilo Code DIAGNOSTICS_DEBOUNCE_MS). */
export const DIAGNOSTICS_DEBOUNCE_MS = 150;
/** Longest wait for a document's diagnostics (Kilo Code DIAGNOSTICS_DOCUMENT_WAIT_TIMEOUT_MS). */
export const DIAGNOSTICS_DOCUMENT_WAIT_TIMEOUT_MS = 5_000;
/** Longest wait for one pull request's answer (Kilo Code DIAGNOSTICS_REQUEST_TIMEOUT_MS). */
export const DIAGNOSTICS_REQUEST_TIMEOUT_MS = 3_000;
/** Longest wait for a server's answer to `initialize` (Kilo Code INITIALIZE_TIMEOUT_MS). */
export const INITIALIZE_TIMEOUT_MS = 45_000;

/** LSP's file-change types and incremental sync (Kilo Code, the LSP specification's constants). */
const FILE_CHANGE_CREATED = 1;
const FILE_CHANGE_CHANGED = 2;
const TEXT_DOCUMENT_SYNC_INCREMENTAL = 2;

/** A promise that rejects after `ms`, or resolves with the promise's value first. */
function withTimeout(promise, ms) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => (timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms)))]).finally(() => clearTimeout(timer));
}

/** A path from a `file:` address, or undefined. */
function pathOf(uri) {
  return typeof uri === "string" && uri.startsWith("file://") ? fileURLToPath(uri) : undefined;
}

/** The position after a text's last character. */
function endPosition(text) {
  const lines = text.split(/\r\n|\r|\n/);
  return { line: lines.length - 1, character: lines.at(-1)?.length ?? 0 };
}

/** Diagnostics without repeats, as Kilo Code compares them. */
function dedupe(items) {
  const seen = new Set();
  return items.filter((item) => {
    const key = JSON.stringify({ code: item.code, severity: item.severity, message: item.message, source: item.source, range: item.range });
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * The base protocol over a child's stdio: `Content-Length` framed JSON-RPC.
 * @param {import("node:child_process").ChildProcess} child
 */
function connect(child) {
  let buffer = Buffer.alloc(0);
  let serial = 0;
  const pending = new Map();
  const notifications = new Map();
  const requests = new Map();
  const write = (message) => {
    if (!child.stdin.writable) return;
    const body = Buffer.from(JSON.stringify({ jsonrpc: "2.0", ...message }), "utf8");
    child.stdin.write(`Content-Length: ${body.length}\r\n\r\n`);
    child.stdin.write(body);
  };
  const dispatch = async (message) => {
    if (message.method && message.id !== undefined) {
      const handler = requests.get(message.method);
      try {
        write({ id: message.id, result: handler ? ((await handler(message.params)) ?? null) : null });
      } catch (error) {
        write({ id: message.id, error: { code: -32603, message: String(error?.message ?? error) } });
      }
    } else if (message.method) {
      notifications.get(message.method)?.(message.params);
    } else if (pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(message.error.message));
      else resolve(message.result);
    }
  };
  child.stdout.on("data", (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    while (true) {
      const end = buffer.indexOf("\r\n\r\n");
      if (end < 0) return;
      const length = Number(/Content-Length:\s*(\d+)/i.exec(buffer.subarray(0, end).toString("ascii"))?.[1]);
      if (!Number.isFinite(length) || buffer.length < end + 4 + length) return;
      const body = buffer.subarray(end + 4, end + 4 + length).toString("utf8");
      buffer = buffer.subarray(end + 4 + length);
      try {
        dispatch(JSON.parse(body));
      } catch {
        // A message that is not JSON is skipped; the server's next one is read.
      }
    }
  });
  const fail = (error) => {
    for (const { reject } of pending.values()) reject(error);
    pending.clear();
  };
  child.on("exit", () => fail(new Error("The language server exited.")));
  child.on("error", fail);
  return {
    request(method, params) {
      const id = ++serial;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        write({ id, method, params });
      });
    },
    notify(method, params) {
      write({ method, params });
    },
    onNotification(method, handler) {
      notifications.set(method, handler);
    },
    onRequest(method, handler) {
      requests.set(method, handler);
    },
  };
}

/**
 * Start one language server and initialize it.
 * @param {object} input
 * @param {{ id: string, command: string, args: string[], env: Record<string, string>, languages: Record<string, string> }} input.server
 * @param {string} input.root  the workspace folder
 * @param {Record<string, string>} input.env  the server's environment
 * @returns {Promise<{ open: (file: string) => Promise<number>, waitForDiagnostics: (file: string, after: number) => Promise<void>, diagnostics: () => Map<string, object[]>, shutdown: () => void }>}
 */
export async function createLspClient({ server, root, env }) {
  const child = spawn(server.command, server.args, { cwd: root, env: { ...env, ...server.env }, stdio: ["pipe", "pipe", "pipe"] });
  child.stderr.resume();
  child.stdin.on("error", () => {});
  const spawned = new Promise((resolve, reject) => {
    child.once("spawn", resolve);
    child.once("error", reject);
  });
  await spawned;
  const connection = connect(child);
  const push = new Map();
  const pull = new Map();
  const published = new Map();
  const listeners = new Set();
  connection.onNotification("textDocument/publishDiagnostics", (params) => {
    const file = pathOf(params?.uri);
    if (!file) return;
    published.set(file, { at: Date.now() });
    push.set(file, params.diagnostics ?? []);
    for (const listener of listeners) listener(file);
  });
  connection.onRequest("window/workDoneProgress/create", () => null);
  connection.onRequest("workspace/configuration", (params) => (params?.items ?? []).map(() => null));
  connection.onRequest("client/registerCapability", () => null);
  connection.onRequest("client/unregisterCapability", () => null);
  connection.onRequest("workspace/workspaceFolders", () => [{ name: "workspace", uri: pathToFileURL(root).href }]);
  connection.onRequest("workspace/diagnostic/refresh", () => null);

  const initialized = await withTimeout(
    connection.request("initialize", {
      rootUri: pathToFileURL(root).href,
      processId: child.pid,
      workspaceFolders: [{ name: "workspace", uri: pathToFileURL(root).href }],
      initializationOptions: {},
      capabilities: {
        window: { workDoneProgress: true },
        workspace: { configuration: true, didChangeWatchedFiles: { dynamicRegistration: true }, diagnostics: { refreshSupport: false } },
        textDocument: { synchronization: { didOpen: true, didChange: true }, diagnostic: { dynamicRegistration: false, relatedDocumentSupport: true }, publishDiagnostics: { versionSupport: false } },
      },
    }),
    INITIALIZE_TIMEOUT_MS,
  ).catch((error) => {
    child.kill();
    throw new Error(`The language server ${server.id} did not initialize: ${error.message}`);
  });
  const sync = initialized?.capabilities?.textDocumentSync;
  const syncKind = typeof sync === "number" ? sync : sync?.change;
  const pullSupported = Boolean(initialized?.capabilities?.diagnosticProvider);
  connection.notify("initialized", {});
  const files = {};

  /** Ask the server for a document's diagnostics; whether it answered for the file. */
  async function requestDocument(file) {
    const answer = await withTimeout(connection.request("textDocument/diagnostic", { textDocument: { uri: pathToFileURL(file).href } }), DIAGNOSTICS_REQUEST_TIMEOUT_MS).catch(() => null);
    if (!answer) return false;
    let matched = false;
    if (Array.isArray(answer.items)) {
      pull.set(file, dedupe(answer.items));
      matched = true;
    }
    for (const [uri, related] of Object.entries(answer.relatedDocuments ?? {})) {
      const path = pathOf(uri);
      if (path && Array.isArray(related.items)) pull.set(path, dedupe(related.items));
    }
    return matched;
  }

  /** Resolve true once a push for the file came after `after` and the server was quiet for the debounce. */
  function waitForFreshPush(file, after, timeout) {
    return new Promise((resolve) => {
      let debounce;
      const finish = (value) => {
        clearTimeout(debounce);
        clearTimeout(limit);
        listeners.delete(listener);
        resolve(value);
      };
      const schedule = () => {
        const hit = published.get(file);
        if (!hit || hit.at < after) return;
        clearTimeout(debounce);
        debounce = setTimeout(() => finish(true), Math.max(0, DIAGNOSTICS_DEBOUNCE_MS - (Date.now() - hit.at)));
      };
      const listener = (path) => {
        if (path === file) schedule();
      };
      const limit = setTimeout(() => finish(false), timeout);
      listeners.add(listener);
      schedule();
    });
  }

  return {
    async open(file) {
      const text = await readFile(file, "utf8");
      const uri = pathToFileURL(file).href;
      const document = files[file];
      if (document) {
        connection.notify("workspace/didChangeWatchedFiles", { changes: [{ uri, type: FILE_CHANGE_CHANGED }] });
        const version = document.version + 1;
        files[file] = { version, text };
        connection.notify("textDocument/didChange", {
          textDocument: { uri, version },
          contentChanges: syncKind === TEXT_DOCUMENT_SYNC_INCREMENTAL ? [{ range: { start: { line: 0, character: 0 }, end: endPosition(document.text) }, text }] : [{ text }],
        });
        return version;
      }
      connection.notify("workspace/didChangeWatchedFiles", { changes: [{ uri, type: FILE_CHANGE_CREATED }] });
      push.delete(file);
      pull.delete(file);
      connection.notify("textDocument/didOpen", { textDocument: { uri, languageId: languageOf(server, file), version: 0, text } });
      files[file] = { version: 0, text };
      return 0;
    },
    async waitForDiagnostics(file, after) {
      const pushed = waitForFreshPush(file, after, DIAGNOSTICS_DOCUMENT_WAIT_TIMEOUT_MS);
      if (pullSupported && (await requestDocument(file))) return;
      await pushed;
    },
    diagnostics() {
      const merged = new Map();
      for (const file of new Set([...push.keys(), ...pull.keys()])) merged.set(file, dedupe([...(push.get(file) ?? []), ...(pull.get(file) ?? [])]));
      return merged;
    },
    shutdown() {
      try {
        connection.notify("exit", {});
      } catch {
        // The server is gone already.
      }
      child.kill();
    },
  };
}

/**
 * The language servers of one node: one client per server, started at its first file. A server that cannot start
 * is not tried again, and gives no diagnostics.
 * @param {object} input
 * @param {ReturnType<typeof import("./rules.mjs").serverTable>} input.servers
 * @param {string} input.root
 * @param {Record<string, string>} input.env  the servers' environment
 * @param {(message: string) => void} [input.warn]
 */
export function createLspPool({ servers, root, env, warn = () => {} }) {
  const clients = new Map();
  const clientOf = (server) => {
    if (!clients.has(server.id)) {
      clients.set(server.id, createLspClient({ server, root, env }).catch((error) => {
        warn(`the language server ${server.id} could not start: ${error?.message ?? error}`);
        return null;
      }));
    }
    return clients.get(server.id);
  };
  return {
    /** Whether some server reads the file. */
    reads: (file) => serversFor(servers, file).length > 0,
    /**
     * Tell every server that reads them that the files changed, and wait for their diagnostics.
     * @param {string[]} files  absolute
     * @returns {Promise<Map<string, object[]>>}  every file's diagnostics the servers hold
     */
    async touch(files) {
      const used = new Set();
      await Promise.all(
        files.flatMap((file) =>
          serversFor(servers, file).map(async (server) => {
            const client = await clientOf(server);
            if (!client) return;
            used.add(client);
            const after = Date.now();
            try {
              await client.open(file);
              await client.waitForDiagnostics(file, after);
            } catch (error) {
              warn(`the language server ${server.id} failed on ${file}: ${error?.message ?? error}`);
            }
          }),
        ),
      );
      const merged = new Map();
      for (const client of used) {
        for (const [file, items] of client.diagnostics()) merged.set(file, [...(merged.get(file) ?? []), ...items]);
      }
      return merged;
    },
    async close() {
      for (const pending of clients.values()) (await pending)?.shutdown();
      clients.clear();
    },
  };
}
