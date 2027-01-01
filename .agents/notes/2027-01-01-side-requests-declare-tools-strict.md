# Side requests declare their tools strict

[strict-tools](../../engine/features/strict-tools/README.md) marked only the requests of an agent's loop, so a server that holds a model to its strict tools left the calls of a request made beside the loop, such as the smart planner's `let_through`, unconstrained ([issue 43](https://github.com/ddonofrio/LittleWhale/issues/43)).

Its [plugin](../../engine/features/strict-tools/plugin.mjs) also marked each side request that offers a tool LittleWhale describes. Under `adaptive` it learned from them as from a loop's requests: a 400 was answered with one retry without `strict` on `littlewhale/side-request-error`, and the answer was read from `littlewhale/side-request-end`. What was learned was shared by route and model. A side request that ended with no answer to its retry taught nothing, by a new [rule](../../engine/features/strict-tools/rule.mjs), since nobody would send that retry again.

The failure event of [`side-request.mjs`](../../engine/runtime/side-request.mjs) gained the `tools` the request offered, so that the failure of a title, which offers none and may run beside a planner's request in the same session, was not taken for a refusal of strict tools.

A summary in DeepSeek Harness's style offers the agent's own tools, so it was declared strict as well.
