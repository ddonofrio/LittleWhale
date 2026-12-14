# .agents

What agents that work on LittleWhale keep in the repository: the development log, and the skills they can load. The instructions every agent reads are in [AGENTS.md](../AGENTS.md) at the root.

| Folder | What it holds |
|---|---|
| [`notes/`](notes/README.md) | The development log: one entry per change that alters behavior, structure, or tooling. Go there to add the entry a change needs, or to find why something was done. |
| `skills/` | Agent skills, one entry per skill. Every entry today links into [`vendor/deepseek/.agents/skills`](../vendor/deepseek/.agents/skills), which exposes DeepSeek Harness's skills; their rules are relative to `vendor/deepseek`. A skill is a folder with a `SKILL.md`; to expose one, add an entry here that is that folder or a link to it. |

[`.claude/`](../.claude) at the root is Claude Code's entry point: its `skills` links to this folder's `skills/`, so Claude Code finds the same skills.
