import assert from "node:assert/strict";
import { test } from "node:test";
import { assertNoSecret, childEnvironment } from "./process.mjs";

test("the child's environment adds compile's variables and the loopback hosts to NO_PROXY", () => {
  const env = childEnvironment({ PATH: "/bin", NO_PROXY: "example.com" }, { LITTLEWHALE_NODE: "n1" });
  assert.equal(env.PATH, "/bin");
  assert.equal(env.LITTLEWHALE_NODE, "n1");
  assert.equal(env.NO_PROXY, "example.com,127.0.0.1,localhost,::1");
  assert.equal(env.no_proxy, "127.0.0.1,localhost,::1");
});

test("a provider key in the patch or the environment stops the engine, without printing the key", () => {
  assert.throws(() => assertNoSecret('{"key":"sk-very-secret"}', { openrouter: "sk-very-secret" }, "the patch"), (error) => /provider "openrouter" would reach the patch/.test(error.message) && !error.message.includes("sk-very-secret"));
  assert.doesNotThrow(() => assertNoSecret("nothing here", { openrouter: "sk-very-secret" }, "the patch"));
});
