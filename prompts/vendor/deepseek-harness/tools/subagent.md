---
name: subagent tool
source: packages/subagent/tool-subagent/src/index.ts:219, packages/subagent/tool-subagent/src/index.ts:119, packages/subagent/tool-subagent/src/preset-selection.ts:42
kind: tool
used: Registered by the tool-subagent plugin (as `subagent` by default, or the configured toolName) so the model can delegate a task to a child agent; wording varies with the subagent provider and configuration.
---

The description is built from four parts, in order: an opening chosen by the provider's conversation-history mode, a fixed middle, a follow-up sentence chosen by provider continuation support, and an optional route note.

## Opening: when the provider starts a fresh child (default)

Delegate a self-contained task to a subagent (a separate agent that works in its own context) to offload focused, independent work — research, a scoped implementation, an analysis — so it does not consume this conversation's context. The subagent returns its result, not its intermediate steps.

## Opening: when the provider forks the conversation (inheritsParentContext)

Delegate a task to a subagent that inherits this conversation: a child agent seeded with all completed turns so far (it does not see the current in-flight turn). Use this when the subtask builds on this conversation's context — a follow-up analysis, a review, a continuation — without consuming this conversation's context for the work itself. You receive its result, not its intermediate steps.

## Always (appended after the opening)

 This tool starts an independently managed subagent and immediately returns its name. If you are still online when it finishes, the runtime automatically delivers its completion notice. The notice includes the final answer unless the child sent you a message just before finishing.

## When the provider supports continuation (prepareContinuable)

 Use `send_message` to steer it while running or continue its conversation after it finishes.

## When the provider does not support continuation

 This backend does not accept follow-up messages.

## When model selection is enabled and the provider forks the conversation

 Changing the route can prevent provider-side reuse of the inherited conversation prefix.

## Parameters

- description: A short (3-5 word) description of the delegated task, for display. Use the language of the user's current request.
- name: Optional short name for the subagent, unique among the subagents you create: lower-case letters, digits, and hyphens, starting with a letter, at most 32 characters; lead is reserved for the root agent. Omitted names default to agent-1, agent-2, and so on.
- prompt (fresh child): The complete, self-contained task for the subagent. It does not share this conversation's context, so include everything it needs.
- prompt (forked conversation): The task for the subagent. It already sees this conversation's completed turns, so build on them freely and state only what is new.
- agent_preset (when allowedAgentPresets is configured; one of: {{allowedAgentPresets}}): Agent preset for this child. {{presetFallback}}
- provider (when model selection is enabled): LLM provider id for the subagent; requires `model`. Set only when the task needs a different model; omit `provider`, `model`, and `reasoning_effort` to run the subagent on {{defaultRoute}}.{{providerSource}}
- model (when model selection is enabled): Model id within that provider; requires `provider`.
- reasoning_effort (when model selection is enabled): Reasoning effort id; requires `provider` and `model`. Omit to use that model's default effort.

## Placeholders

{{allowedAgentPresets}}: the deployment's allowedAgentPresets list.
{{presetFallback}}: "Omit to inherit the parent agent's current preset." when no default agentPreset is configured; otherwise "Omit to use {{agentPreset}}." with the configured preset id.
{{defaultRoute}}: "the default model configured for this tool" when the provider has route defaults or the tool config selects an LLM; otherwise "your current model and reasoning effort".
{{providerSource}}: " Use a provider id listed by `list_subagent_models`." when modelDiscovery is enabled; otherwise empty.

When codingPair is configured, this definition is replaced by the coding-pair `subagent` tool (see subagent-coding-pair.md).
