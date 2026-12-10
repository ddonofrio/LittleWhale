# web

## What it does

Fetches web pages: `web_fetch` returns a page's text, marked as untrusted content. `web_search` will join this family; it is not built yet.

## How to use it

```js
agents: [{ id: "researcher", tools: ["web_fetch"], … }]
```

| Tool | Parameters | Classes |
|---|---|---|
| `web_fetch` | `url` | `valid`, `invalid-arguments`, `failure`, `boundary`, `limits`, `live` |

`boundary` is the URL scheme: only `http` and `https` are fetched, so no `file:` URL reads the machine's files.

## How it works

`compile` mounts, in the agent's preset, a group (`lw-web`, isolating the `web` service) with DeepSeek Harness's `@deepseek-ai/dsh-web` (`fetchProvider: "http"`), its HTTP fetcher, and `@deepseek-ai/dsh-tool-web` with `fetch` on and `search` off. The scripted tests fetch from a loopback site (`e2e/site.mjs`).

## What it took from which project

The web service, fetcher, and tool are DeepSeek Harness's (MIT).

## Limits

- `web_search` is not offered yet.
- Fetches go out from the runtime directly: no proxy, no robots rules, and no allow-list of hosts.
