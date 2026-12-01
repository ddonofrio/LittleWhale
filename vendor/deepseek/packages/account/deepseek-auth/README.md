---
description: "DeepSeek request authentication for plugins that call a DeepSeek API: one service binds the API key to its deployment and releases the request headers."
kind: "package-reference"
---

# @deepseek-ai/dsh-deepseek-auth

## Summary

`dsh-deepseek-auth` authenticates requests to DeepSeek APIs through `ctx.deepseekAuth`. A consumer names the credential kinds its API accepts and the billing its settings choose; the API key is the only kind. The service binds the key to the deployment it belongs to and releases its headers. The DeepSeek model routes, the Search and Fetch APIs, and Messages search use it. It stores nothing: keys come from the credential store or the launch environment.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

A plugin that calls a DeepSeek API asks this service for the credential of one request. The plugin sends the request itself and words its own failures.

### When to use it

Use it for every request a Host plugin sends to a DeepSeek deployment. Mount it in every composition that mounts a DeepSeek model route or a DeepSeek web provider; those plugins require it. It needs no configuration. It reads the credentials service when it is mounted and works without it.

### Authorizing a request

```ts
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-deepseek-auth'

declare const ctx: Context
declare const route: string | undefined // provider route of the conversation's latest model request
declare const signal: AbortSignal

const authorization = await ctx.deepseekAuth.authorize({
  consumer: 'my-plugin',
  accepts: ['api-key'],
  route,
  destination: { path: '/v1/tools/search' },
}, signal)
if (authorization === undefined) throw new Error('no DeepSeek credential is configured')
await fetch(authorization.endpoint, { method: 'POST', headers: authorization.headers, signal })
```

`accepts` lists the kinds the destination API accepts; a kind outside it is never tried. `billing` is `api-key` or `auto`; both choose the API key. `route` is the provider route of the conversation; `routeKind(route)` names the kind a mounted model route plugin connected under that route id.

`destination` is a path appended to the origin of the chosen kind's deployment, or one absolute `url`. A kind serves an absolute URL only when the URL is under the origin of that kind's deployment and embeds no credentials, so a key is never sent to another origin.

An authorization carries the `kind`, the `endpoint`, and the request `headers`. An API key is sent as `Authorization: Bearer` unless `apiKeyHeaders` names `x-api-key` or both.

`candidates(request)` returns the same kinds without reading a credential. Each candidate answers `configured()` for readiness checks and `resolve(signal)` for the credential, and names its `endpoint` and, for an API key, its `reference` for diagnostics. `routeKind(route)` names the kind a mounted model route plugin connected under that route id, and `undefined` for every other route.

### Where the key and its deployment come from

With the `deepseek-official` model route mounted, the key reference and base URL come from that route's settings, which the Models page edits. Without it, the key is `DEEPSEEK_API_KEY`, sent to `https://api.deepseek.com`.

A model route plugin connects the provider route it registers and its settings from within `ctx.effect()`:

```ts
import type { Context } from '@deepseek-ai/cordis'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import type {} from '@deepseek-ai/dsh-deepseek-auth'

declare const ctx: Context
declare const settings: () => { baseURL: string; apiKeyEnv: string }

ctx.effect(() => ctx.deepseekAuth.connect('api-key', 'deepseek-official', () => {
  const { baseURL, apiKeyEnv } = settings()
  return { baseURL, reference: credentialRef(apiKeyEnv), owner: 'llm-deepseek' }
}))
```

The service calls the function for each request, so a settings change reaches the next request. A request can carry its own connection of a kind in `connections`, which replaces the connected or default one: a model route passes the configuration generation it captured for one model request, and a consumer with its own endpoint and key passes those.

A key is read through the credentials service when one is mounted and through the launch environment otherwise, as [`dsh-credentials`](../../credentials/credentials/README.md) defines for references.

### What can go wrong

- `authorize()` returns `undefined` when no candidate has a credential. The consumer words the failure; `candidates()` supplies the kinds and the key reference to name.
- An API key that is blank or holds characters no HTTP header can carry fails with `DeepSeekAuthError` code `INVALID_CREDENTIAL`. The message names the owner and the reference to fix and never the key.
- A kind whose connection does not resolve, because the route's settings throw or a base URL does not parse, appears in `candidates()` as an unresolved entry. `authorize()` stops there with code `UNRESOLVED_CONNECTION`.
- A second `connect()` of one kind throws `DUPLICATE_CONNECTION`.
- Credential store failures propagate.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

This section explains the design decisions behind the service; the observable behavior is covered in [Use this package](#use-this-package).

### Design philosophy

- **Consumers declare what their API accepts.** A consumer's `accepts` list is the only place that records what one API accepts.
- **A credential is bound to its deployment.** Each kind has one deployment at a time, and a credential is released only for destinations under that deployment's origin.
- **The model routes are consumers.** The route plugins connect their settings and ask for authorization like every other consumer, so the transport and the model service hold no credential interface.
- **The service depends on no consumer.** It reads the credential store and names no model route: each route plugin passes its own route id when it connects.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | The service: connections, billing order, destination binding, the API-key source, `DeepSeekAuthError` |
| [`src/types.ts`](src/types.ts) | Request, connection, candidate, and authorization types |

### Lifecycle

The service holds only the connections model route plugins registered; each disposer removes one. Nothing else is retained between requests: every `candidates()` call reads the connected settings again, and every `resolve()` reads the credential again.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Account package map](../README.md) — this service.
- [Credential-reference seam](../../credentials/credentials/README.md) — how a key reference is read and checked.

-----

<a id="model-experience"></a>
## Model Experience

None, as the service releases request headers to Host plugins and contributes nothing to a model request's content. Its consumers word the failures a model reads.

#### KV Cache effect

No invalidation; no credential enters a request prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

These limits define when this package is a poor fit or needs special care. They are current package constraints, not a task backlog.

- **One deployment per kind** — a second `deepseek-official` style route with its own key and endpoint cannot connect; a consumer that needs another key passes its own connection in the request.
- **No credential validation** — `configured()` reports presence only, so a wrong key counts as configured until the destination rejects it.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

This Dev Note is working context for maintainers: open questions and undecided directions. It is explicitly non-authoritative — shipped behavior, limits, and accepted rationale live in the sections above, the package code, and the linked design decision.

None.

</details>
