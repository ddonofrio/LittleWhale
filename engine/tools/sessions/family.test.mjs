import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFamily } from "../../definition/options.mjs";
import { dshPluginURL } from "../../runtime/dsh.mjs";
import sessions, { GROUP_ID, LIST_TOOLS, QUERY_TOOLS, sessionRows } from "./family.mjs";

test("the sessions family is a sound declaration of the list and query tools", () => {
  assert.deepEqual(problemsOfFamily(sessions), []);
  assert.deepEqual(sessions.tools.map((tool) => tool.id).sort(), [...LIST_TOOLS, ...QUERY_TOOLS].sort());
});

test("the session tools run on an isolated session index of their own that searches in memory", () => {
  const [group] = sessionRows([...LIST_TOOLS, ...QUERY_TOOLS], "/opt/dsh");
  assert.equal(group.id, GROUP_ID);
  assert.deepEqual(group.isolate, { sessionQuery: true });
  assert.deepEqual(group.config, [
    { id: "lw-session-index", name: "@deepseek-ai/dsh-session-query-sqlite", config: { path: ":memory:", openAt: "first-search" } },
    { id: "lw-tool-session-list", name: dshPluginURL("session-query/tool-session-list", "/opt/dsh") },
    { id: "lw-tool-session-query", name: "@deepseek-ai/dsh-tool-session-query" },
  ]);
});

test("with the session-store feature's sessionSearch off, the index does not search", () => {
  const openAt = (options) => sessions.compile({ tools: ["session_search"], options }).preset[0].config[0].config.openAt;
  assert.equal(openAt({ "session-store": { sessionSearch: false } }), "never");
  assert.equal(openAt({ "session-store": { sessionSearch: true } }), "first-search");
  assert.equal(openAt({}), "first-search");
});

test("only the plugins of the tools asked for are mounted", () => {
  assert.deepEqual(sessionRows(["list_session"])[0].config.map((row) => row.id), ["lw-session-index", "lw-tool-session-list"]);
  assert.deepEqual(sessionRows(["session_search"])[0].config.map((row) => row.id), ["lw-session-index", "lw-tool-session-query"]);
  assert.deepEqual(sessions.compile({ tools: ["session_trace"] }).surface, { session_trace: { from: "session_trace" } });
});
