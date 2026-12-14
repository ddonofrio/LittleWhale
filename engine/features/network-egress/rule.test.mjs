import assert from "node:assert/strict";
import { request } from "node:http";
import { test } from "node:test";
import feature, { NO_LAUNCHER_NOTE } from "./feature.mjs";
import { readHead, replyText, startProxy } from "./proxy.mjs";
import {
  hostAllowed, hostnameAllowed, ipv4Of, isMetadataHost, isNonPublicAddress, normalizeDomain, normalizeList, proxyEnvironment, proxyRefusal, scopeSearchQuery,
  urlRefusal, websitePolicyPrompt,
} from "./rule.mjs";

test("domains are normalized as Unsloth Studio normalizes them, and refused when they are not domains", () => {
  assert.equal(normalizeDomain(" Docs.Python.org. "), "docs.python.org");
  assert.equal(normalizeDomain("bücher.de"), "xn--bcher-kva.de");
  assert.equal(normalizeDomain("[::1]"), "::1");
  assert.throws(() => normalizeDomain("http://x"), /Invalid website domain/);
  assert.throws(() => normalizeDomain("x:80"), /without schemes or ports/);
  assert.throws(() => normalizeDomain("0x7f.1"), /Non-canonical numeric IP/);
  assert.deepEqual(normalizeList(["A.com", "a.com", "bad/"]), ["a.com"]);
});

test("a blocked domain wins, subdomains match, and a non-empty allow list is exclusive", () => {
  assert.equal(hostnameAllowed("a.example.com", { allowed: [], blocked: ["example.com"] }), false);
  assert.equal(hostnameAllowed("notexample.com", { allowed: [], blocked: ["example.com"] }), true);
  assert.equal(hostnameAllowed("docs.python.org", { allowed: ["python.org"], blocked: ["docs.python.org"] }), false);
  assert.equal(hostnameAllowed("other.org", { allowed: ["python.org"], blocked: [] }), false);
});

test("URLs are refused with Unsloth Studio's sentences", () => {
  const open = { allowed: [], blocked: [] };
  assert.equal(urlRefusal("", open), "Blocked: URL is empty.");
  assert.equal(urlRefusal("ftp://x/", open), "Blocked: only http/https URLs are allowed.");
  assert.equal(urlRefusal("https://u:p@x/", open), "Blocked: URL credentials or encoded hostnames are not allowed.");
  assert.equal(urlRefusal("https://x%2e.com/", open), "Blocked: URL credentials or encoded hostnames are not allowed.");
  assert.equal(urlRefusal("https://a b/", open), "Blocked: URL contains invalid characters.");
  assert.equal(urlRefusal("http://169.254.169.254/", open), "Blocked: 169.254.169.254 is a cloud-metadata host.");
  assert.equal(urlRefusal("https://x.com/", { allowed: ["y.com"], blocked: [] }), "Blocked: website access policy disallows x.com.");
  assert.equal(urlRefusal("https://y.com/a", { allowed: ["y.com"], blocked: [] }), null);
});

test("metadata, loopback, private, and mapped addresses are told from public ones", () => {
  for (const host of ["169.254.169.254", "metadata.google.internal", "100.100.100.200", "[fd00:ec2::254]", "::ffff:169.254.169.254"]) assert.equal(isMetadataHost(host), true, host);
  for (const address of ["127.0.0.1", "10.1.2.3", "192.168.1.1", "172.20.0.1", "0.0.0.0", "::1", "fc00::1", "fe80::1", "::ffff:127.0.0.1", "100.64.0.1", "224.0.0.1"]) assert.equal(isNonPublicAddress(address), true, address);
  for (const address of ["93.184.216.34", "2606:2800:220:1:248:1893:25c8:1946", "172.32.0.1"]) assert.equal(isNonPublicAddress(address), false, address);
  assert.deepEqual(ipv4Of("64:ff9b::a9fe:a9fe"), [169, 254, 169, 254]);
});

