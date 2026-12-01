---
description: "Package map for DeepSeek request authentication: the service that releases the API key for every DeepSeek API request."
kind: "package-group"
---

# account/ — DeepSeek request authentication

## Summary

The `account/` group holds `ctx.deepseekAuth`, which hands the DeepSeek model routes and web providers the request headers of the DeepSeek API key. Keys live in the local credential store that [`credentials/`](../credentials/README.md) owns.

## Table of Contents

- [Packages](#packages)
- [Related documentation](#related-documentation)
- [Dev Note](#dev-note)

-----

<a id="packages"></a>
## Packages

| Package | Role | ctx key |
|---|---|---|
| [`deepseek-auth/`](deepseek-auth/README.md) | Request authentication for every DeepSeek API consumer: binds the API key to its deployment and releases request headers | `ctx.deepseekAuth` |

-----

<a id="related-documentation"></a>
## Related documentation

- [Credentials subsystem reference](../../docs/subsystems/credentials.md) — the credential records the key is stored in.
- [Capability seams](../../docs/capability-seams.md) — the Service Definition / Service Provider / Consumer split this family follows.

<a id="dev-note"></a>
## Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
