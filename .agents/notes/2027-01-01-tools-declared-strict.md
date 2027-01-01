# Tools are declared strict

LittleWhale declared an agent's tools to an OpenAI-compatible server without `strict`, so a server that holds a model's calls only to its strict tools let the model write any tool name. With LWIE serving OmniCoder-9B under Mini Coder, the lead's first call in 93 of 150 recorded runs was of `mini-builder`, the code of a subagent, which is no tool ([issue 38](https://github.com/ddonofrio/LittleWhale/issues/38)).

A new feature, [strict-tools](../../engine/features/strict-tools/README.md), in the Tool calls group, declared the tools strict. Its option, `strictTools`, is `adaptive` in every preset, and may be `on` or `off`.

- **The gateway wrote the field.** The tool list is the vendored adapter's, so a [transform](../../engine/features/strict-tools/transforms.mjs) added `strict: true` to each tool of a Chat Completions request that the [plugin](../../engine/features/strict-tools/plugin.mjs) marked: the requests of an agent's loop.
- **Tools of MCP servers were left as they are.** Of the 138 tool definitions the library's end-to-end test offers, LWIE's grammar crate (at `a925c95`) compiled 137 as strict; the one it refused was an MCP server's, for `propertyNames`. With the `mcp__` tools left out, the 138 compiled together in one request.
- **Under `adaptive` a refusal was learned from the answer**, as the format has no field that says what a server takes. The first 400 to a request with strict tools was followed by the same request without; when that one was answered the model ran without strict tools for the node's life, with a record and a notice, and when it was refused too the failure went on and the next request was strict again. Under `on` nothing was sent again without `strict`.

Left for later, in the issue: closing the `agent` parameter of `subagent` to the agents the caller may launch, and the Mini Coder lead prompt, which writes its agents' codes as tool names are written.
