import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFamily } from "../../definition/options.mjs";
import web, { GROUP_ID, webRows } from "./family.mjs";

test("the web family is a sound declaration", () => {
  assert.deepEqual(problemsOfFamily(web), []);
});

test("web_fetch runs on an isolated web service of its own that fetches over HTTP, with search off", () => {
  const [group] = webRows(["web_fetch"]);
  assert.equal(group.id, GROUP_ID);
  assert.deepEqual(group.isolate, { web: true });
  assert.deepEqual(group.config.find((row) => row.id === "lw-web-service").config, { fetchProvider: "http" });
  assert.deepEqual(group.config.find((row) => row.id === "lw-tool-web").config, { fetch: true, search: false });
  assert.deepEqual(web.compile({ tools: ["web_fetch"] }).surface, { web_fetch: { from: "web_fetch" } });
});
