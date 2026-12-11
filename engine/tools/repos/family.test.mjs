import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFamily } from "../../definition/options.mjs";
import repos, { deniedNote, egressOf, PLUGIN } from "./family.mjs";
import { cloneDescription, hostRefusal } from "./plugin.mjs";
import { parseReference } from "./repository.mjs";

test("the repos family is a sound declaration, and repo_clone needs git", () => {
  assert.deepEqual(problemsOfFamily(repos), []);
  assert.deepEqual(repos.tools.map((tool) => [tool.id, tool.readOnly, tool.needs]), [["repo_clone", false, { binary: "git" }], ["repo_overview", true, undefined]]);
});

test("the tools mount one plugin, with the agent's website policy when network-egress is part of the harness", () => {
  const agent = { id: "lead", name: "Lead" };
  const plain = repos.compile({ definition: { options: {} }, agent, tools: ["repo_clone", "repo_overview"], paths: { environment: "/env" } });
  assert.deepEqual(plain.preset, [{ id: "littlewhale-repos", name: PLUGIN, config: { environment: "/env", tools: ["repo_clone", "repo_overview"], website: null } }]);
  const egress = { options: { "network-egress": { shellNetwork: "public-only", websiteAllowedDomains: [], websiteBlockedDomains: ["example.com"] } } };
  assert.deepEqual(repos.compile({ definition: egress, agent, tools: ["repo_clone"], paths: { environment: "/env" } }).preset[0].config.website, { allowed: [], blocked: ["example.com"] });
});

test("an agent whose network is denied is not offered repo_clone, and a note says so", () => {
  const definition = { options: { "network-egress": { shellNetwork: "allow" } }, agentOptions: { lead: { "network-egress": { shellNetwork: "deny" } } } };
  assert.equal(egressOf(definition, { id: "lead" }).shellNetwork, "deny");
  const out = repos.compile({ definition, agent: { id: "lead", name: "Lead" }, tools: ["repo_clone", "repo_overview"], paths: { environment: "/env" } });
  assert.deepEqual(out.surface, { repo_overview: { from: "repo_overview" } });
  assert.deepEqual(out.notes, [deniedNote("Lead")]);
  assert.deepEqual(repos.compile({ definition, agent: { id: "lead", name: "Lead" }, tools: ["repo_clone"], paths: { environment: "/env" } }), { notes: [deniedNote("Lead")] });
});

test("a remote's host passes the website policy, and a metadata host never does", () => {
  const reference = (text) => parseReference(text, {});
  assert.equal(hostRefusal(reference("a/b"), { allowed: [], blocked: [] }), null);
  assert.equal(hostRefusal(reference("http://localhost:9/a/b.git"), { allowed: [], blocked: ["localhost"] }), "Blocked: website access policy disallows localhost.");
  assert.equal(hostRefusal(reference("gitlab.com/a/b"), { allowed: ["github.com"], blocked: [] }), "Blocked: website access policy disallows gitlab.com.");
  assert.equal(hostRefusal(reference("http://169.254.169.254/a/b"), { allowed: [], blocked: [] }), "Blocked: 169.254.169.254 is a cloud-metadata host.");
});

test("repo_clone's description is Kilo's, naming where this port keeps the cache", () => {
  assert.match(cloneDescription(), /^- Clone or refresh a repository into the managed cache inside the working folder \(\.littlewhale\/repos\)\n- Accepts git URLs/);
});
