import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import feature from "./feature.mjs";
import { luhnValid, PRIVATE_QUERY_ERROR, sanitizePublicQuery } from "./query.mjs";
import { searchRefusal, searchSettings, webPolicy } from "./rules.mjs";

const OPEN = { allowed: [], blocked: [] };

test("the feature is a sound declaration", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
});

test("a query loses emails, phone numbers, social security numbers, tokens, credential assignments, and private addresses", () => {
  assert.equal(sanitizePublicQuery("whale songs jane.doe@example.com"), "whale songs");
  assert.equal(sanitizePublicQuery("call +1 (555) 123-4567 about krill"), "call about krill");
  assert.equal(sanitizePublicQuery("ssn 123-45-6789 krill"), "ssn krill");
  assert.equal(sanitizePublicQuery("krill sk-abcdefghijklmnop1234 ghp_abcdefghijklmnopqrstuvwxyz"), "krill");
  assert.equal(sanitizePublicQuery("api_key=abc123 password: hunter2 whales"), "whales");
  assert.equal(sanitizePublicQuery("clientSecret=zzz whales"), "whales");
  assert.equal(sanitizePublicQuery("server 192.168.1.10 vs 8.8.8.8 latency"), "server vs 8.8.8.8 latency");
  assert.equal(sanitizePublicQuery("passport: X1234567 rules"), "rules");
  assert.equal(sanitizePublicQuery("Authorization: Bearer abcDEF123456789 api docs"), "api docs");
});

test("an Authorization header's credential is removed wherever the query echoes it", () => {
  assert.equal(sanitizePublicQuery("Authorization: Basic dXNlcjpwYXNzd29yZA== then dXNlcjpwYXNzd29yZA%3D%3D in a url"), "then in a url");
});

test("public words, design tokens, and numbers that are not card numbers stay", () => {
  assert.equal(sanitizePublicQuery("designToken: primary color tokens"), "designToken: primary color tokens");
  assert.equal(sanitizePublicQuery("population 1234567890123 whales 2024"), "population 1234567890123 whales 2024");
  assert.equal(sanitizePublicQuery("card 4111 1111 1111 1111 fraud"), "card fraud");
  assert.equal(luhnValid("4111111111111111"), true);
});

test("a query of only private data is refused, and a long one is cut to 500 characters", () => {
  assert.throws(() => sanitizePublicQuery("jane@example.com"), { message: PRIVATE_QUERY_ERROR });
  assert.equal(sanitizePublicQuery(`${"krill ".repeat(200)}`).length, 500);
});

test("the families read the search settings per agent, and the website policy from network-egress", () => {
  assert.deepEqual(searchSettings({}, { id: "a" }, { "web-search": { searchBackend: "bogus", searchPageURL: " http://x " } }), { backend: "duckduckgo", searchPageURL: "http://x", encyclopediaURL: "", searchServerURL: "" });
  assert.equal(searchSettings({ agentOptions: { a: { "web-search": { searchBackend: "wikipedia" } } } }, { id: "a" }, {}).backend, "wikipedia");
  assert.match(searchRefusal({ backend: "searxng", searchServerURL: "ftp://x" }), /not an http or https address/);
  assert.equal(searchRefusal({ backend: "searxng", searchServerURL: "http://localhost:8888" }), null);
  assert.deepEqual(webPolicy({}, { id: "a" }, {}), { policy: OPEN, network: "allow" });
  assert.deepEqual(webPolicy({}, { id: "a" }, { "network-egress": { shellNetwork: "deny", websiteAllowedDomains: ["A.org"], websiteBlockedDomains: [] } }), { policy: { allowed: ["a.org"], blocked: [] }, network: "deny" });
});
