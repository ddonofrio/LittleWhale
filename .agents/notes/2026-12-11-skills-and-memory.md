# Skills, slash commands, and memory in the engine

Added three modules to Little Whale Harness:

- The [skills feature](../../engine/features/skills/README.md): skills discovered from ordered folders (the user's home among them, read only by the engine), the catalog in the system prompt within a byte budget, `@skill-name` mentions loaded before the model answers, remote skill sources, and the slash commands a user types: `/compact`, `/plan`, `/goal`, and `/permission` run their node commands without entering the history, command files expand with Kilo Code's `$ARGUMENTS` and `$N` rules, and `/skill-name` loads a skill.
- The [skills tool family](../../engine/tools/skills/README.md): `skill`, which now merges DeepSeek Harness's `skill` with Unsloth Studio's `read_skill` (pages, other files of a skill's folder, the missing-file listing), so its library file moved to `tools/littlewhale/other/skill.json`; and `create_skill`, ported from Unsloth Studio. A skill whose folder is outside the environment has its files copied into `.littlewhale/skills/<name>` when it loads.
- The [memory feature](../../engine/features/memory/README.md): the swarm's episodic memory told to each agent as Unsloth Studio's remembered-facts block, Unsloth Studio's save rules on `memory_write`, and Kilo Code's per-turn digest.

The runtime's `littlewhale` service gained `commandOf(name)`, through which the skills feature runs another feature's command. The slash commands are documented in [api.md](../../engine/docs/api.md#slash-commands).
