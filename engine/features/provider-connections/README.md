# provider-connections

## What it does

How the engine talks to a provider beyond what DeepSeek Harness's adapter does: a provider address that is a cloud metadata service is refused, and a request rejected for the name of its output cap is sent again, once, under the other name. It also holds the table of each agent's models that the model features share ([`agent-models.mjs`](agent-models.mjs)).

## How to use it

No options. A definition whose provider points at `169.254.169.254`, `metadata.google.internal`, `100.100.100.200`, or `fd00:ec2::254` does not compile: `The provider "x" was refused: 169.254.169.254 is a cloud metadata service, which hands out the machine's credentials, not a model provider. Give it the address of a model provider.`

## How it works

[`rule.mjs`](rule.mjs) holds the refused hosts and reads a 400 that rejects `max_tokens` or `max_completion_tokens`. [`plugin.mjs`](plugin.mjs) listens on `agent/request-error` before the retry listeners: the first such 400 for a route and model is retried at once and recorded (`plugin:littlewhale/provider-connections`), and every later request to that model gets the request field `tokenField`, which [`transforms.mjs`](transforms.mjs) applies at the gateway.

## What it took from which project

Unsloth Studio's provider compatibility refits and its metadata-host refusal (AGPL-3.0, commit 2453070), as behaviors; no code is ported.

## Limits

- `hostedTools` is not offered: no tool family has a provider-hosted tool yet.
- The `json_object` → `json_schema` refit is left to the structured-output feature.
- The leading `<think>` split is the reasoning feature's, and the same sampling on every request of an answer is the sampling feature's.
- What a provider learned is kept for the node's life, not across nodes.
