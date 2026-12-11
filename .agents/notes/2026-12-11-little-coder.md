# Little Coder, a coding agent for small context windows

LittleWhale's library gained **Little Coder**: a lead agent that keeps its own context window for decisions and hands reading, changes, and checks to helpers that each start with a fresh window and answer in a few lines.

- Agents (`agents/littlewhale/little-*.json`, prompts in `prompts/littlewhale/agents/`): Little Coder (lead), Little Scout (read-only search, no shell), Little Builder (one change from a fixed brief), Little Checker (checks and `git diff`, no editing tools), and Little Planner (a plan of at most seven self-contained steps). Short prompts and few tools, since every tool description takes room in the window.
- Swarms: Little Coder (lead plus three helpers, three at a time, sixty in all) and Little Planner (planner plus Little Scout). Fresh context, foreground answers, no shared memory: the episodic memory is kept by swarm id across runs and would carry one project's notes into another's.
- Harnesses: the LittleWhale preset with forty tool rounds a turn, a ten-minute tool time limit, and memory and memory notices off. Little Planner adds plan mode with the `new-session` hand-over, under `advice` enforcement, because `subagent` is not declared read-only and `restrict` would refuse the planner's scouts.
- Workflows: a chat with Little Coder, and Little Coder Plan then Code, which hands an approved plan along a plan arrow.
- `web/tests/catalog.test.mjs` checks that LittleWhale's own harnesses differ from the preset only as listed, that each own agent, swarm, and harness is used, and that the agents an own swarm launches have distinct codes.

The ids differ in their first segment because the engine names a launched agent by a code made from its id and cut to 26 characters (`agentCode` in `engine/features/agent-definition/rules.mjs`): ids that differ only at the end share a code, and the launch tool picks the first. Kilo Code's General and Explore agents share one this way; that is left for a fix in the engine.

Left for later: Little Planner needs the user to turn plan mode on, since `planModeAtStart` is not implemented.
