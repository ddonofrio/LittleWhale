---
description: "Placeholder occupant of the Web client's root slot while the presentation layer is rebuilt."
kind: package-reference
---

# @deepseek-ai/dsh-client-ui-placeholder

## Summary

The Web client opens on a single notice that names the product and states that the interface is being rebuilt. The Host, its API, and the agent keep running behind it. The rebuilt presentation layer replaces this package by registering its own application frame into the `root` slot.

## Table of Contents

- [Use this package](#use-this-package)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

The Web profile mounts this plugin beside the locale service and the slot renderer. Its browser half registers the one `root` entry the shell renders, with copy from the `placeholder` locale namespace. Remove its row from the [Web bundle](../../bundle/web-app/README.md) when another plugin registers into `root`; two registrations into the single `root` slot do not coexist.

<a id="model-experience"></a>
## Model Experience

None, as this plugin renders browser copy and adds no model-visible messages or tools.

#### KV Cache effect

None; this plugin neither constructs nor sends model requests.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- The page offers no interaction; it exists only so the Web client boots while the presentation layer is rebuilt.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers</summary>

None.

</details>
