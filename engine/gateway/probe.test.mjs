import assert from "node:assert/strict";
import { test } from "node:test";
import { probeTarget } from "./probe.mjs";

test("the probe connects to the base URL's host and port, with the scheme's port by default", () => {
  assert.deepEqual(probeTarget("http://127.0.0.1:8080/v1"), { host: "127.0.0.1", port: 8080 });
  assert.deepEqual(probeTarget("https://openrouter.ai/api/v1"), { host: "openrouter.ai", port: 443 });
  assert.deepEqual(probeTarget("http://[::1]/v1"), { host: "::1", port: 80 });
});
