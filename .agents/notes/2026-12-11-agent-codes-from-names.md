# Agent codes come from names and are unique

The engine gave each agent the code it goes by in tool calls from its UUID, lower-cased and cut to 26 characters. Two UUIDs that differ only after the first 24 hex characters got the same code, and the `subagent` tool then always launched the first of them: in the predefined Kilo Code swarm, General and Explore shared `a-1e0a2100-0000-4000-8000`, so asking for Explore launched General. The codes were also unreadable to small models.

- [`agentCode`](../../engine/features/agent-definition/rules.mjs) now makes a code from the agent's name (lower case, accents dropped, other characters hyphens, starting with a letter, at most 26 characters), and the new `agentCodes` makes the codes unique among a definition's agents: an agent whose code an earlier agent has takes the next number no agent goes by (`explore-2`). `agentRecords` uses it, so the launch tool's list, its `agent` argument, and instance names (`explore-1`) all use the readable code; the `subagent` tool still accepts an agent's id.
- The Web's preview of the codes (`agentCodes` in [`web/public/swarm.js`](../../web/public/swarm.js)) follows the same rule.
- [`web/tests/catalog.test.mjs`](../../web/tests/catalog.test.mjs) checks that every predefined swarm that allows subagents, LittleWhale's own and the vendor ones, gives its launchable agents distinct codes that make valid instance names, and that the Web shows the engine's codes.
- The [agent-definition README](../../engine/features/agent-definition/README.md) and the user guide's [Swarms](../../docs/swarms.md) page describe the codes.

Left for later: the Web computes codes among one swarm's members, the engine among all the harness's agents, so two same-named agents in different swarms of one harness may show a different number in the Web than in a run.
