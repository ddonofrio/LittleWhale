# Add harnesses

- The **Harnesses** location of My Little Whale now works like Swarms ([`web/public/harnesses.js`](../../web/public/harnesses.js)): **Add Harness**, then every saved harness. A harness runs one or more swarms; under each swarm its form shows, read-only, what the harness inherits from that swarm and enforces. [`web/README.md`](../../web/README.md#harnesses) describes the form.
- [`web/public/harness.js`](../../web/public/harness.js) defines a harness for the server and the browser: its options, gathered from DeepSeek Harness ([config catalog](../../vendor/deepseek/docs/config-catalog.md): agent-loop, repeat-tool-reminder, subagent, compaction-basic, compaction-tool-result-pruner), Kilo Code (`packages/core/src/v1/config` and `packages/opencode/src/session` at commit `d9a6c77`: agent `steps`, `doom_loop`, `tool_output`, `compaction`), and Unsloth Studio (`studio/backend/models/inference.py` at commit `46e00bf`: tool-call budget, timeout, deduplication, healing, nudging, `compaction_*`). Each option says what each harness calls it and the value each starts with; an option a harness lacks takes DeepSeek Harness's value. A new harness starts as DeepSeek Harness.
- Context compaction is part of the harness: the same for every agent, or chosen for each agent of its swarms, with sliders for the compaction mark, the recent context kept, and the extra share dropped.
- The server stores harnesses in `~/.littlewhale/harnesses.json` behind `/api/harnesses` ([`web/server.mjs`](../../web/server.mjs)) and leaves out swarms and agents that no longer exist. Tests: [`web/tests/harness.test.mjs`](../../web/tests/harness.test.mjs) and the API tests.

Readings of the request that could have gone another way:

- "All the options of the three providers' harnesses" was read as the run-time options of DeepSeek Harness, Kilo Code, and Unsloth Studio that limit or shape an agent's turn, its tool calls and their output, and compaction; deployment settings (servers, sandboxes, credentials) were left out. Options the swarm already sets, such as how many subagents run at once, are inherited, not repeated.
- DeepSeek Harness reminds at 3, 5, and 8 repeated calls; the harness keeps one number, the first.
- "Sliders like DeepSeek Harness's" was read as a thin filled track with the percent beside it, for the shares of the context window; counts stay number fields.

Left for later: harnesses cannot run yet, as swarms and agents cannot, so nothing applies these options.
