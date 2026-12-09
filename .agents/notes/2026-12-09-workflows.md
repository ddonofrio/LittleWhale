# Add workflows

- The **Workflows** location of My Little Whale now works like Harnesses ([`web/public/workflows.js`](../../web/public/workflows.js)): **Add Workflow**, then every saved workflow. A workflow opens as a canvas where ready swarms and the user are placed as nodes, any number of times, and joined by arrows drawn from a node's handle. [`web/README.md`](../../web/README.md#workflows) describes the canvas.
- [`web/public/workflow.js`](../../web/public/workflow.js) defines a workflow for the server and the browser: nodes (a swarm or the user, with a label and a place) and one-way arrows. A label already taken gets " (1)", " (2)", and so on, when a node is added, renamed, or saved.
- The server stores workflows in `~/.littlewhale/workflows.json` behind `/api/workflows` ([`web/server.mjs`](../../web/server.mjs)) and leaves out the nodes of swarms that no longer exist, with their arrows. Tests: [`web/tests/workflow.test.mjs`](../../web/tests/workflow.test.mjs) and the API tests.

Readings of the request that could have gone another way:

- "The configured swarms (in green)" was read as the swarms with a green dot, those with at least one agent; the request also says "harnesses" once, read as the same swarms. Harnesses are not nodes.
- "Renamable" was read as renaming the node in this workflow, not the swarm.
- Arrows only connect nodes; they carry no condition or message yet.

Left for later: workflows cannot run yet, as swarms cannot, so the arrows mean nothing to a runtime.
