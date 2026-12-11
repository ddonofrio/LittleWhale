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

test("web_search adds the engine's search provider to the group, names it in the web service, and caps results at five", () => {
  const search = { settings: { backend: "duckduckgo", searchPageURL: "", encyclopediaURL: "", searchServerURL: "" }, policy: { allowed: [], blocked: [] } };
  const [group] = webRows(["web_fetch", "web_search"], search);
  assert.deepEqual(group.config.find((row) => row.id === "lw-web-service").config, { fetchProvider: "http", searchProvider: "littlewhale" });
  assert.deepEqual(group.config.find((row) => row.id === "lw-web-search").config, { ...search, maxResults: 5 });
  assert.deepEqual(group.config.find((row) => row.id === "lw-tool-web").config, { fetch: true, search: true, searchMaxResults: 5 });
});

test("web_search reads the agent's website policy from network-egress and its backend from web-search", () => {
  const definition = { agents: [{ id: "lead" }], agentOptions: { lead: { "network-egress": { websiteBlockedDomains: ["Example.ORG"] } } } };
  const options = { "network-egress": { shellNetwork: "public-only", websiteAllowedDomains: [], websiteBlockedDomains: [] }, "web-search": { searchBackend: "wikipedia", encyclopediaURL: "http://e.test/w/api.php" } };
  const out = web.compile({ definition, agent: { id: "lead", name: "Lead" }, tools: ["web_search"], options });
  const config = out.preset[0].config.find((row) => row.id === "lw-web-search").config;
  assert.deepEqual(config.policy, { allowed: [], blocked: ["example.org"] });
  assert.equal(config.settings.backend, "wikipedia");
  assert.equal(config.settings.encyclopediaURL, "http://e.test/w/api.php");
  assert.deepEqual(out.notes, []);
});

test("web_search is left out with a note when the agent's network is denied, or its search server is not named", () => {
  const agent = { id: "lead", name: "Lead" };
  const denied = web.compile({ definition: { agents: [agent] }, agent, tools: ["web_search", "web_fetch"], options: { "network-egress": { shellNetwork: "deny" } } });
  assert.deepEqual(Object.keys(denied.surface), ["web_fetch"]);
  assert.deepEqual(denied.notes, ["The tool web_search is not offered to Lead: its network is denied (network-egress shellNetwork is deny)."]);
  const unnamed = web.compile({ definition: { agents: [agent] }, agent, tools: ["web_search"], options: { "web-search": { searchBackend: "searxng", searchServerURL: "" } } });
  assert.equal(unnamed.preset, undefined);
  assert.deepEqual(unnamed.notes, ["The tool web_search is not offered to Lead: the search backend is your own search server, and searchServerURL names none."]);
});
