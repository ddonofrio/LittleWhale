// The network-egress feature through the public API: each shell network on macOS, where the os-sandbox feature's
// launcher holds commands to the egress proxy, and the website policy of web_fetch. Sites are on the loopback
// interface; a public address is tried only when this machine resolves one.
import assert from "node:assert/strict";
import { lookup } from "node:dns/promises";
import { call, covers, harness, say, systemText, test, toolNames, toolResults } from "../../../testing/index.mjs";
import { startSite } from "../../../tools/web/e2e/site.mjs";

const FEATURES = ["os-sandbox", "network-egress"];
const skip = process.platform !== "darwin" && "the shell's network is tested on macOS, under Seatbelt";

/** A harness whose lead runs commands one by one, then answers. */
function run(t, commands, spec = {}) {
  return harness(t, { features: FEATURES, agents: [{ tools: ["bash"] }], script: [...commands.map((command) => call("bash", { description: "Run it", command })), say("Done.")], ...spec });
}

/** A harness whose lead fetches URLs one by one, then answers. */
function fetchAll(t, urls, spec = {}) {
  return harness(t, { features: ["network-egress"], agents: [{ tools: ["web_fetch"] }], script: [...urls.map((url) => call("web_fetch", { url })), say("Done.")], ...spec });
}

/** Each tool result, in order. */
const resultsOf = (h) => h.requests().slice(1).map((request) => toolResults(request).at(-1).text);

/** curl through the proxy whatever NO_PROXY says, quiet, its status and body shown. */
const curl = (url) => `curl -sS -m 10 --noproxy '' -w ' status=%{http_code}' ${url} 2>&1; echo`;

/** The port of a site URL. */
const portOf = (url) => new URL(url).port;

/** Whether this machine resolves a public name. */
async function online() {
  try {
    await lookup("example.com");
    return true;
  } catch {
    return false;
  }
}

test("under public-only, metadata and loopback addresses are refused by the proxy and a public one is reached", { skip }, async (t) => {
  covers(t, "network-egress.shellNetwork:public-only", "network-egress#public-only", "preset:littlewhale");
  const site = await startSite(t);
  const commands = [curl("http://169.254.169.254/latest/meta-data/"), curl(`http://localhost:${portOf(site)}/whales`), `curl -sS -m 5 ${site}/whales 2>&1; echo`];
  const reachable = await online();
  if (reachable) commands.push(`curl -sS -m 20 -o /dev/null -w 'status=%{http_code}' https://example.com/ 2>&1; echo`);
  const h = await run(t, commands, { preset: "littlewhale" });
  await h.send("Fetch them.");
  const [metadata, loopback, direct, publicSite] = resultsOf(h);
  assert.match(metadata, /LittleWhale sandbox: refused: 169\.254\.169\.254 is a cloud-metadata host/);
  assert.match(metadata, /status=403/);
  assert.match(loopback, /refused: localhost resolves to (127\.0\.0\.1|::1), a cloud-metadata, private, link-local or loopback address/);
  // Around the proxy, the sandbox lets nothing out.
  assert.doesNotMatch(direct, /Whales/);
  if (reachable) assert.match(publicSite, /status=(200|30\d)/);
  else t.diagnostic("no public name resolves here; the public address was not tried");
});

test("under deny, no connection leaves a shell call and web_fetch is not offered", { skip }, async (t) => {
  covers(t, "network-egress.shellNetwork:deny", "network-egress#deny");
  const site = await startSite(t);
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["bash", "web_fetch"] }],
    options: { "network-egress": { shellNetwork: "deny" } },
    script: [call("bash", { description: "Fetch", command: `${curl(`http://localhost:${portOf(site)}/whales`)}; curl -sS -m 5 ${site}/whales 2>&1; echo` }), say("Done.")],
  });
  await h.send("Fetch it.");
  const [text] = resultsOf(h);
  assert.doesNotMatch(text, /Whales/);
  assert.match(text, /Failed to connect|Couldn't connect|not permitted/);
  assert.deepEqual(toolNames(h.requests()[0]), ["bash"]);
});

