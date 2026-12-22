import assert from "node:assert/strict";
import { test } from "node:test";
import { loopbackOf, projectServers } from "./project-servers.mjs";

test("only an http or https address of this computer names a port to ask about", () => {
  assert.deepEqual(loopbackOf("http://localhost:5173/a"), { hostname: "localhost", port: 5173 });
  assert.deepEqual(loopbackOf("https://127.0.0.1/"), { hostname: "127.0.0.1", port: 443 });
  assert.equal(loopbackOf("http://[::1]:80/").port, 80);
  for (const url of ["http://192.168.1.2:5173/", "http://example.com:5173/", "http://0.0.0.0:5173/", "ftp://localhost:21/", "", undefined]) assert.equal(loopbackOf(url), null, url);
});

test("an address is the project's by the ports of the last reading, and another host's port never is", async () => {
  let ports = new Set([5173]);
  const servers = projectServers({ startable: true, ports: async () => ports });
  assert.equal(servers.has("http://127.0.0.1:5173/"), false, "nothing was read yet");
  assert.equal(await servers.check("http://localhost:5173/a"), true);
  assert.equal(servers.has("http://127.0.0.1:5173/"), true);
  assert.equal(await servers.check("http://example.com:5173/"), false);
  assert.equal(await servers.check("http://127.0.0.1:8123/"), false);
  assert.deepEqual(servers.running(), ["http://127.0.0.1:5173"]);
  ports = new Set();
  assert.equal(await servers.check("http://127.0.0.1:5173/"), false, "its server ended");
  assert.equal(servers.has("http://127.0.0.1:5173/"), false);
});

test("a website policy that blocks this computer by name closes the project's servers too", async () => {
  const servers = projectServers({ startable: true, ports: async () => new Set([5173]), blockedDomains: ["127.0.0.1"] });
  assert.equal(await servers.check("http://127.0.0.1:5173/"), false);
});
