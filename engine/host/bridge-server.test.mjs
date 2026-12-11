import assert from "node:assert/strict";
import { once } from "node:events";
import { connect } from "node:net";
import { test } from "node:test";
import { createLineReader, formatLine } from "../runtime/framing.mjs";
import { bridgeAddress, startBridgeServer } from "./bridge-server.mjs";

/** A client connection that collects the values it receives. */
async function client(address) {
  const socket = connect(address);
  await once(socket, "connect");
  const values = [];
  const waiters = [];
  const reader = createLineReader((value) => {
    values.push(value);
    waiters.shift()?.();
  });
  socket.on("data", (chunk) => reader.push(chunk));
  const closed = once(socket, "close");
  return {
    socket,
    values,
    closed,
    send: (value) => socket.write(formatLine(value)),
    next: () => (values.length ? Promise.resolve(values.shift()) : new Promise((resolve) => waiters.push(() => resolve(values.shift())))),
  };
}

async function server(t) {
  const bridge = await startBridgeServer();
  t.after(() => bridge.close());
  return bridge;
}

test("a bridge address is a short socket path, or a named pipe on Windows", () => {
  assert.match(bridgeAddress("darwin"), /lw-[0-9a-f]{12}\.sock$/);
  assert.ok(bridgeAddress("linux").length < 100);
  assert.match(bridgeAddress("win32"), /^\\\\\.\\pipe\\lw-[0-9a-f]{12}$/);
});

test("a runtime with the node's token is welcomed, and the host's requests reach it", async (t) => {
  const bridge = await server(t);
  const node = bridge.register("n1", {});
  const runtime = await client(bridge.address);
  runtime.send({ hello: { token: node.token, node: "n1", pid: 7 } });
  assert.deepEqual(await runtime.next(), { welcome: {} });
  await node.connected;
  const answered = node.request("ping", {});
  const request = await runtime.next();
  assert.deepEqual({ method: request.method, params: request.params }, { method: "ping", params: {} });
  runtime.send({ id: request.id, result: { pong: true } });
  assert.deepEqual(await answered, { pong: true });
});

test("a runtime's notifications reach the node's handler", async (t) => {
  const bridge = await server(t);
  const seen = [];
  const node = bridge.register("n1", { onNotification: (method, params) => seen.push([method, params]) });
  const runtime = await client(bridge.address);
  runtime.send({ hello: { token: node.token, node: "n1", pid: 7 } });
  await runtime.next();
  runtime.send({ method: "health", params: { ok: true } });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(seen, [["health", { ok: true }]]);
});

test("a wrong token closes the connection without a welcome", async (t) => {
  const bridge = await server(t);
  bridge.register("n1", {});
  const runtime = await client(bridge.address);
  runtime.send({ hello: { token: "wrong", node: "n1", pid: 7 } });
  await runtime.closed;
  assert.deepEqual(runtime.values, []);
});

test("a first message that is not a hello closes the connection", async (t) => {
  const bridge = await server(t);
  bridge.register("n1", {});
  const runtime = await client(bridge.address);
  runtime.send({ method: "health", params: {} });
  await runtime.closed;
  assert.deepEqual(runtime.values, []);
});

test("one node's token does not open another node", async (t) => {
  const bridge = await server(t);
  const one = bridge.register("n1", {});
  bridge.register("n2", {});
  const runtime = await client(bridge.address);
  runtime.send({ hello: { token: one.token, node: "n2", pid: 7 } });
  await runtime.closed;
  assert.deepEqual(runtime.values, []);
});

test("a second connection for a connected node is refused", async (t) => {
  const bridge = await server(t);
  const node = bridge.register("n1", {});
  const first = await client(bridge.address);
  first.send({ hello: { token: node.token, node: "n1", pid: 7 } });
  await first.next();
  const second = await client(bridge.address);
  second.send({ hello: { token: node.token, node: "n1", pid: 8 } });
  await second.closed;
  assert.deepEqual(second.values, []);
});

test("the runtime's requests are answered by the node's handler", async (t) => {
  const bridge = await server(t);
  const node = bridge.register("n1", { onRequest: (method, params) => ({ echo: [method, params] }) });
  const runtime = await client(bridge.address);
  runtime.send({ hello: { token: node.token, node: "n1", pid: 7 } });
  await runtime.next();
  runtime.send({ id: 1, method: "paths", params: { a: 1 } });
  assert.deepEqual(await runtime.next(), { id: 1, result: { echo: ["paths", { a: 1 }] } });
});
