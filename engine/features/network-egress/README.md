# network-egress

## What it does

Where an agent's tools may reach on the network. A shell's programs reach any address, only public ones, only listed hosts, or none, through an egress proxy the [os-sandbox](../os-sandbox/README.md) feature's launcher points them at and, under OS isolation, holds them to. The web tools (those that declare `urls`, such as `web_fetch`, and `web_search`) follow a website policy of allowed and blocked domains, which the agent's system prompt states once. Cloud metadata services are refused to both. The gateway's own refusal of metadata hosts for providers (provider-connections) is separate.

## How to use it

| Option | Kind | Effect | `littlewhale` | `deepseek` | `kilo` | `unsloth` |
|---|---|---|---|---|---|---|
| `shellNetwork` | select, per agent | `allow`; `public-only`: the proxy refuses loopback, private, link-local, reserved, and metadata addresses; `allowlist`: the proxy admits only `allowedHosts`; `deny`: nothing, and the web tools are not offered | public-only | allow | allow | public-only |
| `allowedHosts` | list, per agent | For `allowlist`: domains (with subdomains) or globs (`*.github.com`) | [] | [] | [] | [] |
| `websiteAllowedDomains` | list, per agent, ≤ 100 | When not empty, the web tools fetch only these | [] | [] | [] | [] |
| `websiteBlockedDomains` | list, per agent, ≤ 100 | Never fetched; wins over allowed | [] | [] | [] | [] |

Texts ([`rule.mjs`](rule.mjs)): web tool refusals in Unsloth Studio's words, prefixed `Error: ` by DeepSeek Harness (`Blocked: website access policy disallows a.example.com.`, `Blocked: URL credentials or encoded hostnames are not allowed.`, `Blocked: 169.254.169.254 is a cloud-metadata host.`, …); the proxy's `403` body (`LittleWhale sandbox: refused: localhost resolves to 127.0.0.1, …`); and the system prompt's lines (`Website access limits are enforced by the application.`, `Only search or fetch these domains and their subdomains: …`).

Behaviors: `public-only`, `deny`, `allowlist`, `blocked-domain`, `allowed-domains`, `credentials-url`, `metadata-refused`, `search-scoped`.

## How it works

- [`plugin.mjs`](plugin.mjs) provides `littlewhaleEgress.launch(preset)`, which the launcher calls for each launch: nothing for `allow`; otherwise the agent's proxy ([`proxy.mjs`](proxy.mjs), started on the loopback interface at its first launch, closed with the plugin), its port, and the variables that send programs through it (`HTTP(S)_PROXY`, `ALL_PROXY`, `NO_PROXY` for loopback, an empty `.curlrc` and a `wgetrc` without `.netrc` in the environment's `.littlewhale/tmp/egress/<agent>`). Under OS isolation, the Seatbelt profile lets the command reach only the proxy's port (`deny`: nothing).
- The proxy serves `CONNECT` and plain `http://`, resolves each host itself, checks every address, and dials only those, one after the other.
- On `tools/pre-execute` of a web tool it checks each declared address; a system prompt section states the policy to an agent with a web tool; on `agent/created` it hides the web tools of an agent whose network is denied. A call of a [tool alias](../tool-aliases/README.md) is judged as the call of its target it makes, with the mapped arguments ([`callAsDeclared`](../../definition/arguments.mjs), from each agent's tool declarations that compile gives the feature by preset, `declarations(agent)`): an alias of `web_fetch` is refused for a blocked address as `web_fetch` is, and hidden with it under `deny`.
- `web_search` declares no address; it is a web tool by name (`SEARCH_TOOLS`), so it gets the policy's system prompt lines and is hidden under `deny`. Its backend (the [web-search](../web-search/README.md) feature's) applies `scopeSearchQuery`, the `site:` scoping of a query, and drops the results `urlRefusal` refuses; the web family hands it the agent's policy at compile time.

## What it took from which project

Unsloth Studio (AGPL-3.0, commit 2453070): `web_access_policy.py` (normalization, matching, the texts, the prompt, `site:` scoping) and `sandbox_egress.py` (the proxy, its limits, its refusals, the proxy variables and rc files). Kilo Code (MIT, commit 7c44bcc): `allow`, `deny`, and a proxy with allowed hosts; tools that need the network not offered when it is denied.

## Limits

- Without OS isolation (`software`, `off`, Windows, and Linux, where the network namespace is not unshared), only programs that honor the proxy variables go through the proxy; others reach the network directly.
- `public-only` adds the private ranges to Unsloth Studio's refusals, as the unified design asks.
- The web tools follow the website policy and the metadata refusal, not `public-only`: `web_fetch` may fetch a loopback or private address.
- DNS lookups from a sandboxed command still go through the system resolver.
