// The bridge's framing: one JSON value per line, in both directions, and the shapes of its messages. The host
// (host/bridge-server.mjs) and the runtime (runtime/bridge.mjs) both use it. It reads and writes text only; it
// opens no socket and loads nothing of DeepSeek Harness.

/** The longest line the bridge accepts, in characters. A model's whole answer fits; a runaway writer does not. */
export const MAX_LINE = 16 * 1024 * 1024;

/**
 * A reader that turns chunks of a stream into JSON values, one per line. A line that is not JSON is passed to
 * `onBad` and skipped; a line longer than `MAX_LINE` ends the reader with an error.
 * @param {(value: unknown) => void} onValue
 * @param {(line: string, error: Error) => void} [onBad]
 * @returns {{ push: (chunk: string | Buffer) => void, end: () => void }}
 */
export function createLineReader(onValue, onBad = () => {}) {
  let buffer = "";
  const take = (line) => {
    if (!line.trim()) return;
    let value;
    try {
      value = JSON.parse(line);
    } catch (error) {
      onBad(line, error);
      return;
    }
    onValue(value);
  };
  return {
    push(chunk) {
      buffer += typeof chunk === "string" ? chunk : chunk.toString("utf8");
      let newline;
      while ((newline = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        take(line);
      }
      if (buffer.length > MAX_LINE) {
        buffer = "";
        throw new Error(`A bridge message is longer than ${MAX_LINE} characters; it was dropped.`);
      }
    },
    end() {
      const rest = buffer;
      buffer = "";
      take(rest);
    },
  };
}

/**
 * One value as a line of the bridge. JSON.stringify never writes a raw newline, so a value is always one line.
 * @param {unknown} value
 * @returns {string}
 */
export function formatLine(value) {
  return `${JSON.stringify(value)}\n`;
}

/**
 * What a message of the bridge is: the hello, the welcome, a request, a response, or a notification; `null` for
 * anything else.
 * @param {unknown} value
 * @returns {"hello" | "welcome" | "request" | "response" | "notification" | null}
 */
export function kindOf(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  if ("hello" in value) return isHello(value.hello) ? "hello" : null;
  if ("welcome" in value) return "welcome";
  const hasId = typeof value.id === "number" || typeof value.id === "string";
  if (hasId && typeof value.method === "string") return "request";
  if (hasId && ("result" in value || isError(value.error))) return "response";
  if (!("id" in value) && typeof value.method === "string") return "notification";
  return null;
}

function isHello(hello) {
  return Boolean(hello) && typeof hello.token === "string" && typeof hello.node === "string" && Number.isInteger(hello.pid);
}

function isError(error) {
  return Boolean(error) && typeof error.message === "string";
}

/**
 * Both ends of a request-response conversation over one line stream: send requests and await their responses,
 * answer requests with handlers, and send and receive notifications.
 * @param {(line: string) => void} write  sends one line
 * @param {{ onRequest?: (method: string, params: any) => unknown, onNotification?: (method: string, params: any) => void }} handlers
 * @returns {{ receive: (value: unknown) => void, request: (method: string, params?: object) => Promise<unknown>,
 *   notify: (method: string, params?: object) => void, close: (error: Error) => void }}
 */
export function createPeer(write, { onRequest, onNotification } = {}) {
  let next = 1;
  let closed = null;
  const pending = new Map();
  const respond = (id, settled) => {
    if (closed) return;
    try {
      write(formatLine({ id, ...settled }));
    } catch {
      // The connection went away; its pending requests fail on close.
    }
  };
  return {
    receive(value) {
      const kind = kindOf(value);
      if (kind === "response") {
        const waiter = pending.get(value.id);
        if (!waiter) return;
        pending.delete(value.id);
        if (value.error) waiter.reject(Object.assign(new Error(value.error.message), { code: value.error.code }));
        else waiter.resolve(value.result);
      } else if (kind === "request") {
        Promise.resolve()
          .then(() => {
            if (!onRequest) throw Object.assign(new Error(`This end of the bridge answers no requests; ${value.method} was sent.`), { code: "UNKNOWN_METHOD" });
            return onRequest(value.method, value.params ?? {});
          })
          .then(
            (result) => respond(value.id, { result: result ?? null }),
            (error) => respond(value.id, { error: { code: error?.code ?? "FAILED", message: error?.message ?? String(error) } }),
          );
      } else if (kind === "notification") {
        onNotification?.(value.method, value.params ?? {});
      }
    },
    request(method, params = {}) {
      if (closed) return Promise.reject(closed);
      const id = next++;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        try {
          write(formatLine({ id, method, params }));
        } catch (error) {
          pending.delete(id);
          reject(error);
        }
      });
    },
    notify(method, params = {}) {
      if (closed) return;
      write(formatLine({ method, params }));
    },
    close(error) {
      if (closed) return;
      closed = error;
      for (const waiter of pending.values()) waiter.reject(error);
      pending.clear();
    },
  };
}
