import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import { unreachable } from "../../gateway/errors.mjs";
import feature, { PLUGIN } from "./feature.mjs";
import { mayBeOffline, probeURL, waitMs } from "./rule.mjs";

test("the feature is a sound declaration; compile gives each runtime route its probe address", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
  const out = feature.compile({ options: { offlineWait: 5 }, routes: { s: "lw-s" }, baseURLs: { s: "http://127.0.0.1:9/token/s" } });
  assert.deepEqual(out.root, [{ id: "littlewhale-offline-wait", name: PLUGIN, config: { offlineWait: 5, probes: { "lw-s": "http://127.0.0.1:9/token/s/.littlewhale/probe" } } }]);
});

test("unreachable hosts are told apart from other failures", () => {
  assert.equal(mayBeOffline({ message: JSON.stringify(unreachable("http://127.0.0.1:1", "ECONNREFUSED").body) }), true);
  assert.equal(mayBeOffline({ message: "fetch failed" }), true);
  assert.equal(mayBeOffline({ message: "The provider did not start answering within 1000 ms" }), false);
  assert.equal(mayBeOffline({ message: "Rate limit" }), false);
});

test("the probe address and the wait", () => {
  assert.equal(probeURL("http://h/t/s/"), "http://h/t/s/.littlewhale/probe");
  assert.equal(waitMs(0), 0);
  assert.equal(waitMs(2), 120000);
  assert.equal(waitMs(null), null);
});
