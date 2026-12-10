# Vendor the Kilo Code and Unsloth Studio harness sources

Little Whale Harness, LittleWhale's own engine, reproduces the harness behaviors of DeepSeek Harness, Kilo Code, and Unsloth Studio. Porting a behavior needs its source at hand, at a fixed commit.

- [`vendor/kilo`](../../vendor/kilo/VENDORED.md) is new: the source of Kilo's runtime (`packages/opencode/src`, `packages/core/src`, memory, indexing, sandbox, plugin, schema) at commit `7c44bcc`, the commit the tool descriptions and prompts were collected from, with its MIT license.
- [`vendor/unsloth`](../../vendor/unsloth/VENDORED.md) gained Studio's chat and agent harness at the commit already vendored (`2453070`): the tool loop, context management, the knowledge base, deep research, scheduled tasks, the browser agent, and computer use.
- Both are references. Nothing in them is built or run; ported code names the file it came from.
- [`.gitattributes`](../../.gitattributes) leaves whitespace in these verbatim copies unchecked.