test("the proxy's refusals for each network", () => {
  assert.equal(proxyRefusal({ host: "metadata.google.internal", addresses: [], mode: "public-only", allowedHosts: [] }), "metadata.google.internal is a cloud-metadata host");
  assert.match(proxyRefusal({ host: "localhost", addresses: ["127.0.0.1"], mode: "public-only", allowedHosts: [] }), /resolves to 127\.0\.0\.1/);
  assert.equal(proxyRefusal({ host: "example.com", addresses: ["93.184.216.34"], mode: "public-only", allowedHosts: [] }), null);
  assert.equal(proxyRefusal({ host: "localhost", addresses: ["127.0.0.1"], mode: "allowlist", allowedHosts: ["localhost"] }), null);
  assert.match(proxyRefusal({ host: "evil.com", addresses: ["1.2.3.4"], mode: "allowlist", allowedHosts: ["*.good.com"] }), /not on this agent's list/);
  assert.equal(proxyRefusal({ host: "example.com", addresses: ["93.184.216.34"], mode: "deny", allowedHosts: [] }), "this agent may not reach the network");
  assert.equal(hostAllowed("api.github.com", ["*.github.com"]), true);
  assert.equal(hostAllowed("github.com", ["github.com"]), true);
});

test("the prompt, the search scope, and the proxy variables", () => {
  assert.equal(websitePolicyPrompt({ allowed: [], blocked: [] }), "");
  assert.equal(websitePolicyPrompt({ allowed: [], blocked: ["x.com"] }), "Website access limits are enforced by the application.\nNever search or fetch these domains or their subdomains: x.com.\nBlocked search results are unavailable; do not try to work around these limits.");
  assert.equal(scopeSearchQuery("q", ["a.org", "b.org"]), "q (site:a.org OR site:b.org)");
  assert.equal(scopeSearchQuery("q", []), "q");
  assert.equal(scopeSearchQuery("q", Array.from({ length: 12 }, (_, index) => `d${index}.org`)).match(/site:/g).length, 8);
  const env = proxyEnvironment("http://127.0.0.1:9", "/rc");
  assert.equal(env.HTTPS_PROXY, "http://127.0.0.1:9");
  assert.equal(env.NO_PROXY, "localhost,127.0.0.1,::1");
  assert.equal(env.WGETRC, "/rc/wgetrc");
});

test("request heads are read for CONNECT and plain HTTP, hop headers dropped", () => {
  assert.deepEqual(readHead("CONNECT example.com:443 HTTP/1.1\r\nHost: example.com:443"), { host: "example.com", port: 443, forward: null });
  const plain = readHead("GET http://x.org/a?b=1 HTTP/1.1\r\nHost: x.org\r\nProxy-Connection: keep-alive");
  assert.equal(plain.forward, "GET /a?b=1 HTTP/1.1\r\nHost: x.org\r\nConnection: close\r\n\r\n");
  assert.throws(() => readHead("GET https://x.org/ HTTP/1.1"), /only http:\/\/ URLs and CONNECT/);
  assert.match(replyText("403 Forbidden", "refused: x"), /^HTTP\/1\.1 403 Forbidden\r\n[\s\S]*LittleWhale sandbox: refused: x\n$/);
});

test("the proxy answers a refused host with 403 and its reason", async () => {
  const proxy = await startProxy({ mode: "public-only", allowedHosts: [], resolve: async () => ["127.0.0.1"] });
  try {
    const answer = await new Promise((done, fail) => {
      const req = request({ host: "127.0.0.1", port: proxy.port, method: "GET", path: "http://inside.test/" }, (res) => {
        let body = "";
        res.on("data", (chunk) => (body += chunk));
        res.on("end", () => done({ status: res.statusCode, body }));
      });
      req.on("error", fail);
      req.end();
    });
    assert.equal(answer.status, 403);
    assert.equal(answer.body, "LittleWhale sandbox: refused: inside.test resolves to 127.0.0.1, a cloud-metadata, private, link-local or loopback address\n");
  } finally {
    await proxy.close();
  }
});

test("compile gives each agent its network, normalized lists and its tools' declarations, with a note when no launcher applies them", () => {
  const definition = { agents: [{ id: "lead", tools: ["web_fetch"] }], options: {} };
  const own = { shellNetwork: "public-only", allowedHosts: [], websiteAllowedDomains: ["Docs.Python.org"], websiteBlockedDomains: [] };
  const declarations = { web_fetch: { paths: [], urls: ["url"], commands: [], readOnly: true }, fetch_doc: { as: { tool: "web_fetch", arguments: { url: "https://docs.python.org/{page}" } } } };
  const out = feature.compile({ definition, optionsFor: () => own, paths: { environment: "/w" }, declarations: () => declarations });
  assert.deepEqual(out.notes, [NO_LAUNCHER_NOTE]);
  assert.deepEqual(out.root[0].config.agents["lw-lead"].allowed, ["docs.python.org"]);
  assert.deepEqual(out.root[0].config.agents["lw-lead"].declarations, declarations);
});