test("under allowlist, a listed host is reached through the proxy and another is refused", { skip }, async (t) => {
  covers(t, "network-egress.shellNetwork:allowlist", "network-egress.allowedHosts:one", "network-egress#allowlist");
  const site = await startSite(t);
  const port = portOf(site);
  const h = await run(t, [curl(`http://localhost:${port}/whales`), curl(`http://127.0.0.1:${port}/whales`)], { options: { "network-egress": { shellNetwork: "allowlist", allowedHosts: ["localhost"] } } });
  await h.send("Fetch them.");
  const [listed, other] = resultsOf(h);
  assert.match(listed, /Whales/);
  assert.match(listed, /status=200/);
  assert.match(other, /refused: 127\.0\.0\.1 is not on this agent's list of allowed hosts/);
});

test("several allowed hosts, a glob among them, are each reached", { skip }, async (t) => {
  covers(t, "network-egress.allowedHosts:many");
  const site = await startSite(t);
  const h = await run(t, [curl(`http://localhost:${portOf(site)}/whales`), curl(`http://127.0.0.1:${portOf(site)}/whales`)], { options: { "network-egress": { shellNetwork: "allowlist", allowedHosts: ["*.example.org", "localhost", "127.0.0.*"] } } });
  await h.send("Fetch them.");
  for (const text of resultsOf(h)) assert.match(text, /Whales/);
});

test("an empty allowlist reaches nothing", { skip }, async (t) => {
  covers(t, "network-egress.allowedHosts:empty");
  const site = await startSite(t);
  const h = await run(t, [curl(`http://localhost:${portOf(site)}/whales`)], { options: { "network-egress": { shellNetwork: "allowlist", allowedHosts: [] } } });
  await h.send("Fetch it.");
  assert.match(resultsOf(h)[0], /refused: localhost is not on this agent's list of allowed hosts/);
});

test("under allow, a command reaches a local site directly", { skip }, async (t) => {
  covers(t, "network-egress.shellNetwork:allow", "preset:kilo");
  const site = await startSite(t);
  const h = await run(t, [`curl -sS -m 5 ${site}/whales`], { preset: "kilo" });
  await h.send("Fetch it.");
  assert.match(resultsOf(h)[0], /Whales/);
});

test("an agent's own shell network and allowed hosts replace the harness's", { skip }, async (t) => {
  covers(t, "network-egress.shellNetwork:per-agent", "network-egress.allowedHosts:per-agent");
  const site = await startSite(t);
  const h = await run(t, [curl(`http://localhost:${portOf(site)}/whales`)], {
    options: { "network-egress": { shellNetwork: "deny", allowedHosts: [] } },
    agentOptions: { lead: { "network-egress": { shellNetwork: "allowlist", allowedHosts: ["localhost"] } } },
  });
  await h.send("Fetch it.");
  assert.match(resultsOf(h)[0], /Whales/);
});

test("with example.com blocked, web_fetch of a subdomain is refused with the policy's sentence", async (t) => {
  covers(t, "network-egress.websiteBlockedDomains:one", "network-egress#blocked-domain");
  const h = await fetchAll(t, ["https://a.example.com/page"], { options: { "network-egress": { websiteBlockedDomains: ["example.com"] } } });
  await h.send("Fetch it.");
  assert.equal(resultsOf(h)[0], "Error: Blocked: website access policy disallows a.example.com.");
  assert.match(systemText(h.requests()[0]), /Never search or fetch these domains or their subdomains: example\.com\./);
});

test("several blocked domains are each refused, and an unlisted site is fetched", async (t) => {
  covers(t, "network-egress.websiteBlockedDomains:many", "network-egress.websiteAllowedDomains:empty");
  const site = await startSite(t);
  const h = await fetchAll(t, ["https://example.com/", "http://www.x.org/", `${site}/whales`], { options: { "network-egress": { websiteBlockedDomains: ["example.com", "x.org"] } } });
  await h.send("Fetch them.");
  const [first, second, third] = resultsOf(h);
  assert.equal(first, "Error: Blocked: website access policy disallows example.com.");
  assert.equal(second, "Error: Blocked: website access policy disallows www.x.org.");
  assert.match(third, /Blue whales eat krill/);
});

test("with only docs.python.org allowed, another site is refused and the prompt says what may be fetched", async (t) => {
  covers(t, "network-egress.websiteAllowedDomains:one", "network-egress#allowed-domains", "network-egress.websiteBlockedDomains:empty");
  const site = await startSite(t);
  const h = await fetchAll(t, [`${site}/whales`], { options: { "network-egress": { websiteAllowedDomains: ["docs.python.org"] } } });
  await h.send("Fetch it.");
  assert.equal(resultsOf(h)[0], "Error: Blocked: website access policy disallows 127.0.0.1.");
  assert.match(systemText(h.requests()[0]), /Website access limits are enforced by the application\.\nOnly search or fetch these domains and their subdomains: docs\.python\.org\. Do not propose, cite, or attempt any other website\./);
});

test("several allowed domains admit each of them", async (t) => {
  covers(t, "network-egress.websiteAllowedDomains:many");
  const site = await startSite(t);
  const h = await fetchAll(t, [`${site}/whales`], { options: { "network-egress": { websiteAllowedDomains: ["docs.python.org", "127.0.0.1"] } } });
  await h.send("Fetch it.");
  assert.match(resultsOf(h)[0], /Blue whales eat krill/);
});

test("an agent's own website lists replace the harness's", async (t) => {
  covers(t, "network-egress.websiteAllowedDomains:per-agent", "network-egress.websiteBlockedDomains:per-agent");
  const site = await startSite(t);
  const h = await fetchAll(t, [`${site}/whales`], {
    options: { "network-egress": { websiteAllowedDomains: ["docs.python.org"], websiteBlockedDomains: ["127.0.0.1"] } },
    agentOptions: { lead: { "network-egress": { websiteAllowedDomains: [], websiteBlockedDomains: [] } } },
  });
  await h.send("Fetch it.");
  assert.match(resultsOf(h)[0], /Blue whales eat krill/);
  assert.doesNotMatch(systemText(h.requests()[0]), /Website access limits/);
});

test("a URL with credentials is refused", async (t) => {
  covers(t, "network-egress#credentials-url");
  const h = await fetchAll(t, ["https://user:pw@example.com/"]);
  await h.send("Fetch it.");
  assert.equal(resultsOf(h)[0], "Error: Blocked: URL credentials or encoded hostnames are not allowed.");
});

test("a cloud metadata address is refused whatever the lists say", async (t) => {
  covers(t, "network-egress#metadata-refused");
  const h = await fetchAll(t, ["http://169.254.169.254/latest/meta-data/", "http://metadata.google.internal/"], { options: { "network-egress": { websiteAllowedDomains: ["169.254.169.254", "metadata.google.internal"] } } });
  await h.send("Fetch them.");
  assert.deepEqual(resultsOf(h), ["Error: Blocked: 169.254.169.254 is a cloud-metadata host.", "Error: Blocked: metadata.google.internal is a cloud-metadata host."]);
});
